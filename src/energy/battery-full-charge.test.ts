import { describe, expect, it } from "vitest";
import {
  FullCharge,
  fullChargeDueAt,
  longestCheapPeriod,
  parseFullCharge,
  type FullChargeInput,
  type FullChargeMemory,
} from "./battery-full-charge.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MINUTE = 60_000;
/** Local midnight. */
const T0 = new Date(2026, 5, 18).getTime();
const hourOf = (at: number) => new Date(at).getHours() + new Date(at).getMinutes() / 60;
const night = (at: number) => hourOf(at) >= 22 || hourOf(at) < 6;

/** Goes through time minute by minute, and says when the step changes. */
function live(
  o: Partial<Omit<FullChargeInput, "now">> & {
    raw?: Partial<Record<keyof FullChargeMemory, unknown>> | string;
    level?: number;
    levelAt?: (at: number) => number;
  } = {},
) {
  let raw = typeof o.raw === "object" ? JSON.stringify(o.raw) : o.raw;
  let full = new FullCharge(raw, (r) => (raw = r));
  const steps: [number, boolean][] = [];
  return {
    steps,
    run(from: number, to: number) {
      for (let now = T0 + from * HOUR; now < T0 + to * HOUR; now += MINUTE) {
        const step = full.isCharging({
          now,
          level: o.levelAt?.((now - T0) / HOUR) ?? o.level ?? 50,
          days: o.days === undefined ? 14 : o.days,
          isCheap: o.isCheap ?? night,
        });
        if (steps.length === 0 || steps.at(-1)![1] !== step) {
          steps.push([Math.round(((now - T0) / HOUR) * 100) / 100, step]);
        }
      }
    },
    restart: () => void (full = new FullCharge(raw, (r) => (raw = r))),
    watch: (h: number, asked: number, power: number) => full.watch(T0 + h * HOUR, asked, power),
    memory: () => parseFullCharge(raw),
  };
}
const iso = (h: number) => new Date(T0 + h * HOUR).toISOString();

describe("FullCharge (spec 275, FR4)", () => {
  it("never seen full: the first night, until 100 %", () => {
    const house = live({ levelAt: (h) => (h < 24 ? 50 : 100) });
    house.run(12, 40);
    expect(house.steps).toEqual([
      [12, false],
      [22, true],
      [24.03, false],
    ]);
    // Written once an hour while it stays full.
    expect(house.memory()).toMatchObject({ tries: 0, missedAt: null });
    expect(house.memory().lastAt).toBeGreaterThan(T0 + 38 * HOUR);
  });

  it("a level that jumps to 100 for a minute is not a full battery", () => {
    const house = live({ levelAt: (h) => (h > 23 && h < 23.02 ? 100 : 50) });
    house.run(12, 24);
    expect(house.steps.at(-1)).toEqual([22, true]);
    expect(house.memory().lastAt).toBeNull();
  });

  it("99 % does not count", () => {
    const house = live({ level: 99 });
    house.run(12, 23);
    expect(house.steps.at(-1)).toEqual([22, true]);
  });

  it("counted from the last time it was full, by the sun or not", () => {
    // Full on the afternoon of day 0: due on the 14th, charged the night after.
    const house = live({ raw: { lastAt: iso(15) } });
    house.run(16, 15 * 24);
    expect(house.steps.at(-1)).toEqual([14 * 24 + 22, true]);
    // Reached by the sun on the 13th: the count starts again.
    const sunny = live({
      raw: { lastAt: iso(15) },
      levelAt: (h) => (h > 13 * 24 && h < 13 * 24 + 1 ? 100 : 50),
    });
    sunny.run(16, 26 * 24);
    expect(sunny.steps.map(([, s]) => s)).toEqual([false]);
  });

  it("due in the night of its last full charge: from the start of that night", () => {
    const house = live({ raw: { lastAt: iso(3) }, days: 7 });
    house.run(12, 7 * 24 + 1);
    expect(house.steps.at(-1)).toEqual([6 * 24 + 22, true]);
  });

  it("never: nothing, and nothing any more in the middle of one", () => {
    const house = live({ days: null });
    house.run(12, 48);
    expect(house.steps).toEqual([[12, false]]);
  });

  it("a period too short: it goes on in the next ones, given up after three", () => {
    const house = live({ raw: { lastAt: iso(-24 * 30) } });
    house.run(12, 24 * 5);
    expect(house.steps).toEqual([
      [12, false],
      [22, true],
      [30, false],
      [46, true],
      [54, false],
      [70, true],
      [78, false],
    ]);
    const { missedAt, lastAt, tries } = house.memory();
    expect([missedAt, tries]).toEqual([T0 + 78 * HOUR, 0]);
    expect(fullChargeDueAt({ missedAt, lastAt }, 14)).toBe(T0 + (78 + 14 * 24) * HOUR);
  });

  it("a restart goes on with it, in the same period", () => {
    const house = live();
    house.run(12, 23);
    house.restart();
    house.run(23, 24);
    expect(house.steps).toEqual([
      [12, false],
      [22, true],
    ]);
    expect(house.memory().tries).toBe(1);
  });

  it("the battery takes nothing for 15 minutes: over for this period", () => {
    const house = live();
    house.run(12, 23);
    house.watch(23, 1000, 900);
    house.watch(23.1, 1000, 3);
    house.watch(23.2, 1000, 900); // Only a pause.
    house.watch(23.3, 1000, 3);
    house.watch(23.5, 1000, 3);
    expect(house.memory().stuck).toBe(false);
    house.watch(23.6, 1000, 3);
    expect(house.memory().stuck).toBe(true);
    house.run(23.6, 47);
    expect(house.steps.slice(-2)).toEqual([
      [23.6, false],
      [46, true],
    ]);
  });

  it("asked little or nothing, the battery is not stuck", () => {
    const house = live();
    house.run(12, 23);
    house.watch(23, 0, 0);
    house.watch(24, 60, 0);
    expect(house.memory().stuck).toBe(false);
  });

  it("the tail of a period is not worth a try", () => {
    const house = live();
    house.run(5.2, 23);
    expect(house.steps).toEqual([
      [5.2, false],
      [22, true],
    ]);
  });

  it("the clock set back from another year", () => {
    const house = live({ raw: { lastAt: iso(24 * 400), until: iso(24 * 400), tries: 1 } });
    house.run(12, 24 * 16);
    expect(house.memory().lastAt).toBe(T0 + 12 * HOUR);
    expect(house.steps.some(([, s]) => s)).toBe(true);
  });

  it.each([undefined, "", "{", "null", "12", '"x"', '{"lastAt":"soon","tries":"2"}'])(
    "a broken memory is an empty one: %s",
    (raw) => expect(parseFullCharge(raw)).toMatchObject({ lastAt: null, tries: 0, until: null }),
  );
});

