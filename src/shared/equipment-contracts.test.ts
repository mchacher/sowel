import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeBindingPlan, type PlannableDevice } from "./binding-plan.js";
import { DATA_CATEGORIES, ORDER_CATEGORIES } from "./category-table.js";
import {
  EQUIPMENT_CONTRACTS,
  contractData,
  contractNames,
  contractOrders,
} from "./equipment-contracts.js";
import { currentCategory, currentOrderCategory } from "./former-names.js";
import type { DeviceData, DeviceOrder, EquipmentType } from "./types.js";

const TYPES = Object.keys(EQUIPMENT_CONTRACTS) as EquipmentType[];

/** What the category does not say, and the rest of the device does. */
const TOLD_BY_THE_DEVICE: ReadonlySet<string> = new Set([
  // The state beside an on/off order, from a plugin that gives it no category.
  "data generic: esphome switch/relay",
  // A Somfy RTS relay: one impulse, for a gate or a light.
  "order gate_trigger: somfy-rts gate/gate_trigger",
  // Stored as `operation_mode` on the binding: only the type tells (`former-names.ts`).
  "data appliance_state: polytropic_master heat pump/mode",
  // The total of one panel of a micro-inverter, found by its channel.
  "data generic: apsystems micro-inverter/ch1_energy_total",
]);

interface Published {
  devices: Record<string, { data: DeviceData[]; orders?: DeviceOrder[] }>;
}

/** Every device the published plugins declare, as Sowel stores it. */
const DEVICES: PlannableDevice[] = Object.entries(
  JSON.parse(
    readFileSync(new URL("./__fixtures__/plugin-declarations.json", import.meta.url), "utf8"),
  ) as Record<string, Published>,
).flatMap(([plugin, { devices }]) =>
  Object.entries(devices).map(([name, d]) => ({
    id: name,
    name: `${plugin} ${name}`,
    data: d.data.map((x) => ({ ...x, id: x.key, category: currentCategory(x.category, x.type) })),
    orders: (d.orders ?? []).map((x) => ({
      ...x,
      id: x.key,
      category: currentOrderCategory(x.category),
    })),
  })),
);

/**
 * Released with 1.109.0. Recipes, modes, buttons, charts and notifications name
 * a role: one may be added here, none renamed or removed.
 */
const RELEASED: Record<EquipmentType, string> = {
  light_onoff: "state",
  light_dimmable: "state brightness",
  light_color: "state brightness color color_temp",
  switch: "state solar_state solar power energy voltage current",
  button: "action battery",
  shutter: "state position",
  awning: "state position",
  door: "state position",
  window: "state position",
  gate: "command contact state",
  pool_cover: "state position cover_state",
  sensor:
    "occupancy sensitivity contact water_leak smoke temperature humidity pressure illuminance co2 voc noise battery",
  weather: "temperature humidity pressure wind_strength rain noise battery",
  weather_forecast: "j1_condition j1_temp_max j1_rain_prob j1_wind_gusts",
  thermostat: "setpoint temperature outsideTemperature state power operationMode",
  heater: "state pilot_wire_mode",
  water_heater: "state solar_state solar water_temperature power energy voltage current",
  vmc: "low high speed",
  water_valve: "state battery",
  pool_pump: "state runtime_daily",
  pool_heat_pump: "temperature setpoint mode outdoor_temperature state",
  energy_meter: "power energy",
  main_energy_meter: "power energy",
  energy_production_meter: "power energy",
  solar_panel: "power energy voltage current temperature",
  home_battery: "battery_power battery_level temperature",
  ups: "status battery battery_runtime load input_voltage ups_temperature",
  ev_charger:
    "state vehicle charge_current session_energy charger_temperature power energy voltage current",
  electric_vehicle:
    "battery_level range plugged charging_state reported_at at_home mileage charge_limit charge_power wake charge_start refresh",
  washing_machine:
    "state on phase progress remaining_time cycle_energy cycle_water door power energy",
  appliance: "state on phase progress remaining_time cycle_energy cycle_water door power energy",
  media_player: "state input_source volume mute channel key power energy",
  display: "brightness language wake rssi uptime firmware_version",
  camera:
    "snapshot_url stream_url monitoring own_detection presets preset_go preset_save preset_delete ptz detection light_mode siren",
};

describe("equipment contracts (spec 271)", () => {
  it.each(TYPES)("%s keeps every released role", (type) => {
    const roles = EQUIPMENT_CONTRACTS[type].roles.map((r) => r.role);
    expect(roles).toEqual(expect.arrayContaining(RELEASED[type].split(" ")));
  });

  it.each(TYPES)("%s: an order's reading is in the contract too", (type) => {
    const readings = EQUIPMENT_CONTRACTS[type].roles.flatMap((r) => r.data ?? []);
    for (const role of EQUIPMENT_CONTRACTS[type].roles) {
      for (const category of role.data ?? []) expect(DATA_CATEGORIES).toHaveProperty(category);
      for (const category of role.order ?? []) {
        const { reading } = ORDER_CATEGORIES[category];
        if (role.data && reading) expect(readings, role.role).toContain(reading);
      }
      expect(Boolean(role.data || role.order), role.role).toBe(true);
    }
  });

  it.each(TYPES)("%s names two things alike only when they are one role", (type) => {
    // Two roles may share a name in the two namespaces, readings and orders.
    const { roles } = EQUIPMENT_CONTRACTS[type];
    for (const side of ["data", "order"] as const) {
      const names = roles.filter((r) => r[side]).map((r) => r.role);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it.each(TYPES)("%s binds nothing outside its contract, on any published device", (type) => {
    const data = contractData(type) as readonly string[];
    const orders = contractOrders(type) as readonly string[];
    const { extras } = EQUIPMENT_CONTRACTS[type];
    const strays = DEVICES.flatMap((device) =>
      computeBindingPlan([device], type)
        .filter(({ kind, category = "generic" }) =>
          kind === "data"
            ? !data.includes(category)
            : extras !== "all" && !orders.includes(category),
        )
        .map((b) => `${b.kind} ${b.category ?? "without a category"}: ${device.name}/${b.key}`),
    );
    expect(strays.filter((stray) => !TOLD_BY_THE_DEVICE.has(stray))).toEqual([]);
  });

  it("gives an unknown type nothing", () => {
    expect(contractData("toString")).toEqual([]);
    expect(contractOrders("nope")).toEqual([]);
    expect(contractNames("nope")).toEqual({});
  });

  it("proposes by hand only the names a type insists on", () => {
    expect(contractNames("heater", true)).toEqual({
      pilot_wire_mode: "pilot_wire_mode",
      set_pilot_wire_mode: "pilot_wire_mode",
    });
    expect(contractNames("heater")).toMatchObject({ toggle_power: "state" });
  });

  it("plans a pilot-wire heater by its contract", () => {
    const device = {
      id: "d",
      name: "Module",
      data: [{ id: "1", key: "mode", category: "pilot_wire_mode", type: "enum" }],
      orders: [{ id: "2", key: "mode", category: "set_pilot_wire_mode", type: "enum" }],
    } as unknown as PlannableDevice;
    expect(computeBindingPlan([device], "heater").map((p) => p.alias)).toEqual([
      "pilot_wire_mode",
      "pilot_wire_mode",
    ]);
  });
});
