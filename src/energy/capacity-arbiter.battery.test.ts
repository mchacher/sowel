/**
 * Spec 258, FR5: the arbiter in a house with a home battery, on readings set by
 * hand. The simulated days are in home-battery-arbiter.sim.test.ts.
 *
 * Signs: grid positive when importing, battery positive when charging.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArbiterGainMeter } from "./arbiter-gain-meter.js";
import type { SurplusSample } from "./arbiter-surplus-store.js";
import { CapacityArbiter } from "./capacity-arbiter.js";
import { EventBus } from "../core/event-bus.js";
import type {
  ArbiterDecision,
  CapacityClaimHandle,
  CapacityClaimRequest,
  EnergyLoadProfile,
  EngineEvent,
  Equipment,
  EquipmentType,
} from "../shared/types.js";

const errors: unknown[] = [];
const logger = {
  child: () => logger,
  info: () => {},
  warn: () => {},
  error: (ctx: unknown) => errors.push(ctx),
  debug: () => {},
  trace: () => {},
  fatal: () => {},
} as never;

/** Past the engage hold, past the release hold. */
const HOLD_S = 130;
const RELEASE_S = 620;
const CAR_RANGE = { minW: 1380, maxW: 3680, stepW: 230 };

interface Binding {
  alias: string;
  category: string;
  value: unknown;
  lastUpdated: string | null;
  freshnessBudgetMs?: number;
}

interface HouseOptions {
  priority?: string[];
  settings?: Record<string, string>;
  battery?: boolean;
  daylight?: boolean;
}

function makeHouse(o: HouseOptions = {}) {
  const settings = new Map<string, string>(
    Object.entries({
      "energy.arbiter.enabled": "true",
      "energy.arbiter.priority": JSON.stringify(o.priority ?? ["heater", "battery", "pump"]),
      // The average settles within one tick: these tests are about the rules.
      "energy.arbiter.smoothingS": "1",
      ...o.settings,
    }),
  );
  type Eq = Equipment & { energyProfile?: EnergyLoadProfile; status: string };
  const equipments = new Map<string, Eq>();
  const bindings = new Map<string, Binding[]>();
  const binding = (alias: string, category: string, budgetMs?: number): Binding => ({
    alias,
    category,
    value: null,
    lastUpdated: null,
    freshnessBudgetMs: budgetMs,
  });
  const add = (id: string, type: EquipmentType, b: Binding[], watts?: number) => {
    const energyProfile: EnergyLoadProfile | undefined = watts
      ? { class: "deferrable", nominalPowerW: watts, minOnS: 60, minOffS: 60 }
      : undefined;
    const base = { zoneId: "z", enabled: true, createdAt: "", updatedAt: "", status: "online" };
    equipments.set(id, { id, name: id, type, ...base, energyProfile } as Eq);
    bindings.set(id, b);
  };
  add("grid", "main_energy_meter", [binding("power", "power")]);
  add("heater", "water_heater", [binding("power", "power")], 2000);
  add("pump", "pool_pump", [binding("power", "power")], 1000);
  add("pump2", "pool_pump", [binding("power", "power")], 1500);
  add("car", "ev_charger", [binding("power", "power")], 3680);
  // Not the contract's aliases: the points are found by category.
  const addBattery = () =>
    add("battery", "home_battery", [
      binding("p_dc", "battery_power", 5 * 60_000),
      { ...binding("soc", "home_battery_level"), value: 55 },
    ]);
  if (o.battery !== false) addBattery();

  const bus = new EventBus(logger);
  const events: EngineEvent[] = [];
  bus.on((e) => {
    if (e.type.startsWith("energy.")) events.push(e);
  });
  const journal: ArbiterDecision[] = [];
  const samples: SurplusSample[] = [];
  const arbiter = new CapacityArbiter(
    bus,
    { get: (k: string) => settings.get(k), set: () => {} } as never,
    {
      getById: (id: string) => equipments.get(id) ?? null,
      getAll: () => [...equipments.values()],
      getDataBindingsWithValues: (id: string) => bindings.get(id) ?? [],
      getByIdWithDetails: (id: string) => {
        const eq = equipments.get(id);
        return eq ? { ...eq, dataBindings: bindings.get(id) ?? [], orderBindings: [] } : null;
      },
      setEnergyProfileLearned: () => {},
    } as never,
    logger,
    false,
    {
      insert: (d: ArbiterDecision) => journal.push(d),
      loadRecent: () => [],
      range: () => [],
      purgeOlderThan: () => 0,
    } as never,
    {
      insert: (sample: SurplusSample) => samples.push(sample),
      loadRecent: () => [],
      range: () => samples,
      purgeOlderThan: () => 0,
    } as never,
    o.daylight === undefined
      ? undefined
      : ({
          getSunlightData: () => ({ sunrise: null, sunset: null, isDaylight: o.daylight }),
          isDaylightAt: () => o.daylight,
        } as never),
  );
  arbiter.start();

  const publish = (equipmentId: string, alias: string, value: number) => {
    const b = bindings.get(equipmentId)!.find((x) => x.alias === alias)!;
    b.value = value;
    b.lastUpdated = new Date().toISOString();
    bus.emit({ type: "equipment.data.changed", equipmentId, alias, value, previous: null });
  };
  const announce = (type: "equipment.created" | "equipment.updated") =>
    bus.emit({ type, equipment: equipments.get("battery")! });

  return {
    arbiter,
    bus,
    settings,
    equipments,
    events,
    samples,
    addBattery,
    announce,
    publish,
    battery: (watts: number) => publish("battery", "p_dc", watts),
    /** Grid and battery at these watts for `seconds`, reported every 10 s. */
    hold(gridW: number, batteryW: number | null, seconds: number) {
      for (let s = 0; s < seconds; s += 10) {
        if (batteryW !== null) publish("battery", "p_dc", batteryW);
        publish("grid", "power", gridW);
        vi.advanceTimersByTime(10_000);
      }
    },
    claim: (equipmentId: string, req: Partial<CapacityClaimRequest> = {}): CapacityClaimHandle =>
      arbiter.claim(`recipe-${equipmentId}`, {
        equipmentId,
        onGranted: () => {},
        onRevoked: () => {},
        ...req,
      }),
    reasons: (kind: string, equipmentId?: string) =>
      journal
        .filter((d) => d.kind === kind && (!equipmentId || d.equipmentId === equipmentId))
        .map((d) => d.reason),
  };
}

