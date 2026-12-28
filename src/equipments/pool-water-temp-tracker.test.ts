import Database from "better-sqlite3";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../core/logger.js";
import { applyMigrations } from "../test-helpers/migrations.js";
import {
  PoolWaterTempTracker,
  decideActive,
  evaluateEffectiveWaterTemperature,
  numberOf,
  poolWaterSources,
} from "./pool-water-temp-tracker.js";

const HOUR_MS = 60 * 60 * 1000;

describe("decideActive", () => {
  it("uses filtration when bound (string ON)", () => {
    expect(decideActive("ON", "OFF")).toBe(true);
  });
  it("uses filtration when bound (string OFF)", () => {
    expect(decideActive("OFF", "SMART")).toBe(false);
  });
  it("uses filtration when bound (boolean)", () => {
    expect(decideActive(true, "OFF")).toBe(true);
    expect(decideActive(false, "SMART")).toBe(false);
  });
  it("falls back to mode when filtration not bound", () => {
    expect(decideActive(undefined, "SMART")).toBe(true);
    expect(decideActive(undefined, "OFF")).toBe(false);
  });
  it("returns true when neither signal bound", () => {
    expect(decideActive(undefined, undefined)).toBe(true);
  });
});

const PAC = "heat pump";
const water = {
  alias: "temperature",
  category: "pool_water_temperature",
  deviceId: PAC,
  value: 26,
};
const mode = { alias: "mode", category: "appliance_state", deviceId: PAC, value: "SMART" };
const relay = (alias: string, value = "OFF", deviceId = "relays") => ({
  alias,
  category: "on_off_state",
  deviceId,
  value,
});
type Readings = Parameters<typeof poolWaterSources>[0];
const sourcesOf = (...bindings: object[]) => poolWaterSources(bindings as unknown as Readings);

describe("poolWaterSources", () => {
  it("takes the relay the form binds as `state` for the filtration pump (#1642)", () => {
    expect(sourcesOf(water, mode, relay("state"))).toEqual({
      water,
      mode,
      filtration: relay("state"),
    });
  });

  it("prefers the reading named `filtration_state`", () => {
    expect(sourcesOf(relay("state"), relay("filtration_state")).filtration?.alias).toBe(
      "filtration_state",
    );
  });

  it("chooses no relay among several, nor the heat pump's own", () => {
    expect(sourcesOf(water, relay("power1"), relay("power2")).filtration).toBeUndefined();
    expect(sourcesOf(water, relay("state", "ON", PAC)).filtration).toBeUndefined();
    // What a recipe adds to the equipment has no device.
    expect(sourcesOf(water, relay("state"), relay("held", "ON", "")).filtration?.alias).toBe(
      "state",
    );
  });

  it("finds the water and the mode by category, else by alias", () => {
    const named = { ...water, alias: "water_temperature" };
    expect(sourcesOf(named, { ...mode, alias: "running" })).toMatchObject({
      water: named,
      mode: { alias: "running" },
    });
    const bare = { ...water, category: "generic" };
    expect(sourcesOf(bare).water).toEqual(bare);
  });
});

