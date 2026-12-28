import type { DataCategory, DeviceData, DeviceOrder, EquipmentType } from "../../types";
import {
  CANDIDATE_BASED_TYPES,
  bindingCandidatesOf,
  usableOrders,
} from "../../lib/binding-candidates";
import { homeBatteryPowerDevice, isHomeBatteryDevice } from "../../lib/home-battery-contract";
import { isElectricVehicleDevice } from "../../lib/electric-vehicle-contract";
import { isEvChargerDevice, isMeteredChargerDevice } from "../../lib/ev-charger-contract";
import { isMediaPlayerDevice } from "../../lib/media-player-contract";
import { isThermostatDevice } from "../../lib/thermostat-contract";
import { TYPE_LABELS } from "./equipment-type-meta";
import { bindsOnOffOf, hasOwnOnOff } from "../../lib/own-on-off";
import { isCycleMachine } from "../../lib/cycle-machine-contract";
import { EQUIPMENT_CONTRACTS } from "../../lib/equipment-contracts";
import { isPoolHeatPumpDevice } from "../../../../src/shared/pool-heat-pump";

// Which equipment a device can become: asked by type when an equipment is
// created, and by device when one arrives (spec 243).

export interface Described {
  data: DeviceData[];
  orders?: DeviceOrder[];
  measuresOnly?: boolean;
}

/** The types recognised by a reading, but pointless without a command (spec 263). */
const COMMAND_TYPES: ReadonlySet<EquipmentType> = new Set(["heater", "water_valve", "thermostat"]);

/** Maps EquipmentType to required data keys for filtering (when category alone is too broad). */
const EQUIPMENT_TYPE_DATA_KEYS: Partial<Record<EquipmentType, string[]>> = {
  // thermostat: no entry — compatibility is the contract identity (spec 177),
  // a `setpoint` data category or a `set_setpoint` order category, never the
  // raw Panasonic key `targetTemperature` this used to require.
  weather_forecast: ["j1_condition"],
  // Pool equipments are key-driven because vendor data categories are noisy
  // (Tasmota emits category="generic" for relays and "position" for shutters).
  // Match on common relay / shutter keys so multi-channel devices appear.
  pool_pump: ["power1", "power2", "power3", "power4", "POWER", "state"],
  pool_cover: [
    "shutter_position",
    "shutter1_position",
    "shutter2_position",
    "shutter_state",
    "shutter1_state",
    "shutter2_state",
  ],
};

/** Data keys that strongly indicate a smart water valve (used to exclude from light/switch lists). */
const WATER_VALVE_MARKERS = new Set([
  "flow",
  "irrigation_capacity",
  "irrigation_duration",
  "irrigation_interval",
]);

export function looksLikeWaterValve(device: Pick<Described, "data">): boolean {
  return device.data.some((d) => d.category === "water_flow" || WATER_VALVE_MARKERS.has(d.key));
}

/** Can this device make an equipment of this type? */
export function isCompatibleDevice(type: EquipmentType, device: Described): boolean {
  const { data } = device;
  const orders = usableOrders(device);
  // Spec 258: a level alone is no battery: it goes with a meter, in the form.
  if (type === "home_battery" && !homeBatteryPowerDevice([device])) return false;
  if (CANDIDATE_BASED_TYPES.has(type)) return bindingCandidatesOf(type, device).length > 0;
  if (device.measuresOnly && COMMAND_TYPES.has(type)) return false;
  if (type === "thermostat") return isThermostatDevice(data, orders);
  // Spec 182 — a charger is identified by its contract categories; spec 193 —
  // or it is an energy meter, for a charger that reports nothing itself.
  if (type === "ev_charger") {
    return isEvChargerDevice(data, orders) || isMeteredChargerDevice(data, orders);
  }
  // Spec 183 — a car is identified by its traction-battery level.
  if (type === "electric_vehicle") return isElectricVehicleDevice(data, orders);
  // Spec 256 — a media player is found by its categories. The keys are those of
  // plugins that publish its points as `generic`.
  if (type === "media_player") {
    return (
      isMediaPlayerDevice(data, orders) ||
      data.some((d) => d.key === "volume" || d.key === "input_source")
    );
  }
  if (type === "water_valve") return looksLikeWaterValve(device);
  const keys = EQUIPMENT_TYPE_DATA_KEYS[type];
  if (keys) return data.some((d) => keys.includes(d.key));
  const categories = EQUIPMENT_CONTRACTS[type].offeredFor;
  if (!categories?.length || data.some((d) => categories.includes(d.category))) return true;
  // Spec 264 — a dryer that reports nothing but its on/off, not a relay.
  return (
    isCycleMachine(type) &&
    // eslint-disable-next-line no-restricted-syntax -- what a device has, no point is picked
    data.some((d) => d.category === "on_off_state") &&
    bindsOnOffOf(type, device, [device])
  );
}