beforeEach(() => {
  errors.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 18, 12));
});
afterEach(() => {
  vi.useRealTimers();
  expect(errors).toEqual([]);
});

describe("each claim is judged at its own rank", () => {
  it("gives the battery's charge to a load above, not to a load below", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    const pump = h.claim("pump");
    h.hold(0, 2500, HOLD_S);
    expect(heater.status()).toBe("granted");
    expect(pump.status()).toBe("pending");
  });

  it("starts a load below on a real export", () => {
    const h = makeHouse();
    const pump = h.claim("pump");
    h.hold(-1000, 2500, HOLD_S);
    expect(pump.status()).toBe("pending"); // 1 000 W needed plus the 100 W margin
    h.hold(-1150, 2500, HOLD_S);
    expect(pump.status()).toBe("granted");
  });

  it("never takes a discharge for a surplus, whatever the rank", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    const pump = h.claim("pump");
    h.hold(-2500, -3000, HOLD_S); // a battery that sells to the grid
    expect(heater.status()).toBe("pending");
    expect(pump.status()).toBe("pending");
  });

  it("grants the same watts once when a load on each side asks", () => {
    // 3 000 W of sun, 2 000 W in a battery at its maximum, 1 000 W exported.
    const h = makeHouse({ priority: ["pump2", "battery", "pump"] });
    const above = h.claim("pump2");
    const below = h.claim("pump", { watts: 800 });
    h.hold(-1000, 2000, HOLD_S);
    expect(above.status()).toBe("granted");
    expect(below.status()).toBe("pending");
  });

  it("changes side when the user moves the battery", () => {
    const h = makeHouse({ priority: ["battery", "heater"] });
    const heater = h.claim("heater");
    h.hold(0, 2500, HOLD_S);
    expect(heater.status()).toBe("pending");
    h.settings.set("energy.arbiter.priority", JSON.stringify(["heater", "battery"]));
    h.bus.emit({ type: "settings.changed", keys: ["energy.arbiter.priority"] });
    h.hold(0, 2500, HOLD_S);
    expect(heater.status()).toBe("granted");
  });

  it("sits before the first charger when it was never placed", () => {
    const h = makeHouse({ priority: ["heater", "car"] });
    const heater = h.claim("heater");
    const car = h.claim("car", { modulation: CAR_RANGE });
    h.hold(0, 4000, HOLD_S);
    expect(heater.status()).toBe("granted");
    expect(car.status()).toBe("pending");
    expect(h.arbiter.getPublicState().battery?.rank).toBe(2);
  });
});

