/**
 * Spec 270 (#1619): the sun passes from a small running load to a bigger one
 * placed above it. Simulated houses without a battery, driving the real arbiter.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDay,
  clouds,
  HomeEnergySim,
  type HomeEnergySimOptions,
  type SimLoadOptions,
} from "../test-helpers/home-energy-sim.js";
import type { EngineEvent } from "../shared/types.js";

vi.setConfig({ testTimeout: 30_000 });

const DAY = new Date(2026, 5, 18);
const BASE_W = 300;
const MIN = 1 / 60;

/** Sun beyond the base load, by steps: `[from hour, watts]`. */
const spare =
  (...steps: [fromH: number, watts: number][]) =>
  (h: number) =>
    BASE_W + (steps.filter(([fromH]) => h >= fromH).at(-1)?.[1] ?? 0);

const sim = (o: Omit<HomeEnergySimOptions, "advance">) =>
  new HomeEnergySim({ advance: (ms) => vi.advanceTimersByTime(ms), baseW: () => BASE_W, ...o });

const revoked = (house: HomeEnergySim, reason = "priority-preempted") =>
  house.journal
    .filter((d) => d.kind === "revoked" && d.reason === reason)
    .map((d) => d.equipmentId);
const starts = (house: HomeEnergySim, id: string) => house.runs(id).map((r) => r.fromH);
const from = (h: number) => (now: number) => now >= h;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a load that keeps drawing after its stop", () => {
  const HIGH: SimLoadOptions = { id: "high", watts: 1800 };
  /** The small load runs from 8:00; at 10:00 the sun covers the big one alone. */
  const SUN = spare([8, 900], [10, 2100]);

  // Without a reading nor a declared delay, the arbiter cannot know (spec 270).
  it.each([
    ["with its shutdown delay declared", 1500, false],
    ["with no shutdown delay declared", 0, false],
    ["without a power reading, its delay declared", 1500, true],
  ])(
    "20 minutes, %s: the big load starts, the small one does not loop",
    (_n, delayS, unmetered) => {
      const low = { id: "low", watts: 550, inertiaS: 1200, unmetered };
      const house = sim({
        solarW: SUN,
        loads: [HIGH, { ...low, profile: { releaseDelayS: delayS } }],
      });
      house.runUntil(14).stop();
      expect(revoked(house)).toEqual(["low"]);
      expect(house.runs("low")).toHaveLength(1);
      expect(house.runs("high")).toHaveLength(1);
      // Two minutes of hold, twenty of tail, then the average and its own hold.
      expect(starts(house, "high")[0]).toBeGreaterThan(10 + 20 * MIN);
      expect(starts(house, "high")[0]).toBeLessThan(10 + 30 * MIN);
    },
  );
});

describe("an average day", () => {
  it("gives the sun to the big load, without starting the water heater all day", () => {
    const sun = clearDay(2600);
    let sunWh = 0;
    const house = sim({
      solarW: sun,
      loads: [
        { id: "high", watts: 1800 },
        { id: "low", watts: 550, inertiaS: 1200, profile: { releaseDelayS: 1500 } },
      ],
    });
    house.runUntil(24, (h) => {
      sunWh += (Math.min(house.loadDrawW("high"), Math.max(0, sun(h) - BASE_W)) * 5) / 3600;
    });
    house.stop();
    expect(house.runs("high")).toHaveLength(1);
    expect(sunWh).toBeGreaterThan(7000);
    expect(house.runs("low").length).toBeLessThanOrEqual(3);
  });
});

describe("only what is needed is stopped", () => {
  const lows: SimLoadOptions[] = ["low1", "low2", "low3"].map((id) => ({ id, watts: 700 }));

  it.each([5, 60])("one of three equal loads, with a meter every %i s", (cadenceS) => {
    const house = sim({
      solarW: spare([8, 2350]),
      loads: [{ id: "high", watts: 700, wants: from(10) }, ...lows],
      meters: { grid: { cadenceS } },
    });
    house.runUntil(9.9);
    expect(lows.map((l) => house.loadDrawW(l.id))).toEqual([700, 700, 700]);
    house.runUntil(12).stop();
    expect(revoked(house)).toEqual(["low3"]);
    expect(starts(house, "high")).toHaveLength(1);
    expect(starts(house, "high")[0]).toBeLessThan(10 + 10 * MIN);
  });

  it("the big load alone, not the second one a few seconds later", () => {
    const house = sim({
      solarW: spare([8, 2450]),
      loads: [
        { id: "small", watts: 550, wants: from(10) },
        { id: "second", watts: 400 },
        { id: "big", watts: 1800 },
      ],
    });
    house.runUntil(12).stop();
    expect(revoked(house)).toEqual(["big"]);
    expect(house.runs("second")).toHaveLength(1);
    expect(house.runs("small")).toHaveLength(1);
  });

  it("the load that covers the need, not also the smaller one under it", () => {
    const house = sim({
      solarW: spare([8, 2350]),
      loads: [
        { id: "small", watts: 550, wants: from(10) },
        { id: "big", watts: 1800 },
        { id: "last", watts: 400 },
      ],
    });
    house.runUntil(12).stop();
    expect(revoked(house)).toEqual(["big"]);
    expect(house.runs("last")).toHaveLength(1);
  });
});

