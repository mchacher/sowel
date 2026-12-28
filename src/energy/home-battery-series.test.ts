/**
 * Spec 258, slice C: the battery integrator and the household writer, minute
 * by minute. Whole days are in home-energy-sim.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../core/event-bus.js";
import type { InfluxClient, Point } from "../core/influx-client.js";
import { createLogger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import { HistoryWriter } from "../history/history-writer.js";
import { GRID_BATTERY_SERIES } from "../shared/home-battery-contract.js";
import {
  BATTERY_CLOSE_DELAY_S,
  HomeBatteryIntegrator,
  TICK_MS,
  WAIT_FOR_READING_MS,
} from "./home-battery-integrator.js";
import { ownsGridSeries } from "./household-inputs.js";
import { SelfConsumptionWriter } from "./self-consumption-writer.js";

const logger = createLogger("silent").logger;
/** A minute start, 08:00 UTC. */
const T0 = 1714723200;

interface Eq {
  id: string;
  type: string;
  enabled: boolean;
  zoneId: string;
  status: string;
  localProduction?: boolean;
  invertDirection?: boolean;
}
interface Binding {
  id: string;
  alias: string;
  category: string;
  type: string;
  value: unknown;
  lastUpdated: string | null;
  freshnessBudgetMs?: number;
  deviceOffline?: true;
  contradicted?: boolean;
  suspect?: boolean;
}

class Home {
  readonly bus = new EventBus(logger);
  readonly points = new Map<string, number>();
  readonly writes: string[] = [];
  readonly eqs: Eq[] = [];
  readonly bindings = new Map<string, Binding[]>();
  readonly manager = {
    getAll: () => this.eqs,
    getById: (id: string) => this.eqs.find((e) => e.id === id) ?? null,
    getByIdWithDetails: (id: string) => this.eqs.find((e) => e.id === id) ?? null,
    getDataBindingsWithValues: (id: string) => this.bindings.get(id) ?? [],
  } as unknown as EquipmentManager;
  readonly influx = {
    isConnected: () => true,
    writePoint: (p: Point) => {
      const { tags, fields, time } = p as unknown as {
        tags: Record<string, string>;
        fields: Record<string, string>;
        time: string;
      };
      const key = `${tags.equipmentId}.${tags.alias}@${Number(time) - T0}`;
      this.writes.push(key);
      this.points.set(key, parseFloat(fields.value_number));
    },
  } as unknown as InfluxClient;
  readonly integrator = new HomeBatteryIntegrator(this.bus, this.manager, this.influx, logger);
  readonly history = new HistoryWriter(
    this.bus,
    { get: () => undefined } as unknown as SettingsManager,
    this.manager,
    this.influx,
    logger,
  );
  readonly household = new SelfConsumptionWriter(
    this.bus,
    this.manager,
    this.influx,
    this.history.getTariffClassifier(),
    logger,
  );

  constructor(types: Record<string, string>) {
    for (const [id, type] of Object.entries(types)) this.add(id, type);
  }

  /** As src/index.ts orders them. */
  start(): this {
    this.history.init();
    this.integrator.start();
    this.household.init();
    return this;
  }

  add(id: string, type: string, powerAlias = "battery_power"): void {
    this.eqs.push({ id, type, enabled: true, zoneId: "z", status: "online" });
    const of = (alias: string, category: string): Binding => ({
      id: `${id}:${alias}`,
      alias,
      category,
      type: "number",
      value: null,
      lastUpdated: null,
    });
    this.bindings.set(
      id,
      type === "home_battery"
        ? [of(powerAlias, "battery_power")]
        : ["energy", "autoconso", "injection"].map((a) => of(a, "energy")),
    );
    this.emit({ type: "equipment.created", equipment: this.eqs.at(-1) });
  }

  remove(id: string): void {
    this.eqs.splice(
      this.eqs.findIndex((e) => e.id === id),
      1,
    );
    this.emit({ type: "equipment.removed", equipmentId: id, equipmentName: id });
  }