describe("the longest cheap period", () => {
  const within = (from: number, to: number) => (at: number) =>
    hourOf(at) >= from && hourOf(at) < to;
  const at = (h: number) => T0 + h * HOUR;

  it("of two, the long one", () => {
    const cheap = (t: number) => within(1.5, 7.5)(t) || within(12.5, 14.5)(t);
    expect(longestCheapPeriod(at(13), cheap)).toBeNull();
    expect(longestCheapPeriod(at(3), cheap)).toEqual({ start: at(1.5), end: at(7.5) });
  });

  it("of two as long, the night's", () => {
    const cheap = (t: number) => within(2, 6)(t) || within(12, 16)(t);
    expect(longestCheapPeriod(at(13), cheap)).toBeNull();
    expect(longestCheapPeriod(at(2), cheap)).toEqual({ start: at(2), end: at(6) });
  });

  it("across midnight, and none when it is not cheap", () => {
    expect(longestCheapPeriod(at(26), night)).toEqual({ start: at(22), end: at(30) });
    expect(longestCheapPeriod(at(12), night)).toBeNull();
  });

  it("cheap all day long: until tomorrow at the latest", () => {
    expect(longestCheapPeriod(at(12), () => true)).toEqual({ start: at(-12), end: at(36) });
  });

  it("the night the clocks change", () => {
    const { TZ } = process.env;
    process.env.TZ = "Europe/Paris";
    const from = new Date(2026, 9, 24, 23).getTime();
    const { start, end } = longestCheapPeriod(from, night)!;
    expect((end - start) / HOUR).toBe(9);
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
});

it("the day it is due, on a day of 24 hours", () => {
  expect(fullChargeDueAt({ lastAt: null, missedAt: null }, 14)).toBeNull();
  expect(fullChargeDueAt({ lastAt: T0, missedAt: null }, null)).toBeNull();
  expect(fullChargeDueAt({ lastAt: T0, missedAt: T0 + DAY }, 14)).toBe(T0 + 15 * DAY);
});
