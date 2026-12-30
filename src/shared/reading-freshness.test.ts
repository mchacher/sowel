import { describe, it, expect } from "vitest";
import {
  BUDGET_CEILING_MS,
  BUDGET_FLOOR_MS,
  BUDGET_LEARNING_MS,
  classifyPowerReading,
  freshnessBudgetFor,
  LIVE_POWER_ALIASES,
  livePowerBindingOf,
  resolveFreshnessBudget,
  FROZEN_READING_MS,
  isReadingCurrent,
  parseReadingTime,
  powerReportedAt,
  SUBMETER_FRESHNESS_MS,
  SUBMETER_FRESHNESS_SLOW_MS,
} from "./reading-freshness.js";

const NOW = Date.parse("2026-08-30T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("freshnessBudgetFor", () => {
  it("gives a declared meter the engine's own electrical window", () => {
    expect(freshnessBudgetFor("energy_meter")).toBe(SUBMETER_FRESHNESS_MS);
    expect(freshnessBudgetFor("main_energy_meter")).toBe(SUBMETER_FRESHNESS_MS);
    expect(SUBMETER_FRESHNESS_MS).toBe(2 * 60 * 1000);
  });

  it("gives everything else the looser one", () => {
    // A water_heater or thermostat carrying a power channel is not a meter,
    // and its source may legitimately be a 300 s poller.
    for (const t of ["water_heater", "thermostat", "appliance", "switch", "media_player"]) {
      expect(freshnessBudgetFor(t)).toBe(SUBMETER_FRESHNESS_SLOW_MS);
    }
  });

  it("keeps the loose budget above twice the slowest supported cadence", () => {
    // SmartThings, Legrand, Panasonic Comfort Cloud and MCZ Maestro all
    // default to polling every 300 s. A budget below 600 s makes a healthy
    // appliance flicker on every cycle.
    expect(SUBMETER_FRESHNESS_SLOW_MS).toBeGreaterThanOrEqual(2 * 300 * 1000);
  });
});

describe("parseReadingTime", () => {
  it("accepts both timestamp spellings the API emits", () => {
    expect(parseReadingTime("2026-05-27 08:00:00Z")).toBe(parseReadingTime("2026-05-27T08:00:00Z"));
  });

  it("returns null when there is nothing to parse", () => {
    expect(parseReadingTime(null)).toBeNull();
    expect(parseReadingTime(undefined)).toBeNull();
    expect(parseReadingTime("")).toBeNull();
    expect(parseReadingTime("not-a-date")).toBeNull();
  });
});

describe("isReadingCurrent", () => {
  it("accepts a reading inside the budget and refuses one past it", () => {
    expect(isReadingCurrent(ago(60_000), "energy_meter", NOW)).toBe(true);
    expect(isReadingCurrent(ago(SUBMETER_FRESHNESS_MS), "energy_meter", NOW)).toBe(true);
    expect(isReadingCurrent(ago(SUBMETER_FRESHNESS_MS + 1), "energy_meter", NOW)).toBe(false);
  });

  it("does not flag a 300 s poller on a non-meter type", () => {
    // The two rows in the #744 snapshot: Lave-linge and TV, both at 270 s,
    // both fed by one SmartThings poll, both fine.
    expect(isReadingCurrent(ago(270_000), "appliance", NOW)).toBe(true);
    expect(isReadingCurrent(ago(270_000), "media_player", NOW)).toBe(true);
  });

  it("still catches the two readings #744 was about", () => {
    // A water heater 13.5 minutes behind while drawing 560 W, and a wood stove
    // 124 days behind, both reporting stale: false to the engine.
    expect(isReadingCurrent(ago(944_000), "water_heater", NOW)).toBe(false);
    expect(isReadingCurrent(ago(124 * 24 * 3600 * 1000), "thermostat", NOW)).toBe(false);
  });

  it("treats an absent or unparseable timestamp as no evidence of age", () => {
    // Same reading as the backend: a binding that has never reported is not
    // stale. Guessing "old" here would blank a value on first boot.
    expect(isReadingCurrent(null, "energy_meter", NOW)).toBe(true);
    expect(isReadingCurrent("nonsense", "energy_meter", NOW)).toBe(true);
  });
});