describe("a deficit", () => {
  it("releases a load on a discharge the grid does not show", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    h.hold(0, 2500, HOLD_S);
    h.hold(0, -300, RELEASE_S);
    expect(heater.status()).toBe("pending");
    expect(h.reasons("revoked", "heater")).toEqual(["surplus-deficit"]);
  });

  it("is not excused by a tolerated import when the battery supplies it", () => {
    const h = makeHouse();
    const heater = h.claim("heater", { toleratedImportW: 1000 });
    h.hold(0, 2500, HOLD_S);
    h.hold(0, -300, RELEASE_S);
    expect(heater.status()).toBe("pending");
  });

  it("is excused by a tolerated import when the grid supplies it", () => {
    const h = makeHouse();
    const heater = h.claim("heater", { toleratedImportW: 1000 });
    h.hold(0, 2500, HOLD_S);
    h.hold(300, 0, RELEASE_S); // the battery is empty
    expect(heater.status()).toBe("granted");
    h.hold(1100, 0, RELEASE_S);
    expect(heater.status()).toBe("pending");
  });

  it("does not let a tolerated import start a load", () => {
    const h = makeHouse();
    const heater = h.claim("heater", { toleratedImportW: 1000 });
    h.hold(0, 1500, HOLD_S);
    expect(heater.status()).toBe("pending");
    const info = h.arbiter.getPublicState().loads.find((l) => l.equipmentId === "heater")!;
    expect(info).toMatchObject({ needW: 2100, toleratedImportW: 1000, shortfallW: 600 });
  });

  it("sheds the loads below the battery first, and only what is needed", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    const pump = h.claim("pump");
    h.hold(-3300, 2500, HOLD_S);
    expect([heater.status(), pump.status()]).toEqual(["granted", "granted"]);
    h.hold(0, -800, RELEASE_S);
    expect([heater.status(), pump.status()]).toEqual(["granted", "pending"]);
    h.hold(0, 200, RELEASE_S);
    expect(heater.status()).toBe("granted");
  });

  it("sheds a load below on an import the battery's charge hides from the load above", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    const pump = h.claim("pump");
    h.hold(-3300, 2500, HOLD_S);
    h.hold(400, 1000, RELEASE_S);
    expect([heater.status(), pump.status()]).toEqual(["granted", "pending"]);
  });

  it("does not report a load whose freed watts the battery absorbed", () => {
    // No measurement of its own: only the balance can tell it has stopped.
    const h = makeHouse();
    h.claim("heater");
    h.hold(0, 2500, HOLD_S);
    h.hold(0, -500, RELEASE_S);
    expect(h.reasons("revoked", "heater")).toHaveLength(1);
    h.hold(0, 1500, RELEASE_S); // the battery charges again, the grid still reads 0
    expect(h.reasons("revoke-not-honored")).toEqual([]);
  });

  it("still reports a load that keeps drawing from the battery", () => {
    const h = makeHouse();
    h.claim("heater");
    h.hold(0, 2500, HOLD_S);
    h.hold(0, -500, 2 * RELEASE_S + 60);
    expect(h.reasons("revoke-not-honored", "heater")).toHaveLength(1);
  });
});

describe("preemption", () => {
  it("revokes a load below the battery for a load above it", () => {
    const h = makeHouse();
    const pump = h.claim("pump");
    h.hold(-1200, 800, HOLD_S);
    expect(pump.status()).toBe("granted");
    const heater = h.claim("heater");
    // 1 300 W of charge, the pump holds 1 000 W: 2 300 W, enough for 2 100 W.
    h.hold(0, 1300, 60);
    expect(h.reasons("revoked", "pump")).toEqual(["priority-preempted"]);
    h.hold(0, 2300, HOLD_S);
    expect(heater.status()).toBe("granted");
  });

  it("does not count the battery's charge twice", () => {
    const h = makeHouse();
    const pump = h.claim("pump");
    h.hold(-1200, 800, HOLD_S);
    // 900 W of charge and 1 000 W from the pump: 1 900 W, not enough.
    h.hold(0, 900, 10);
    h.claim("heater");
    h.hold(0, 900, HOLD_S);
    expect(pump.status()).toBe("granted");
  });

  it("does not happen between two loads below the battery", () => {
    const h = makeHouse({ priority: ["battery", "heater", "pump2"] });
    const low = h.claim("pump2");
    h.hold(-1700, 2000, HOLD_S);
    expect(low.status()).toBe("granted");
    h.hold(-700, 2000, 10);
    const high = h.claim("heater");
    h.hold(-700, 2000, 2 * HOLD_S);
    expect(low.status()).toBe("granted");
    expect(high.status()).toBe("pending");
  });

  it("does not make a charger below yield to another load below", () => {
    const h = makeHouse({ priority: ["battery", "pump", "car"] });
    const car = h.claim("car", { modulation: CAR_RANGE });
    h.hold(-3300, 2000, HOLD_S);
    const budget = car.budgetW?.() ?? 0;
    expect(budget).toBeGreaterThan(2500);
    h.hold(-200, 2000, 10);
    const pump = h.claim("pump");
    h.hold(-200, 2000, 2 * HOLD_S);
    expect(pump.status()).toBe("pending");
    expect(car.budgetW?.()).toBe(budget);
  });
});

