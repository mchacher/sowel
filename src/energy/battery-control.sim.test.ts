/**
 * Spec 273, slice B: a house whose battery is run by Sowel, with the delays
 * measured on a real one. The real arbiter, watch and writers run beside it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDay,
  HomeEnergySim,
  type HomeEnergySimOptions,
  type SimBatteryOptions,
  type SimLoadOptions,
} from "../test-helpers/home-energy-sim.js";
import type { TariffConfig } from "../shared/types.js";

vi.setConfig({ testTimeout: 30_000 });

const DAY = new Date(2026, 5, 18);
const BATTERY = {
  capacityWh: 1e6, // Never full nor empty, unless a test says so.
  soc: 0.5,
  maxChargeW: 2400,
  maxDischargeW: 900,
  commanded: true,
};
/** A full charge would start in the first night: only its own tests let it. */
const ON = {
  "energy.batteryControl.enabled": "true",
  "energy.batteryControl.fullChargeDays": "never",
};
const S = 1 / 3600;
const MIN = 1 / 60;

const sim = (o: Partial<HomeEnergySimOptions> = {}) =>
  new HomeEnergySim({
    advance: (ms) => vi.advanceTimersByTime(ms),
    stepS: 1,
    battery: BATTERY,
    settings: ON,
    ...o,
    meters: { battery: { cadenceS: 3, gain: 1 }, ...o.meters },
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(DAY);
});
const { TZ } = process.env;
afterEach(() => {
  vi.useRealTimers();
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

/** The simulated steps are synchronous: let each order's answer in. */
async function run(house: HomeEnergySim, untilH: number, each?: (h: number) => void) {
  while (house.hour < untilH - 1e-9) {
    house.runUntil(Math.min(untilH, house.hour + 0.9 * S), each);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }
}

/**
 * A day of a house, second by second: a fridge, a kettle, a washing machine, a
 * hob and an oven that beat, a dishwasher, a television, and a restless base.
 */
function dayOf(seed: number): Float64Array {
  let state = seed;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  const watts = new Float64Array(86_400);
  const add = (fromS: number, forS: number, w: number, onS = 1, offS = 0) => {
    for (let t = fromS; t < Math.min(watts.length, fromS + forS); t++) {
      if ((t - fromS) % (onS + offS) < onS) watts[t] += w;
    }
  };
  let base = 250;
  for (let t = 0; t < watts.length; t++) {
    base += 3 * (random() - 0.5) - (base - 250) * 0.002;
    watts[t] = base + 20 * (random() - 0.5);
  }
  for (let t = Math.floor(random() * 1800); t < watts.length; t += 2700) add(t, 900, 90);
  const H = 3600;
  add(7 * H + Math.floor(random() * 1200), 180, 2000);
  add(8 * H, 180, 2000);
  add(10 * H, 900, 2000);
  add(10 * H + 900, 3000, 250, 40, 20);
  add(12 * H, 1500, 1700, 8, 12);
  add(12 * H + 1500, 120, 2000);
  add(19 * H, 2700, 2200, 30, 40);
  add(19 * H + 900, 1500, 1700, 8, 12);
  add(20 * H + 1800, 1200, 1900);
  add(20 * H, 3 * H, 140);
  return watts;
}

describe("AC2: it follows the house", () => {
  it.each([1, 5, 10])("a meter every %s s", async (cadenceS) => {
    const day = dayOf(cadenceS);
    const need = (h: number) => day[Math.min(86_399, Math.floor(h * 3600 + 1e-6))];
    const house = sim({ baseW: need, meters: { grid: { cadenceS } } });
    let could = 0;
    let gave = 0;
    let lost = 0;
    await run(house, 24, (h) => {
      const w = need(h - S);
      const given = -house.batteryW;
      could += Math.min(w, 900);
      gave += given;
      lost += Math.max(0, given - w);
    });
    house.stop();
    expect((gave - lost) / could).toBeGreaterThan(0.85);
    expect(lost / gave).toBeLessThan(0.02);
  });
});

/** Hours at which the predicate holds, sampled every second. */
const constant = (w: number) => () => w;
const between = (fromH: number, toH: number, w: number, otherwise: number) => (h: number) =>
  h >= fromH && h < toH ? w : otherwise;

describe("the option", () => {
  it("AC1: off, nothing is sent and the arbiter decides as without it", async () => {
    const loads: SimLoadOptions[] = [{ id: "pump", type: "pool_pump", watts: 1500 }];
    const day = { loads, solarW: clearDay(5000), stepS: 5 };
    const journal = async (battery: Partial<typeof BATTERY>, settings: Record<string, string>) => {
      vi.setSystemTime(DAY);
      const house = sim({ ...day, settings, battery: { ...BATTERY, ...battery } });
      await run(house, 24);
      house.stop();
      return { lines: house.journalLines(), sent: house.setpoints };
    };
    const off = await journal({}, {});
    expect(off.sent).toEqual([]);
    expect(off.lines.length).toBeGreaterThan(1);
    // A battery that takes no order, with the option left on.
    const deaf = await journal({ commanded: false }, ON);
    const today = await journal({ commanded: false }, {});
    expect(deaf.sent).toEqual([]);
    expect(deaf.lines).toEqual(today.lines);
  });

  it("turned off, it puts the battery at rest once, then says nothing", async () => {
    const house = sim({ baseW: constant(600) });
    await run(house, 5 * MIN);
    expect(house.batteryW).toBeCloseTo(-585, 0);
    house.set("energy.batteryControl.enabled", "false");
    const sent = house.setpoints.length;
    await run(house, 10 * MIN);
    expect(house.setpoints.slice(sent).map((s) => s.watts)).toEqual([0]);
    expect(house.batteryW).toBe(0);
    expect(house.control.getState()).toMatchObject({ enabled: false, reason: null });
    house.stop();
  });

  it("an unchanged setpoint is asked again every 20 s", async () => {
    const house = sim({ baseW: constant(600) });
    await run(house, 10 * MIN);
    house.stop();
    const steady = house.setpoints.filter((s) => s.h > 2 * MIN);
    expect(new Set(steady.map((s) => s.watts))).toEqual(new Set([-585]));
    const gaps = steady.slice(1).map((s, i) => (s.h - steady[i].h) * 3600);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(19);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(23);
  });

  it("says what the house lacks", async () => {
    const missing = async (change: (house: HomeEnergySim) => void) => {
      const house = sim();
      change(house);
      house.set("any", "");
      await run(house, house.hour + MIN);
      house.stop();
      expect(house.control.getState().reason).toBeNull();
      return house.control.getState().missing;
    };
    const battery = (house: HomeEnergySim) => house.equipmentManager.getById(BATTERY_ID)!;
    const drop = (house: HomeEnergySim, category: string) => {
      const all = house.equipmentManager.getDataBindingsWithValues(BATTERY_ID);
      all.splice(
        all.findIndex((b) => b.category === category),
        1,
      );
    };
    expect(await missing((h) => h.removeBattery())).toBe("battery");
    expect(await missing((h) => drop(h, "battery_level"))).toBe("level");
    expect(await missing((h) => h.set("energy.arbiter.meterEquipmentId", "gone"))).toBe("meter");
    // The owner had to turn the power's sign: the setpoint's cannot be trusted.
    expect(await missing((h) => void (battery(h).invertDirection = true))).toBe("reversed");
  });
});

describe("the power asked", () => {
  it.each([1, 5, 10])("AC3: a 2 kW load stops, read every %s s", async (cadenceS) => {
    const stopH = 5 * MIN;
    const house = sim({
      baseW: between(0, stopH, 2300, 300),
      meters: { grid: { cadenceS } },
    });
    await run(house, stopH);
    expect(house.batteryW).toBe(-900);
    await run(house, stopH + (cadenceS + 5) * S);
    expect(-house.batteryW).toBeLessThanOrEqual(300);
    house.stop();
  });

  it("a load that stops while the battery is still on its way", async () => {
    // From rest it needs 6 s to start: the kettle is gone before it follows.
    const house = sim({ baseW: between(5 * MIN, 5 * MIN + 26 * S, 2000, 0) });
    let given = 0;
    await run(house, 10 * MIN, (h) => {
      if (h > 5 * MIN + 26 * S) given += -house.batteryW * S;
    });
    house.stop();
    expect(given).toBeLessThan(2.5);
    expect(house.batteryW).toBe(0);
  });

  it("a load that stops under a battery whose own meter reads low", async () => {
    // Its power never matches what was asked: it counts as followed after 12 s only.
    const from = 5 * MIN;
    const stopH = from + 27 * S;
    const house = sim({
      baseW: (h) => (h < from ? 200 : h < stopH ? 1500 : 200),
      meters: { battery: { cadenceS: 3, gain: 0.85 }, grid: { cadenceS: 1 } },
    });
    await run(house, stopH);
    expect(house.batteryW).toBeLessThan(-700);
    await run(house, stopH + 5 * S);
    expect(house.batteryW).toBeGreaterThan(-400);
    house.stop();
  });

  it.each([
    ["steady", () => 200],
    ["restless", (h: number) => 80 + ((Math.round(h * 3600) * 37) % 81)],
  ])("a %s load on its backup socket gives nothing away", async (_name, backupW) => {
    const house = sim({ battery: { ...BATTERY, backupW } as never, baseW: constant(500) });
    await run(house, 10 * MIN);
    expect(house.batteryW).toBeCloseTo(-485, 0);
    house.stop();
  });

  it.each([0.95, 1.05])("its own meter reads %s of the truth", async (gain) => {
    const meters = { battery: { cadenceS: 3, gain } };
    const house = sim({ baseW: constant(700), meters });
    await run(house, 10 * MIN);
    expect(house.batteryW).toBeCloseTo(-685, 0);
    house.stop();
  });

  it("each watt is counted once, whenever the grid meter speaks", async () => {
    for (const [cadenceS, offsetS] of [
      [1, 0],
      [2, 0],
      [2, 1],
      [3, 1],
      [5, 2],
      [10, 0],
      [10, 5],
    ]) {
      vi.setSystemTime(DAY);
      const house = sim({
        baseW: (h) => (h < 5 * MIN ? 800 : 400),
        meters: { grid: { cadenceS, offsetS } },
      });
      await run(house, 7 * MIN);
      house.stop();
      const after = house.setpoints.filter((s) => s.h > 5 * MIN).map((s) => s.watts);
      expect(Math.max(...after), `${cadenceS} s, offset ${offsetS}`).toBe(-385);
    }
  });

  it("a full battery is not asked more and more", async () => {
    const house = sim({
      battery: { ...BATTERY, soc: 1 },
      baseW: constant(300),
      solarW: constant(1500),
    });
    await run(house, 10 * MIN);
    house.stop();
    expect(Math.max(...house.setpoints.map((s) => s.watts))).toBe(1215);
  });

  it("two orders are at least 2 s apart", async () => {
    let state = 7;
    const house = sim({
      baseW: () => (state = (state * 48_271) % 2_147_483_647) % 900,
      meters: { grid: { cadenceS: 1 }, battery: { cadenceS: 1, gain: 1 } },
    });
    await run(house, 10 * MIN);
    house.stop();
    const gaps = house.setpoints.slice(1).map((s, i) => (s.h - house.setpoints[i].h) * 3600);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2 - 1e-6);
  });

  it("the sun charges it with what is left", async () => {
    const house = sim({ baseW: constant(300), solarW: constant(1500) });
    await run(house, 5 * MIN);
    expect(house.batteryW).toBeCloseTo(1215, 0);
    house.stop();
  });

  it.each([1, 5, 10])("AC14: clouds, and a load that beats, read every %s s", async (cadenceS) => {
    // From a real afternoon: the sun swings each minute, 1,400 W come and go.
    const sunAt = (h: number) => [2400, 900, 3300, 1500, 2700][Math.floor(h * 60) % 5];
    const useAt = (h: number) => (Math.round(h * 3600) % 250 < 25 ? 1800 : 400);
    const house = sim({ baseW: useAt, solarW: sunAt, meters: { grid: { cadenceS } } });
    let left = 0;
    let stored = 0;
    let bought = 0;
    await run(house, 1, (h) => {
      const sunW = Math.min(2400, Math.max(0, sunAt(h - S) - useAt(h - S)));
      left += sunW;
      stored += Math.min(sunW, house.batteryW);
      bought += Math.max(0, house.batteryW - sunW);
    });
    house.stop();
    expect(house.batteryW).toBeGreaterThanOrEqual(0);
    expect(stored / left).toBeGreaterThan(0.83);
    expect(bought / stored).toBeLessThan(0.15);
  });

  it.each([
    ["sun", 1500, 0, 1215],
    ["use", 0, 200, -485],
  ])("a steady %s: a late meter never makes the power swing", async (_name, sunW, useW, power) => {
    // Every pace of the two meters, up to 15 s late, and a battery's meter that lies a little.
    const swings: string[] = [];
    for (const batteryS of [1, 3, 5, 10]) {
      for (const cadenceS of [1, 2, 5, 10]) {
        for (const lateS of [0, 4, 8, 15]) {
          vi.setSystemTime(DAY);
          const house = sim({
            baseW: (h) => 300 + (h < 4 * MIN ? 0 : useW),
            solarW: (h) => (h < 4 * MIN ? sunW * 0.6 : sunW),
            meters: { grid: { cadenceS, lateS }, battery: { cadenceS: batteryS, gain: 1.03 } },
          });
          await run(house, 14 * MIN);
          house.stop();
          const asked = new Set(house.setpoints.filter((s) => s.h > 9 * MIN).map((s) => s.watts));
          const off = [...asked].filter((w) => Math.abs(w - power) > 60);
          if (asked.size > 1 || off.length > 0) {
            swings.push(`${batteryS}/${cadenceS}/${lateS}: ${[...asked].join(" ")}`);
          }
        }
      }
    }
    expect(swings).toEqual([]);
  });

  it("a hob that beats never starts a charge", async () => {
    // 8 s on, 12 s off: the battery would be asked to start each time, for nothing.
    const house = sim({
      baseW: (h) => (Math.round(h * 3600) % 20 < 8 ? 2100 : 400),
      solarW: constant(900),
      settings: { ...ON, "energy.batteryControl.minLevel": "90" },
    });
    await run(house, 0.5);
    house.stop();
    expect(house.setpoints.filter((s) => s.h > MIN && s.watts > 0)).toEqual([]);
  });

  it("AC4: neither maximum is ever passed, even when it changes", async () => {
    const house = sim({
      baseW: between(0, 20 * MIN, 5000, 0),
      solarW: between(20 * MIN, 40 * MIN, 5000, 0),
      settings: { ...ON, "energy.batteryControl.maxDischargeW": "700" },
    });
    const asked = async (untilMin: number) => {
      const from = house.setpoints.length;
      await run(house, untilMin * MIN);
      return house.setpoints.slice(from).map((s) => s.watts);
    };
    const settled = async (untilMin: number) => (await asked(untilMin)).at(-1);
    expect(Math.min(...(await asked(5)))).toBe(-700);
    house.limitBattery({ maxDischargeW: 690 }); // Less than the dead band.
    expect(await settled(6)).toBe(-690);
    house.set("energy.batteryControl.maxDischargeW", "400");
    expect(await settled(7)).toBe(-400);
    house.set("energy.batteryControl.maxDischargeW", "3000");
    expect(Math.min(...(await asked(10)))).toBe(-690);
    expect(Math.max(...(await asked(30)))).toBe(2400);
    house.set("energy.batteryControl.maxChargeW", "1000");
    expect(await settled(31)).toBe(1000);
    house.stop();
  });
});

const BATTERY_ID = "battery";
const tariff: TariffConfig = {
  schedules: [
    {
      days: [0, 1, 2, 3, 4, 5, 6],
      slots: [
        { start: "06:00", end: "22:00", tariff: "hp" },
        { start: "22:00", end: "06:00", tariff: "hc" },
      ],
    },
  ],
  prices: { hp: 0.2, hc: 0.15 },
};

describe("when it does not discharge", () => {
  it.each([
    ["an ordinary day", 5, 18],
    ["the spring clock change", 2, 29],
    ["the autumn clock change", 9, 25],
  ])("AC5: kept for peak hours, %s", async (_name, month, date) => {
    process.env.TZ = "Europe/Paris";
    const day = new Date(2026, month, date);
    vi.setSystemTime(day);
    const house = sim({
      tariff,
      baseW: constant(500),
      // The sun charges it off-peak too.
      solarW: between(1, 2, 2000, 0),
      stepS: 2,
      settings: { ...ON, "energy.batteryControl.discharge": "peak" },
    });
    const wrong: string[] = [];
    let charged = 0;
    let gave = 0;
    let peakS = 0;
    await run(house, 25, (h) => {
      const at = new Date(day.getTime() + h * 3_600_000);
      const minute = at.getHours() * 60 + at.getMinutes();
      const peak = minute >= 360 && minute < 1320;
      const w = house.batteryW;
      // Two minutes around each change: the battery has to follow.
      const change = Math.min(...[360, 1320].map((m) => Math.abs(minute - m))) <= 1;
      if (w > 0 && !peak) charged += w;
      if (peak) peakS += 2;
      if (w < 0) gave += (-w * 2) / 3600;
      if (!change && h > 0.1 && peak !== w < 0) wrong.push(`${at.toISOString()} ${w}`);
    });
    house.stop();
    expect(wrong).toEqual([]);
    expect(charged).toBeGreaterThan(0);
    expect(peakS / 3600).toBeCloseTo(16, 1);
    expect(gave).toBeGreaterThan(485 * 15.9);
    expect(house.control.getState().reason).toBe("peak-only");
  });

  it("without peak hours in the tariff, it discharges at all hours", async () => {
    const house = sim({
      baseW: constant(500),
      settings: { ...ON, "energy.batteryControl.discharge": "peak" },
    });
    await run(house, 5 * MIN);
    expect(house.batteryW).toBeCloseTo(-485, 0);
    house.stop();
  });

  it("AC6: the minimum level stops it once, and it starts again 3 points above", async () => {
    const reasons: string[] = [];
    const house = sim({
      battery: { ...BATTERY, capacityWh: 2400, soc: 0.34, reserve: 0.05 } as never,
      baseW: constant(600),
      solarW: between(2, 2.5, 1100, 0),
      settings: { ...ON, "energy.batteryControl.minLevel": "30" },
    });
    await run(house, 3, () => {
      const { reason } = house.control.getState();
      if (reason && reason !== reasons.at(-1)) reasons.push(reason);
    });
    house.stop();
    expect(reasons.filter((r) => !r.endsWith("silent"))).toEqual([
      "following",
      "min-level",
      "following",
      "min-level",
    ]);
    expect(house.levelPct).toBeGreaterThan(29);
  });
});

describe("AC7: when something is wrong", () => {
  const alarms = (house: HomeEnergySim) => {
    const seen: string[] = [];
    house.bus.on((e) => {
      if (e.type === "system.alarm.raised" || e.type === "system.alarm.resolved") {
        seen.push(`${e.type.slice(13)} ${Math.round(house.hour * 60)}`);
      }
    });
    return seen;
  };
  const FROM = 5 * MIN;
  const TO = 20 * MIN;
  const window = [{ fromH: FROM, toH: TO }];

  const cases: [string, Partial<HomeEnergySimOptions>, (h: HomeEnergySim, on: boolean) => void][] =
    [
      ["meter-silent", { meters: { grid: { silent: window } } }, () => {}],
      ["battery-silent", { battery: { ...BATTERY, silent: window } as never }, () => {}],
      [
        "contradicted",
        {},
        (h, on) => h.equipmentManager.setHomeBatteryVerdict(BATTERY_ID, { contradicted: on }),
      ],
    ];
  it.each(cases)("%s: at rest, says why, comes back by itself", async (reason, options, fault) => {
    const house = sim({ baseW: constant(600), ...options });
    const seen = alarms(house);
    await run(house, FROM);
    expect(house.control.getState().reason).toBe("following");
    fault(house, true);
    await run(house, FROM + 1.3 * MIN);
    expect(house.control.getState()).toMatchObject({ reason, setpointW: null });
    expect(house.batteryW).toBe(0);
    const sent = house.setpoints.length;
    await run(house, TO - 1 * S);
    // One rest was enough: the plugin's lease does the rest.
    expect(house.setpoints.length).toBe(sent);
    fault(house, false);
    await run(house, TO + 2 * MIN);
    expect(house.batteryW).toBeCloseTo(-585, 0);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(/^raised 1[56]$/);
    expect(seen[1]).toMatch(/^resolved 21$/);
    house.stop();
  });

  it("refused: tried again less and less often, and followed as soon as it is taken", async () => {
    const house = sim({ baseW: constant(600) });
    const seen = alarms(house);
    await run(house, FROM);
    let tries = 0;
    house.answer = () => {
      tries += 1;
      throw new Error("no answer");
    };
    await run(house, FROM + 2 * MIN);
    expect(house.control.getState().reason).toBe("refused");
    expect(house.batteryW).toBe(0); // The plugin's lease.
    expect(tries).toBeLessThanOrEqual(9);
    await run(house, TO);
    house.answer = () => {};
    await run(house, TO + 2 * MIN);
    expect(house.control.getState().reason).toBe("following");
    expect(house.batteryW).toBeCloseTo(-585, 0);
    expect(seen).toHaveLength(2);
    house.stop();
  });

  it("no answer at all: shown once, and an old answer counts for nothing", async () => {
    const house = sim({ baseW: between(0, FROM, 600, 100) });
    await run(house, FROM);
    const late: (() => void)[] = [];
    const reasons: unknown[] = [];
    let refusedAt = 0;
    house.answer = () => new Promise<void>((done) => late.push(done));
    await run(house, TO, () => {
      const { reason } = house.control.getState();
      if (reason === "refused") refusedAt ||= house.hour;
      if (reason !== reasons.at(-1)) reasons.push(reason);
    });
    expect(reasons).toEqual(["following", "refused"]);
    expect(refusedAt - FROM).toBeLessThan(30 * S);
    expect(late.length).toBeGreaterThan(10);
    expect(late.length).toBeLessThan(18);
    late[0]();
    await run(house, TO + 3 * S);
    expect(house.control.getState().reason).toBe("refused");
    house.answer = () => {};
    late.at(-1)!();
    await run(house, TO + 2 * MIN);
    expect(house.control.getState().reason).toBe("following");
    expect(house.batteryW).toBeCloseTo(-85, 0);
    house.stop();
  });

  it("two refusals in ten minutes are not another controller", async () => {
    let houseW = 600;
    const house = sim({ baseW: () => houseW });
    const reasons = new Set<unknown>();
    const each = () => reasons.add(house.control.getState().reason);
    await run(house, FROM);
    for (const [from, watts, forS] of [
      [5, 200, 90],
      [9, 700, 30],
    ]) {
      house.answer = () => {
        throw new Error("no answer");
      };
      houseW = watts;
      await run(house, from * MIN + forS * S, each);
      house.answer = () => {};
      await run(house, (from + 4) * MIN, each);
    }
    expect([...reasons]).toEqual(["following", "refused"]);
    expect(house.batteryW).toBeCloseTo(-685, 0);
    house.stop();
  });

  it("another controller that writes every three minutes: one alarm", async () => {
    const house = sim({ baseW: constant(600) });
    const seen = alarms(house);
    await run(house, FROM);
    let next = house.hour;
    await run(house, 65 * MIN, () => {
      if (house.hour < next) return;
      next = house.hour + 3 * MIN;
      house.otherW = 400;
      house.otherLeaves();
    });
    expect(seen).toHaveLength(1);
    house.stop();
  });

  it("two takeovers more than ten minutes apart are two accidents", async () => {
    const house = sim({ baseW: constant(600) });
    const reasons = new Set<unknown>();
    await run(house, MIN);
    for (const at of [5, 17]) {
      await run(house, at * MIN, () => reasons.add(house.control.getState().reason));
      house.otherW = 400;
      house.otherLeaves();
    }
    await run(house, 20 * MIN, () => reasons.add(house.control.getState().reason));
    expect([...reasons]).toEqual(["following"]);
    expect(house.batteryW).toBeCloseTo(-585, 0);
    house.stop();
  });

  it("the level alone goes silent: the minimum level is still kept", async () => {
    const house = sim({
      battery: {
        ...BATTERY,
        capacityWh: 2400,
        soc: 0.14,
        reserve: 0,
        silent: [{ fromH: 2 * MIN, toH: 1 }],
        silentPart: "level",
      } as never,
      baseW: constant(900),
      solarW: (h) => (h > 0.5 && h < 0.6 ? 2000 : 0),
    });
    await run(house, 0.5);
    expect(house.control.getState().reason).toBe("level-silent");
    expect(house.batteryW).toBe(0);
    expect(house.levelPct).toBeGreaterThan(7);
    // The sun may still charge it.
    await run(house, 0.58);
    expect(house.batteryW).toBeCloseTo(1115, 0);
    house.stop();
  });

  it.each([
    [59, "following", 0],
    [65, "meter-silent", 1],
    [120, "meter-silent", 1],
  ])(
    "a grid meter every %s s: %s, without stopping again and again",
    async (cadenceS, reason, raised) => {
      const house = sim({ baseW: constant(600), meters: { grid: { cadenceS } } });
      const seen = alarms(house);
      let stops = 0;
      let before = 0;
      await run(house, 1, () => {
        if (before < 0 && house.batteryW === 0) stops += 1;
        before = house.batteryW;
      });
      expect(house.control.getState().reason).toBe(reason);
      expect(stops).toBeLessThanOrEqual(raised);
      expect(seen).toHaveLength(raised);
      house.stop();
    },
  );

  it.each([
    [3600, 600, 300],
    [45, 800, 100],
    [3600, 300, 700],
  ])("the clock is set back by %s s", async (backS, before, after) => {
    let houseW = before;
    const house = sim({ baseW: () => houseW });
    await run(house, FROM);
    vi.setSystemTime(Date.now() - backS * 1000);
    houseW = after;
    await run(house, FROM + 20 * S);
    expect(house.batteryW).toBeGreaterThan(-after);
    await run(house, FROM + 2 * MIN);
    expect(house.control.getState().reason).toBe("following");
    expect(house.batteryW).toBeCloseTo(-after + 15, 0);
    house.stop();
  });

  it("the battery is replaced by another", async () => {
    const house = sim({ baseW: constant(600) });
    await run(house, FROM);
    house.removeBattery();
    house.addBattery({ ...BATTERY, id: "battery2" });
    const from = house.setpoints.length;
    await run(house, FROM + 2 * MIN);
    expect(house.control.getState().reason).toBe("following");
    expect(house.batteryW).toBeCloseTo(-585, 0);
    // From nothing: the first one's power is not the second one's.
    expect(house.setpoints[from].watts).toBe(0);
    house.stop();
  });

  it("one lost order is not a state to show", async () => {
    const house = sim({ baseW: between(0, FROM, 600, 300) });
    const reasons = new Set<unknown>();
    await run(house, FROM);
    house.answer = () => {
      house.answer = () => {};
      throw new Error("lost");
    };
    await run(house, FROM + MIN, () => reasons.add(house.control.getState().reason));
    expect([...reasons]).toEqual(["following"]);
    expect(house.batteryW).toBeCloseTo(-285, 0);
    house.stop();
  });

  it("something else commands it: taken back once, then left for 5 minutes at a time", async () => {
    const house = sim({ baseW: constant(600) });
    const seen = alarms(house);
    await run(house, FROM);
    house.otherW = 400;
    let left = 0;
    await run(house, 40 * MIN, () => {
      if (house.control.getState().reason === "other-controller") left += S;
    });
    expect(left).toBeGreaterThan(0.8 * 34 * MIN);
    expect(house.setpoints.filter((s) => s.h > FROM && s.watts !== 0).length).toBeLessThan(30);
    house.otherW = null;
    await run(house, 47 * MIN);
    expect(house.control.getState().reason).toBe("following");
    expect(house.batteryW).toBeCloseTo(-585, 0);
    await run(house, 52 * MIN);
    expect(seen).toHaveLength(2);
    house.stop();
  });

  it("the other controller goes and leaves its power behind: Sowel takes the battery back", async () => {
    const house = sim({ baseW: constant(600) });
    await run(house, FROM);
    house.otherW = 400;
    await run(house, FROM + 3 * MIN);
    expect(house.control.getState().reason).toBe("other-controller");
    house.otherLeaves();
    await run(house, FROM + 9 * MIN);
    expect(house.control.getState().reason).toBe("following");
    expect(house.batteryW).toBeCloseTo(-585, 0);
    house.stop();
  });

  it("back from a fault, it waits for a new balance: the house may have changed", async () => {
    const house = sim({
      baseW: between(0, FROM + 2 * MIN, 800, 0),
      meters: { grid: { cadenceS: 10 } },
    });
    await run(house, FROM);
    house.equipmentManager.setHomeBatteryVerdict(BATTERY_ID, { contradicted: true });
    await run(house, FROM + 3 * MIN + 5 * S);
    house.equipmentManager.setHomeBatteryVerdict(BATTERY_ID, {});
    const sent = house.setpoints.length;
    await run(house, FROM + 5 * MIN);
    expect(house.setpoints.slice(sent).filter((s) => s.watts !== 0)).toEqual([]);
    house.stop();
  });

  it("taken over once only, it is taken back and nothing is said", async () => {
    const house = sim({ baseW: constant(600) });
    const reasons = new Set<unknown>();
    await run(house, FROM);
    house.otherW = 400;
    await run(house, FROM + 10 * S);
    house.otherW = null;
    await run(house, FROM + 3 * MIN, () => reasons.add(house.control.getState().reason));
    expect([...reasons]).toEqual(["following"]);
    expect(house.batteryW).toBeCloseTo(-585, 0);
    house.stop();
  });

  it("the battery is deleted while it runs", async () => {
    const house = sim({ baseW: constant(600) });
    await run(house, FROM);
    const sent = house.setpoints.length;
    house.removeBattery();
    await run(house, FROM + 5 * MIN);
    expect(house.setpoints.length).toBe(sent);
    expect(house.control.getState()).toMatchObject({ available: false, missing: "battery" });
    house.stop();
  });
});

describe("AC8: the surplus arbiter", () => {
  const PUMP: SimLoadOptions = { id: "pump", type: "pool_pump", watts: 1500 };
  const run24 = async (priority: string[]) => {
    const sun = clearDay(6000);
    const house = sim({ solarW: sun, loads: [PUMP], priority, stepS: 5, battery: BATTERY });
    let exportAtStart: number | null = null;
    let onBattery = 0;
    await run(house, 24, (h) => {
      const running = house.loadDrawW("pump") > 0;
      if (running && exportAtStart === null) exportAtStart = sun(h) - 300 - 1500 - house.batteryW;
      if (running) onBattery += (Math.max(0, -house.batteryW) * 5) / 3600;
    });
    house.stop();
    return { runs: house.runs("pump"), exportAtStart, onBattery };
  };

  it("a load above the battery takes the sun that charges it, once", async () => {
    const { runs, onBattery } = await run24(["pump", "battery"]);
    expect(runs).toHaveLength(1);
    expect(runs[0].fromH).toBeLessThan(10);
    expect(onBattery).toBeLessThan(400);
  });

  it("a load below waits for what the battery cannot take", async () => {
    const { runs, onBattery } = await run24(["battery", "pump"]);
    expect(runs).toHaveLength(1);
    // 300 W of house, 2 400 W of battery and the pump's own 1 500 W.
    expect(clearDay(6000)(runs[0].fromH)).toBeGreaterThan(4100);
    expect(onBattery).toBeLessThan(400);
  });
});

describe("the settings and what is shown", () => {
  const KEY = "energy.batteryControl.";

  it("turned on, it starts at once and keeps today's ceilings as the owner's", async () => {
    const settings = { ...ON, [KEY + "enabled"]: "false" };
    const house = sim({ baseW: constant(600), settings, tariff });
    const changes: unknown[] = [];
    house.bus.on((e) => {
      if (e.type === "energy.battery_control.changed") changes.push(e.reason);
    });
    await run(house, MIN);
    expect(house.control.view()).toMatchObject({
      enabled: false,
      available: true,
      batteryId: BATTERY_ID,
      settings: { maxDischargeW: null, maxChargeW: null, minLevel: 10, discharge: "always" },
      accepts: { dischargeW: 900, chargeW: 2400 },
      offPeakHours: true,
    });
    house.set(KEY + "enabled", "true");
    expect(house.control.view()).toMatchObject({
      enabled: true,
      reason: "following",
      settings: { maxDischargeW: 900, maxChargeW: 2400 },
    });
    // Raised in the maker's app: the owner's still hold.
    house.limitBattery({ maxDischargeW: 2400 });
    await run(house, 3 * MIN);
    expect(house.control.view()).toMatchObject({
      accepts: { dischargeW: 2400 },
      limits: { minW: -900 },
    });
    house.set(KEY + "enabled", "false");
    expect(house.control.view()).toMatchObject({ enabled: false, reason: null, setpointW: null });
    expect(changes).toEqual(["following", null]);
    house.stop();
  });

  it("off, it says what the house lacks", async () => {
    const house = sim({ settings: {}, battery: { ...BATTERY, commanded: false } });
    await run(house, MIN);
    expect(house.control.view()).toMatchObject({
      available: false,
      missing: "order",
      accepts: null,
      offPeakHours: false,
    });
    expect(house.control.settingInfo(KEY + "enabled")).toEqual({ pattern: "false" });
    house.stop();
  });

  it("an unexpected failure is shown, and ends by itself", async () => {
    const house = sim({ baseW: constant(600) });
    await run(house, 2 * MIN);
    // The simulated house throws on an error log: this one is expected, once.
    const error = vi.fn();
    const { logger } = house.control as unknown as { logger: object };
    Object.assign(house.control, { logger: { ...logger, error } });
    const read = house.equipmentManager.batterySetpointOrder;
    house.equipmentManager.batterySetpointOrder = () => {
      throw new Error("boom");
    };
    await run(house, 4 * MIN);
    house.equipmentManager.batterySetpointOrder = read;
    expect(house.control.getState().reason).toBe("refused");
    expect(house.batteryW).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    await run(house, 6 * MIN);
    expect(house.control.getState().reason).toBe("following");
    house.stop();
  });

  it("limits each setting to what the battery accepts", async () => {
    const house = sim({ settings: {} });
    await run(house, MIN);
    const info = (key: string) => house.control.settingInfo(KEY + key);
    expect(info("enabled")).toEqual({ pattern: "true|false" });
    expect(info("maxDischargeW")).toEqual({ min: 50, max: 900 });
    expect(info("maxChargeW")).toEqual({ min: 50, max: 2400 });
    expect(info("minLevel")).toEqual({ min: 0, max: 90 });
    expect(info("discharge")).toEqual({ pattern: "always|peak" });
    expect(info("other")).toBeUndefined();
    expect(house.control.settingInfo("energy.arbiter.enabled")).toBeUndefined();
    house.stop();
  });
});

describe("its cells (spec 275)", () => {
  /** 2.4 kWh whose gauge says 10 points too many, and which saves itself when empty. */
  const REAL = {
    ...BATTERY,
    capacityWh: 2400,
    reserve: 0,
    cells: true,
    gauge: (soc: number) => Math.min(1, soc + 0.12),
    rescue: { belowSoc: 0.01, toSoc: 0.07, watts: 730 },
  };
  const evening = (o: Partial<SimBatteryOptions> = {}, more: Partial<HomeEnergySimOptions> = {}) =>
    sim({ baseW: constant(900), battery: { ...REAL, soc: 0.3, ...o }, ...more });
  const steps = (house: HomeEnergySim) =>
    house.setpoints.map((s) => s.watts).filter((w, i, all) => w !== all[i - 1]);

  it("AC1, AC2: the evening of 2026-12-30: down in steps, then rest before it is empty", async () => {
    const house = evening();
    const reasons = new Set<unknown>();
    let lowest = 100;
    await run(house, 3, () => {
      reasons.add(house.control.getState().reason);
      lowest = Math.min(lowest, house.levelPct);
    });
    house.stop();
    const asked = steps(house);
    expect(asked.at(-1)).toBe(0);
    // From the full power, each step is at least half of the one before.
    const down = asked.slice(asked.indexOf(-885));
    expect(down.length).toBeGreaterThanOrEqual(4);
    down.slice(1, -1).forEach((w, i) => expect(w).toBeLessThanOrEqual(down[i] / 2 + 1));
    expect(down.at(-2)).toBeGreaterThan(-300);
    expect([...reasons]).toEqual(expect.arrayContaining(["nearly-empty", "low-voltage"]));
    // Never emptied, so it never had to save itself; the gauge still said more than 10 %.
    expect(lowest).toBeGreaterThan(2);
    expect(reasons).not.toContain("self-charge");
    expect(house.batteryW).toBe(0);
  });

  it("AC7: asked to rest, it charges by itself: said within 90 s, without an alarm", async () => {
    const house = sim({
      baseW: constant(600),
      battery: { ...REAL, soc: 0.005, gauge: undefined },
    });
    const seen: string[] = [];
    house.bus.on((e) => void (e.type === "system.alarm.raised" && seen.push(e.alarmId)));
    let charging: number | null = null;
    let said: number | null = null;
    await run(house, 0.5, (h) => {
      if (house.batteryW > 700) charging ??= h;
      if (house.control.getState().reason === "self-charge") said ??= h;
    });
    expect(said! - charging!).toBeLessThan(90 * S);
    // It ends by itself, and so does what is said.
    await run(house, 1);
    expect(house.control.getState().reason).toBe("min-level");
    expect(seen).toEqual([]);
    house.stop();
  });

  it("asked to give, it charges by itself: it is empty, and is asked nothing more", async () => {
    // Its level says 40 %, and it saves itself after the first step.
    const house = evening({
      soc: 0.1,
      gauge: (soc) => soc + 0.33,
      rescue: { ...REAL.rescue, belowSoc: 0.08, toSoc: 0.1 },
    });
    let charging: number | null = null;
    let said: number | null = null;
    await run(house, 0.6, (h) => {
      if (house.batteryW > 700) charging ??= h;
      if (house.control.getState().reason === "self-charge") said ??= h;
    });
    expect(house.setpoints.filter((s) => s.h < charging!).at(-1)!.watts).toBeLessThan(0);
    expect(said! - charging!).toBeLessThan(90 * S);
    expect(house.setpoints.filter((s) => s.h > said! + 5 * S && s.watts !== 0)).toEqual([]);
    expect(house.control.getState().reason).toBe("low-voltage");
    house.stop();
  });

  it("a charge Sowel asks for is not one it takes by itself", async () => {
    const house = evening({ soc: 0.3 }, { solarW: constant(3000), baseW: constant(300) });
    const reasons = new Set<unknown>();
    await run(house, 0.3, () => reasons.add(house.control.getState().reason));
    house.stop();
    expect(reasons).not.toContain("self-charge");
  });

  it.each([
    ["at 900 W, at 9 %", 900, 0.095],
    ["at 2400 W, whose sag is far deeper, at 20 %", 2400, 0.2],
  ])(
    "AC2: an oven that beats, 30 s on and 40 s off, takes nothing away: %s",
    async (_n, w, soc) => {
      const house = evening(
        { soc, gauge: undefined, capacityWh: 1e6, maxDischargeW: w },
        { baseW: (h) => (Math.round(h * 3600) % 70 < 30 ? 2700 : 250) },
      );
      house.set("energy.batteryControl.minLevel", "0");
      let low = 0;
      const reasons = new Set<unknown>();
      await run(house, 1, (h) => {
        const cell = house.equipmentManager
          .getDataBindingsWithValues(BATTERY_ID)
          .find((b) => b.category === "battery_cell_voltage")!.value as number;
        if (cell <= 3.1) low += 1;
        if (h > MIN) reasons.add(house.control.getState().reason);
      });
      house.stop();
      expect(low).toBeGreaterThan(100);
      expect([...reasons]).toEqual(["following"]);
    },
  );

  it("stopped, its device out of reach for a moment: nothing is asked of empty cells", async () => {
    const house = evening();
    let h = 0;
    while (house.control.getState().reason !== "low-voltage" && h < 2) {
      h += MIN;
      await run(house, h);
    }
    expect(house.control.getState().reason).toBe("low-voltage");
    const sent = house.setpoints.length;
    const cell = house.equipmentManager
      .getDataBindingsWithValues(BATTERY_ID)
      .find((b) => b.category === "battery_cell_voltage")!;
    cell.deviceOffline = true;
    await run(house, h + 20 * S);
    cell.deviceOffline = undefined;
    await run(house, h + 3 * MIN);
    house.stop();
    expect(new Set(house.setpoints.slice(sent).map((s) => s.watts))).toEqual(new Set([0]));
  });

  it("AC3: it gives again only after a real charge", async () => {
    const house = evening(
      {},
      {
        solarW: between(2, 2.6, 2500, 0),
      },
    );
    const given: number[] = [];
    await run(house, 2, () => {});
    expect(house.batteryW).toBe(0);
    const stoppedAt = house.levelPct;
    await run(house, 4, (h) => {
      if (h > 2.6 && house.batteryW < 0) given.push(h);
    });
    house.stop();
    expect(house.setpoints.filter((s) => s.h > 1.5 && s.h < 2 && s.watts < 0)).toEqual([]);
    expect(stoppedAt).toBeLessThan(15);
    expect(given.length).toBeGreaterThan(0);
  });

  it("AC4: with full cells, or none, the setpoints are those of spec 273", async () => {
    const day = dayOf(3);
    const asked = async (cells: boolean) => {
      vi.setSystemTime(DAY);
      const house = sim({
        baseW: (h) => day[Math.floor(h * 3600) % 86_400],
        battery: { ...BATTERY, cells },
      });
      await run(house, 0.5);
      house.stop();
      return house.setpoints;
    };
    expect(await asked(true)).toEqual(await asked(false));
  });

  it("the threshold's own setting: 3.10 V, 2.90 to 3.30", async () => {
    const house = evening();
    expect(house.control.view()).toMatchObject({ settings: { minCellVoltage: 3.1 }, cells: null });
    await run(house, MIN);
    expect(house.control.view().cells!.minV).toBeGreaterThan(3.1);
    expect(house.control.settingInfo("energy.batteryControl.minCellVoltage")).toEqual({
      min: 2.9,
      max: 3.3,
    });
    house.stop();
  });
});

describe("its full charge (spec 275, FR4)", () => {
  const FULL = { "energy.batteryControl.enabled": "true" };
  /** From midnight, off-peak until 6. */
  const night = (o: Partial<HomeEnergySimOptions> = {}) =>
    sim({
      settings: FULL,
      tariff,
      subscribedKva: 6,
      baseW: constant(300),
      battery: { ...BATTERY, capacityWh: 6000, soc: 0.3 },
      ...o,
    });
  const reasonOf = (house: HomeEnergySim) => house.control.getState().reason;

  it("AC5: off-peak, within 80 % of the subscribed power, until 100 %, then the house again", async () => {
    // A car and a water heater come during it.
    const loadW = (h: number) =>
      300 + between(0.5, 1.2, 3000, 0)(h) + between(0.8, 1.1, 2500, 0)(h);
    const house = night({ baseW: loadW });
    let overS = 0;
    let least = Infinity;
    let doneAt: number | null = null;
    await run(house, 5, (h) => {
      if (loadW(h) + house.batteryW > 4825 && house.batteryW > 0) overS += 1;
      if (h > 0.9 && h < 1.1) least = Math.min(least, house.batteryW);
      if (h > 0.1 && doneAt === null) {
        if (reasonOf(house) === "following") doneAt = h;
        else expect(house.batteryW).toBeGreaterThanOrEqual(0);
      }
    });
    // Alone, all it may take; with both loads, nothing. A load that starts is seen within seconds.
    expect(Math.max(...house.setpoints.map((s) => s.watts))).toBe(2400);
    expect(least).toBe(0);
    expect(overS).toBeLessThan(30);
    expect(doneAt).toBeGreaterThan(2);
    expect(house.control.view().fullCharge.missed).toBe(false);
    const { lastAt, dueAt } = house.control.view().fullCharge;
    expect((Date.parse(dueAt!) - Date.parse(lastAt!)) / 86_400_000).toBe(14);
    // Bought for good: it serves the house again.
    expect(house.batteryW).toBeCloseTo(-285, 0);
    house.stop();
  });

  it("AC5: Sowel restarts during it and goes on; full lately, it buys nothing", async () => {
    const first = night();
    await run(first, 0.5);
    first.stop();
    const kept = Object.fromEntries(first.settings);
    vi.setSystemTime(DAY);
    const second = night({ settings: kept });
    await run(second, 0.2);
    expect(reasonOf(second)).toBe("full-charge");
    second.stop();

    vi.setSystemTime(DAY);
    const lastAt = new Date(DAY.getTime() - 3 * 86_400_000).toISOString();
    const lately = night({
      settings: { ...FULL, "energy.batteryControl.fullCharge": JSON.stringify({ lastAt }) },
    });
    await run(lately, 6);
    expect(lately.setpoints.every((s) => s.watts <= 0)).toBe(true);
    lately.stop();
  });

  it("the subscribed power is not known: 1 000 W at most", async () => {
    const house = night({ subscribedKva: undefined });
    await run(house, 0.5);
    house.stop();
    expect(house.setpoints.at(-1)!.watts).toBe(1000);
  });

  it("without off-peak hours, at 02:00", async () => {
    const house = night({ tariff: undefined });
    await run(house, 2);
    expect(reasonOf(house)).toBe("following");
    await run(house, 2.1);
    expect(reasonOf(house)).toBe("full-charge");
    house.stop();
  });

  it("the night was too short: it serves the house by day, and goes on the next night", async () => {
    const house = night({ battery: { ...BATTERY, soc: 0.3 } });
    await run(house, 7);
    expect(reasonOf(house)).toBe("following");
    expect(house.batteryW).toBeCloseTo(-285, 0);
    await run(house, 22.1);
    expect(reasonOf(house)).toBe("full-charge");
    house.stop();
  });

  it("no room under the 80 % all night: the battery serves the house in the morning", async () => {
    const house = night({ baseW: between(0, 6, 5500, 600) });
    await run(house, 3);
    expect(house.batteryW).toBe(0);
    await run(house, 7);
    expect(house.batteryW).toBeCloseTo(-585, 0);
    house.stop();
  });

  it("a battery that takes no charge is asked none, and serves the house", async () => {
    const house = night({ battery: { ...BATTERY, maxChargeW: 0 } });
    await run(house, 0.5);
    expect(reasonOf(house)).toBe("following");
    house.stop();
  });

  it("full for itself while the house moves its setpoint: seen all the same", async () => {
    const house = night({
      battery: { ...BATTERY, capacityWh: 1500, soc: 0.95, gauge: (s) => s * 0.8 },
      baseW: (h) => 3700 + (Math.floor(h * 12) % 2) * 120,
    });
    await run(house, 1.5);
    expect(reasonOf(house)).toBe("following");
    house.stop();
  });

  it("it stops taking power before 100 %: it serves the house at once", async () => {
    const house = night({
      battery: { ...BATTERY, capacityWh: 1500, soc: 0.7, gauge: (s) => s * 0.8 },
    });
    await run(house, 1.5);
    expect(reasonOf(house)).toBe("following");
    expect(house.batteryW).toBeLessThan(0);
    house.stop();
  });

  it("turned off during it: at rest, and still due", async () => {
    const house = night();
    await run(house, 0.3);
    house.set("energy.batteryControl.enabled", "false");
    await run(house, 0.4);
    expect(house.batteryW).toBe(0);
    house.set("energy.batteryControl.enabled", "true");
    await run(house, 0.5);
    expect(reasonOf(house)).toBe("full-charge");
    house.set("energy.batteryControl.fullChargeDays", "never");
    await run(house, 0.6);
    expect(reasonOf(house)).toBe("following");
    house.stop();
  });

  it.each([[["pump", "battery"]], [["battery", "pump"]]])(
    "AC6: no load starts on it, in the order %s",
    async (priority) => {
      const loads: SimLoadOptions[] = [{ id: "pump", type: "pool_pump", watts: 800 }];
      const house = night({ loads, priority });
      await run(house, 5);
      house.stop();
      expect(house.setpoints.some((s) => s.watts === 2400)).toBe(true);
      expect(house.runs("pump")).toEqual([]);
    },
  );

  it("its own setting", () => {
    const house = night();
    expect(house.control.view().settings.fullChargeDays).toBe(14);
    house.set("energy.batteryControl.fullChargeDays", "7");
    expect(house.control.view().settings.fullChargeDays).toBe(7);
    expect(house.control.settingInfo("energy.batteryControl.fullChargeDays")).toEqual({
      pattern: "7|14|30|never",
    });
    house.stop();
  });
});

const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6];
/** Its night ends at 01:05, soon after the last event. */
const FULL_CHARGE: Partial<HomeEnergySimOptions> = {
  settings: { ...ON, "energy.batteryControl.fullChargeDays": "14" },
  tariff: {
    ...tariff,
    schedules: [
      {
        days: ALL_WEEK,
        slots: [
          { start: "01:05", end: "22:00", tariff: "hp" },
          { start: "22:00", end: "01:05", tariff: "hc" },
        ],
      },
    ],
  },
  subscribedKva: 6,
};