describe("classifyPowerReading", () => {
  const base = { equipmentType: "water_heater", now: NOW };

  it("calls a fresh numeric reading current", () => {
    expect(
      classifyPowerReading({ ...base, status: "online", value: 560, lastUpdated: ago(30_000) }),
    ).toBe("current");
  });

  it("calls an aged one stale", () => {
    expect(
      classifyPowerReading({ ...base, status: "online", value: 0, lastUpdated: ago(944_000) }),
    ).toBe("stale");
  });

  it("reports offline BEFORE looking at the age", () => {
    // The whole point of sharing this: the first draft of #832 judged the API
    // feed on age alone, so an offline water heater with a 30-second-old
    // 560 W reading shipped as "current" while the web breakdown, judging the
    // same equipment, said "offline". One appliance, one instant, two answers.
    expect(
      classifyPowerReading({ ...base, status: "offline", value: 560, lastUpdated: ago(30_000) }),
    ).toBe("offline");
    // And it stays offline for an aged reading too: offline is the more
    // specific fact, and "outdated" would send the reader after a reporting
    // interval instead of a dead radio.
    expect(
      classifyPowerReading({ ...base, status: "offline", value: 560, lastUpdated: ago(944_000) }),
    ).toBe("offline");
  });

  it("calls a degraded equipment by its reading, not its status", () => {
    // Degraded is about the equipment as a whole; this particular reading is
    // current, so it counts.
    expect(
      classifyPowerReading({ ...base, status: "degraded", value: 800, lastUpdated: ago(30_000) }),
    ).toBe("current");
  });

  it("ignores the value's own age until a caller asks for it (#881)", () => {
    // Opt-in: a surface that has not been taught the difference between
    // silence and a stuck value never receives a verdict it would mishandle.
    expect(
      classifyPowerReading({
        ...base,
        status: "online",
        value: 560,
        lastUpdated: ago(30_000),
      }),
    ).toBe("current");
  });

  it("calls a still-arriving reading frozen once its value stops moving (#881)", () => {
    // The failure no timestamp can see: messages thirty seconds old, carrying
    // watts identical to the full precision for twenty minutes.
    expect(
      classifyPowerReading({
        ...base,
        status: "online",
        value: 560,
        lastUpdated: ago(30_000),
        lastChanged: ago(FROZEN_READING_MS + 60_000),
      }),
    ).toBe("frozen");
  });

  it("lets an inverter sit on its clipping plateau (#881 review)", () => {
    // A string inverter capped at its AC limit publishes the same watts for as
    // long as the sun holds. Half an hour of it is a clear noon, not a fault.
    expect(
      classifyPowerReading({
        ...base,
        status: "online",
        value: 3000,
        lastUpdated: ago(30_000),
        lastChanged: ago(30 * 60_000),
      }),
    ).toBe("current");
    expect(FROZEN_READING_MS).toBeGreaterThanOrEqual(60 * 60 * 1000);
  });

  it("leaves an unchanging zero alone", () => {
    // A production meter at night holds exactly 0 W for hours, and so does a
    // stuck one. The value cannot tell them apart, so it does not try.
    expect(
      classifyPowerReading({
        ...base,
        status: "online",
        value: 0,
        lastUpdated: ago(30_000),
        lastChanged: ago(FROZEN_READING_MS * 10),
      }),
    ).toBe("current");
  });

  it("prefers silence to a stuck value when both apply", () => {
    // Nothing has arrived; the value not moving is a consequence of that, not
    // a second fact worth its own sentence.
    expect(
      classifyPowerReading({
        ...base,
        status: "online",
        value: 560,
        lastUpdated: ago(SUBMETER_FRESHNESS_SLOW_MS + 60_000),
        lastChanged: ago(FROZEN_READING_MS * 3),
      }),
    ).toBe("stale");
  });

  it("treats an unparseable change timestamp as no evidence", () => {
    expect(
      classifyPowerReading({
        ...base,
        status: "online",
        value: 560,
        lastUpdated: ago(30_000),
        lastChanged: null,
      }),
    ).toBe("current");
  });

  it("reports missing when there is no numeric reading to judge", () => {
    expect(
      classifyPowerReading({ ...base, status: "online", value: undefined, lastUpdated: null }),
    ).toBe("missing");
    // A boolean `power` is a STATE, not a measurement (SmartThings on/off).
    expect(
      classifyPowerReading({ ...base, status: "online", value: true, lastUpdated: ago(1_000) }),
    ).toBe("missing");
  });
});

// ============================================================
// Spec 175 — the budget comes from the source's cadence
// ============================================================