describe("a big load under a small one", () => {
  it("gives its place within minutes, and comes back when the sun covers both", () => {
    const house = sim({
      solarW: spare([8, 2000], [12, 2700]),
      loads: [
        { id: "small", watts: 550, wants: from(10) },
        { id: "big", watts: 1800 },
      ],
    });
    house.runUntil(14).stop();
    expect(starts(house, "small")).toHaveLength(1);
    expect(starts(house, "small")[0]).toBeLessThan(10 + 6 * MIN);
    expect(starts(house, "big")).toHaveLength(2);
    expect(starts(house, "big")[1]).toBeGreaterThan(12);
    expect(starts(house, "big")[1]).toBeLessThan(12 + 6 * MIN);
    expect(revoked(house)).toEqual(["big"]);
  });
});

describe("a short sunny spell", () => {
  const LOADS: SimLoadOptions[] = [
    { id: "high", watts: 1800 },
    { id: "low", watts: 550 },
  ];
  const gust = (h: number, atH: number) => (h >= atH && h < atH + 1 * MIN ? 1200 : 0);

  it("of 60 s stops nothing", () => {
    const sun = spare([8, 1500]);
    const house = sim({ solarW: (h) => sun(h) + gust(h, 10), loads: LOADS });
    house.runUntil(12).stop();
    expect(revoked(house)).toEqual([]);
    expect(house.runs("low")).toHaveLength(1);
  });

  it("every ten minutes: the small load still starts, and runs while the big one waits", () => {
    const sun = spare([8, 1500]);
    const house = sim({
      solarW: (h) => sun(h) + [...Array(18).keys()].reduce((s, i) => s + gust(h, 9 + i / 6), 0),
      loads: LOADS,
    });
    house.runUntil(12).stop();
    expect(starts(house, "low")).toHaveLength(1);
    expect(starts(house, "low")[0]).toBeLessThan(8 + 5 * MIN);
    expect(house.runs("low")[0].toH).toBeNull();
    expect(house.runs("high")).toEqual([]);
  });
});

describe("a priority load that never starts", () => {
  it("has nothing else stopped for it for 30 minutes, and gives the watts back", () => {
    let stoppedAt = Infinity;
    const house: HomeEnergySim = sim({
      // The sun falls as soon as a load has been stopped.
      solarW: (h) => BASE_W + (h >= 8 ? 2350 : 0) - (h >= stoppedAt ? 500 : 0),
      loads: [
        { id: "high", watts: 700, wants: from(10) },
        { id: "low1", watts: 700 },
        { id: "low2", watts: 700 },
        { id: "low3", watts: 700 },
        { id: "tiny", watts: 250, wants: from(10.05) },
      ],
    });
    house.runUntil(10 + 34 * MIN, (h) => {
      if (stoppedAt === Infinity && revoked(house).length > 0) stoppedAt = h;
    });
    house.stop();
    expect(house.runs("high")).toEqual([]);
    expect(revoked(house)).toEqual(["low3"]);
    // 450 W are left: the small load takes them, once the wait is over.
    expect(starts(house, "tiny")).toHaveLength(1);
    expect(starts(house, "tiny")[0]).toBeGreaterThan(stoppedAt + 10 * MIN);
    expect(starts(house, "tiny")[0]).toBeLessThan(stoppedAt + 15 * MIN);
  });

  it("once granted, but switched off at the breaker: the watts go to the next load", () => {
    const house = sim({
      solarW: spare([8, 1500]),
      loads: [
        { id: "high", watts: 1200, drawsW: 0, wants: from(10) },
        { id: "low", watts: 700 },
      ],
    });
    house.runUntil(12).stop();
    expect(revoked(house)).toEqual(["low"]);
    expect(starts(house, "low")).toHaveLength(2);
    expect(starts(house, "low")[1]).toBeLessThan(10 + 20 * MIN);
  });
});

/**
 * The small load is stopped at 10:02 and draws until 10:22. `other` could start
 * on what is left from 10:03, and must not while the watts are kept.
 */
