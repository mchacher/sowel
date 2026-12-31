import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../core/logger.js";
import {
  daysToKeep,
  keepDailyEnergyOnLocalDays,
  rebuildDailyEnergy,
} from "./energy-daily-rebuild.js";

interface P {
  time: number;
  equipmentId: string;
  alias: string;
  wh: number;
}

const HOUR = 3_600_000;
const machine = process.env.TZ;
// Now too: the points below are built when the file loads, whatever the machine's zone.
process.env.TZ = "Europe/Paris";
beforeEach(() => void (process.env.TZ = "Europe/Paris"));
afterEach(() => {
  if (machine === undefined) delete process.env.TZ;
  else process.env.TZ = machine;
});

const at = (iso: string) => Date.parse(iso);
/** One point an hour over `[from, to)`. */
function hours(from: number, to: number, wh = 100, alias = "energy", equipmentId = "main"): P[] {
  const points: P[] = [];
  for (let time = from; time < to; time += HOUR) points.push({ time, equipmentId, alias, wh });
  return points;
}
const day = (iso: string) => new Date(`${iso}T00:00:00`).getTime();
const point = (time: number, wh: number, alias = "energy"): P => ({
  time,
  equipmentId: "main",
  alias,
  wh,
});

/** InfluxDB reduced to what the rebuild asks of it, over two lists of points. */
function fakeStore(hourly: P[], daily: P[]) {
  const buckets = { hourly, daily };
  const writes: string[] = [];
  let failWrites = false;
  const localDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const row = (p: P) => ({
    _time: new Date(p.time).toISOString(),
    _value: p.wh,
    equipmentId: p.equipmentId,
    alias: p.alias,
  });
  const store = {
    query: vi.fn(async (flux: string) => {
      const source = flux.includes('from(bucket: "sowel-energy-hourly")')
        ? buckets.hourly
        : buckets.daily;
      const [, start, stop] = /range\(start: (\S+), stop: (\S+)\)/.exec(flux)!;
      const points = source.filter((p) => p.time >= at(start!) && p.time < at(stop!));
      if (flux.includes("|> to(")) {
        if (failWrites) throw new Error("influx away");
        writes.push(`${start} ${stop}`);
        const sums = new Map<string, P>();
        for (const p of points) {
          const time = localDay(p.time);
          const key = `${time}/${p.equipmentId}/${p.alias}`;
          sums.set(key, { ...p, time, wh: (sums.get(key)?.wh ?? 0) + p.wh });
        }
        buckets.daily.push(...sums.values());
        return [];
      }
      if (flux.includes("|> first()")) return points.slice(0, 1).map(row);
      if (flux.includes("fn: count")) {
        return [...new Set(points.map((p) => localDay(p.time)))].map((time) => row(point(time, 1)));
      }
      return points.map(row);
    }),
    deletePoints: vi.fn(async (bucket: string, start: Date, stop: Date) => {
      expect(bucket).toBe("sowel-energy-daily");
      buckets.daily = buckets.daily.filter(
        (p) => p.time < start.getTime() || p.time >= stop.getTime(),
      );
    }),
  };
  return {
    store,
    writes,
    daily: () => [...buckets.daily].sort((a, b) => a.time - b.time),
    failWrites: (fail: boolean) => void (failWrites = fail),
  };
}

const rebuild = (store: ReturnType<typeof fakeStore>["store"], now: string) =>
  rebuildDailyEnergy({
    store,
    bucket: "sowel",
    org: "sowel",
    tz: process.env.TZ!,
    logger: createLogger("silent").logger,
    now: new Date(now),
  });

/** What the old task wrote: one point per UTC day. */
function utcDays(hourly: P[]): P[] {
  const sums = new Map<string, P>();
  for (const p of hourly) {
    const time = Math.floor(p.time / (24 * HOUR)) * 24 * HOUR;
    const key = `${time}/${p.equipmentId}/${p.alias}`;
    sums.set(key, { ...p, time, wh: (sums.get(key)?.wh ?? 0) + p.wh });
  }
  return [...sums.values()];
}

