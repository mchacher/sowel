import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EnergyAggregator } from "./energy-aggregator.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { InfluxClient } from "../core/influx-client.js";

const logger = createLogger("silent").logger;

// InfluxDB disconnected: refreshFromInfluxDB early-returns, so the seeded zero
// cumuls (#527) survive and we can assert them without a real InfluxDB.
function offlineInflux(): InfluxClient {
  return {
    getClient: vi.fn(() => null),
    getConfig: vi.fn(() => null),
  } as unknown as InfluxClient;
}

/**
 * Connected InfluxDB whose current-hour raw sum is driven by `hourWh()`. The
 * hour query reads the raw `bucket`; the day-prev / month / year queries read
 * the `-energy-hourly` bucket and return nothing here, so
 * energy_day resolves to exactly the current-hour value. Lets a test flip the
 * live consumption and assert the cached cumul follows.
 */
function influxWithHour(hourWh: () => number): InfluxClient {
  const queryApi = {
    async *iterateRows(flux: string) {
      // Only the raw-bucket (current hour) query yields a value; the derived
      // buckets are addressed by their suffixed names.
      if (flux.includes("-energy-hourly")) return;
      const value = hourWh();
      yield {
        values: [],
        tableMeta: { toObject: () => ({ _value: value }) },
      } as never;
    },
  };
  return {
    getClient: vi.fn(() => ({ getQueryApi: () => queryApi })),
    getConfig: vi.fn(() => ({ org: "org", bucket: "sowel" })),
  } as unknown as InfluxClient;
}

/**
 * Connected InfluxDB that records every Flux query it is handed and rejects an
 * empty range exactly like the real one, so a test can assert both what was
 * asked and that nothing threw.
 */
function influxRecording(queries: string[]): InfluxClient {
  const queryApi = {
    async *iterateRows(flux: string) {
      queries.push(flux);
      const m = /range\(start: ([^,]+), stop: ([^)]+)\)/.exec(flux);
      if (m && m[1] === m[2]) {
        throw new Error(
          "error in building plan while starting program: cannot query an empty range",
        );
      }
      yield { values: [], tableMeta: { toObject: () => ({ _value: 7 }) } } as never;
    },
  };
  return {
    getClient: vi.fn(() => ({ getQueryApi: () => queryApi })),
    getConfig: vi.fn(() => ({ org: "org", bucket: "sowel" })),
  } as unknown as InfluxClient;
}

/** Ranges of the queries issued, as [start, stop] ISO pairs. */
function rangesOf(queries: string[]): Array<[string, string]> {
  return queries.map((q) => {
    const m = /range\(start: ([^,]+), stop: ([^)]+)\)/.exec(q);
    return [m?.[1] ?? "", m?.[2] ?? ""] as [string, string];
  });
}

const power = [{ alias: "power", category: "power", value: 0 }];
const energy = [{ alias: "energy", category: "energy", value: 100 }];
const state = [{ alias: "state", category: "light_state", value: "ON" }];

function managerWith(
  equipments: Array<{ id: string; type: string; dataBindings: unknown[] }>,
): EquipmentManager {
  return {
    getAllWithDetails: vi.fn(() => equipments),
    registerComputedDataProvider: vi.fn(),
    getDataBindingsWithValues: vi.fn((id: string) => {
      const eq = equipments.find((e) => e.id === id);
      return eq?.dataBindings ?? [];
    }),
  } as unknown as EquipmentManager;
}