describe("the end of a handover that did not start its load", () => {
  const AT = 10.2;
  const order = (id: string, value: boolean, source: object) => (house: HomeEnergySim) =>
    house.bus.emit({
      type: "equipment.order.executed",
      equipmentId: id,
      orderAlias: "state",
      value,
      source,
    } as EngineEvent);
  const enable = (house: HomeEnergySim, on: boolean) => {
    house.settings.set("energy.arbiter.enabled", String(on));
    house.bus.emit({ type: "settings.changed", keys: ["energy.arbiter.enabled"] });
  };

  const waiting = (highUntil = 24) => {
    const house = sim({
      solarW: spare([8, 1000]),
      loads: [
        { id: "high", watts: 700, wants: (h) => h >= 10 && h < highUntil },
        { id: "low", watts: 700, inertiaS: 1200, profile: { releaseDelayS: 1500 } },
        { id: "other", watts: 150, wants: from(10.05) },
      ],
    });
    house.runUntil(AT - 0.01);
    expect(revoked(house)).toEqual(["low"]);
    expect(house.runs("other")).toEqual([]);
    const row = house.arbiter.getPublicState().loads.find((l) => l.equipmentId === "other");
    expect(row).toMatchObject({ state: "pending", shortfallW: 0, reasonWaiting: "handover" });
    return house;
  };

  it.each<[string, (house: HomeEnergySim) => void]>([
    ["the waiting load is switched off by hand", order("high", false, { kind: "manual" })],
    ["the stopped load is resumed by hand", order("low", true, { kind: "manual" })],
    [
      "the stopped load's recipe runs it anyway",
      order("low", true, { kind: "recipe", instanceId: "recipe-low" }),
    ],
    [
      "the arbiter is switched off and on",
      (house) => {
        enable(house, false);
        enable(house, true);
      },
    ],
    ["the grid meter goes silent", () => vi.advanceTimersByTime(400_000)],
  ])("%s: the watts go back to use", (_name, act) => {
    const house = waiting();
    act(house);
    house.runUntil(AT + 6 * MIN).stop();
    expect(starts(house, "other")).toHaveLength(1);
    expect(revoked(house)).toEqual(["low"]);
  });

  it("the waiting load no longer asks: the watts go back to use", () => {
    const house = waiting(AT);
    house.runUntil(AT + 6 * MIN).stop();
    expect(starts(house, "other")).toHaveLength(1);
    expect(revoked(house)).toEqual(["low"]);
  });

  it("nothing happens to it: the watts are kept until it starts", () => {
    const house = waiting();
    house.runUntil(10.6).stop();
    expect(starts(house, "high")).toHaveLength(1);
    expect(starts(house, "other").filter((h) => h < starts(house, "high")[0])).toEqual([]);
  });
});

describe("a load of still higher priority", () => {
  const house = (top: SimLoadOptions) =>
    sim({
      solarW: spare([8, 1750]),
      loads: [
        { wants: from(10.1), ...top },
        { id: "high", watts: 700, wants: from(10) },
        { id: "low1", watts: 700 },
        { id: "low2", watts: 700, inertiaS: 1200, profile: { releaseDelayS: 1500 } },
      ],
    });

  it("takes the watts on their way, and has nothing more stopped", () => {
    const h = house({ id: "top", watts: 900 });
    h.runUntil(10.55).stop();
    expect(revoked(h)).toEqual(["low2"]);
    expect(starts(h, "top")).toHaveLength(1);
    expect(h.runs("high")).toEqual([]);
  });

  it("has one more stopped when they are not enough", () => {
    const h = house({ id: "top", watts: 1300 });
    h.runUntil(11).stop();
    expect(revoked(h)).toEqual(["low2", "low1"]);
    expect(starts(h, "top")).toHaveLength(1);
  });

  it("starts at once on what is left, without waiting for the handover", () => {
    const h = house({ id: "top", watts: 150 });
    h.runUntil(11).stop();
    expect(starts(h, "top")[0]).toBeLessThan(10.1 + 3 * MIN);
    expect(revoked(h)).toEqual(["low2"]);
  });
});

describe("a load that follows a budget", () => {
  it("is not stopped when all it draws would not be enough", () => {
    const h = sim({
      solarW: spare([8, 2400]),
      loads: [
        { id: "high", watts: 2500, wants: from(10) },
        {
          id: "car",
          type: "ev_charger",
          watts: 3680,
          modulation: { minW: 1380, maxW: 3680, stepW: 230 },
        },
      ],
    });
    h.runUntil(12).stop();
    expect(revoked(h)).toEqual([]);
    expect(h.runs("car")).toHaveLength(1);
  });
});