describe("a modulating load follows its own side", () => {
  it.each([
    ["above", ["car", "battery"], 3680],
    ["below", ["battery", "car"], 1840],
  ])("%s the battery", (_side, priority, budget) => {
    const h = makeHouse({ priority });
    const car = h.claim("car", { modulation: CAR_RANGE });
    h.hold(-2000, 2500, 120);
    expect(car.budgetW?.()).toBe(budget);
  });

  it("lowers its budget on a discharge", () => {
    const h = makeHouse({ priority: ["car", "battery"] });
    const car = h.claim("car", { modulation: CAR_RANGE });
    h.hold(0, 4000, HOLD_S);
    expect(car.budgetW?.()).toBe(3680);
    h.publish("car", "power", 3680);
    h.hold(0, -1000, 20);
    expect(car.budgetW?.()).toBeLessThan(2700);
  });
});

describe("the battery's readings", () => {
  it("withdraws the grants of a silent battery, and says which reading is missing", () => {
    const h = makeHouse();
    const told: string[] = [];
    const heater = h.claim("heater", { onRevoked: (r) => told.push(r) });
    h.hold(0, 2500, HOLD_S);
    expect(heater.status()).toBe("granted");
    h.hold(0, null, 330);
    expect(heater.status()).toBe("pending");
    expect(told).toEqual(["meter-stale"]);
    expect(h.reasons("revoked", "heater")).toEqual(["battery-stale"]);
    const state = h.arbiter.getPublicState();
    expect(state).toMatchObject({ state: "degraded", availableSurplusW: null });
    expect(state.battery?.fresh).toBe(false);
    h.hold(-5000, null, RELEASE_S);
    expect(heater.status()).toBe("pending");
    h.hold(0, 2500, 60);
    expect(heater.status()).toBe("pending"); // the engage hold starts over
    h.hold(0, 2500, HOLD_S);
    expect(heater.status()).toBe("granted");
  });

  it("does the same at once for an offline battery, 0 W included", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    h.hold(-2500, 0, HOLD_S);
    expect(heater.status()).toBe("granted");
    h.equipments.get("battery")!.status = "offline";
    h.hold(-2500, null, 20);
    expect(h.reasons("revoked", "heater")).toEqual(["battery-stale"]);
  });

  it("does not take a battery resting at 0 W for a silent one", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    h.hold(-2500, 0, 10);
    h.hold(-2500, null, 3600);
    expect(heater.status()).toBe("granted");
    expect(h.arbiter.getPublicState()).toMatchObject({ state: "active", availableSurplusW: 2500 });
  });

  it("forgets a charge that has stopped, with one report only", () => {
    const h = makeHouse({ settings: { "energy.arbiter.smoothingS": "60" } });
    h.hold(0, 2500, 600);
    h.battery(0); // and nothing more
    h.hold(0, null, 600);
    expect(h.arbiter.getPublicState().availableSurplusW).toBeLessThan(5);
  });

  it("waits for the first reading of a battery that never reported", () => {
    const h = makeHouse();
    const heater = h.claim("heater");
    h.hold(-3000, null, HOLD_S);
    expect(heater.status()).toBe("pending");
    expect(h.arbiter.getPublicState().battery).toMatchObject({ powerW: null, fresh: false });
  });
});