describe("EnergyAggregator submeter enrolment (#527)", () => {
  let bus: EventBus;

  beforeEach(() => {
    // scheduleRefresh arms a real 60s setTimeout; fake timers keep it from leaking.
    vi.useFakeTimers();
    bus = new EventBus(logger);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("seeds zeroed cumuls for a power-only submeter so its meter UI renders before any consumption", async () => {
    const mgr = managerWith([
      { id: "wh", type: "water_heater", dataBindings: power },
      { id: "meter", type: "energy_meter", dataBindings: [] },
      { id: "lamp", type: "light_onoff", dataBindings: state },
    ]);
    const agg = new EnergyAggregator(mgr, offlineInflux(), bus, logger);
    await agg.start();

    // Metering water_heater: enrolled, cumuls exposed at 0.
    const wh = agg.getComputedDataForEquipment("wh");
    expect(wh.map((e) => e.alias).sort()).toEqual([
      "energy_day",
      "energy_hour",
      "energy_month",
      "energy_year",
    ]);
    expect(wh.every((e) => e.value === 0)).toBe(true);

    // Bare energy_meter still enrolled (declared meter shows 0 until data).
    expect(agg.getComputedDataForEquipment("meter")).toHaveLength(4);

    // A plain light is not an energy source: no cumuls.
    expect(agg.getComputedDataForEquipment("lamp")).toEqual([]);
  });

  it("keeps enrolling energy-binding equipments regardless of type", async () => {
    const mgr = managerWith([{ id: "solar", type: "solar_panel", dataBindings: energy }]);
    const agg = new EnergyAggregator(mgr, offlineInflux(), bus, logger);
    await agg.start();
    // solar_panel is not a submeter, but its energy binding still enrols it.
    expect(agg.getComputedDataForEquipment("solar")).toHaveLength(4);
  });

  it("enrolls a submeter created (and bound) after start, via equipment.updated", async () => {
    const equipments: Array<{ id: string; type: string; dataBindings: unknown[] }> = [];
    const mgr = managerWith(equipments);
    const agg = new EnergyAggregator(mgr, offlineInflux(), bus, logger);
    await agg.start();

    // Not enrolled yet.
    expect(agg.getComputedDataForEquipment("wh2")).toEqual([]);

    // User creates a water_heater then binds its power channel → equipment.updated.
    equipments.push({ id: "wh2", type: "water_heater", dataBindings: power });
    bus.emit({
      type: "equipment.updated",
      equipment: { id: "wh2", type: "water_heater" } as never,
    });

    const wh = agg.getComputedDataForEquipment("wh2");
    expect(wh).toHaveLength(4);
    expect(wh.every((e) => e.value === 0)).toBe(true);
  });

  it("recomputes an idle submeter's cumuls on the hour rollover, not just on energy events (#618)", async () => {
    // Start mid-morning so we know how long until the next hour boundary.
    vi.setSystemTime(new Date(2026, 7, 19, 8, 30, 0));
    const mgr = managerWith([{ id: "wh", type: "water_heater", dataBindings: power }]);

    // Yesterday's consumption is still the current cached value; the heater then
    // goes idle (0 W) and emits no further `energy` events.
    let hourWh = 2920;
    const agg = new EnergyAggregator(
      mgr,
      influxWithHour(() => hourWh),
      bus,
      logger,
    );
    await agg.start();

    expect(agg.getComputedDataForEquipment("wh").find((e) => e.alias === "energy_day")?.value).toBe(
      2920,
    );

    // Real consumption drops to zero. Without a scheduled rollover the cached
    // 2920 would keep being served all through the idle period.
    hourWh = 0;

    // Cross the next hour boundary (08:30 → 09:00 is 30 min away).
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000 + 1000);

    expect(agg.getComputedDataForEquipment("wh").find((e) => e.alias === "energy_day")?.value).toBe(
      0,
    );

    agg.stop();
  });

  it("rolls day/month/year cumuls over the local midnight boundary (#618)", async () => {
    // 23:45 local: the midnight tick must recompute against the new day.
    vi.setSystemTime(new Date(2026, 7, 19, 23, 45, 0));
    const mgr = managerWith([{ id: "wh", type: "water_heater", dataBindings: power }]);

    let hourWh = 2920;
    const agg = new EnergyAggregator(
      mgr,
      influxWithHour(() => hourWh),
      bus,
      logger,
    );
    await agg.start();
    expect(agg.getComputedDataForEquipment("wh").find((e) => e.alias === "energy_day")?.value).toBe(
      2920,
    );

    // New day starts idle.
    hourWh = 0;
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000 + 1000); // cross 00:00

    const cumuls = agg.getComputedDataForEquipment("wh");
    expect(cumuls.find((e) => e.alias === "energy_day")?.value).toBe(0);
    expect(cumuls.find((e) => e.alias === "energy_month")?.value).toBe(0);
    expect(cumuls.find((e) => e.alias === "energy_year")?.value).toBe(0);

    agg.stop();
  });

  it("stop() prevents a rollover refresh in flight from re-arming the timer (#618)", async () => {
    vi.setSystemTime(new Date(2026, 7, 19, 8, 30, 0));
    const mgr = managerWith([{ id: "wh", type: "water_heater", dataBindings: power }]);
    const agg = new EnergyAggregator(
      mgr,
      influxWithHour(() => 0),
      bus,
      logger,
    );
    await agg.start();

    agg.stop();
    // Advancing well past several hour boundaries must fire nothing: no timer
    // should have survived stop(). If one did, this would throw on the cleared
    // Influx client or leave a dangling timer that clearAllTimers would report.
    await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not enrol a bare relay (switch with no metering) on update", async () => {
    const equipments = [{ id: "relay", type: "switch", dataBindings: state }];
    const mgr = managerWith(equipments);
    const agg = new EnergyAggregator(mgr, offlineInflux(), bus, logger);
    await agg.start();

    bus.emit({
      type: "equipment.updated",
      equipment: { id: "relay", type: "switch" } as never,
    });
    expect(agg.getComputedDataForEquipment("relay")).toEqual([]);
  });
});

