import { describe, it, expect } from "vitest";
import {
  METERING_RELAY_TYPES,
  hasMeteringBinding,
  isMeteringSwitch,
  isSubmeterEquipment,
} from "./metering.js";

const power = [{ alias: "power", category: "power", type: "number" }];
const energy = [{ alias: "energy", category: "energy", type: "number" }];
const state = [{ alias: "state", category: "on_off_state", type: "boolean" }];
const battery = [{ alias: "battery", category: "battery", type: "number" }];
// An on/off switch mis-categorised as `power` (Panasonic AC, media_player): a
// STATE, not a measurement. Must not count as a metering channel (#523).
const booleanPower = [{ alias: "power", category: "power", type: "boolean" }];

// Spec 156 — a UPS reports its load as a PERCENTAGE of nominal power, under
// its own category. It must never reach the energy path.
const upsLoad = [
  { alias: "status", category: "ups_status", type: "text" },
  { alias: "battery", category: "battery", type: "number" },
  { alias: "load", category: "ups_load", type: "number" },
  { alias: "input_voltage", category: "voltage", type: "number" },
];

describe("metering helpers (spec 129 / #523)", () => {
  it("hasMeteringBinding detects NUMERIC power or energy channels", () => {
    expect(hasMeteringBinding(power)).toBe(true);
    expect(hasMeteringBinding(energy)).toBe(true);
    expect(hasMeteringBinding([...state, ...battery])).toBe(false);
    expect(hasMeteringBinding([])).toBe(false);
    // #523 numeric gate: a boolean on/off `power` is not a measurement.
    expect(hasMeteringBinding(booleanPower)).toBe(false);
    // Absent type stays lenient (bare callers/tests) — treated as numeric.
    expect(hasMeteringBinding([{ alias: "power", category: "power" }])).toBe(true);
  });

  it("isMeteringSwitch: switch/water_heater card concern is unchanged (spec 129)", () => {
    expect(isMeteringSwitch("switch", power)).toBe(true);
    expect(isMeteringSwitch("switch", energy)).toBe(true);
    expect(isMeteringSwitch("switch", state)).toBe(false); // bare relay
    expect(isMeteringSwitch("light_onoff", power)).toBe(false); // not a relay type
    expect(isMeteringSwitch("energy_meter", power)).toBe(false); // not a relay type
    expect(isMeteringSwitch("water_heater", power)).toBe(true); // #521
    expect(isMeteringSwitch("water_heater", state)).toBe(false);
  });

  it("isSubmeterEquipment: ANY numeric-metered load except house/production (#523)", () => {
    // The headline: a metering thermostat (the AC on its clamp) now enrols.
    expect(isSubmeterEquipment("thermostat", power)).toBe(true);
    // Numeric gate: the thermostat's own boolean on/off must NOT enrol it.
    expect(isSubmeterEquipment("thermostat", booleanPower)).toBe(false);

    // Other generic metered loads enrol without a per-type whitelist.
    expect(isSubmeterEquipment("appliance", power)).toBe(true);
    expect(isSubmeterEquipment("pool_pump", energy)).toBe(true);
    expect(isSubmeterEquipment("light_dimmable", power)).toBe(true);

    // Still-valid prior cases.
    expect(isSubmeterEquipment("energy_meter", power)).toBe(true);
    expect(isSubmeterEquipment("switch", power)).toBe(true);
    expect(isSubmeterEquipment("water_heater", power)).toBe(true); // #521
    // A declared energy_meter qualifies on type alone (card renders at 0, #527).
    expect(isSubmeterEquipment("energy_meter", [])).toBe(true);

    // A non-meter load with no numeric channel does not enrol.
    expect(isSubmeterEquipment("thermostat", [])).toBe(false);
    expect(isSubmeterEquipment("switch", state)).toBe(false);
    expect(isSubmeterEquipment("media_player", booleanPower)).toBe(false);
    // Spec 256 — the same TV on a metering plug: its watts enrol it.
    const onOff = { alias: "state", category: "on_off_state", type: "boolean" };
    expect(isSubmeterEquipment("media_player", [onOff])).toBe(false);
    expect(isSubmeterEquipment("media_player", [onOff, ...power])).toBe(true);
    // The real old-vs-new regression guard: under the OLD code a metering
    // `switch` with a boolean `power` was a submeter (no numeric gate); the
    // #523 numeric gate now excludes it.
    expect(isSubmeterEquipment("switch", booleanPower)).toBe(false);

    // Spec 156 — a UPS bound to its own telemetry carries no numeric power or
    // energy channel: `ups_load` is a percentage, and the two voltages are not
    // measurements of consumption. It stays out of the house breakdown without
    // needing an entry in NON_SUBMETER_TYPES.
    expect(isSubmeterEquipment("ups", upsLoad)).toBe(false);
    // But `ups` is deliberately NOT blocklisted: a metering plug placed
    // upstream of a UPS is a real measured load and should enrol.
    expect(isSubmeterEquipment("ups", power)).toBe(true);

    // Spec 182 — a charger with its live power is a submeter, and a metering
    // relay type (its cards show the live power).
    expect(isSubmeterEquipment("ev_charger", power)).toBe(true);
    expect(METERING_RELAY_TYPES.has("ev_charger")).toBe(true);

    // Spec 183 — a car never counts, even if a plugin publishes its power:
    // the charger measures that energy.
    expect(isSubmeterEquipment("electric_vehicle", power)).toBe(false);

    // Spec 258 — a home battery stores: a stray power reading does not enrol it.
    expect(isSubmeterEquipment("home_battery", power)).toBe(false);

    // The three exclusions: house total + production must never be submeters.
    expect(isSubmeterEquipment("main_energy_meter", power)).toBe(false);
    expect(isSubmeterEquipment("energy_production_meter", power)).toBe(false);
    expect(isSubmeterEquipment("solar_panel", power)).toBe(false);
  });
});