describe("numberOf", () => {
  it("reads a number, or a text that is one", () => {
    expect([22, "25.5", "", "SMART", true, undefined].map(numberOf)).toEqual([
      22,
      25.5,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("PoolWaterTempTracker", () => {
  let now: number;
  let bindings: object[];
  let listeners: ((event: object) => void)[];
  let sent: { alias: string; value: unknown }[];
  let tracker: PoolWaterTempTracker;
  const db = new Database(":memory:");
  const start = () => {
    tracker = new PoolWaterTempTracker(
      db,
      {
        on: (listener: (event: object) => void) => {
          listeners.push(listener);
          return () => {};
        },
        emit: (event: { alias: string; value: unknown }) => sent.push(event),
      } as never,
      {
        getById: () => ({ type: "pool_heat_pump" }),
        getDataBindingsWithValues: () => bindings,
      } as never,
      createLogger("silent").logger,
    );
    tracker.start();
  };
  const shown = () => tracker.getComputedDataForEquipment("pool")[0].value;
  const change = (alias: string) =>
    listeners.forEach((l) => l({ type: "equipment.data.changed", equipmentId: "pool", alias }));

  beforeAll(() => applyMigrations(db));
  beforeEach(() => {
    now = Date.UTC(2026, 11, 28, 12);
    vi.spyOn(Date, "now").mockImplementation(() => now);
    db.pragma("foreign_keys = OFF");
    db.exec("DELETE FROM pool_water_temp_state");
    listeners = [];
    sent = [];
    start();
  });
  afterEach(() => {
    tracker.stop();
    vi.restoreAllMocks();
  });

  it("keeps the last temperature of flowing water for 24 h, then none, whatever the mode", () => {
    bindings = [water, mode, relay("state", "ON")];
    expect(shown()).toBe(26);
    // The pump stops; the probe then measures the pipe, the heat pump still says SMART.
    bindings = [{ ...water, value: 10.5 }, mode, relay("state", "OFF")];
    now += 23 * HOUR_MS;
    expect(shown()).toBe(26);
    now += 2 * HOUR_MS;
    expect(shown()).toBeNull();
    bindings = [{ ...water, value: 24 }, mode, relay("state", "ON")];
    expect(shown()).toBe(24);
  });

  it("waits for a reading taken since the pump started", () => {
    const at = (ms: number) => new Date(ms).toISOString();
    bindings = [{ ...water, lastUpdated: at(now) }, mode, relay("state", "ON")];
    expect(shown()).toBe(26);
    // In the pipe, before the pump starts again.
    const pipe = { ...water, value: 10.5, lastUpdated: at(now + HOUR_MS) };
    const started = { ...relay("state", "ON"), lastChanged: at(now + 2 * HOUR_MS) };
    now += 2 * HOUR_MS;
    bindings = [pipe, mode, started];
    expect(shown()).toBe(26);
    bindings = [{ ...water, value: 25, lastUpdated: at(now + 60_000) }, mode, started];
    now += 60_000;
    expect(shown()).toBe(25);
  });

  it("drops the temperature of a probe silent for 24 h, even with the pump on", () => {
    // As the database writes it.
    const lastUpdated = "2026-12-28 11:00:00Z";
    bindings = [{ ...water, lastUpdated }, mode, relay("state", "ON")];
    expect(shown()).toBe(26);
    now += 24 * HOUR_MS;
    expect(shown()).toBeNull();
  });

  it("remembers it across a restart", () => {
    bindings = [water, mode, relay("state", "ON")];
    shown();
    tracker.stop();
    bindings = [{ ...water, value: 10.5 }, mode, relay("state", "OFF")];
    start();
    expect(shown()).toBe(26);
  });

  it("tells the screens when the pump, the water or the mode changes, and only then", () => {
    bindings = [water, mode, relay("state", "ON")];
    ["state", "temperature", "mode"].forEach(change);
    expect(sent).toHaveLength(3);
    expect(sent[0]).toMatchObject({ alias: "effective_water_temperature", value: 26 });
    ["setpoint", "effective_water_temperature"].forEach(change);
    expect(sent).toHaveLength(3);
  });
});

describe("evaluateEffectiveWaterTemperature", () => {
  const baseNow = new Date("2026-05-01T12:00:00Z").getTime();

  it("filtration bound + ON → live water, cache updated", () => {
    const r = evaluateEffectiveWaterTemperature({
      water: 22.0,
      filtration: "ON",
      mode: "OFF",
      prior: { lastActiveValue: null, lastActiveTs: null },
      now: baseNow,
    });
    expect(r.effective).toBe(22.0);
    expect(r.next.lastActiveValue).toBe(22.0);
    expect(r.next.lastActiveTs).toBe(baseNow);
  });

  it("filtration bound + OFF, last active 1h ago → frozen", () => {
    const prior = { lastActiveValue: 21.5, lastActiveTs: baseNow - 1 * HOUR_MS };
    const r = evaluateEffectiveWaterTemperature({
      water: 18.0,
      filtration: "OFF",
      mode: "OFF",
      prior,
      now: baseNow,
    });
    expect(r.effective).toBe(21.5);
    expect(r.next).toBe(prior);
  });

  it("filtration bound + OFF, last active 25h ago → null", () => {
    const prior = { lastActiveValue: 21.5, lastActiveTs: baseNow - 25 * HOUR_MS };
    const r = evaluateEffectiveWaterTemperature({
      water: 18.0,
      filtration: "OFF",
      mode: "OFF",
      prior,
      now: baseNow,
    });
    expect(r.effective).toBeNull();
    expect(r.next).toBe(prior);
  });

  it("filtration not bound, mode=SMART → live water, cache updated", () => {
    const r = evaluateEffectiveWaterTemperature({
      water: 22.0,
      filtration: undefined,
      mode: "SMART",
      prior: { lastActiveValue: null, lastActiveTs: null },
      now: baseNow,
    });
    expect(r.effective).toBe(22.0);
    expect(r.next.lastActiveTs).toBe(baseNow);
  });

  it("filtration not bound, mode=OFF, last active 1h ago → frozen", () => {
    const prior = { lastActiveValue: 21.5, lastActiveTs: baseNow - 1 * HOUR_MS };
    const r = evaluateEffectiveWaterTemperature({
      water: 18.0,
      filtration: undefined,
      mode: "OFF",
      prior,
      now: baseNow,
    });
    expect(r.effective).toBe(21.5);
  });

  it("filtration not bound, mode=OFF, last active 25h ago → null", () => {
    const prior = { lastActiveValue: 21.5, lastActiveTs: baseNow - 25 * HOUR_MS };
    const r = evaluateEffectiveWaterTemperature({
      water: 18.0,
      filtration: undefined,
      mode: "OFF",
      prior,
      now: baseNow,
    });
    expect(r.effective).toBeNull();
  });

  it("active but water is null → keeps prior cache and returns prior value (within window)", () => {
    const prior = { lastActiveValue: 21.5, lastActiveTs: baseNow - 1 * HOUR_MS };
    const r = evaluateEffectiveWaterTemperature({
      water: null,
      filtration: "ON",
      mode: "SMART",
      prior,
      now: baseNow,
    });
    // active+null is treated as "no fresh sample, keep cache"
    expect(r.effective).toBe(21.5);
    expect(r.next).toBe(prior);
  });
});