describe("EnergyAggregator empty ranges (#620)", () => {
  afterEach(() => vi.useRealTimers());

  /** Drive one refresh at a chosen local wall-clock instant. */
  async function refreshAt(iso: string, queries: string[]): Promise<void> {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(iso));
    const bus = new EventBus(logger);
    const agg = new EnergyAggregator(
      managerWith([{ id: "eq-1", type: "energy_meter", dataBindings: energy }]),
      influxRecording(queries),
      bus,
      logger,
    );
    await agg.start();
    bus.emit({
      type: "equipment.data.changed",
      equipmentId: "eq-1",
      alias: "energy",
      value: 1,
      previous: null,
    });
    await vi.advanceTimersByTimeAsync(61_000);
    agg.stop();
  }

  it("never asks InfluxDB for a zero-width range in the first hour of the day", async () => {
    // 00:30 local: today's midnight and the current hour start are the same
    // instant, so the day query used to be range(start: t, stop: t). Flux
    // rejects that, the throw escaped refreshFromInfluxDB, and *every* cumul
    // was dropped — 288 to 812 warnings a night on a live install.
    const queries: string[] = [];
    await refreshAt("2026-08-20T00:30:00", queries);

    expect(queries.length).toBeGreaterThan(0);
    for (const [start, stop] of rangesOf(queries)) expect(start).not.toBe(stop);
  });

  it("never asks for a zero-width range on the 1st of the month", async () => {
    // monthFirst === todayMidnight all day long, not just for an hour.
    const queries: string[] = [];
    await refreshAt("2026-09-01T14:00:00", queries);

    for (const [start, stop] of rangesOf(queries)) expect(start).not.toBe(stop);
  });

  it("never asks for a zero-width range on 1 January", async () => {
    // jan1 === monthFirst === todayMidnight: all three collapse at once.
    const queries: string[] = [];
    await refreshAt("2027-01-01T14:00:00", queries);

    for (const [start, stop] of rangesOf(queries)) expect(start).not.toBe(stop);
  });

  it("still queries every window once the day is under way", async () => {
    const queries: string[] = [];
    await refreshAt("2026-08-20T14:00:00", queries);

    // hour + day-previous-hours + month + year (a refresh may run more than
    // once in the window, so compare distinct queries).
    expect(new Set(queries).size).toBe(4);
    for (const [start, stop] of rangesOf(queries)) expect(start).not.toBe(stop);
  });
});