  emit(event: unknown): void {
    this.bus.emit(event as never);
  }

  power(watts: number, id = "battery"): void {
    const binding = this.bindings.get(id)![0];
    binding.value = watts;
    binding.lastUpdated = new Date().toISOString();
    this.emit({
      type: "equipment.data.changed",
      equipmentId: id,
      alias: binding.alias,
      value: watts,
      previous: null,
    });
  }

  energy(
    equipmentId: string,
    value: number,
    sourceTimestamp?: number,
    alias = "energy",
    derived = false,
  ): void {
    this.emit({
      type: "equipment.data.changed",
      equipmentId,
      alias,
      value,
      previous: null,
      ...(sourceTimestamp !== undefined && { sourceTimestamp }),
      ...(derived && { derived }),
    });
  }

  at(series: string, second: number): number | undefined {
    return this.points.get(`${series}@${second}`);
  }

  seconds(series: string): number[] {
    return [...this.points.keys()]
      .filter((k) => k.startsWith(`${series}@`))
      .map((k) => Number(k.split("@")[1]));
  }
}

const go = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0 * 1000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ownsGridSeries", () => {
  const eq = (type: string, enabled = true) => ({ type, enabled });
  it.each([
    ["grid alone", [eq("main_energy_meter")], false],
    ["grid and sun", [eq("main_energy_meter"), eq("energy_production_meter")], true],
    ["grid and battery", [eq("main_energy_meter"), eq("home_battery")], true],
    ["battery disabled", [eq("main_energy_meter"), eq("home_battery", false)], false],
    ["no grid meter", [eq("energy_production_meter"), eq("home_battery")], false],
  ])("%s", (_name, equipments, expected) => {
    expect(ownsGridSeries(equipments)).toBe(expected);
  });
});