describe("the battery comes and goes at runtime", () => {
  it("is taken into account when it is created", () => {
    const h = makeHouse({ battery: false });
    const pump = h.claim("pump");
    expect(h.arbiter.getPublicState().battery).toBeNull();
    h.hold(-1200, null, HOLD_S);
    expect(pump.status()).toBe("granted");
    h.addBattery();
    h.battery(-1500);
    h.announce("equipment.created");
    h.hold(-1200, -1500, RELEASE_S);
    expect(pump.status()).toBe("pending");
  });

  it.each(["disabled", "removed"])("is forgotten when it is %s", (how) => {
    const h = makeHouse();
    const pump = h.claim("pump");
    h.hold(-1200, -1500, HOLD_S);
    expect(pump.status()).toBe("pending");
    if (how === "disabled") {
      h.equipments.get("battery")!.enabled = false;
      h.announce("equipment.updated");
    } else {
      h.equipments.delete("battery");
      h.bus.emit({
        type: "equipment.removed",
        equipmentId: "battery",
        equipmentName: "battery",
        zoneId: "z",
      });
    }
    h.hold(-1200, null, HOLD_S);
    // Its id is still in the priority list: ignored, like any unknown id.
    expect(pump.status()).toBe("granted");
    const state = h.arbiter.getPublicState();
    expect(state.battery).toBeNull();
    expect(state.loads.map((l) => l.equipmentId)).toEqual(["heater", "pump"]);
  });

  it("starts the holds over when it arrives", () => {
    const h = makeHouse({ battery: false });
    const pump = h.claim("pump");
    h.hold(-1200, null, 100);
    h.addBattery();
    h.battery(0);
    h.announce("equipment.created");
    h.hold(-1200, 0, 60);
    expect(pump.status()).toBe("pending");
    h.hold(-1200, 0, HOLD_S);
    expect(pump.status()).toBe("granted");
  });
});

describe("what the arbiter publishes", () => {
  it("shows the battery apart from the loads, at its rank", () => {
    const h = makeHouse();
    h.claim("heater");
    h.hold(-500, 1200, 20);
    const state = h.arbiter.getPublicState();
    expect(state.availableSurplusW).toBe(1700);
    expect(state.battery).toEqual({
      equipmentId: "battery",
      name: "battery",
      rank: 2,
      powerW: 1200,
      level: 55,
      fresh: true,
    });
    expect(state.loads.map((l) => l.equipmentId)).toEqual(["heater", "pump"]);
    expect(state.idle.map((l) => l.equipmentId)).toEqual(["pump"]);
    const lanes = h.arbiter.getTimeline(Date.now(), 6).loads;
    expect(lanes.map((l) => l.equipmentId)).toEqual(["heater", "pump"]);
  });

  it("tells the pages when only the battery moved", () => {
    const h = makeHouse();
    const statuses = () => h.events.filter((e) => e.type === "energy.arbiter.status").length;
    h.hold(-500, 1000, 60);
    const before = statuses();
    h.hold(-500, 1000, 60);
    expect(statuses()).toBe(before);
    h.publish("battery", "soc", 56);
    h.hold(-500, 1000, 10);
    expect(statuses()).toBe(before + 1);
  });

  it("samples the balance and the battery's power for the history", () => {
    const h = makeHouse();
    h.hold(-300, 1200, 310);
    expect(h.samples.at(-1)).toMatchObject({ availableW: 1500, batteryW: 1200 });
    const curve = h.arbiter.getTimeline(Date.now(), 6).surplus;
    expect(curve.at(-1)?.availableW).toBe(1500);
  });

  it("samples no battery power without a battery", () => {
    const h = makeHouse({ battery: false });
    h.hold(-300, null, 310);
    expect(h.samples.at(-1)).toStrictEqual({ at: expect.any(Number), availableW: 300 });
  });

  it("is dormant at night while the battery feeds the house", () => {
    const h = makeHouse({ daylight: false });
    h.claim("heater");
    h.hold(-200, -600, 60);
    expect(h.arbiter.getPublicState().dormant).toBe(true);
  });

  it("books no gain for what the battery gave to a granted load", () => {
    const h = makeHouse();
    h.claim("heater");
    h.hold(0, 2500, HOLD_S);
    const meter = new ArbiterGainMeter({
      arbiter: h.arbiter,
      tariff: { classify: () => ({ hp: 1, hc: 0 }) } as never,
      store: { add: () => true } as never,
      settings: { get: () => "2026-06-18", set: () => {} } as never,
      logger,
    });
    /** Wh booked for one minute at this battery power, the heater drawing 2 kW. */
    const bookedIn = (batteryW: number) => {
      const steady = (seconds: number) => {
        for (let s = 0; s < seconds; s += 10) {
          h.publish("heater", "power", 2000);
          h.hold(0, batteryW, 10);
        }
      };
      steady(30);
      meter.sample();
      meter.flush();
      steady(60);
      meter.sample();
      return meter.pending("0000", "9999")[0]?.solarWh ?? 0;
    };
    expect(bookedIn(500)).toBeCloseTo(2000 / 60, 0); // all from the sun
    expect(bookedIn(-1500)).toBeCloseTo(500 / 60, 0); // the battery gives 1 500 W of the 2 000
  });
});