describe("EnergyAggregator sums, month/year source and throttle", () => {
  afterEach(() => vi.useRealTimers());

  /** InfluxDB answering each query with the given per-series rows (by bucket suffix). */
  function influxRows(queries: string[], rows: (flux: string) => number[]): InfluxClient {
    const queryApi = {
      async *iterateRows(flux: string) {
        queries.push(flux);
        for (const v of rows(flux)) {
          yield { values: [], tableMeta: { toObject: () => ({ _value: v }) } } as never;
        }
      },
    };
    return {
      getClient: vi.fn(() => ({ getQueryApi: () => queryApi })),
      getConfig: vi.fn(() => ({ org: "org", bucket: "sowel" })),
    } as unknown as InfluxClient;
  }

  function cumulOf(agg: EnergyAggregator, alias: string): number | undefined {
    return agg.getComputedDataForEquipment("eq-1").find((e) => e.alias === alias)?.value;
  }

  async function start(influx: InfluxClient, bus: EventBus) {
    const agg = new EnergyAggregator(
      managerWith([{ id: "eq-1", type: "energy_meter", dataBindings: energy }]),
      influx,
      bus,
      logger,
    );
    await agg.start();
    return agg;
  }

  const ping = (bus: EventBus) =>
    bus.emit({
      type: "equipment.data.changed",
      equipmentId: "eq-1",
      alias: "energy",
      value: 1,
      previous: null,
    });

  it("adds the series of an equipment that changed zone, and never goes negative", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 14, 0, 0));
    const bus = new EventBus(logger);
    const hourly = await start(
      influxRows([], (f) => (f.includes("-energy-hourly") ? [] : [100, 50])),
      bus,
    );
    expect(cumulOf(hourly, "energy_hour")).toBe(150);
    hourly.stop();

    const negative = await start(
      influxRows([], (f) => (f.includes("-energy-hourly") ? [] : [-30])),
      bus,
    );
    expect(cumulOf(negative, "energy_hour")).toBe(0);
    negative.stop();
  });

  it("sums month and year from the hourly bucket on local midnights", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 0, 30, 0));
    const queries: string[] = [];
    const agg = await start(
      influxRows(queries, () => [10]),
      new EventBus(logger),
    );
    agg.stop();

    expect(queries.some((q) => q.includes("-energy-daily"))).toBe(false);
    const midnight = new Date(2026, 7, 20).toISOString();
    const month = queries.find((q) => q.includes(`start: ${new Date(2026, 7, 1).toISOString()}`));
    const year = queries.find((q) => q.includes(`start: ${new Date(2026, 0, 1).toISOString()}`));
    for (const q of [month, year]) {
      expect(q).toContain('from(bucket: "sowel-energy-hourly")');
      expect(q).toContain(`stop: ${midnight}`);
    }
  });

  it("throttles to one refresh per minute under constant events, and caches the previous days", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 14, 0, 0));
    const queries: string[] = [];
    const bus = new EventBus(logger);
    const agg = await start(
      influxRows(queries, () => [1]),
      bus,
    );
    queries.length = 0;

    // An event every second for 3 minutes: the timer fires at 60 s, 120 s, 180 s
    // even though it is never quiet.
    for (let i = 0; i < 180; i++) {
      ping(bus);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    const hourQueries = queries.filter((q) => q.includes('from(bucket: "sowel")'));
    expect(hourQueries.length).toBe(3);
    // month + year read once at start; 3 min < 10 min TTL so none since.
    expect(
      queries.filter((q) => q.includes("start: " + new Date(2026, 0, 1).toISOString())),
    ).toHaveLength(0);

    // Past the TTL the sums are read again.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    ping(bus);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(
      queries.filter((q) => q.includes("start: " + new Date(2026, 0, 1).toISOString())).length,
    ).toBeGreaterThan(0);
    agg.stop();
  });

  it("drops the cached previous days when the local day changes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 23, 50, 0));
    const queries: string[] = [];
    const agg = await start(
      influxRows(queries, () => [1]),
      new EventBus(logger),
    );
    const yearStart = `start: ${new Date(2026, 0, 1).toISOString()}`;
    const before = queries.filter((q) => q.includes(yearStart)).length;
    expect(before).toBe(1);

    // The hourly rollover at midnight refreshes everything, well inside the TTL.
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(queries.filter((q) => q.includes(yearStart)).length).toBe(2);
    agg.stop();
  });
});