describe("HomeBatteryIntegrator", () => {
  const home = () => new Home({ grid: "main_energy_meter", battery: "home_battery" }).start();

  it("gives its delta before the minute closes", () => {
    expect(WAIT_FOR_READING_MS + TICK_MS).toBeLessThan(BATTERY_CLOSE_DELAY_S * 1000);
    // As late as it comes: a battery that says nothing more.
    const h = home();
    h.power(1200);
    let atS = 0;
    h.bus.on((e) => {
      if ("alias" in e && e.alias === "charged") atS ||= Date.now() / 1000 - T0;
    });
    go(120);
    expect(atS).toBeGreaterThan(60);
    expect(atS).toBeLessThan(60 + BATTERY_CLOSE_DELAY_S);
  });

  it("integrates a constant charge exactly, one point a minute", () => {
    const h = home();
    for (let i = 0; i <= 18; i++) {
      h.power(1200);
      go(10);
    }
    expect(h.seconds("battery.charged")).toEqual([0, 60, 120]);
    for (const at of [0, 60, 120]) {
      expect(h.at("battery.charged", at)).toBeCloseTo(20, 6);
      expect(h.at("battery.discharged", at)).toBe(0);
    }
  });

  it("cuts a change of sign at zero, and at the minute", () => {
    const h = home();
    h.power(600);
    go(60);
    h.power(-600);
    go(60);
    h.power(-600);
    // +600 to -600 W over a minute: 30 s of each, 300 W on average.
    expect(h.at("battery.charged", 0)).toBeCloseTo(2.5, 6);
    expect(h.at("battery.discharged", 0)).toBeCloseTo(2.5, 6);
    expect(h.at("battery.discharged", 60)).toBeCloseTo(10, 6);
  });

  it("gives each minute its own share of a reading that spans two", () => {
    const h = home();
    go(30);
    h.power(0);
    go(45);
    h.power(900);
    go(45);
    h.power(900);
    // 0 to 900 W over 45 s: 600 W at the minute.
    expect(h.at("battery.charged", 0)).toBeCloseTo(2.5, 6);
    expect(h.at("battery.charged", 60)).toBeCloseTo(3.125 + 11.25, 6);
  });

  it("holds the last reading of a battery that reports on change only", () => {
    const h = home();
    h.power(900);
    go(5 * 60 + 40);
    expect(h.seconds("battery.charged")).toEqual([0, 60, 120, 180, 240]);
    expect(h.at("battery.charged", 240)).toBeCloseTo(15, 6);
  });

  it("invents nothing past the freshness budget", () => {
    const h = home();
    h.bindings.get("battery")![0].freshnessBudgetMs = 150_000;
    h.power(1200);
    go(20 * 60);
    // 150 s held, then nothing: no zero either, since nobody knows.
    expect(h.seconds("battery.charged")).toEqual([0, 60, 120]);
    expect(h.at("battery.charged", 120)).toBeCloseTo(10, 6);
    h.power(1200);
    go(100);
    // The silence is not bridged when it speaks again.
    expect(h.seconds("battery.charged")).toEqual([0, 60, 120, 20 * 60]);
  });

  it("stops at the budget for a battery at rest that says nothing more", () => {
    const h = home();
    h.power(0);
    go(8 * 3600);
    expect(h.seconds("battery.charged")).toEqual([0, 60, 120, 180, 240, 300, 360, 420, 480, 540]);
    h.power(600);
    go(60);
    h.power(600);
    // From the reading on, and the silence before it is not bridged.
    expect(h.at("battery.charged", 8 * 3600)).toBeCloseTo(10, 6);
    expect(h.at("battery.charged", 8 * 3600 - 60)).toBeUndefined();
  });

  it("gives the house the same energy at rest, silent or not", () => {
    const night = (repeats: boolean) => {
      vi.setSystemTime(T0 * 1000);
      const h = home();
      h.power(0);
      for (let m = 0; m < 60; m++) {
        h.energy("grid", 7);
        if (repeats) h.power(0);
        go(60);
      }
      go(120);
      return [...h.points].filter(([key]) => key.startsWith("grid."));
    };
    const silent = night(false);
    expect(silent).toEqual(night(true));
    expect(silent.filter(([key]) => key.startsWith("grid.energy@"))).toHaveLength(60);
  });

  it("ignores a reading no battery can have, and says so once", () => {
    const h = new Home({ grid: "main_energy_meter", battery: "home_battery" });
    const warn = vi.fn();
    const quiet = () => {};
    const spy = { warn, info: quiet, debug: quiet, error: quiet, trace: quiet };
    const integrator = new HomeBatteryIntegrator(h.bus, h.manager, h.influx, {
      child: () => spy,
    } as unknown as typeof logger);
    integrator.start();
    const read = (...watts: number[]) =>
      watts.forEach((w) => {
        h.power(w);
        go(10);
      });
    read(1200, 1e9, -1e9, 1e9, 1200, 1200, 1200);
    expect(h.at("battery.charged", 0)).toBeCloseTo(20, 6);
    expect(h.at("battery.discharged", 0)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    read(1e9, 1200);
    expect(warn).toHaveBeenCalledTimes(2);
    // Faults only are a silence: they do not keep the last good reading alive.
    for (let i = 0; i < 180; i++) read(1e9);
    expect(h.seconds("battery.charged").at(-1)).toBe(11 * 60);
    integrator.stop();
  });

  it.each([
    ["a year ahead", 365 * 86_400],
    ["31 minutes ahead", 31 * 60],
    ["5 minutes back", -5 * 60],
    ["6 hours back", -6 * 3600],
  ])("invents nothing when the clock jumps %s", (_name, jumpS) => {
    const h = home();
    h.power(1200);
    go(65);
    h.power(1200);
    const at = 65 + jumpS;
    vi.setSystemTime((T0 + at) * 1000);
    go(10);
    h.power(1200);
    go(30);
    h.integrator.stop();
    const total = [...h.points]
      .filter(([key]) => key.startsWith("battery.charged@"))
      .reduce((sum, [, wh]) => sum + wh, 0);
    // 65 s before the jump, 30 s after: 95 s at 1200 W, and the last tick.
    expect(total).toBeGreaterThan(30);
    expect(total).toBeLessThan(36);
    expect(Math.max(...h.seconds("battery.charged"))).toBeLessThanOrEqual(Math.max(65, at + 40));
  });

  it("holds an offline battery for two minutes, then counts nothing", () => {
    const h = home();
    h.power(1200);
    go(60);
    h.power(1200);
    h.bindings.get("battery")![0].deviceOffline = true;
    go(5 * 60);
    expect(h.seconds("battery.charged")).toEqual([0, 60, 120]);
  });

  it("finds the power by its category, whatever the alias", () => {
    const h = new Home({ grid: "main_energy_meter" });
    h.add("battery", "home_battery", "ac_power");
    h.start();
    h.power(1200);
    go(60);
    h.power(1200);
    expect(h.at("battery.charged", 0)).toBeCloseTo(20, 6);
  });

  it("turns what it holds when the owner turns the direction", () => {
    const h = home();
    h.power(-1200); // a clamp mounted backwards, on a battery that charges
    go(30);
    h.eqs[1].invertDirection = true;
    h.bindings.get("battery")![0].value = 1200;
    h.emit({ type: "equipment.updated", equipment: h.eqs[1] });
    go(30);
    h.power(1200);
    expect(h.at("battery.charged", 0)).toBeCloseTo(20, 6);
    expect(h.at("battery.discharged", 0)).toBe(0);
  });

  it("starts from the value already known, and gives the open minute at stop", () => {
    const h = new Home({ grid: "main_energy_meter", battery: "home_battery" });
    h.power(1200);
    h.start();
    go(30);
    h.integrator.stop();
    expect(h.at("battery.charged", 0)).toBeCloseTo(10, 6);
  });

  it("does not start from an old value, 0 W or not, nor from an offline battery", () => {
    for (const [watts, offline] of [
      [1200, false],
      [0, false],
      [1200, true],
    ] as const) {
      vi.setSystemTime(T0 * 1000);
      const h = new Home({ grid: "main_energy_meter", battery: "home_battery" });
      h.power(watts);
      if (offline) h.bindings.get("battery")![0].deviceOffline = true;
      else go(3600);
      h.start();
      go(120);
      expect(h.points.size).toBe(0);
    }
  });

  it("follows the battery that replaces another", () => {
    const h = home();
    h.power(1200);
    go(30);
    h.remove("battery");
    expect(h.at("battery.charged", 0)).toBeCloseTo(10, 6);
    h.add("second", "home_battery");
    h.power(-600, "second");
    go(60);
    h.power(-600, "second");
    go(40);
    expect(h.at("second.discharged", 0)).toBeCloseTo(5, 6);
    expect(h.seconds("battery.charged")).toEqual([0]);
  });
});

describe("SelfConsumptionWriter with a battery", () => {
  const all = {
    grid: "main_energy_meter",
    sun: "energy_production_meter",
    battery: "home_battery",
  };
  /** A battery delta as the integrator stamps it, without running it. */
  const battery = (h: Home, wh: number, minute: number) =>
    h.energy("battery", Math.abs(wh), T0 + minute, wh > 0 ? "charged" : "discharged", true);
  const home258 = (types: Record<string, string>) => {
    const h = new Home(types);
    h.bindings.get("battery")!.push({
      ...h.bindings.get("battery")![0]!,
      id: "battery:charged",
      alias: "charged",
      category: "energy",
    });
    return h.start();
  };
  const writersOnly = (types: Record<string, string>) => {
    const h = new Home(types);
    h.history.init();
    h.household.init();
    return h;
  };

  it("counts a delta that lands 30 s late in its own minute", () => {
    const h = writersOnly(all);
    h.energy("grid", -5);
    h.energy("sun", 50);
    go(60);
    h.energy("grid", 10);
    go(30);
    battery(h, 40, 0);
    expect(h.at("grid.energy", 0)).toBeUndefined();
    go(60);
    h.energy("grid", 0);
    // 50 of sun, 5 sold, 40 stored: 5 used.
    expect(h.at("grid.energy", 0)).toBe(5);
    expect(h.at("sun.autoconso", 0)).toBe(5);
    expect(h.at("sun.injection", 0)).toBe(5);
    expect(h.at("grid.battery_from_grid_hp", 0)).toBe(0);
    go(30);
    h.energy("grid", 0);
    expect(h.at("grid.energy", 60)).toBe(10);
    expect(h.at("grid.grid_hp", 60)).toBe(10);
  });

  it("splits a night charge and an evening on the battery", () => {
    const h = writersOnly(all);
    h.energy("grid", 45);
    battery(h, 40, 0);
    go(60);
    h.energy("grid", 2);
    battery(h, -8, 60);
    go(200);
    expect(h.at("grid.energy", 0)).toBe(5);
    expect(h.at("grid.grid_hp", 0)).toBe(45);
    expect(h.at("grid.battery_from_grid_hp", 0)).toBe(40);
    expect(h.at("grid.energy", 60)).toBe(10);
    expect(h.at("grid.grid_hp", 60)).toBe(2);
    expect(h.at("grid.battery_to_house_hp", 60)).toBe(8);
  });

  it("goes back to today's series at the minute after a removal", () => {
    const h = writersOnly(all);
    h.energy("grid", 10);
    go(30);
    h.remove("battery");
    go(30);
    h.energy("grid", 10);
    go(60);
    h.energy("grid", 10);
    expect(h.at("grid.grid_hp", 0)).toBe(10);
    expect(h.at("grid.energy", 60)).toBe(10);
    expect(h.seconds("grid.grid_hp")).toEqual([0]);
  });

  it("takes a battery disabled then enabled again without a restart", () => {
    const h = writersOnly(all);
    h.eqs[2].enabled = false;
    h.emit({ type: "equipment.updated", equipment: h.eqs[2] });
    h.energy("grid", 10);
    go(60);
    h.eqs[2].enabled = true;
    h.emit({ type: "equipment.updated", equipment: h.eqs[2] });
    h.energy("grid", 10);
    go(200);
    expect(h.seconds("grid.energy")).toEqual([0, 60]);
    expect(h.seconds("grid.grid_hp")).toEqual([60]);
  });

  it("lists the equipments once per written minute", () => {
    const h = writersOnly(all);
    h.energy("grid", 10);
    go(119);
    const getAll = vi.spyOn(h.manager, "getAll");
    go(1);
    expect(h.at("grid.energy", 0)).toBe(10);
    expect(getAll).toHaveBeenCalledTimes(1);
  });

  it("has one author for the grid series without a production meter", () => {
    const h = writersOnly({ grid: "main_energy_meter", battery: "home_battery" });
    for (let m = 0; m < 5; m++) {
      h.energy("grid", 10);
      battery(h, -5, m * 60);
      go(60);
    }
    go(120);
    expect(h.at("grid.energy", 120)).toBe(15);
    expect(new Set(h.writes).size).toBe(h.writes.length);
  });

  it("sums the battery's minutes over an aligned window of 30 minutes", () => {
    const h = writersOnly(all);
    for (let m = -1; m < 31; m++) battery(h, 10, m * 60);
    // The plugin's poll, an hour later: both sides, two windows.
    go(3600);
    h.energy("grid", -100, T0);
    h.energy("grid", 50, T0 + 1800);
    h.energy("sun", 900, T0);
    h.energy("sun", 0, T0 + 1800);
    go(180);
    expect(h.at("grid.energy", 0)).toBe(500);
    expect(h.at("sun.autoconso", 0)).toBe(500);
    expect(h.at("sun.injection", 0)).toBe(100);
    expect(h.at("grid.energy", 1800)).toBe(40);
    expect(h.at("grid.battery_from_grid_hp", 1800)).toBe(10);
  });

  it("gives a grid delta the sun and the battery of the minutes it covers", () => {
    const h = writersOnly(all);
    for (let m = 0; m < 5; m++) {
      h.energy("sun", 30);
      battery(h, 20, m * 60);
      go(60);
    }
    h.energy("grid", 0);
    h.energy("sun", 30);
    battery(h, 20, 300);
    go(200);
    expect(h.at("grid.energy", 300)).toBe(60);
    expect(h.at("sun.autoconso", 300)).toBe(60);
  });

  it.each(["grid", "sun"])("without a battery, a disabled %s meter writes nothing early", (id) => {
    const h = writersOnly({ grid: "main_energy_meter", sun: "energy_production_meter" });
    h.energy("grid", -40);
    h.energy("sun", 50);
    go(59);
    vi.setSystemTime((T0 + 61) * 1000);
    const meter = h.eqs.find((e) => e.id === id)!;
    meter.enabled = false;
    h.emit({ type: "equipment.updated", equipment: meter });
    expect(h.writes).toEqual([]);
  });

  it("ignores a counter that a plugin calls `charged`", () => {
    const h = home258(all);
    for (let i = 0; i < 24; i++) {
      h.power(600);
      h.energy("grid", 20 / 6);
      h.energy("battery", 123_456 + i, undefined, "charged");
      go(10);
    }
    go(120);
    expect(h.at("grid.energy", 60)).toBeCloseTo(10, 6);
    expect(h.at("grid.battery_from_grid_hp", 60)).toBeCloseTo(10, 6);
    expect(h.at("battery.charged", 60)).toBeCloseTo(10, 6);
    expect(new Set(h.writes).size).toBe(h.writes.length);
  });

  it("takes the skipped minutes over half an hour, no further", () => {
    const from = (minutes: number) => {
      vi.setSystemTime(T0 * 1000);
      const h = writersOnly(all);
      battery(h, 40, 0);
      go(minutes * 60);
      h.energy("grid", 45);
      go(200);
      return h.at("grid.battery_from_grid_hp", minutes * 60);
    };
    expect(from(29)).toBe(40);
    expect(from(31)).toBe(0);
  });

  it("keeps a submeter's own production out without a production meter", () => {
    const h = writersOnly({ grid: "main_energy_meter", battery: "home_battery" });
    h.add("clamp", "energy_meter");
    h.eqs.at(-1)!.localProduction = true;
    h.bindings.set("clamp", [
      { ...h.bindings.get("clamp")![0]!, alias: "power", category: "power" },
    ]);
    h.energy("clamp", 30, undefined, "production");
    h.energy("grid", 10);
    go(200);
    expect(h.at("grid.energy", 0)).toBe(10);
  });

  it.each([true, false])("a meter's own `grid_hp` (battery: %s)", (withBattery) => {
    const h = new Home({
      grid: "main_energy_meter",
      ...(withBattery ? { battery: "home_battery" } : {}),
    });
    const names = Object.values(GRID_BATTERY_SERIES);
    for (const alias of [...names, "own_counter"]) {
      h.bindings.get("grid")!.push({ ...h.bindings.get("grid")![0]!, id: alias, alias });
    }
    h.history.init();
    for (const alias of [...names, "own_counter"]) h.energy("grid", 123_456, undefined, alias);
    for (const alias of names) h.energy("grid", 123_456, T0, alias);
    go(600);
    h.history.destroy();
    // A live point has no timestamp of its own. Without a battery, a counter of
    // that name is stored as it always was; with one, the writer owns the name.
    const live = h.writes.filter((w) => w.endsWith("@NaN"));
    expect(live).toContain("grid.own_counter@NaN");
    expect(live.length).toBe(withBattery ? 1 : names.length + 1);
    if (withBattery) expect(h.writes).toEqual(live);
  });

  it("does not let the meter's own self-consumption compete with the split", () => {
    const h = writersOnly(all);
    h.energy("sun", 999, T0, "autoconso");
    h.energy("sun", 999, T0, "injection");
    expect(h.points.size).toBe(0);

    const without = writersOnly({ grid: "main_energy_meter", sun: "energy_production_meter" });
    without.energy("sun", 999, T0, "autoconso");
    expect(without.at("sun.autoconso", 0)).toBe(999);
  });
});