describe("a load that follows a budget, above the two others", () => {
  const CAR: SimLoadOptions = {
    id: "car",
    type: "ev_charger",
    watts: 3680,
    modulation: { minW: 1380, maxW: 3680, stepW: 230 },
  };
  const house = (solarW: (h: number) => number) =>
    sim({
      solarW,
      loads: [CAR, { id: "high", watts: 700, wants: from(10) }, { id: "low", watts: 800 }],
    });

  it("does not take the watts kept for the waiting one", () => {
    const h = house(spare([8, 2500]));
    h.runUntil(14).stop();
    expect(revoked(h)).toEqual(["low"]);
    expect(starts(h, "high")).toHaveLength(1);
    expect(starts(h, "high")[0]).toBeLessThan(10 + 8 * MIN);
  });

  it("takes them once the wait has failed, and nothing is stopped again", () => {
    let stoppedAt = Infinity;
    const h: HomeEnergySim = house((now) => spare([8, 2500])(now) - (now < stoppedAt ? 0 : 300));
    h.runUntil(10.1, (now) => {
      if (stoppedAt === Infinity && revoked(h).length > 0) stoppedAt = now;
    });
    const kept = h.loadDrawW("car");
    h.runUntil(14).stop();
    expect(h.loadDrawW("car")).toBeGreaterThan(kept + 400);
    expect(h.runs("high")).toEqual([]);
    expect(revoked(h)).toEqual(["low"]);
  });

  it("is still turned down, and released, when the sun goes during the wait", () => {
    let stoppedAt = Infinity;
    const h: HomeEnergySim = house(
      (now) => spare([8, 2500], [10.1, 1000])(now) - (now < stoppedAt ? 0 : 1000),
    );
    h.runUntil(10.1, (now) => {
      if (stoppedAt === Infinity && revoked(h).length > 0) stoppedAt = now;
    });
    expect(h.loadDrawW("car")).toBeLessThan(1400);
    h.runUntil(11).stop();
    expect(revoked(h, "surplus-deficit")).toEqual(["car"]);
  });
});

describe("loads below a home battery (spec 258)", () => {
  it("behave as before: the journal of the same day, recorded before spec 270", () => {
    const h = sim({
      solarW: clouds(clearDay(6000), 13, 14),
      loads: [
        { id: "first", watts: 2000, wants: from(11) },
        { id: "second", watts: 800, inertiaS: 1200, profile: { releaseDelayS: 1500 } },
        { id: "third", watts: 700 },
      ],
      priority: ["battery", "first", "second", "third"],
      battery: { capacityWh: 14_400, soc: 0.3 },
    });
    h.runUntil(24).stop();
    expect(h.journalLines()).toMatchInlineSnapshot(`
      [
        "00:00:00 waiting second 800 -",
        "00:00:00 waiting third 700 -",
        "10:11:15 granted third 700 -",
        "10:11:15 watts-divergence third 0 declared 700 W",
        "11:00:00 waiting first 2000 -",
        "11:02:40 granted second 800 -",
        "11:02:40 watts-divergence second 0 declared 800 W",
        "12:20:20 granted first 2000 -",
        "12:20:20 watts-divergence first 0 declared 2000 W",
        "13:10:35 revoked third 700 surplus-deficit",
        "13:10:35 waiting third 700 -",
        "13:10:35 revoked second 800 surplus-deficit",
        "13:10:35 waiting second 800 -",
        "13:10:35 revoked first 2000 surplus-deficit",
        "13:10:35 waiting first 2000 -",
        "14:02:20 granted second 800 -",
        "14:02:20 granted third 700 -",
        "14:02:20 watts-divergence second 0 declared 800 W",
        "14:02:20 watts-divergence third 0 declared 700 W",
        "14:15:00 granted first 2000 -",
        "14:15:00 watts-divergence first 0 declared 2000 W",
        "17:20:25 revoked third 700 surplus-deficit",
        "17:20:25 waiting third 700 -",
        "17:58:10 revoked second 800 surplus-deficit",
        "17:58:10 waiting second 800 -",
        "18:39:55 revoked first 2000 surplus-deficit",
        "18:39:55 waiting first 2000 -",
        "18:48:50 granted third 700 -",
        "18:48:50 watts-divergence third 0 declared 700 W",
        "18:49:00 granted second 800 -",
        "18:49:00 watts-divergence second 0 declared 800 W",
        "19:06:00 revoked third 700 surplus-deficit",
        "19:06:00 waiting third 700 -",
        "19:44:35 revoked second 800 surplus-deficit",
        "19:44:35 waiting second 800 -",
      ]
    `);
  });
});