describe("resolveFreshnessBudget (spec 175)", () => {
  it("floors a streaming source at two minutes", () => {
    // 2.5 x 1 s is 2.5 s: one dropped MQTT message would paint the page stale.
    expect(resolveFreshnessBudget({ observedMs: 1000 })).toBe(BUDGET_FLOOR_MS);
    expect(BUDGET_FLOOR_MS).toBe(2 * 60 * 1000);
  });

  it("gives a 300 s source twelve and a half minutes", () => {
    expect(resolveFreshnessBudget({ observedMs: 300_000 })).toBe(750_000);
  });

  it("caps a very slow source at half an hour", () => {
    expect(resolveFreshnessBudget({ observedMs: 3_600_000 })).toBe(BUDGET_CEILING_MS);
    expect(BUDGET_CEILING_MS).toBe(30 * 60 * 1000);
  });

  it("uses what the integration declares when nothing is observed yet", () => {
    expect(resolveFreshnessBudget({ observedMs: null, declaredMs: 300_000 })).toBe(750_000);
  });

  it("prefers what the source does over what its plugin claims", () => {
    // A plugin polling every 300 s whose upstream API refreshes hourly is
    // described by its arrivals, not by its timer — and the other way round.
    expect(resolveFreshnessBudget({ observedMs: 60_000, declaredMs: 300_000 })).toBe(150_000);
  });

  it("falls back to the learning window when neither is known", () => {
    expect(resolveFreshnessBudget({})).toBe(BUDGET_LEARNING_MS);
    expect(resolveFreshnessBudget({ observedMs: null, declaredMs: null })).toBe(BUDGET_LEARNING_MS);
    expect(BUDGET_LEARNING_MS).toBe(10 * 60 * 1000);
  });

  it("treats a nonsensical cadence as no information", () => {
    expect(resolveFreshnessBudget({ observedMs: 0 })).toBe(BUDGET_LEARNING_MS);
    expect(resolveFreshnessBudget({ observedMs: -5 })).toBe(BUDGET_LEARNING_MS);
    expect(resolveFreshnessBudget({ observedMs: Number.NaN })).toBe(BUDGET_LEARNING_MS);
  });

  it("no longer offers `demand_5min` as a live power alias", () => {
    // No plugin in the registry has ever produced that alias; its only
    // declaration in this repository's history was a test fixture (#883).
    expect([...LIVE_POWER_ALIASES]).toEqual(["power"]);
  });
});

describe("livePowerBindingOf (#1621)", () => {
  const b = (alias: string, category = "power") => ({ alias, category });

  it("prefers the live power over a Legrand meter's half-hour average", () => {
    expect(livePowerBindingOf([b("demand_30min"), b("energy", "energy"), b("power")])?.alias).toBe(
      "power",
    );
  });

  it("keeps a power bound under another alias", () => {
    expect(livePowerBindingOf([b("clamp"), b("state", "on_off_state")])?.alias).toBe("clamp");
  });

  it("prefers a reading in watts to an on/off still named `power`", () => {
    expect(livePowerBindingOf([b("power", "on_off_state"), b("watts")])?.alias).toBe("watts");
  });

  it("answers nothing without a power", () => {
    expect(livePowerBindingOf([b("energy", "energy")])).toBeUndefined();
  });
});

describe("powerReportedAt (#1736)", () => {
  const reading = (category: string, value: unknown, ageMs: number, deviceId = "solar") => ({
    alias: category,
    category,
    value,
    deviceId,
    lastUpdated: ago(ageMs),
  });
  const quiet = reading("power", 0, 4 * 60_000);
  const counting = reading("energy", 0, 20_000);

  it("dates the 0 W of panels at rest from the energy counter still arriving", () => {
    expect(powerReportedAt("energy_production_meter", quiet, [quiet, counting])).toBe(ago(20_000));
  });

  it("keeps the reading's own date when the counter is the older one", () => {
    const old = reading("energy", 0, 9 * 60_000);
    expect(powerReportedAt("energy_production_meter", quiet, [quiet, old])).toBe(ago(4 * 60_000));
  });

  it("vouches for no other value, and on no other equipment", () => {
    const producing = reading("power", 1200, 4 * 60_000);
    expect(powerReportedAt("energy_production_meter", producing, [producing, counting])).toBe(
      ago(4 * 60_000),
    );
    // The water heater of #744: an old 0 W says nothing of its draw.
    for (const type of ["water_heater", "energy_meter", "main_energy_meter"]) {
      expect(powerReportedAt(type, quiet, [quiet, counting]), type).toBe(ago(4 * 60_000));
    }
  });

  it("hears only the energy of the same device", () => {
    const elsewhere = reading("energy", 0, 1_000, "grid");
    const signal = reading("signal_strength", -60, 1_000);
    expect(powerReportedAt("energy_production_meter", quiet, [quiet, elsewhere, signal])).toBe(
      ago(4 * 60_000),
    );
  });

  it("takes the noise of a counter at rest for nothing, but not the energy of the day", () => {
    for (const wh of [-0.01, 0, 0.02]) {
      const noise = reading("energy", wh, 20_000);
      expect(powerReportedAt("energy_production_meter", quiet, [quiet, noise]), `${wh}`).toBe(
        ago(20_000),
      );
    }
    // The power channel died: its 0 W is contradicted, never confirmed.
    const day = reading("energy", 35, 20_000);
    expect(powerReportedAt("energy_production_meter", quiet, [quiet, day])).toBe(ago(4 * 60_000));
  });

  it("asks nothing of a lifetime total", () => {
    const total = { ...reading("energy", 0, 20_000), alias: "energy_forward" };
    expect(powerReportedAt("energy_production_meter", quiet, [quiet, total])).toBe(ago(4 * 60_000));
  });

  it("dates nothing that never reported", () => {
    const never = { ...quiet, lastUpdated: null };
    expect(powerReportedAt("energy_production_meter", never, [never, counting])).toBeNull();
  });
});