/** The faults of such a module come from an order of events nobody thought of. */
it.each([
  ["", {}, 40],
  [", even in a full charge", FULL_CHARGE, 40],
])(
  "whatever happens, it stays within the limits and follows the house again%s",
  async (_n, more, seeds) => {
    for (let seed = 1; seed <= seeds; seed++) {
      let state = seed * 7919;
      const pick = (n: number) => {
        state = (state * 48_271) % 2_147_483_647;
        return state % n;
      };
      vi.setSystemTime(DAY);
      let houseW = 300;
      let sunW = 0;
      const house = sim({
        baseW: () => houseW,
        solarW: () => sunW,
        meters: { grid: { cadenceS: 1 + pick(10) } },
        ...more,
      });
      const events = [
        () => (houseW = pick(30) * 100),
        () => (houseW = pick(10) * 50),
        () => (sunW = pick(2) * pick(40) * 100),
        () => (house.otherW = pick(2) ? null : pick(20) * 100 - 900),
        () => {
          const refuses = pick(2) === 0;
          house.answer = () => {
            if (refuses) throw new Error("no answer");
          };
        },
        () => house.set("energy.batteryControl.enabled", String(pick(3) > 0)),
        () => house.equipmentManager.setHomeBatteryVerdict(BATTERY_ID, { contradicted: !pick(3) }),
      ];
      let to = 0;
      for (let i = 0; i < 60; i++) {
        events[pick(events.length)]();
        to += [1, 3, 8, 20, 45, 90][pick(6)] * S;
        await run(house, to);
      }
      houseW = 700;
      sunW = 0;
      house.otherW = null;
      house.answer = () => {};
      house.set("energy.batteryControl.enabled", "true");
      house.equipmentManager.setHomeBatteryVerdict(BATTERY_ID, {});
      // The night is over: whatever its charge became, the battery is the house's.
      if (more.tariff) await run(house, (to = Math.max(to, 1.1)));
      // Long enough to end the five minutes left to another controller.
      await run(house, to + 8 * MIN);
      expect(house.batteryW, `seed ${seed}`).toBeCloseTo(-685, -1);
      expect(house.control.getState().reason, `seed ${seed}`).toBe("following");
      for (const { watts } of house.setpoints) {
        expect(watts).toBeGreaterThanOrEqual(-900);
        expect(watts).toBeLessThanOrEqual(2400);
      }
      house.stop();
    }
  },
);