/** A relay wired to a gate: its order says so. */
const isGateRelay = (d: Described) => !!d.orders?.some((o) => o.category === "gate_trigger");

const RELAY: EquipmentType[] = ["switch", "light_onoff", "heater", "water_heater"];

/**
 * What a device most likely is, first guess first. `isCompatibleDevice` alone
 * would call any plug a colour lamp: it asks for one of the categories, where a
 * guess wants the one that sets the type apart.
 */
const GUESSES: [
  EquipmentType[],
  (d: Described, has: (...c: DataCategory[]) => boolean) => boolean,
][] = [
  // Before the thermostat, whose setpoint it shares, and the machines, whose state
  // its older plugins borrow (#1506).
  [["pool_heat_pump"], (d) => isPoolHeatPumpDevice(d.data, d.orders ?? [])],
  [["thermostat"], (d) => isThermostatDevice(d.data, d.orders ?? [])],
  [["ev_charger"], (d) => isEvChargerDevice(d.data, d.orders ?? [])],
  [["electric_vehicle"], (d) => isElectricVehicleDevice(d.data, d.orders ?? [])],
  [["home_battery"], (d) => isHomeBatteryDevice(d.data)],
  [["camera"], (_, has) => has("camera_snapshot_url", "camera_stream_url", "camera_monitoring")],
  [["ups"], (_, has) => has("ups_status")],
  [["media_player"], (d) => isMediaPlayerDevice(d.data, d.orders ?? [])],
  [["washing_machine", "appliance"], (_, has) => has("appliance_state", "cycle_phase")],
  [["weather_forecast"], (d) => isCompatibleDevice("weather_forecast", d)],
  [["display"], (_, has) => has("display_brightness")],
  [["water_valve"], (d) => looksLikeWaterValve(d)],
  [["heater"], (_, has) => has("pilot_wire_mode")],
  [["shutter", "awning"], (_, has) => has("shutter_position")],
  [["light_color"], (_, has) => has("light_color")],
  [["light_dimmable"], (_, has) => has("light_brightness")],
  [["gate"], isGateRelay],
  // Spec 264 — a TV's on/off is its own, and a reading nothing switches is no relay.
  // Nor is a charger one, or the contact that opens a gate (spec 271).
  [
    RELAY,
    (d, has) =>
      has("on_off_state") &&
      !!d.orders?.length &&
      !hasOwnOnOff(d) &&
      !isEvChargerDevice(d.data, d.orders) &&
      !isGateRelay(d),
  ],
  [["button"], (_, has) => has("action")],
  [["weather"], (_, has) => has("rain", "wind")],
  [["sensor"], (d) => isCompatibleDevice("sensor", d)],
  [["energy_meter"], (_, has) => has("energy", "power")],
];

/** The types to offer for a device that has just arrived, the likeliest first. */
export function suggestedTypes(device: Described): EquipmentType[] {
  const has = (...categories: DataCategory[]) =>
    device.data.some((d) => categories.includes(d.category));
  const guessed = GUESSES.flatMap(([types, is]) => (is(device, has) ? types : [])).filter(
    // A guess reads the readings: a plug in measures only is no plug to switch (spec 263).
    (type) => !device.measuresOnly || isCompatibleDevice(type, device),
  );
  const rest = (Object.keys(TYPE_LABELS) as EquipmentType[]).filter(
    (type) => !guessed.includes(type) && isCompatibleDevice(type, device),
  );
  return guessed.length + rest.length > 0 ? [...guessed, ...rest] : ["sensor"];
}

/** The types this house cannot have again. A disabled battery leaves its place. */
export function takenTypes(
  equipments: readonly { type: EquipmentType; enabled: boolean }[],
): Set<EquipmentType> {
  const has = (type: EquipmentType) => equipments.some((e) => e.type === type);
  const taken = new Set<EquipmentType>(
    (["main_energy_meter", "energy_production_meter"] as const).filter(has),
  );
  if (equipments.some((e) => e.type === "home_battery" && e.enabled)) taken.add("home_battery");
  return taken;
}