describe("rebuildDailyEnergy (#1750)", () => {
  // 1 kWh in the first local hour of 11 December, nothing else but the base.
  const december = hours(day("2026-12-08"), day("2026-12-13"));
  december.find((p) => p.time === day("2026-12-11"))!.wh = 1100;

  it("moves the first hour of a night to its own day", async () => {
    const db = fakeStore(december, utcDays(december));
    const old = new Map(db.daily().map((p) => [new Date(p.time).toISOString(), p.wh]));
    expect(old.get("2026-12-10T00:00:00.000Z")).toBe(3400);

    const result = await rebuild(db.store, "2026-12-13T18:00:00+01:00");
    expect(result).toEqual({ rebuilt: ["2026-12"], kept: [], done: true });
    expect(db.daily().map((p) => [p.time, p.wh])).toEqual([
      [day("2026-12-08"), 2400],
      [day("2026-12-09"), 2400],
      [day("2026-12-10"), 2400],
      [day("2026-12-11"), 3400],
      [day("2026-12-12"), 2400],
    ]);
  });

  it("does nothing the second time, nor on days already right", async () => {
    const db = fakeStore(december, utcDays(december));
    await rebuild(db.store, "2026-12-13T18:00:00+01:00");
    db.store.deletePoints.mockClear();
    expect(await rebuild(db.store, "2026-12-13T19:00:00+01:00")).toEqual({
      rebuilt: [],
      kept: [],
      done: true,
    });
    expect(db.store.deletePoints).not.toHaveBeenCalled();
  });

  it("counts a day once when both cuts wrote it", async () => {
    const both = [...utcDays(december), { ...point(day("2026-12-10"), 2400) }];
    const db = fakeStore(december, both);
    await rebuild(db.store, "2026-12-13T18:00:00+01:00");
    expect(
      db.daily().filter((p) => p.time >= day("2026-12-10") && p.time < day("2026-12-11")),
    ).toHaveLength(1);
  });

  it("keeps the 25 hours of the day the clocks go back", async () => {
    const october = hours(day("2026-10-23"), day("2026-10-28"));
    const db = fakeStore(october, utcDays(october));
    await rebuild(db.store, "2026-10-28T12:00:00+01:00");
    expect(db.daily().find((p) => p.time === day("2026-10-25"))!.wh).toBe(2500);
    expect(db.daily().find((p) => p.time === day("2026-10-26"))!.wh).toBe(2400);
  });

  it("leaves an installation in UTC as it is", async () => {
    process.env.TZ = "UTC";
    const utc = hours(at("2026-12-08T00:00:00Z"), at("2026-12-13T00:00:00Z"));
    const db = fakeStore(utc, utcDays(utc));
    expect(await rebuild(db.store, "2026-12-13T18:00:00Z")).toEqual({
      rebuilt: [],
      kept: [],
      done: true,
    });
    expect(db.store.deletePoints).not.toHaveBeenCalled();
  });

  it("does not touch today, nor claim yesterday is missing just after midnight", async () => {
    const db = fakeStore(december, []);
    await rebuild(db.store, "2026-12-12T18:00:00+01:00");
    expect(db.daily().at(-1)!.time).toBe(day("2026-12-11"));
    db.writes.length = 0;
    expect((await rebuild(db.store, "2026-12-13T00:05:00+01:00")).rebuilt).toEqual([]);
    expect(db.writes).toEqual([]);
  });

  it("tries again by itself when InfluxDB fails between the delete and the write", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-13T18:00:00+01:00") });
    try {
      const db = fakeStore(december, utcDays(december));
      db.failWrites(true);
      keepDailyEnergyOnLocalDays({
        store: db.store,
        bucket: "sowel",
        org: "sowel",
        tz: "Europe/Paris",
        logger: createLogger("silent").logger,
      });
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      expect(db.daily()).toEqual([]);
      db.failWrites(false);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(db.daily()).toHaveLength(5);
      const asked = db.store.query.mock.calls.length;
      await vi.advanceTimersByTimeAsync(180 * 60_000);
      expect(db.store.query.mock.calls.length).toBe(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts with the latest month", async () => {
    const two = hours(day("2026-11-28"), day("2026-12-04"));
    const db = fakeStore(two, utcDays(two));
    const { rebuilt } = await rebuild(db.store, "2026-12-08T18:00:00+01:00");
    expect(rebuilt).toEqual(["2026-12", "2026-11"]);
  });

  it("never keeps the days the task writes: they would count twice", async () => {
    const holed = december.filter(
      (p) => p.time < day("2026-12-12") + 5 * HOUR || p.time >= day("2026-12-12") + 15 * HOUR,
    );
    const db = fakeStore(holed, utcDays(december));
    const { kept } = await rebuild(db.store, "2026-12-13T18:00:00+01:00");
    expect(kept).toEqual([]);
    expect(
      db
        .daily()
        .filter((p) => p.time >= day("2026-12-12"))
        .map((p) => p.time),
    ).toEqual([day("2026-12-12")]);
  });

  it("ends a rewrite that was interrupted at the next start, without throwing", async () => {
    const db = fakeStore(december, utcDays(december));
    db.failWrites(true);
    expect(await rebuild(db.store, "2026-12-13T18:00:00+01:00")).toEqual({
      rebuilt: [],
      kept: [],
      done: false,
    });
    expect(db.daily()).toEqual([]);
    db.failWrites(false);
    expect((await rebuild(db.store, "2026-12-13T18:10:00+01:00")).rebuilt).toEqual(["2026-12"]);
    expect(db.daily()).toHaveLength(5);
  });

  it("leaves the days before the hourly history alone", async () => {
    const before = point(at("2026-11-20T00:00:00Z"), 5000);
    const db = fakeStore(december, [before, ...utcDays(december)]);
    await rebuild(db.store, "2026-12-13T18:00:00+01:00");
    expect(db.daily()[0]).toEqual(before);
  });

  it("does not take the day the retention is eating for a whole one", async () => {
    const now = new Date("2026-12-13T18:00:00+01:00");
    const oldest = Math.ceil((now.getTime() - 730 * 24 * HOUR) / HOUR) * HOUR;
    const all = hours(oldest, oldest + 5 * 24 * HOUR);
    const db = fakeStore(all, utcDays(hours(oldest - 24 * HOUR, oldest + 5 * 24 * HOUR)));
    await rebuild(db.store, now.toISOString());
    const firstWritten = Math.min(...db.writes.map((w) => at(w.split(" ")[0]!)));
    expect(firstWritten).toBe(new Date(oldest).setHours(24, 0, 0, 0));
  });

  it("rewrites around a day with holes and keeps that day's points", async () => {
    const holed = december.filter(
      (p) => p.time < day("2026-12-10") + 5 * HOUR || p.time >= day("2026-12-10") + 15 * HOUR,
    );
    const db = fakeStore(holed, utcDays(december));
    expect(await rebuild(db.store, "2026-12-13T18:00:00+01:00")).toEqual({
      rebuilt: ["2026-12"],
      kept: ["2026-12-10"],
      done: true,
    });
    expect(db.daily().find((p) => p.time === at("2026-12-10T00:00:00Z"))!.wh).toBe(3400);
    db.writes.length = 0;
    // Still there at the next start: said again, nothing written.
    expect(await rebuild(db.store, "2026-12-13T19:00:00+01:00")).toEqual({
      rebuilt: [],
      kept: ["2026-12-10"],
      done: true,
    });
    expect(db.writes).toEqual([]);
  });
});

describe("daysToKeep", () => {
  const d = "2026-04-08";
  const whole = hours(day(d) - 24 * HOUR, day(d) + 48 * HOUR);
  const stamp = at(`${d}T00:00:00Z`);

  it("keeps nothing when a point matches the UTC day or the local day", () => {
    expect(daysToKeep(whole, [point(stamp, 2400), point(day(d), 2400)]).size).toBe(0);
  });

  it("replaces a point that is too high when all its hours are there", () => {
    expect(daysToKeep(whole, [point(stamp, 9000)]).size).toBe(0);
  });

  it("keeps a series the hourly history does not have", () => {
    expect([...daysToKeep(whole, [point(stamp, 500, "injection")])]).toEqual([day(d)]);
  });

  it("does not hold a day for a few Wh, unless the hours have nothing at all", () => {
    const holed = whole.filter((p) => p.time !== day(d) + 5 * HOUR);
    expect(daysToKeep(holed, [point(stamp, 2390)]).size).toBe(0);
    expect(daysToKeep(whole, [point(stamp, 40, "injection")]).size).toBe(1);
  });

  it("keeps a whole total the hourly split would replace by a part of it", () => {
    const part = hours(day(d), day(d) + 11 * HOUR, 100, "energy_hp");
    expect([...daysToKeep([...whole, ...part], [point(stamp, 2400)])]).toEqual([day(d)]);
    const full = hours(day(d), day(d) + 24 * HOUR, 100, "energy_hp");
    expect(daysToKeep([...whole, ...full], [point(stamp, 2400)]).size).toBe(0);
  });

  it("does not keep a split as short as the hourly one: nothing to lose", () => {
    const part = hours(day(d), day(d) + 11 * HOUR, 100, "energy_hp");
    const daily = [point(stamp, 2400), point(stamp, 900, "energy_hp")];
    expect(daysToKeep([...whole, ...part], daily).size).toBe(0);
  });

  it("does not ask a split of a home without a tariff", () => {
    expect(daysToKeep(whole, [point(stamp, 2400)]).size).toBe(0);
  });
});
