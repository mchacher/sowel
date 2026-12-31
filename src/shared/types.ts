// ============================================================
// Data Types
// ============================================================

import type { CameraNotify, DetectionKind } from "./camera-detection.js";

export type DataType = "boolean" | "number" | "enum" | "text" | "json";

export type DataCategory =
  | "motion"
  | "temperature"
  | "humidity"
  | "pressure"
  | "luminosity"
  | "contact_door"
  | "contact_window"
  // Spec 264 — on or off, a boolean, on any equipment: a lamp, a relay, a TV.
  | "on_off_state"
  | "light_brightness"
  | "light_color_temp"
  | "light_color"
  | "shutter_position"
  | "lock_state"
  | "battery"
  // Spec 271: the charge of a battery that stores (a home's, a car's), never
  // `battery`, a cell someone replaces (spec 143).
  | "battery_level"
  // Spec 273: the power a home battery was asked for (W, signed as `battery_power`).
  | "battery_setpoint"
  | "battery_cell_voltage"
  | "power"
  | "energy"
  // Spec 271: kWh since a cycle or a charge began. It starts again at each one:
  // never the additive `energy`.
  | "session_energy"
  | "voltage"
  | "current"
  | "water_leak"
  | "water_flow"
  | "smoke"
  | "co2"
  | "voc"
  | "noise"
  | "rain"
  | "wind"
  | "action"
  // Spec 271: whether a thing that opens is open: a gate, a pool cover, a door,
  // a window. The words are the equipment's, compared without case.
  | "opening_state"
  | "runtime_daily"
  | "weather_condition"
  | "setpoint"
  | "temperature_outdoor"
  | "temperature_device"
  // Spec 245 — `temperature` and `humidity` are the air inside a room, nothing
  // else: the zone averages them on their category alone. A tank, the soil, or
  // anything else (a freezer, a closed box) has its own.
  | "temperature_water"
  | "temperature_soil"
  | "temperature_other"
  | "humidity_outdoor"
  | "humidity_soil"
  | "humidity_other"
  | "media_volume"
  | "media_mute"
  | "media_input"
  // Spec 256 — the channel as a text ready to show, empty when not on live TV.
  | "media_channel"
  | "appliance_state"
  // Spec 152 — on/off state feedback for the solar command channel. An actuator
  // state (states family, spec 144, stepped Arrêt/Marche); excluded from zone
  // measurement aggregation like every other actuator state.
  | "solar_state"
  // Spec 120 — display equipment (generic-ish telemetry that displays
  // expose; some of these may be reused by other plugins later).
  | "firmware_version"
  | "uptime"
  | "rssi"
  | "language"
  | "display_brightness"
  // Spec 133 — camera equipment. Vendor-agnostic: a plugin only reports
  // the categories its hardware actually supports.
  | "camera_snapshot_url"
  | "camera_stream_url"
  | "camera_monitoring"
  | "camera_light_mode"
  // Momentary detection (motion/person/vehicle/animal), same modeling
  // pattern as "action" for buttons — reacted to via equipment.data.changed,
  // no bespoke EventBus event.
  | "camera_detection"
  // Spec 261 — the camera's saved positions: json, `[{ id, name }]`.
  | "camera_presets"
  // Spec 261 — whether the camera's own detection is on: a state, not a
  // detection (camera_detection). Unlike camera_monitoring, false does not mean
  // the camera is off: the picture stays.
  | "camera_detection_enabled"
  // Spec 156 — UPS. `ups_status` is a closed, severity-ordered enum
  // (UPS_STATUS_VALUES); `battery_runtime` is the remaining autonomy in
  // seconds; `ups_load` is the output load as a percentage of nominal power.
  // The load is deliberately NOT the `power` category — see spec 156 FR3.
  | "ups_status"
  | "battery_runtime"
  | "ups_load"
  // Spec 177 — a thermostat's operating mode. Closed enum, values in
  // OPERATION_MODE_VALUES (thermostat-contract.ts): auto / heat / cool / dry /
  // fan, plus `off` for units whose mode carries the stop. A pellet stove's
  // programme (`profile`) is NOT a mode: it stays an extra.
  | "operation_mode"
  // Spec 182 — EV charger. `ev_vehicle_state` is a closed enum
  // (EV_VEHICLE_STATE_VALUES: IEC 61851 A/B/C); the charging current the
  // charger is set to (A, not a measurement).
  | "ev_vehicle_state"
  | "ev_charge_current"
  // Spec 183 — electric vehicle. `ev_charging_state` is a closed enum
  // (EV_CHARGING_STATE_VALUES); `ev_reported_at` is when the car itself last
  // reported (ISO string).
  | "ev_range"
  | "ev_plugged"
  | "ev_charging_state"
  | "ev_reported_at"
  | "ev_at_home"
  | "ev_mileage"
  | "ev_charge_limit"
  // Spec 194 — the power the car says it charges at (W).
  | "ev_charge_power"
  // Spec 258 — home battery. `battery_power` is signed, positive while charging,
  // and deliberately not `power` (a submeter).
  | "battery_power"
  // Spec 217 — a heater's pilot-wire order. Closed enum, values in
  // PILOT_WIRE_MODES (heater-contract.ts).
  | "pilot_wire_mode"
  // Spec 234 — a motion sensor's detection sensitivity (enum, e.g. low/medium/high).
  | "motion_sensitivity"
  // Spec 246 — a machine that runs a cycle. Closed lists and meanings in
  // cycle-machine-contract.ts. `cycle_water` (L) restarts at each cycle.
  | "cycle_phase"
  | "cycle_progress"
  | "cycle_remaining_time"
  | "cycle_water"
  | "appliance_door"
  | "generic";

export type OrderCategory =
  | "set_brightness"
  | "set_color_temp"
  | "set_color"
  | "shutter_move"
  | "set_shutter_position"
  | "toggle_power"
  // Spec 271: wake a display or a car, momentary, no value. The display takes
  // back the level its user last chose, so a recipe need not know it (spec 122).
  | "wake"
  | "set_setpoint"
  // Spec 177 — set a thermostat's operating mode (values: OPERATION_MODE_VALUES).
  | "set_operation_mode"
  // Spec 217 — set a heater's pilot-wire order (values: PILOT_WIRE_MODES).
  | "set_pilot_wire_mode"
  // Spec 234 — set a motion sensor's sensitivity (values: the device's enum).
  | "set_motion_sensitivity"
  | "gate_trigger"
  | "toggle_mute"
  | "set_input"
  // Spec 256 — a level within the order's min / max, and one press of a remote
  // key (values: MEDIA_KEYS, media-player-contract.ts).
  | "set_volume"
  | "media_key"
  | "pool_cover_move"
  | "pool_cover_position"
  // Spec 120 — display equipment.
  | "set_language"
  | "set_display_brightness"
  // Spec 133 — camera equipment.
  | "set_camera_monitoring"
  | "set_camera_light_mode"
  | "trigger_camera_siren"
  // Spec 261 — one step of a camera that turns or zooms (values: CAMERA_MOVES,
  // camera-contract.ts), its saved positions (text: an id, a name), and its own
  // detection on or off.
  | "move_camera"
  | "go_to_camera_preset"
  | "save_camera_preset"
  | "delete_camera_preset"
  | "set_camera_detection_enabled"
  // Spec 152 — solar force command channel: a second, dedicated on/off distinct
  // from the equipment's main on/off (`toggle_power`). Reserved
  // so the solar channel resolves independently (category-first) and never
  // collides with the main on/off. Driven by the surplus arbiter recipe.
  | "solar_toggle"
  // Spec 182 — set an EV charger's charging current (A, bounded by the
  // order's min/max). Not `set_setpoint`: that is the thermostat identity.
  | "set_ev_charge_current"
  // Spec 273: the power asked of a home battery (W, positive to charge). Sent by
  // Sowel's regulation only, for 60 s at a time.
  | "set_battery_power"
  // Spec 183 — electric vehicle: start a charge (momentary, no value), and set the charge limit the car applies by itself (%).
  | "ev_charge_start"
  // Spec 184 — read the car's latest report now (momentary, never wakes it).
  | "ev_refresh"
  | "set_ev_charge_limit";

// ============================================================
// Device
// ============================================================

/**
 * Where a device came from: the transport or integration that discovered it.
 * A display and sort key, not a discriminant — nothing switches on it — so
 * the union is open (issue #937): a plugin names its own source without a
 * core change (apsystems, netatmo_weather, … already do). The listed values
 * are the ones known to the core, for autocompletion and labels.
 */
export type DeviceSource =
  | "zigbee2mqtt"
  | "lora2mqtt"
  | "tasmota"
  | "esphome"
  | "shelly"
  | "custom_mqtt"
  | "panasonic_cc"
  | "mcz_maestro"
  | "netatmo_hc"
  | "simulator"
  | (string & {});

export type DeviceStatus = "online" | "offline" | "unknown";

/**
 * How a device is powered, as declared by its integration at discovery
 * (spec 143). `unknown` is the default for every integration that does not
 * report it — consumers fall back to a heuristic rather than guessing here.
 */
export type PowerSource = "battery" | "mains" | "dc" | "unknown";

export interface Device {
  id: string;
  integrationId: string;
  sourceDeviceId: string;
  name: string;
  manufacturer?: string;
  model?: string;
  ieeeAddress?: string;
  zoneId: string | null;
  source: DeviceSource;
  status: DeviceStatus;
  /** Spec 143 — `unknown` unless the integration declares it at discovery. */
  powerSource: PowerSource;
  lastSeen: string | null;
  /**
   * Spec 265 — since when its integration no longer announces this device. It is
   * kept, offline, because an equipment uses it. Absent for every other device.
   */
  missingSince?: string;
  rawExpose?: unknown;
  /** Spec 230 — the annex whose box this device belongs to; absent for every other device. Read-only in Sowel. */
  annexId?: string;
  /** Spec 263 — its readings are used, its commands are never bound; absent when off. */
  measuresOnly?: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * An active low-battery alert (spec 143). One row per battery device data
 * currently under the threshold; deleted when the battery recovers.
 */
export interface BatteryAlert {
  deviceDataId: string;
  deviceId: string;
  deviceName: string;
  /** Raw low value as reported, for the log and the UI label ("12", "true"). */
  value: string;
  raisedAt: string;
  /** Drives the weekly reminder — persisted so a restart does not reset it. */
  lastNotifiedAt: string;
  /** Names of the equipments bound to this device, resolved live for the API
   *  response (spec 143/#472). Absent on the internal record; empty array when
   *  the device is unbound. Lets the banner show the equipment. */
  equipmentNames?: string[];
  /** Zone of the first bound equipment, null when unbound. Resolved live. */
  zoneId?: string | null;
}

export interface DeviceData {
  id: string;
  deviceId: string;
  key: string;
  type: DataType;
  category: DataCategory;
  value: unknown;
  unit?: string;
  lastUpdated: string | null;
  /** Spec 265 — not announced by the device for a day; kept because an equipment uses it. */
  missing?: true;
}

export interface DeviceOrder {
  id: string;
  deviceId: string;
  key: string;
  type: DataType;
  category?: OrderCategory;

  min?: number;
  max?: number;
  /** Spec 236 — resolution of a numeric order (e.g. 0.1 °C), > 0 when present. */
  step?: number;
  enumValues?: string[];
  unit?: string;
  // Wire representations for boolean orders (e.g. Z2M binary "ON"/"OFF").
  // When declared, the order dispatcher maps boolean-ish values onto them.
  valueOn?: OrderWireValue;
  valueOff?: OrderWireValue;
  /** Spec 265 — not announced by the device for a day; kept because an equipment uses it. */
  missing?: true;
}

export type OrderWireValue = string | number | boolean;

// ============================================================
// Device with relations (API response)
// ============================================================

export interface DeviceWithDetails extends Device {
  data: DeviceData[];
  orders: DeviceOrder[];
}

// ============================================================
// Zone
// ============================================================

export interface Zone {
  id: string;
  name: string;
  parentId: string | null;
  icon?: string;
  description?: string;
  displayOrder: number;
  /** Spec 230 — the annex that brought this zone (its grafted zone or one of its rooms); read-only in Sowel. */
  annexId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ZoneWithChildren extends Zone {
  children: ZoneWithChildren[];
}

export interface ZoneAggregatedData {
  temperature: number | null;
  humidity: number | null;
  luminosity: number | null;
  motion: boolean;
  motionSensors: number;
  motionSince: string | null;
  openDoors: number;
  openWindows: number;
  waterLeak: boolean;
  smoke: boolean;
  lightsOn: number;
  lightsTotal: number;
  shuttersOpen: number;
  shuttersTotal: number;
  averageShutterPosition: number | null;
  /** Spec 190 — `door` equipments not proven closed, and their total. */
  doorsOpen: number;
  doorsTotal: number;
  // Spec 257 — motorised windows, counted apart from contact sensors (openWindows).
  windowsOpen: number;
  windowsTotal: number;
  waterValvesOpen: number;
  waterValvesTotal: number;
  waterFlowTotal: number | null;
  /**
   * Spec 170 — live sum, in whole watts, of the consumption submeters in this
   * zone and its descendants. `null` when nothing current was found to sum,
   * which is NOT the same as a measured 0 W: a zone with no meters has not
   * measured anything, and a stale reading is dropped rather than counted as
   * zero (re-judged on a wallclock tick, so a meter that goes quiet clears
   * itself from the sum).
   */
  powerTotal: number | null;
  sunrise: string | null;
  sunset: string | null;
  isDaylight: boolean | null;
  /**
   * Spec 120 — count of `display` equipments in this zone (+ descendants)
   * whose `EquipmentStatus === "online"` vs total. Powers the zone widget's
   * "1/2 displays online" line.
   */
  displaysOnline: number;
  displaysTotal: number;
  /**
   * Per-DataCategory count of equipments in this zone (and descendants) that
   * were skipped from aggregation because their status === "offline" (spec 116).
   * Missing keys mean zero. Lets the UI mark the affected pill;
   * the names are in `unavailableEquipmentNamesByCategory`.
   */
  unavailableEquipmentsByCategory: Partial<Record<DataCategory, number>>;
  /** #1134 — names of those equipments, sorted, one entry per equipment (same keys). */
  unavailableEquipmentNamesByCategory: Partial<Record<DataCategory, string[]>>;
}

// ============================================================
// Equipment
// ============================================================

export type EquipmentType =
  | "light_onoff"
  | "light_dimmable"
  | "light_color"
  | "shutter"
  | "awning"
  // Spec 190 — a motorised door driven by OPEN / CLOSE / STOP (sibling of shutter).
  | "door"
  // Spec 257 — a motorised window, same orders and end-state rule as a door.
  | "window"
  | "switch"
  | "sensor"
  | "button"
  | "thermostat"
  | "weather"
  | "weather_forecast"
  | "gate"
  | "heater"
  // Spec 135 — water heater (chauffe-eau): on/off + optional water temp.
  | "water_heater"
  | "energy_meter"
  | "main_energy_meter"
  | "energy_production_meter"
  | "solar_panel"
  | "media_player"
  | "appliance"
  // Spec 246 — contract in src/shared/cycle-machine-contract.ts.
  | "washing_machine"
  | "water_valve"
  | "pool_pump"
  | "pool_cover"
  | "pool_heat_pump"
  // Spec 120 — Sowel-supervised display (energy display, e-paper, ...).
  | "display"
  // Spec 133 — surveillance camera (vendor-agnostic).
  | "camera"
  // Spec 153 — mechanical ventilation (VMC), 2-speed: OFF / V1 / V2.
  | "vmc"
  // Spec 156 — uninterruptible power supply, read-only.
  | "ups"
  // Spec 258 — home battery, read-only; its contract is
  // src/shared/home-battery-contract.ts.
  | "home_battery"
  // Spec 182 — EV charger; its contract is src/shared/ev-charger-contract.ts.
  | "ev_charger"
  // Spec 183 — electric vehicle (BEV and PHEV); contract in
  // src/shared/electric-vehicle-contract.ts.
  | "electric_vehicle";

/**
 * Spec 208 — the family an equipment belongs to: what it acts on or measures.
 * Each type has a fixed family (or none) in the UI; only a `switch` stores one,
 * so a plug that drives a radiator can sit with the climate.
 */
export type EquipmentFamily = "lighting" | "openings" | "climate" | "water" | "energy" | "sensors";

/**
 * One coplanar group of panels (spec 160).
 *
 * A list of planes, not a list of panels: the panel count adds nothing the peak
 * power does not already carry, since the fitted gain absorbs the real capacity.
 * What genuinely changes the physics is panels facing different ways, and that
 * is the one case a single averaged plane cannot represent — the non-linearity
 * is the `max(0, cos theta)` clipping of a panel whose sun has gone behind it,
 * so each plane must be clipped on its own before the sum.
 */
export interface SolarPlane {
  /** 0 = flat, 90 = vertical (a wall, a fence, a balcony rail). */
  tiltDeg: number;
  /** Compass bearing the panels face. 0 = north, 180 = due south. */
  azimuthDeg: number;
  /** Nameplate power of the panels on this plane, in Wc. */
  peakWc: number;
}

export interface SolarProfile {
  planes: SolarPlane[];
  /**
   * ISO date. The array has been in this configuration since (spec 161).
   *
   * Only ever used to bound a backfill over existing history: fitted across a
   * capacity change the gain describes neither array. The forward path never
   * reads it.
   */
  since?: string;
}

export interface Equipment {
  id: string;
  name: string;
  zoneId: string;
  type: EquipmentType;
  icon?: string;
  description?: string;
  enabled: boolean;
  /** Spec 230 — the annex that brought this equipment; read-only in Sowel. */
  annexId?: string;
  createdAt: string;
  updatedAt: string;
  /** Flexible-load declaration (spec 140). Present only when the admin
   *  enabled arbitration for this equipment. */
  energyProfile?: EnergyLoadProfile;
  /** Spec 146 — opt-in confirmation before actuating on the mobile dashboard.
   *  `true` only when an admin enabled it. Gate equipments only in v1. */
  requireConfirmation?: boolean;
  /** Spec 188 O10 — follow orders to their outcome. Absent / `null` = the
   *  type's default (on for gate and door, off otherwise). */
  trackOrderOutcome?: boolean | null;
  /** Spec 173 — id of the meter that already counts this equipment's
   *  consumption (a gîte clamp upstream of a water-heater clamp). The by-usage
   *  breakdown renders the parent net of its direct children, so nested clamps
   *  stop being counted twice. `null`/absent = counted nowhere else. */
  meteringParentId?: string | null;
  /** Spec 179 — this meter is fed by a separate supply: its consumption never
   *  flows through the main meter, so no reconciliation (by-usage partition,
   *  live donut, `other` residual, cost attribution) may count it. It is still
   *  a real measurement — historised and rendered apart. Default `false`. */
  separateSupply?: boolean;
  /** Spec 195 — this power-only meter can see local production (a solar panel
   *  wired behind it): its negative power is production, not consumption. The
   *  by-usage slice keeps the positive part; the negative part is historised as
   *  `production` and added to the house's solar in the self-consumption split.
   *  Default `false` — a negative reading stays a clamp wired backwards. */
  localProduction?: boolean;
  /** Spec 208 — a switch's family (a plug that drives a radiator is `climate`).
   *  Absent / `null` = no family: the switch sits with the plugs. Only a
   *  `switch` carries one; every other type has a fixed family. */
  family?: EquipmentFamily | null;
  /** Spec 191 — an electric vehicle that also runs on fuel: its cost per
   *  100 km is not shown (part of its km are not electric). Default `false`. */
  plugInHybrid?: boolean;
  /** Spec 193 — an EV charger's usual vehicle: breaks a tie when several
   *  cars could have charged during a session. Absent = none. */
  usualVehicleId?: string;
  /** Spec 160 — declared array geometry. Presence enables the PV production
   *  forecast; absence leaves the equipment untouched. */
  solarProfile?: SolarProfile;
  /** Spec 154 — invert the shutter-family command direction for this equipment
   *  (shutter_move OPEN<->CLOSE, set_shutter_position -> 100-value). For a motor
   *  wired the opposite way with no bridge-side invert. Command-only: the
   *  reported position stays raw. Ignored for non-shutter-family types. */
  invertDirection?: boolean;
  /**
   * Spec 174 phase 2 — the timed command this equipment offers, absent when it
   * offers none (the default). This is CONFIGURATION; the window actually
   * running is `EquipmentWithDetails.timedAction`. Two fields because a surface
   * asks two questions: draw the control at all, and is it counting down.
   */
  timedCommand?: TimedCommand | null;
  /** Spec 251: the detections of this camera that notify; absent = none. */
  cameraNotify?: CameraNotify | null;
}

/**
 * Spec 174 phase 2 — what a timed control on this equipment arms.
 *
 * `value` and `revertValue` may be equal, and either may be `null`: a sliding
 * gate on a sequential impulse is opened and closed by one command carrying no
 * value. The first draft refused equality outright and so excluded the hardware
 * the feature exists for (FR-9b).
 */
export interface TimedCommand {
  /** Order alias armed by the control. */
  alias: string;
  /** Value dispatched now. */
  value: unknown;
  /** Value dispatched at the deadline. */
  revertValue: unknown;
  /** Window length in ms, within the manager's bounds. */
  durationMs: number;
  /**
   * Spec 178 — the ladder of window lengths a press walks up, shortest first.
   * Absent means one length, extended in place for ever (spec 174 rule 3).
   * When present, `durationMs` is kept equal to its first entry, so every
   * surface that reads `durationMs` still shows what the first press does.
   */
  durationStepsMs?: number[];
}

/**
 * Derived availability of an equipment (spec 116). Computed in memory from
 * the underlying devices' `status` and the freshness of streaming bindings.
 * Never persisted.
 */
export type EquipmentStatus = "online" | "degraded" | "offline";

export interface EquipmentStatusReason {
  /** Names of bound devices whose status is "offline". */
  offlineDevices: string[];
  /** Their ids: two devices may share a name (spec 266). */
  offlineDeviceIds?: string[];
  /** Aliases of streaming bindings whose lastUpdated exceeds the timeout. */
  staleBindings: string[];
  /** Earliest lastSeen (devices) / lastUpdated (bindings) among the issues. */
  offlineSince: string | null;
}

export interface DataBinding {
  id: string;
  equipmentId: string;
  deviceDataId: string;
  alias: string;
  historize?: number | null; // NULL = category default, 1 = force ON, 0 = force OFF
}

// ============================================================
// History (InfluxDB)
// ============================================================

export interface HistoryStatus {
  configured: boolean;
  connected: boolean;
  enabled: boolean;
  historizedBindings: number;
  stats: { pointsWritten24h: number; errors24h: number };
}

export interface HistoryBindingState {
  bindingId: string;
  alias: string;
  category: DataCategory;
  /** Name of the backing physical device, used as a disambiguator when an
   * equipment has multiple bindings sharing the same category (e.g. several
   * batteries on a multi-module weather station). */
  deviceName: string;
  historize: number | null; // NULL = default, 1 = force ON, 0 = force OFF
  effectiveOn: boolean; // Resolved from override → alias default → category default
}

export interface HistoryPoint {
  time: string; // ISO 8601
  value: number;
  min?: number; // Only for aggregated data
  max?: number; // Only for aggregated data
}

export interface HistoryQueryParams {
  equipmentId: string;
  alias: string;
  from: string; // ISO 8601 or relative (-24h, -7d)
  to?: string; // ISO 8601, defaults to now()
  aggregation?: "raw" | "1h" | "1d" | "auto"; // auto picks based on range
}

export interface HistoryQueryResult {
  points: HistoryPoint[];
  resolution: "raw" | "1h" | "1d";
  dataType?: string; // "number" | "boolean" | "enum" — helps frontend choose chart style
}

/** Spec 231 — one series of a zone's room history sheet. */
export interface ZoneHistorySeries {
  equipmentId: string;
  equipmentName: string;
  equipmentType: EquipmentType;
  /** Spec 235 — the equipment's zone: the zone itself or one of its sub-zones. */
  zoneId: string;
  alias: string;
  category: DataCategory;
  dataType: DataType;
  enumValues: string[] | null;
  unit: string | null;
  /** Stepped series (boolean, enum, shutter position) carry the state at
   * `from` and are extended to min(to, now). */
  points: HistoryPoint[];
}

/** Spec 231 — `GET /api/v1/history/zone/:zoneId`. */
export interface ZoneHistoryResult {
  zoneId: string;
  from: string;
  to: string;
  /** Resolution of the continuous series; stepped ones are always raw. */
  resolution: "raw" | "1h";
  /** Sunset to sunrise, clipped to the window. Empty without home coordinates. */
  nights: { start: string; end: string }[];
  /** Names of the zone's offline equipments that have a listed series. */
  offline: string[];
  series: ZoneHistorySeries[];
}

export interface OrderBinding {
  id: string;
  equipmentId: string;
  deviceOrderId: string;
  alias: string;
}

export interface DataBindingWithValue extends DataBinding {
  deviceId: string;
  deviceName: string;
  key: string;
  type: DataType;
  category: DataCategory;
  /**
   * Spec 245 — set when the owner said what this reading measures: `category`
   * is then their choice, and this is what it would be without it.
   */
  defaultCategory?: DataCategory;
  value: unknown;
  unit?: string;
  enumValues?: string[];
  lastUpdated: string | null;
  lastChanged: string | null;
  historize?: number | null;
  /**
   * True iff the category is streaming AND lastUpdated exceeds the per-category
   * timeout (spec 116). Always false for event-based categories such as motion
   * or contact_door (absence of update is not anomaly).
   */
  stale: boolean;
  /**
   * How old this reading may be and still be drawn as a live measurement,
   * derived from the source's own cadence rather than from the equipment's
   * type (spec 175).
   *
   * Present on power bindings and on a home battery's power, and absent when the engine could not
   * resolve it (no provider wired). Absent means "not resolved here", never
   * "no budget": a consumer falls back to `BUDGET_LEARNING_MS`.
   */
  freshnessBudgetMs?: number;
  missing?: MissingSource;
  /** Spec 258: on a home battery, the device this reading comes from is offline. */
  deviceOffline?: true;
  /** Spec 258: a home battery's power that the other meters contradict: it counts nowhere. */
  contradicted?: true;
  /** Spec 258: that power may be an old one, and unread panels leave no proof: only
   *  the arbiter does without it. */
  suspect?: true;
  /** Spec 266: the on/off of a device used for its measures only, not the equipment's. */
  ofMeter?: true;
}

/**
 * Spec 265 — why nothing is behind a binding any more: the integration no longer
 * announces the `device`, or the device has not announced the `key` for a day.
 * Absent otherwise.
 */
export type MissingSource = "device" | "key";

export interface OrderBindingWithDetails extends OrderBinding {
  deviceId: string;
  deviceName: string;
  key: string;
  type: DataType;
  category?: OrderCategory;

  min?: number;
  max?: number;
  /** Spec 236 — resolution of a numeric order (e.g. 0.1 °C), > 0 when present. */
  step?: number;
  enumValues?: string[];
  unit?: string;
  missing?: MissingSource;
  /** Spec 266 — an order of the plug that meters a light, not of one of its modules. */
  ofPlug?: true;
}

/** A computed data value not backed by a device binding (e.g. energy cumuls). */
export interface ComputedDataEntry {
  alias: string;
  value: unknown;
  unit?: string;
  category?: DataCategory;
  lastUpdated: string | null;
}

/**
 * A revert the engine owes an equipment, and when (spec 174).
 *
 * The action itself is already gone — dispatched through the ordinary order
 * path. What is described here is the deadline: the value that will be sent,
 * and the instant it is due. Absent when nothing is armed.
 */
export interface TimedAction {
  /** Order alias carrying both the action and its revert. */
  alias: string;
  /** The value that was dispatched when the window opened. */
  value: unknown;
  /** The value that will be dispatched at the deadline. */
  revertValue: unknown;
  /** ISO-8601 instant. A UI ticks it down. */
  expiresAt: string;
  armedAt: string;
  armedBy?: string;
  /** Spec 178 — the rung this window is on. 0 without a ladder. */
  stepIndex: number;
  /**
   * Spec 178 — how long the next press would make the window, or `null` when
   * the next press gives the deadline up (top rung). Resolved by the engine so
   * a surface renders an answer instead of recomputing the ladder.
   */
  nextDurationMs: number | null;
}

// Spec 239 — what a caller asks of an equipment; the core picks the orders.
export const EQUIPMENT_INTENTS = [
  "turn_on",
  "turn_off",
  "toggle",
  "open",
  "close",
  "stop",
  "set_position",
  "set_brightness",
  "set_setpoint",
  "set_mode",
] as const;
export type EquipmentIntent = (typeof EQUIPMENT_INTENTS)[number];
export type NumericIntent = "set_position" | "set_brightness" | "set_setpoint";
/** The intents that carry no value. */
export type PlainIntent = Exclude<EquipmentIntent, NumericIntent | "set_mode">;

/** One intent an equipment accepts now, with the values it takes, if any. */
export type IntentCapability =
  | { intent: PlainIntent }
  | { intent: NumericIntent; min: number; max: number; step: number; unit: string }
  | { intent: "set_mode"; values: string[] };

/** Why Sowel decided to send nothing. */
export type IntentRefusalReason =
  | "unsupported" // no such capability on this equipment
  | "disabled" // the equipment is disabled
  | "invalid_value" // missing, not expected, or outside what the capability declares
  | "confirmation_required" // spec 146: opening needs a confirmation an intent cannot give
  | "state_unknown" // the state needed to decide is unknown (moving, sensor offline)
  | "impulse_lock"; // an impulse went to this gate less than 60 s ago

/** Why an order that was tried did not go through. */
export type IntentFailureReason =
  | "unreachable" // the integration or the device did not take it
  | "invalid_order"; // the core rejected the order itself (wiring or value)

/** One order an intent becomes. */
export interface IntentOrder {
  alias: string;
  value: unknown;
}

export type IntentResult =
  | { result: "sent"; orders: IntentOrder[] }
  | { result: "noop" }
  | { result: "refused"; reason: IntentRefusalReason }
  /** At least one of `orders` did not go through; the equipment may still have acted. */
  | { result: "failed"; reason: IntentFailureReason; orders: IntentOrder[] };

export interface EquipmentWithDetails extends Equipment {
  /** Spec 239 — what `POST /equipments/:id/intent` accepts for this equipment now. Set by the API. */
  intents?: IntentCapability[];
  dataBindings: DataBindingWithValue[];
  orderBindings: OrderBindingWithDetails[];
  /** Computed data not backed by device bindings (e.g. energy aggregator cumuls). */
  computedData?: ComputedDataEntry[];
  /** Derived availability (spec 116). Always present. */
  status: EquipmentStatus;
  /** Populated only when status !== "online". */
  statusReason?: EquipmentStatusReason;
  /** Spec 174 — the revert this equipment owes, when a window is running. */
  timedAction?: TimedAction;
  /** Spec 251: a camera whose device reports detections, bound or not. */
  cameraDetection?: {
    /** The device data it is read from: `device.data.updated` carries the next ones. */
    dataId: string;
    kinds: DetectionKind[];
    last: { value: string; at: string } | null;
  };
}

// ============================================================
// Recipe
// ============================================================

export interface RecipeSlotDef {
  id: string;
  name: string;
  description: string;
  type:
    | "zone"
    | "equipment"
    | "number"
    | "duration"
    | "time"
    | "boolean"
    | "text"
    | "data-key"
    | "select";
  required: boolean;
  /** The value is an array: equipment ids, select values, or zone ids (spec 233). */
  list?: boolean;
  defaultValue?: unknown;
  /** For `type: "select"` — the closed list of choices rendered as a dropdown.
   *  `label` is the English fallback; per-language labels live in the recipe's
   *  i18n under `slots[id].options[value]`. Spec 126. */
  options?: { value: string; label: string }[];
  /** Hide this slot in the recipe form (removed from the layout) when a sibling
   *  slot's value matches. Lets a recipe show only the relevant field, e.g. hide
   *  a fixed-time picker when a "kind" select is set to sunrise/sunset. Spec 126. */
  hiddenWhen?: { slot: string; equals: string | string[] };
  constraints?: {
    equipmentType?: EquipmentType | EquipmentType[];
    min?: number;
    max?: number;
    /** When true on an `equipment` slot, the recipe form shows
     *  equipments from any zone, not just the recipe's. */
    crossZone?: boolean;
    /** When true on an `equipment` slot, the recipe form also shows
     *  equipments living in descendant zones of the recipe's zone. */
    includeDescendants?: boolean;
  };
  group?: string;
  /** Written beside the value, e.g. "°C" or "W" (spec 254). Not translated. */
  unit?: string;
  /** Folded under « Advanced settings » (spec 254). As soon as one slot of a
   *  recipe says so, the recipe decides for all of them. */
  advanced?: boolean;
}

export interface RecipeSlotI18n {
  name: string;
  description: string;
  /** Per-language labels for a `select` slot's options, keyed by option value. Spec 126. */
  options?: Record<string, string>;
}

export interface RecipeLangPack {
  name: string;
  description: string;
  slots?: Record<string, RecipeSlotI18n>;
  groups?: Record<string, string>;
}

export interface RecipeActionDef {
  id: string;
  type: "cycle";
  stateKey: string;
  /**
   * `requiresParam` (#1210): the option is offered only when that instance
   * parameter is set (not absent, null or empty), e.g. a cocoon mode that
   * needs its setpoint. The recipe declares it; the core knows no recipe
   * parameter by name.
   */
  options: { value: string; label: string; requiresParam?: string }[];
  /**
   * Spec 201 — ids of this recipe's `equipment` slots whose equipments the
   * mode applies to. The Dashboard card of each such equipment shows the
   * current mode as a pill. Declared, never inferred: an equipment slot does
   * not say whether the recipe drives it or only reads it (a thermostat and
   * the buttons of presence-thermostat look the same). An id that names no
   * `equipment` slot is ignored.
   */
  targets?: string[];
}

/**
 * Opt-in Dashboard tile, declared by a recipe package (spec 169).
 *
 * A recipe knows whether it has anything worth watching at a glance; most do
 * not. So the declaration lives here rather than in the core: a definition
 * without `tile` is never listed in the widget picker and never pinnable.
 * The core renders what the recipe declared — it does not decide what a
 * recipe means.
 */
export interface RecipeTileDef {
  /**
   * Icon key from the tile icon set (`RecipeTile.TILE_ICONS` — ChefHat, Truck,
   * Timer, Droplets, Flame, …). A closed set, so the UI keeps tree-shaking its
   * icon package; an unknown key falls back to the default rather than failing.
   */
  icon?: string;
  /** Instance-state key holding the one-line status. Default `"summary"`. */
  summaryKey?: string;
  /** Instance-state key holding an ISO deadline to count down. Default `"timerExpiresAt"`. */
  countdownKey?: string;
  /** Ids from this recipe's `actions` exposed as controls on the tile. */
  actions?: string[];
  /**
   * Set when firing this tile moves something physical — a gate, a door, a
   * pump. The Dashboard card then asks for a slide-to-confirm on mobile before
   * it acts (spec 171), the same guard spec 146 gives a gate equipment. The
   * tile's own control is unaffected: a 10 px pill is already a deliberate aim.
   */
  confirm?: boolean;
  /**
   * Id of a `boolean` slot letting the user decide, instance by instance,
   * whether that confirmation is asked — the recipe's answer to the toggle a
   * gate equipment carries. Its value wins over `confirm`, which stays the
   * default for an instance that has never been given one.
   */
  confirmParam?: string;
  /**
   * Id of the `equipment` slot the tile's single control actuates. When it
   * resolves, that equipment's own "Confirmation before action" (spec 146)
   * decides whether the card asks, and `confirm` / `confirmParam` are not
   * consulted: the answer is given once, on the equipment, and every surface
   * that actuates it asks the same question.
   *
   * Only the recipe can know whether such a derivation is meaningful — an
   * action touching several equipments, or none directly, or doing more than
   * the equipment's own order, cannot derive anything — so this is a
   * declaration, never something the core infers.
   */
  confirmFrom?: string;
}

/**
 * Spec 214 — data a recipe publishes on the equipment of one of its
 * `equipment` slots. It shows as a virtual binding of that equipment
 * (`virtual:recipe:<instanceId>:<alias>`), read by surfaces, history and other
 * recipes like a device binding. Declared, so the core can refuse what was not.
 */
export interface RecipePublishDef {
  /** Id of an `equipment` slot of this recipe. */
  slot: string;
  /** The alias the data takes on the equipment. */
  alias: string;
  type: "number" | "boolean" | "enum" | "text";
  category: DataCategory;
  /** Required when `type` is `enum`. */
  enumValues?: string[];
  unit?: string;
}

export interface RecipeInfo {
  id: string;
  name: string;
  description: string;
  slots: RecipeSlotDef[];
  actions?: RecipeActionDef[];
  /** Spec 214 — present only when the recipe publishes data on an equipment. */
  publishes?: RecipePublishDef[];
  /** Spec 169 — present only when the package declares a Dashboard tile. */
  tile?: RecipeTileDef;
  i18n?: Record<string, RecipeLangPack>;
  /** Spec 198 — Lucide icon name from the package manifest; absent when it declares none. */
  icon?: string;
}

export interface RecipeInstance {
  id: string;
  recipeId: string;
  params: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
}

export interface RecipeLogEntry {
  id: number;
  instanceId: string;
  timestamp: string;
  message: string;
  level: "info" | "warn" | "error";
}

/**
 * Why a recipe instance is being stopped.
 * - `restart`: an instance with the same id starts again right away (parameter
 *   update, package update, restart). Keep the load as it is.
 * - `disable`: the user or a mode switched the instance off, or a parameter
 *   update moved it to other equipments or another zone (the new instance no
 *   longer knows the old ones). Hand the load back.
 * - `delete`: the instance is being removed for good. Hand the load back.
 * - `shutdown`: the engine is stopping (it will restart the instance at boot).
 */
export type RecipeStopReason = "restart" | "disable" | "delete" | "shutdown";

/** Handle returned by RecipeDefinition.createInstance() */
export interface RecipeInstanceHandle {
  stop(reason?: RecipeStopReason): void;
  onAction?(action: string, payload?: Record<string, unknown>): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RecipeCtx = any; // RecipeContext at runtime — external packages can't import the concrete type

/** External recipe definition — returned by createRecipe() factory in recipe packages */
export interface RecipeDefinition {
  id: string;
  name: string;
  description: string;
  slots: RecipeSlotDef[];
  actions?: RecipeActionDef[];
  /** Spec 214 — data this recipe publishes on its equipments. */
  publishes?: RecipePublishDef[];
  /** Spec 169 — declare a Dashboard tile. Absent = this recipe is not pinnable. */
  tile?: RecipeTileDef;
  i18n?: Record<string, RecipeLangPack>;
  validate(params: Record<string, unknown>, ctx: RecipeCtx): void;
  createInstance(params: Record<string, unknown>, ctx: RecipeCtx): RecipeInstanceHandle;
}

/**
 * Read-only snapshot of the HP/HC tariff schedule (spec 138), handed to
 * recipes by `ctx.helpers.getTariff()`.
 *
 * Every call builds a fresh object: recipes get the schedule without any
 * handle on the TariffClassifier's cached configuration, so nothing a recipe
 * package does can corrupt energy billing. There is deliberately no setter —
 * the tariff is owned by Settings → Administration → Energy tariff.
 *
 * **Prices are deliberately absent.** Knowing *when* energy is cheap is all a
 * recipe needs to schedule a load; what it costs is commercial data, and a
 * recipe package is third-party code that can republish anything it is handed
 * (instance state goes out over the WebSocket, and MQTT/notification
 * publishers reach further still). Withholding the tariff prices removes that
 * path rather than relying on packages to behave.
 */
export interface RecipeTariff {
  /** False when no schedule is configured; the other fields are then empty. */
  configured: boolean;
  /**
   * Off-peak (heures creuses) slots in effect for the current local
   * day-of-week. A slot whose `end` is not after its `start` wraps past
   * midnight — e.g. `{ start: "22:00", end: "06:00" }`.
   */
  offPeakToday: TariffSlot[];
  /** Whether the current local time falls in an off-peak slot; null when unconfigured. */
  isOffPeakNow: boolean | null;
}

/** Helpers exposed to recipe packages via ctx.helpers */
export interface RecipeHelpers {
  isAnyLightOn(lightIds: string[], ctx: RecipeCtx): boolean;
  turnOnLights(lightIds: string[], ctx: RecipeCtx): string[];
  turnOffLights(lightIds: string[], ctx: RecipeCtx): string[];
  setLightsBrightness(lightIds: string[], ctx: RecipeCtx, brightness: number): string[];
  parseDuration(value: unknown): number;
  formatDuration(ms: number): string;
  /** Current sunlight times (HH:MM) + daylight flag from the SunlightManager
   *  (spec 023 offsets applied). Pair with the `sunlight.changed` event to
   *  re-sync across days. Fields are null when not yet computed or no home
   *  coordinates are configured. Spec 126. */
  getSunlight(): { sunrise: string | null; sunset: string | null; isDaylight: boolean | null };
  /** Current HP/HC tariff schedule, read-only (spec 138). `configured` is
   *  false when the user has not filled Settings → Administration → Energy
   *  tariff, in which case a recipe should fall back to its own parameters. */
  getTariff(): RecipeTariff;
  /** Capacity arbiter API (spec 140). Always present on this core; claims are
   *  denied `arbiter-disabled` when the arbiter is off, so recipes distinguish
   *  "absent" (older core, `ctx.helpers.energy === undefined`) from "present
   *  but off" without probing. */
  energy: RecipeEnergyHelpers;
  /** Spec 214 — publish the data this recipe declares in `publishes`.
   *  Absent on an older core. */
  equipmentData: RecipeEquipmentDataHelpers;
  /** Spec 211 — read the history Sowel keeps, read-only and bounded.
   *  Optional: absent on an older core, and when InfluxDB is not wired. */
  history?: RecipeHistory;
}

/** Spec 211 FR2.2 — parameters of `ctx.helpers.history.query`. */
export interface RecipeHistoryQuery {
  equipmentId: string;
  /** A data binding of the equipment, or one of its computed data entries. */
  alias: string;
  /** ISO-8601 or relative (`-30m`, `-24h`, `-7d`). Clamped to the last 7 days. */
  from: string;
  /** Same forms (a relative `to` exists on the recipe path only). Defaults to now. */
  to?: string;
  aggregation: "1h" | "1d";
}

/**
 * Spec 211 FR2.2 — complete periods only, each stamped at its start (UTC
 * ISO-8601), sparse. `ok: false` means InfluxDB is not configured or failed, or the rate limit was reached;
 * `ok: true` with no points means there is nothing to read.
 */
export interface RecipeHistoryResult {
  points: HistoryPoint[];
  ok: boolean;
}

/** Spec 211 FR2 — `ctx.helpers.history`. */
export interface RecipeHistory {
  /** Never throws. Beyond 10 calls reaching InfluxDB per rolling minute,
   *  answers `ok: false` like an InfluxDB failure. */
  query(params: RecipeHistoryQuery): Promise<RecipeHistoryResult>;
}

/** Spec 214 — the per-instance publishing channel. */
export interface RecipeEquipmentDataHelpers {
  /**
   * Set a declared alias on an equipment of the declaring slot. `null` means
   * unknown. Never throws: a refusal comes back as `{ ok: false, reason }` and
   * is logged.
   */
  publish(
    equipmentId: string,
    alias: string,
    value: unknown,
  ): { ok: true } | { ok: false; reason: string };
}

// ============================================================
// Energy capacity arbiter (spec 140)
// ============================================================

export type EnergyLoadClass = "comfort" | "deferrable";

/** Core-maintained rolling estimate of a load's sustained draw (FR-2 middle
 *  tier). Never edited by the user form; shown read-only as "measured". */
export interface EnergyLoadProfileLearned {
  watts: number;
  atIso: string;
  runs: number;
}

/** Flexible-load declaration on an equipment (FR-1). Stored as JSON in the
 *  `equipments.energy_profile` column; presence of the profile is what makes
 *  an equipment claimable. */
export interface EnergyLoadProfile {
  class: EnergyLoadClass;
  /** User-declared; engage sizing + last-resort reservation tier. */
  nominalPowerW: number;
  minOnS: number;
  minOffS: number;
  /** Grid import (W) this load will accept to run on a partial surplus (#550).
   *  The arbiter engages it at `watts + engageMarginW - toleratedImportW`. A
   *  capacity claim may still override per call; absent = 0 (no tolerance). */
  toleratedImportW?: number;
  /** Shutdown inertia (seconds) — how long this load keeps drawing after the
   *  arbiter revokes it, before its export actually returns (#631). An inertial
   *  load (e.g. a thermodynamic water heater whose heat pump runs ~30 min after
   *  its solar contact opens) declares it here so the arbiter widens the
   *  `revoke-not-honored` grace + `unresponsive` TTL to `max(releaseHoldS,
   *  releaseDelayS)` for THIS load only, without touching global responsiveness.
   *  Absent = 0 (the global `releaseHoldS` grace applies as before). */
  releaseDelayS?: number;
  learned?: EnergyLoadProfileLearned;
}

/** Self-demotion only — a claim can step DOWN the user's priority list,
 *  never up (review decision 14). */
export type CapacitySlack = "none" | "some" | "high";

export type CapacityRevokeReason =
  | "surplus-deficit" // background rose or clouds came
  | "priority-preempted" // a higher-priority claim needed the watts
  | "manual-override" // the user touched the equipment (order or wall switch)
  | "meter-stale"
  | "disabled";

export type CapacityDenyReason =
  | "not-profiled"
  | "equipment-already-claimed"
  | "arbiter-disabled"
  | "override-active"
  /** Spec 185 — `modulation` with minW ≤ 0, maxW < minW or stepW ≤ 0. */
  | "invalid-modulation";

/** Spec 185 — the power range a modulating load can follow. */
export interface CapacityModulation {
  minW: number;
  maxW: number;
  stepW: number;
}

export interface CapacityClaimRequest {
  equipmentId: string;
  /** Sizes the ENGAGE decision only; reservation follows effective watts. */
  watts?: number;
  /** Grid draw the recipe accepts to buy in exchange for the surplus it
   *  catches (FR-3). Default 0. */
  toleratedImportW?: number;
  slack?: CapacitySlack;
  /** Free-text shown in the decision journal ("precool boost"). */
  note?: string;
  onGranted: () => void;
  onRevoked: (reason: CapacityRevokeReason) => void;
  /**
   * Spec 185 — a load that can follow a budget. When present, the claim
   * engages and releases at `minW`, and once granted the arbiter assigns it a
   * budget in [minW, maxW] (a multiple of stepW from minW) that follows the
   * surplus. `watts` is then ignored. Absent: a binary claim, exactly as before.
   */
  modulation?: CapacityModulation;
  /** Spec 185 — each new budget (W), first right after `onGranted`. Apply it
   *  promptly and never draw above it (author rule 7). */
  onBudget?: (watts: number) => void;
}

export interface CapacityClaimHandle {
  readonly id: string;
  status(): "pending" | "granted" | "denied" | "released";
  readonly deniedReason?: CapacityDenyReason;
  /** Withdraw the claim; releasing a granted claim frees the reservation. */
  release(): void;
  /**
   * Spec 166 — whether the load needs current right now.
   *
   * Every capacity-claiming recipe is expected to keep this current while its
   * claim is granted: the claimant owns what its load is meant to be doing,
   * and the arbiter should not have to infer intent from electricity.
   *
   * Call it on every evaluation tick, and again from `onGranted`. The
   * declaration is scoped to one grant: a revoke returns the claim to pending
   * and drops it, so a recipe that only reports on a change would go quiet
   * across a revoke/re-grant and its load would read as drawing again.
   *
   * It is consulted ONLY when the load has no fresh own measurement. A
   * measurement always wins, because the declaration says what the recipe
   * WANTS while the measurement says what the appliance DOES, and the gap
   * between the two is the point of spec 164 (a recipe wanting to heat while
   * the appliance drew nothing for a week, #732).
   *
   * Ignored unless the claim is granted. Never throws.
   */
  reportNeed(need: boolean): void;
  /** Spec 185 — the current budget of a granted modulating claim, else null. */
  budgetW?(): number | null;
}

export interface RecipeEnergyHelpers {
  claimCapacity(req: CapacityClaimRequest): CapacityClaimHandle;
  getCapacityState(): {
    enabled: boolean;
    availableSurplusW: number | null; // null while degraded/stale
    grants: Array<{ equipmentId: string; watts: number; sinceIso: string; budgetW?: number }>;
  };
}

export type ArbiterRunState = "active" | "degraded" | "disabled";

export type ArbiterDecisionKind =
  | "granted"
  | "revoked"
  | "denied"
  | "released"
  | "suspended"
  | "resumed"
  | "revoke-not-honored"
  | "comfort-off-after-revoke"
  | "watts-divergence"
  | "unclaimed-run"
  /** Closes the `unclaimed-run` above, so the timeline can draw a span
   *  rather than a lone start marker. */
  | "unclaimed-run-ended"
  /** #561 — the load entered (or re-entered) the pending-waiting state: a
   *  recipe is claiming surplus for it but none is granted yet. Opens a
   *  "pending" span on the timeline; the next `granted`/`released`/`suspended`
   *  (or a `revoked` with no re-claim) closes it. */
  | "waiting"
  /** Spec 164 — the surplus is allocated and nothing is consuming it. Paints
   *  `granted-idle` on the timeline ribbon.
   *
   *  Two sources, and the row does not distinguish them because the timeline
   *  and the spec 158 buckets read the state, not its provenance: the load's
   *  own power measurement staying below its idle threshold for the
   *  confirmation window, or (spec 166) its claimant declaring no need on a
   *  grant no measurement has ever described. A declaration is applied without
   *  a confirmation window. */
  | "draw-stopped"
  /** Spec 164/166 — the same load is drawing again, back to `granted`, by
   *  measurement or by declaration. */
  | "draw-started"
  /** #604 — a grant/pending claim that was live at shutdown is not carried
   *  across a restart (live claim state is rebuilt from scratch, not persisted).
   *  On startup the arbiter journals a `reset` for any open journal tail that no
   *  longer has a live claim, so the timeline replay closes the span at the
   *  restart boundary instead of painting a phantom "granted"/"pending" ribbon
   *  forward to now. */
  | "reset"
  /** Spec 185 — a modulating grant's budget moved (coalesced: ≥ 1 kW or
   *  15 min with a change). `watts` is the new budget. Not a state change. */
  | "budget-changed"
  /** Spec 185 — after a budget decrease the export did not recover: the
   *  load's excess over its budget is counted as background. */
  | "budget-not-honored";

/** One line of the decision journal (FR-8/FR-9). Bounded ring buffer. */
export interface ArbiterDecision {
  atIso: string;
  kind: ArbiterDecisionKind;
  equipmentId?: string;
  equipmentName?: string;
  watts?: number;
  reason?: string;
  note?: string;
  /**
   * Whether the load was ON at the time of the decision, when known (#535).
   * Set on `suspended`/`resumed`: a suspension triggered by an OFF order must
   * not paint the timeline "on outside arbitration". Absent on legacy entries.
   */
  running?: boolean;
}

export interface ArbiterGrantInfo {
  equipmentId: string;
  equipmentName: string;
  instanceId: string;
  watts: number;
  sinceIso: string;
  note?: string;
  /** Spec 185 — modulating grants: the current budget and the range. */
  budgetW?: number;
  modulation?: CapacityModulation;
}

export interface ArbiterPendingInfo {
  equipmentId: string;
  equipmentName: string;
  instanceId: string;
  /** What the load will draw once it runs. */
  watts: number;
  /**
   * Surplus the claim is actually waiting for: `watts + engageMarginW -
   * toleratedImportW`. It is what the grant is tested against, and it differs
   * from `watts` by however much grid the claim is willing to buy — which is
   * the whole point of the tolerance, so the gap is routinely large.
   */
  needW: number;
  /**
   * Grid the claim accepts to buy. Published so the UI can explain the gap
   * between `watts` and `needW` instead of leaving two numbers to be
   * reconciled by the reader.
   */
  toleratedImportW: number;
  reasonWaiting: string;
  /**
   * The claim is pending (no surplus granted) yet its equipment is actually
   * running — a recipe drives it as a must-run fallback outside arbitration
   * (`unclaimedRunning`). The load is drawing power, not idle, so the UI must
   * show it as "running (no surplus)" rather than "waiting for surplus" (#491).
   */
  running: boolean;
}

export interface ArbiterSuspensionInfo {
  equipmentId: string;
  equipmentName: string;
  untilIso: string;
}

/**
 * #561 — a declared flexible load (in the arbiter priority) that currently
 * holds no claim: neither granted, nor pending, nor suspended. It has a
 * timeline lane but was previously invisible in the read model, leaving "why
 * isn't this load listed?" unanswerable. Surfaced so the UI roster can show it
 * "at rest" with its rating.
 */
export interface ArbiterIdleInfo {
  equipmentId: string;
  equipmentName: string;
  /** Best estimate of what it draws when it runs (live → learned → nominal). */
  watts: number;
  /** Grid it would accept to buy, from its energy profile. */
  toleratedImportW: number;
  /**
   * No claim, yet a recipe is running it as a must-run fallback
   * (`unclaimedRunning`): it is drawing power outside arbitration, not idle —
   * the UI must read it "running outside arbitration", not "at rest" (mirrors
   * the #491 treatment on pending loads).
   */
  runningUnmanaged: boolean;
}

/**
 * Spec 165 — the state of one flexible load, now or in a past time step. One
 * union for the roster table and the timeline ribbon, so a state cannot be
 * added to one surface and forgotten on the other — which is how spec 164's
 * `granted-idle` came to exist on the ribbon alone.
 *
 * `pending` (#561) — claiming surplus, none granted yet.
 * `granted-idle` (spec 164) — granted, but its own measurement says nothing
 * consumed it.
 * `unmanaged` — drawing outside any grant (a recipe's must-run fallback).
 */
export type ArbiterLoadState =
  "granted" | "granted-idle" | "pending" | "unmanaged" | "suspended" | "idle";

/**
 * Spec 165 — one roster row, with its state resolved by the engine. Replaces
 * the browser-side flattening of grants/pending/suspensions/idle, which was a
 * second state machine the timeline's could (and did) drift away from.
 *
 * Figures irrelevant to a state are null: the roster renders them as a dash.
 */
export interface ArbiterLoadInfo {
  equipmentId: string;
  equipmentName: string;
  state: ArbiterLoadState;
  /** Granted: the reserved watts. Pending / at rest: what it draws when it
   *  runs (live when running unmanaged, else learned, else nominal). */
  watts: number | null;
  /** #807 — `watts + engageMarginW - toleratedImportW`, on every row that has
   *  watts (suspended has neither), so the invariant
   *  `needW = watts + margin - toleratedImportW` holds across the roster and a
   *  reader can check it against the two columns beside it. The basis is the
   *  row's own `watts`: the reserved/measured draw of a grant, the claim's
   *  figure while waiting, the rating at rest — so a granted load measured
   *  near zero reads a near-zero need, describing the row rather than a
   *  hypothetical restart.
   *  With a home battery the tolerance does not count (spec 258):
   *  `needW = watts + margin`.
   *  Can be negative when the tolerance exceeds the draw: such a load starts
   *  with no surplus at all, and the grant pass does not floor it either. */
  needW: number | null;
  /** #807 — pending only: the surplus still missing before this claim can be
   *  granted, `max(0, needW - headroom - own draw)`, computed by walking the
   *  pending claims in the order the grant pass serves them. Null on every
   *  other state, where there is no start to wait for. */
  shortfallW: number | null;
  /** Grid the load accepts to buy, when it has a claim or a profile. */
  toleratedImportW: number | null;
  /** Granted: when the grant started. */
  sinceIso?: string;
  /** Pending: the stable reason code the UI translates. */
  reasonWaiting?: string;
  /** #1262 — pending and covered: when its engage hold ends and the grant
   *  pass serves it. Absent while the claim is short of surplus or held back
   *  by something else (cooldown, override, unresponsive). */
  engageAtIso?: string;
  /** Suspended: when the arbiter takes the load back. */
  untilIso?: string;
  /** Granted / pending: the claiming recipe instance. */
  instanceId?: string;
  note?: string;
  /** Spec 185 — a modulating claim's range (granted or pending). */
  modulation?: CapacityModulation;
  /** Spec 185 — granted modulating: the budget the arbiter assigned. */
  budgetW?: number;
}

/** Spec 258: the home battery's place among the loads. Sowel never commands it,
 *  so it holds no claim and is not in `loads`. */
export interface ArbiterBatteryInfo {
  equipmentId: string;
  name: string;
  /** Its place in the roster, counted from 1: `rank - 1` loads go before it. */
  rank: number;
  /** Last reading (W), positive while charging. Null when it never reported. */
  powerW: number | null;
  /** State of charge (%), null when the battery does not report it. */
  level: number | null;
  /** Whether the reading still stands. When it does not, the arbiter waits
   *  (`state` is `degraded`), as it does for a silent grid meter. */
  fresh: boolean;
  /** Not fresh because the other meters contradict it: a repeated old power, or
   *  a reversed sign. */
  contradicted: boolean;
}

/** Read model of the arbiter for the API route and the UI (FR-10). */
export interface ArbiterPublicState {
  enabled: boolean;
  state: ArbiterRunState;
  /** The signed balance: the grid export (< 0 when importing), plus what a home
   *  battery takes in, minus what it gives (spec 258). */
  availableSurplusW: number | null;
  /** Spec 258: null in a house without an enabled home battery. */
  battery: ArbiterBatteryInfo | null;
  productionDetected: boolean;
  /**
   * Spec 165 — every declared flexible load, in configured priority order,
   * with its state already resolved. The single source the roster renders.
   */
  loads: ArbiterLoadInfo[];
  /**
   * Spec 165 (#577) — the arbiter is dormant: sun down and nothing to share.
   * Published so the roster and the ribbon's current cell read a waiting claim
   * the same way, instead of the UI deciding it for one of the two.
   */
  dormant: boolean;
  /** #807 - the configured engage margin, so the roster can state the
   *  arithmetic behind `needW` instead of hiding it in a tooltip. */
  engageMarginW: number;
  /** #1262 — the configured engage hold, the length the roster's countdown
   *  bar is drawn against. */
  engageHoldS: number;
  /** @deprecated Spec 165 — superseded by `loads`, kept one minor version for
   *  external readers. Removed in the follow-up spec. */
  grants: ArbiterGrantInfo[];
  /** @deprecated Spec 165 — superseded by `loads`. */
  pending: ArbiterPendingInfo[];
  /** @deprecated Spec 165 — superseded by `loads`. */
  suspensions: ArbiterSuspensionInfo[];
  /** @deprecated Spec 165 — superseded by `loads`. #561 — declared flexible
   *  loads with no active claim (at rest / running outside arbitration). */
  idle: ArbiterIdleInfo[];
  /** #616 — the configured load priority, highest first (equipmentId order).
   *  Lets the UI list every load in priority order, matching the timeline,
   *  instead of grouping the roster by state. */
  priority: string[];
  journal: ArbiterDecision[];
  /** Today's available-surplus samples (~5 min cadence, in-memory, bounded)
   *  — the curve of the FR-10 day timeline. */
  surplusSeries: Array<{ atIso: string; availableW: number }>;
}

/**
 * Spec 148 (Phase B) — the Energy → arbitrage timeline read model. A time step
 * additionally carries `revoked`: an EVENT inside the step, which wins the cell
 * over the sustained state, and is never a state a load is in.
 *
 * The union is shared with the roster (spec 165). Until #960 the ribbon never
 * emitted `suspended`: a suspension painted idle or unmanaged there, because
 * splitting it out would have moved time between the spec 158 metric buckets.
 * It has its own cell now, and the buckets did not move — `arbiter-metrics.ts`
 * translates the state back before counting (`metricState`).
 */
export type ArbiterQuarterState = ArbiterLoadState | "revoked";

export interface ArbiterTimelineLoad {
  equipmentId: string;
  name: string;
  /** State per step, oldest first, over [windowStart, windowEnd). */
  quarters: ArbiterQuarterState[];
}

export interface ArbiterTimeline {
  windowStartIso: string;
  windowEndIso: string;
  stepMin: number;
  loads: ArbiterTimelineLoad[];
  /** Signed samples (>0 surplus, <0 déficit) within the window, ascending. */
  surplus: Array<{ atIso: string; availableW: number }>;
  /** Decisions within the window, newest first (for the cell → journal link). */
  journal: ArbiterDecision[];
}

// ============================================================
// Arbiter daily metrics (spec 158)
// ============================================================

/**
 * Per-load, per-local-day aggregate of the arbiter's own behaviour. Rolled up
 * from the decision journal, which only keeps 7 days; these rows keep 400, so
 * a change to the arbitration logic can be compared against a real "before".
 */
export interface ArbiterDailyLoadMetrics {
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  equipmentId: string;
  /** Resolved at read time; falls back to the id for a deleted equipment. */
  equipmentName: string;
  grants: number;
  revokes: number;
  /**
   * Grants revoked in less than `minOnS + releaseHoldS` after being granted:
   * the load started on a surplus that did not hold. THE metric this rollup
   * exists for — a rising short-cycle count is the arbiter thrashing.
   */
  shortCycles: number;
  grantedS: number;
  /** Claiming surplus, none granted yet. */
  pendingS: number;
  /** Running outside arbitration (suspension or unclaimed run). */
  unmanagedS: number;
  suspendedS: number;
}

/** Per-local-day energy balance as the arbiter saw it (spec 158). */
export interface ArbiterDailyHomeMetrics {
  day: string;
  /**
   * Energy above and below zero of the surplus series. Spec 258: with a home
   * battery that series is the balance, so `exportWh` is what the sun gave beyond
   * the house's use, stored or exported, and `importWh` what the house took from
   * the grid or the battery.
   */
  exportWh: number;
  importWh: number;
  /**
   * Export accumulated while a load was CLAIMING the surplus and did not get
   * it. The arbiter's own miss: engage-hold latency, or a grant that never
   * came. Small when healthy (3 % of export on the reference installation).
   * Spec 258: what a battery ranked above that load was charging is not counted.
   */
  waitingExportWh: number;
  /**
   * Export accumulated while a DEFERRABLE load was not running and the surplus
   * covered its `needW`. NOT an arbiter failure — nobody asked for it — but
   * the scheduling opportunity a planner would harvest. Comfort loads are
   * excluded on purpose: an idle heat pump means the house is comfortable, not
   * that energy was wasted.
   *
   * An ESTIMATE: 5-minute sampling, and the load profiles are read at rollup
   * time rather than as they were on the day.
   */
  idleClaimableExportWh: number;
  /** Surplus samples the day actually had (~288 for a full day). A low count
   *  means the instance was down, not that the day was quiet. */
  samples: number;
}

export interface ArbiterMetricsResponse {
  from: string;
  to: string;
  home: ArbiterDailyHomeMetrics[];
  loads: ArbiterDailyLoadMetrics[];
  /** Field names in this payload that are estimates, not measurements. */
  estimates: string[];
}

// ============================================================
// Mode
// ============================================================

export interface Mode {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  /** Spec 219 — modes sharing a group exclude each other. Absent when ungrouped. */
  group?: string;
  active: boolean;
  /** Spec 219 — last activation (ISO). Absent if never activated since spec 219. */
  activatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type ZoneModeImpactAction =
  | {
      type: "order";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
    }
  | {
      type: "recipe_toggle";
      instanceId: string;
      enabled: boolean;
    }
  | {
      type: "recipe_params";
      instanceId: string;
      params: Record<string, unknown>;
    };

export interface ZoneModeImpact {
  id: string;
  modeId: string;
  zoneId: string;
  actions: ZoneModeImpactAction[];
}

export interface ModeWithDetails extends Mode {
  impacts: ZoneModeImpact[];
}

// ============================================================
// Button Action Bindings
// ============================================================

export type ButtonEffectType =
  "mode_activate" | "mode_toggle" | "equipment_order" | "recipe_toggle" | "zone_order";

export interface ButtonActionBinding {
  id: string;
  equipmentId: string;
  actionValue: string;
  effectType: ButtonEffectType;
  config: Record<string, unknown>;
  createdAt: string;
}

// ============================================================
// Calendar
// ============================================================

export interface CalendarProfile {
  id: string;
  name: string;
  builtIn: boolean;
  createdAt: string;
}

export interface CalendarModeAction {
  modeId: string;
  action: "on" | "off";
}

export interface CalendarSlot {
  id: string;
  profileId: string;
  days: number[];
  time: string;
  modeActions: CalendarModeAction[];
}

// ============================================================
// User & Auth
// ============================================================

export type UserRole = "admin" | "standard";

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  preferences: UserPreferences;
  enabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserPreferences {
  language: "fr" | "en";
  theme?: "light" | "dark" | "system";
  defaultZoneId?: string;
  /** Spec 151 — days a trusted device stays valid once issued. 1-90, default
   *  30 when absent. Clamped server-side in `PUT /me/preferences`. */
  mfaTrustedDeviceDays?: number;
  /** Spec 276: the winking house shown when the app opens. Absent means on. */
  startupAnimation?: boolean;
}

/**
 * What a restricted API token may do: `assistant` reads equipments and sends
 * intents (spec 241), `display` reads what a wall display shows (spec 274).
 */
export type ApiTokenScope = "assistant" | "display";

export interface ApiToken {
  id: string;
  name: string;
  /** Spec 241 — `null` = the owner's full role. */
  scope: ApiTokenScope | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

// ============================================================
// Two-factor authentication (Spec 151)
// ============================================================

export interface MfaStatus {
  enabled: boolean;
  confirmedAt: string | null;
  backupCodesRemaining: number;
}

export interface MfaSetupResponse {
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}

export interface MfaConfirmResponse {
  backupCodes: string[];
}

export interface MfaTrustedDevice {
  id: string;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
}

/** Returned by `POST /auth/login` instead of `AuthTokens` when the account
 *  has confirmed TOTP MFA and no valid trusted-device token was presented. */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

// ============================================================
// Order source attribution (spec 101)
// ============================================================

export type OrderSource =
  | { kind: "recipe"; instanceId: string; recipeName: string; recipeId?: string }
  | { kind: "mode"; modeId: string; modeName: string }
  | { kind: "manual"; userId: string; userName?: string }
  | { kind: "button"; buttonId: string; buttonLabel?: string }
  | { kind: "external"; channel: string }
  // Spec 181 — a press from someone holding a shared access. The label rides in
  // the source so the Activity feed still names the access once it is deleted.
  // Spec 188 — `pressId` names this one press, so its outcome finds its way
  // back to the press it answers and to nothing else.
  | { kind: "shared_access"; accessId: string; label: string; pressId?: string };

// ============================================================
// Order outcome from reported state (spec 188)
// ============================================================

/**
 * What became of a tracked order (a gate impulse, a cover OPEN / CLOSE), as
 * read from the state the device reports.
 *
 * `pending` — sent, the window is running; `moving` — the cover reports it is
 * travelling toward the target; `confirmed` — the expected state was reported;
 * `fault` — the device reported FAULT; `unconfirmed` — the window elapsed. A
 * late expected state still resolves the alarm of the last two.
 */
export type OrderOutcomeStatus =
  | "pending"
  | "moving"
  | "confirmed"
  | "fault"
  | "unconfirmed"
  // Spec 188 O7 — a cover order a person stopped on the way with STOP.
  | "stopped";

/** The movement a tracked order should cause. */
export type OrderOutcomeExpected = "open" | "close";

// ============================================================
// Shared access (spec 181)
// ============================================================

/**
 * A time window on the house's clock, `HH:MM`, not crossing midnight. It
 * applies on the days it names (ISO weekdays, 1 = Monday … 7 = Sunday), and
 * every day when `days` is absent — which is how every window written before
 * days existed reads, and how « all seven » is stored.
 */
export interface SharedAccessTimeWindow {
  from: string;
  to: string;
  days?: number[];
}

/** A gate listed on an access or a profile, with what a press sends (R2.5). */
export interface SharedAccessGateInput {
  equipmentId: string;
  /** Null = what the gate's own button sends (an impulse gate). */
  value?: unknown;
}

export type SharedAccessKind = "manual" | "external";

/** Why a press was refused, in the order R4.12 checks them. */
export type SharedAccessRefusal =
  | "revoked"
  | "suspended"
  | "not_yet"
  | "expired"
  | "outside_hours"
  | "no_gate"
  | "not_this_gate"
  | "refused_by_house"
  | "too_many_opens"
  /** Too many presses already wait on this gate (R4.14). */
  | "busy"
  | "gate_error";

/** Where an access stands right now, for the owner's line. */
export type SharedAccessStatus =
  "live" | "outside_hours" | "not_yet" | "ended" | "suspended" | "revoked" | "no_gate";

export interface SharedAccessGateView {
  equipmentId: string;
  name: string;
  value: unknown;
}

export interface SharedAccessView {
  id: string;
  kind: SharedAccessKind;
  label: string;
  /** Clear, for the owner to read out (R3.8). Null when the access has none. */
  code: string | null;
  /** The invitation link; null while no public address is set (R5.18). */
  invitationUrl: string | null;
  gates: SharedAccessGateView[];
  /** ISO, in force. Null = open-ended. */
  validFrom: string | null;
  validUntil: string | null;
  timeWindows: SharedAccessTimeWindow[];
  status: SharedAccessStatus;
  suspendedAt: string | null;
  revokedAt: string | null;
  /** External only: where it came from, and what the owner widened. */
  source: {
    pluginId: string;
    externalId: string;
    profileId: string | null;
    profileName: string | null;
    from: string | null;
    until: string | null;
    earlyOpenAt: string | null;
    extendedUntil: string | null;
  } | null;
  phones: number;
  useCount: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface SharedAccessGateSummary {
  equipmentId: string;
  name: string;
  armed: boolean;
  /** Accesses listing this gate that can still open (not revoked, not ended). */
  people: number;
  /** Values of the gate's `command` order, when it has enum values (R2.5). */
  commandValues: string[];
  hasCommand: boolean;
}

export interface SharedAccessProfileView {
  id: string;
  name: string;
  pluginId: string | null;
  isDefault: boolean;
  gates: SharedAccessGateView[];
  validFrom: string | null;
  validUntil: string | null;
  timeWindows: SharedAccessTimeWindow[];
  withCode: boolean;
}

export interface SharedAccessState {
  enabled: boolean;
  /** Base of the invitation links, or null when unset (the page cannot be reached). */
  publicUrl: string | null;
  accesses: SharedAccessView[];
  gates: SharedAccessGateSummary[];
  profiles: SharedAccessProfileView[];
  /** Integration plugins a profile can be granted to. */
  plugins: { id: string; name: string }[];
}

export interface SharedAccessJournalEntry {
  id: number;
  at: string;
  accessId: string | null;
  label: string;
  kind: string;
  reason: string | null;
  actor: string | null;
  equipmentId: string | null;
  /** R5.19 — the phone's tag (`7K3F`) when a phone did it. */
  phoneTag: string | null;
  /** Spec 188 — the outcome of an `opened` row's press; null when the press was not tracked. */
  outcome: Exclude<OrderOutcomeStatus, "moving" | "fault" | "stopped"> | null;
  /** Spec 188 — the movement that press should cause; null when not tracked. */
  outcomeExpected: OrderOutcomeExpected | null;
}

/** What a plugin gets back for a stay (spec 181 R9). */
export interface PluginInvitation {
  id: string;
  code: string | null;
  invitationUrl: string | null;
}

/**
 * Spec 181 R9 — `deps.sharedAccess`, created per plugin so the plugin id is
 * bound, not passed. A plugin decides who and when; the owner's profiles decide
 * what opens. It never names an equipment.
 */
export interface SharedAccessApi {
  /** The profiles the owner granted to this plugin — names only, never the gates. */
  profiles(): Array<{ id: string; name: string; isDefault: boolean; complete: boolean }>;
  /**
   * One stay, one key (R9.34). Idempotent on `externalId`, which names a stay,
   * never a person. `from` / `until` are dates with their hour on the house's
   * clock (`2026-10-03T16:00`) or ISO; `until` is required. Without
   * `profileId`, the default profile is used.
   */
  upsert(
    externalId: string,
    input: { profileId?: string; label: string; from: string | null; until: string },
  ): PluginInvitation;
  revoke(externalId: string): void;
  list(): Array<{
    externalId: string;
    state: SharedAccessStatus;
    code: string | null;
    invitationUrl: string | null;
  }>;
}

/** R5.19 — one phone set up on an access, as the owner sees it. */
export interface SharedAccessPhoneView {
  id: string;
  platform: "iphone" | "ipad" | "android" | "mac" | "windows" | "other";
  tag: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

// ============================================================
// Activity feed (spec 101)
// ============================================================

export type ActivityCategory = "recipe" | "mode" | "motion" | "order" | "sunlight" | "alarm";

export type ActivityMessage =
  | {
      template: "order.executed";
      /** `momentary`: the order category of a momentary order (wake, refresh…):
       *  the UI names the action instead of the resolved value ("ON"). */
      params: { equipmentName: string; alias: string; value: string; momentary?: string };
    }
  | {
      template: "order.executed.multi";
      params: {
        equipmentNames: string[];
        count: number;
        alias: string;
        value: string;
        momentary?: string;
      };
    }
  | { template: "motion.detected"; params: { equipmentName: string } }
  | { template: "recipe.started"; params: { recipeName: string; recipeId?: string } }
  | { template: "recipe.stopped"; params: { recipeName: string; recipeId?: string } }
  | { template: "recipe.error"; params: { recipeName: string; error: string; recipeId?: string } }
  | { template: "mode.activated"; params: { modeName: string } }
  | { template: "mode.deactivated"; params: { modeName: string } }
  | { template: "sunlight.sunrise"; params: Record<string, never> }
  | { template: "sunlight.sunset"; params: Record<string, never> }
  | { template: "alarm.raised"; params: AlarmActivityParams }
  | { template: "alarm.resolved"; params: AlarmActivityParams };

/** An alarm in the activity feed; an order-outcome alarm (spec 188) also carries its i18n key. */
export interface AlarmActivityParams {
  source: string;
  message: string;
  messageKey?: string;
  messageParams?: Record<string, string | number>;
}

export interface ActivityItem {
  id: string;
  timestamp: number;
  category: ActivityCategory;
  zoneId: string | null;
  message: ActivityMessage;
  source?: OrderSource;
}

// ============================================================
// Event Bus
// ============================================================

export type EngineEvent =
  // Device events
  | {
      type: "device.discovered";
      device: Device;
    }
  | {
      type: "device.removed";
      deviceId: string;
      deviceName: string;
    }
  | {
      type: "device.status_changed";
      deviceId: string;
      deviceName: string;
      status: DeviceStatus;
    }
  | {
      type: "device.data.updated";
      deviceId: string;
      deviceName: string;
      dataId: string;
      key: string;
      value: unknown;
      previous: unknown;
      timestamp: string;
      /** Optional source timestamp (epoch seconds) for aligned time-series writes. */
      sourceTimestamp?: number;
      /** The value stays on the server: masked before it reaches a client (#1528). */
      private?: true;
    }
  | {
      type: "device.heartbeat";
      deviceId: string;
      timestamp: string;
    }
  // Zone events
  | { type: "zone.created"; zone: Zone }
  | { type: "zone.updated"; zone: Zone }
  | { type: "zone.removed"; zoneId: string; zoneName: string }
  | { type: "zone.data.changed"; zoneId: string; aggregatedData: ZoneAggregatedData }
  // Equipment events
  | { type: "equipment.created"; equipment: Equipment }
  | { type: "equipment.updated"; equipment: Equipment }
  | { type: "equipment.removed"; equipmentId: string; equipmentName: string; zoneId: string }
  | {
      type: "equipment.data.changed";
      equipmentId: string;
      alias: string;
      value: unknown;
      previous: unknown;
      /** Optional source timestamp (epoch seconds) for aligned time-series writes. */
      sourceTimestamp?: number;
      /** The value stays on the server: masked before it reaches a client (#1528). */
      private?: true;
      /** Spec 258: energy that the home battery integrator worked out, not a device's own reading. */
      derived?: true;
      /** Spec 258: how much of the stamped minute was measured (s). The whole minute when absent. */
      coveredS?: number;
    }
  // Spec 239 — an order is about to be sent (after validation, before any send): lets a
  // safety lock arm before the dispatch, whatever its outcome.
  | {
      type: "equipment.order.started";
      equipmentId: string;
      orderAlias: string;
      source?: OrderSource;
    }
  | {
      type: "equipment.order.executed";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      source?: OrderSource;
      /** Spec 188 O2 — when the dispatch began (ms), before any retry. */
      startedAt?: number;
      /**
       * Issue #1122 — this order is one step of a logical order (a VMC `speed`
       * decomposed into relay orders), named here. A real dispatch otherwise.
       */
      partOf?: string;
      /**
       * Issue #1122 — a summary of steps already emitted with `partOf`: the
       * logical order once every step went through, or the steps that did when
       * the sequence aborted. Nothing new was dispatched: it exists for the
       * activity feed, and consumers of real dispatches skip it.
       */
      composite?: true;
    }
  | {
      type: "equipment.order.failed";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      error: string;
      /**
       * Issue #1700: the integration never answered, so the outcome is unknown
       * rather than failed for certain. Never sent again by Sowel.
       */
      noAnswer?: true;
      source?: OrderSource;
    }
  // Spec 141 — order dispatched but its effect not observed on the mirror binding
  | {
      type: "equipment.order.unconfirmed";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      // "integration_disconnected" (issue #702): the order never reached the
      // wire at all, the integration was unreachable when it was dispatched.
      // "device_fault" (spec 188): the device answered FAULT to a cover order.
      reason: "timeout" | "device_offline" | "integration_disconnected" | "device_fault";
      source?: OrderSource;
    }
  // Spec 188 — a tracked order's outcome changed (gate impulse, cover OPEN / CLOSE).
  | {
      type: "equipment.order.outcome";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      status: OrderOutcomeStatus;
      expected?: OrderOutcomeExpected;
      /** The device's reason for a `fault` (its `why` key, e.g. `BOTTOM`). */
      detail?: string;
      source?: OrderSource;
    }
  // Spec 174 — a timed action: act now, revert at the deadline.
  | {
      type: "equipment.timed_action.armed";
      equipmentId: string;
      equipmentName: string;
      orderAlias: string;
      value: unknown;
      revertValue: unknown;
      /** Epoch ms — the instant the revert is due. */
      expiresAt: number;
      /** True when this moved an existing deadline instead of acting again. */
      extended: boolean;
      source?: OrderSource;
    }
  | {
      type: "equipment.timed_action.reverted";
      equipmentId: string;
      equipmentName: string;
      orderAlias: string;
      revertValue: unknown;
      reason: string;
    }
  | {
      type: "equipment.timed_action.disarmed";
      equipmentId: string;
      equipmentName: string;
      orderAlias: string;
      reason: string;
    }
  | {
      type: "equipment.timed_action.failed";
      equipmentId: string;
      equipmentName: string;
      orderAlias: string;
      revertValue: unknown;
      error: string;
    }
  | {
      type: "equipment.status.changed";
      equipmentId: string;
      equipmentName: string;
      oldStatus: EquipmentStatus;
      newStatus: EquipmentStatus;
    }
  // Spec 258: `deviceOffline` or `contradicted` changed on a reading of the home battery.
  | { type: "equipment.home_battery.changed"; equipmentId: string }
  // Recipe events
  | { type: "recipe.instance.created"; instanceId: string; recipeId: string }
  | { type: "recipe.instance.removed"; instanceId: string; recipeId: string }
  | { type: "recipe.instance.started"; instanceId: string; recipeId: string }
  | { type: "recipe.instance.stopped"; instanceId: string; recipeId: string }
  | { type: "recipe.instance.error"; instanceId: string; recipeId: string; error: string }
  | { type: "recipe.instance.state.changed"; instanceId: string; recipeId: string }
  // Mode events
  | { type: "mode.created"; mode: Mode }
  | { type: "mode.updated"; mode: Mode }
  | { type: "mode.removed"; modeId: string; modeName: string }
  | { type: "mode.activated"; modeId: string; modeName: string }
  | { type: "mode.deactivated"; modeId: string; modeName: string }
  // Calendar events
  | { type: "calendar.profile.changed"; profileId: string; profileName: string }
  // Settings events
  | { type: "settings.changed"; keys: string[] }
  // Spec 181 — shared access. Admin-only on the WebSocket: labels name people.
  | { type: "shared_access.changed" }
  | { type: "shared_access.opened"; accessId: string; label: string; equipmentId: string }
  | {
      type: "shared_access.refused";
      accessId: string | null;
      label: string | null;
      equipmentId: string | null;
      reason: SharedAccessRefusal;
    }
  // Spec 191 — EV charge sessions (topic `energy`)
  | { type: "energy.ev_session.updated"; session: EvChargeSession }
  | { type: "energy.ev_session.deleted"; sessionId: string; chargerId: string }
  // Sunlight events
  | { type: "sunlight.changed" }
  // Annex events (spec 230), on the `system` topic
  | { type: "annex.created"; annex: Annex }
  | { type: "annex.updated"; annex: Annex }
  | { type: "annex.removed"; annexId: string }
  | {
      type: "annex.status.changed";
      annexId: string;
      status: AnnexStatus;
      statusDetail: string | null;
    }
  // Spec 230 (FR12) — what runs on the box changed; `GET /annexes/:id/automations` reads it.
  | { type: "annex.automations.changed"; annexId: string }
  // MQTT Broker events
  | { type: "mqtt-broker.created"; broker: MqttBroker }
  | { type: "mqtt-broker.updated"; broker: MqttBroker }
  | { type: "mqtt-broker.removed"; brokerId: string }
  // MQTT Publisher events
  | { type: "mqtt-publisher.created"; publisher: MqttPublisher }
  | { type: "mqtt-publisher.updated"; publisher: MqttPublisher }
  | { type: "mqtt-publisher.removed"; publisherId: string; publisherName: string }
  | { type: "mqtt-publisher.mapping.created"; publisherId: string; mapping: MqttPublisherMapping }
  | { type: "mqtt-publisher.mapping.removed"; publisherId: string; mappingId: string }
  // Notification Publisher events
  | { type: "notification-publisher.created"; publisher: NotificationPublisher }
  | { type: "notification-publisher.updated"; publisher: NotificationPublisher }
  | { type: "notification-publisher.removed"; publisherId: string; publisherName: string }
  | {
      type: "notification-publisher.mapping.created";
      publisherId: string;
      mapping: NotificationPublisherMapping;
    }
  | { type: "notification-publisher.mapping.removed"; publisherId: string; mappingId: string }
  // System events
  | { type: "system.started" }
  | { type: "system.integration.connected"; integrationId: string }
  | { type: "system.integration.disconnected"; integrationId: string }
  | { type: "system.error"; error: string }
  | {
      type: "system.alarm.raised";
      alarmId: string;
      level: "warning" | "error";
      source: string;
      message: string;
      /** Optional i18n key and parameters the UI words the alarm from (spec 188);
       *  `message` stays the English fallback for logs and publishers. */
      messageKey?: string;
      messageParams?: Record<string, string | number>;
      /** Zone the alarm belongs to, so the activity feed can scope it. Absent
       *  or null = a global alarm shown in every zone (spec 143/#472). */
      zoneId?: string | null;
    }
  | {
      type: "system.alarm.resolved";
      alarmId: string;
      source: string;
      message: string;
      /** Optional i18n key and parameters, as on `system.alarm.raised` (spec 188). */
      messageKey?: string;
      messageParams?: Record<string, string | number>;
      /** Zone the resolved alarm belongs to, mirroring `system.alarm.raised`.
       *  Emitters that know the zone should send it: the activity feed then
       *  files the end of an incident where its start went, even across a
       *  restart. Absent or null = global, shown in every zone. */
      zoneId?: string | null;
    }
  // Self-update events
  | { type: "system.update.available"; current: string; latest: string; releaseUrl: string }
  | { type: "system.update.progress"; step: string; message: string }
  | { type: "system.update.error"; error: string; operation: "update" | "restart" }
  // Managed services (spec 238), admin only
  | {
      type: "service.status.changed";
      instanceId: string;
      state: ServiceState;
      reason: string | null;
    }
  | { type: "service.removed"; instanceId: string }
  /** Spec 243 — a setup moved on, ended, or was dismissed (null). */
  | { type: "service.setup.changed"; job: SetupJob | null }
  | {
      type: "service.operation.progress";
      instanceId: string;
      operation: ServiceOperation;
      step: ServiceOperationStep;
      status: "running" | "done" | "failed";
      percent?: number;
      message?: string;
    }
  // Restart required (e.g. after home location / timezone change)
  | { type: "system.restart_required"; reason: string }
  // Activity feed (spec 101)
  | { type: "activity.added"; item: ActivityItem }
  // Energy capacity arbiter (spec 140) — emitted by core only
  | {
      type: "energy.capacity.granted";
      equipmentId: string;
      instanceId: string;
      watts: number;
      note?: string;
    }
  | {
      type: "energy.capacity.revoked";
      equipmentId: string;
      instanceId: string;
      watts: number;
      reason: CapacityRevokeReason;
    }
  | {
      type: "energy.capacity.denied";
      equipmentId: string;
      instanceId: string;
      reason: CapacityDenyReason;
    }
  | { type: "energy.capacity.released"; equipmentId: string; instanceId: string }
  /** Spec 185 — a modulating grant's budget changed. */
  | { type: "energy.capacity.budget"; equipmentId: string; instanceId: string; watts: number }
  | {
      type: "energy.arbiter.status";
      state: ArbiterRunState;
      availableSurplusW: number | null;
    }
  /** Spec 273 — Sowel starts, stops or pauses running the home battery. Not each setpoint. */
  | { type: "energy.battery_control.changed"; reason: string | null };

// ============================================================
// zigbee2mqtt types (parser internal)
// ============================================================

export interface Z2MDevice {
  ieee_address: string;
  friendly_name: string;
  type: "Coordinator" | "Router" | "EndDevice";
  definition?: {
    model: string;
    vendor: string;
    description: string;
    exposes: Z2MExpose[];
  };
  manufacturer?: string;
  model_id?: string;
  supported: boolean;
  disabled: boolean;
}

export interface Z2MExpose {
  type: "binary" | "numeric" | "enum" | "text" | "composite" | "list";
  name?: string;
  property?: string;
  access?: number; // bitmask: 1=state/read, 2=set/write, 4=get
  unit?: string;
  value_min?: number;
  value_max?: number;
  values?: string[];
  value_on?: unknown;
  value_off?: unknown;
  features?: Z2MExpose[];
  description?: string;
}

export interface Z2MBridgeEvent {
  type: string;
  data: Record<string, unknown>;
}

// ============================================================
// Integration Plugin
// ============================================================

export type IntegrationStatus = "connected" | "disconnected" | "not_configured" | "error";

export interface IntegrationSettingDef {
  key: string;
  label: string;
  type: "text" | "password" | "number" | "boolean";
  required: boolean;
  placeholder?: string;
  defaultValue?: string;
}

export interface IntegrationInfo {
  id: string;
  name: string;
  description: string;
  icon: string;
  status: IntegrationStatus;
  settings: IntegrationSettingDef[];
  configured: boolean;
  polling?: { lastPollAt: string; intervalMs: number };
  /** Spec 216: why the integration is not connected, from the plugin. */
  statusDetail?: string;
  /** Spec 238: the managed service at fault, when there is one. */
  serviceIssue?: ServiceIssue;
  deviceCount: number;
  offlineDeviceCount: number;
  /** True if the integration supports OAuth 2.0 authorization flow */
  supportsOAuth?: boolean;
  /** Spec 243: Sowel can open its network to a new device. */
  supportsPairing?: boolean;
  /** Spec 243: it can read its list of devices again. */
  supportsRefresh?: boolean;
}

/** Spec 243: whether an integration lets a new device in, and for how long. */
export interface PairingState {
  open: boolean;
  secondsLeft: number;
  /** Devices heard but not known yet. */
  joining: number;
  /** The networks one can choose from, when there are several. */
  networks?: string[];
}

// ============================================================
// Package / Plugin Engine
// ============================================================

export type PackageType = "integration" | "recipe";

/** Trust tier of a store entry (spec 089 official/community, spec 136 personal). */
export type PackageTier = "official" | "community" | "personal";

/** Which distribution path installed a package (spec 136). */
export type PackageSource = "registry" | "personal";

/**
 * What GitHub last said about the releases of a personal source (#1686):
 * - `available`: the latest release has a package Sowel can install;
 * - `none`: no release yet (404);
 * - `no_package`: a release, but without a `sowel-*.tar.gz` asset;
 * - `unavailable`: no usable answer (refusal, server or network error);
 * - `not_checked`: not asked yet, just after a start.
 */
export type SourceReleaseStatus =
  "available" | "none" | "no_package" | "unavailable" | "not_checked";

/** A user-added GitHub repo serving as a personal plugin source (spec 136). */
export interface PluginSource {
  repo: string; // "owner/repo"
  addedAt: string;
  /** Latest known release version. Kept when a later lookup gets no answer. */
  latestVersion?: string;
  releaseStatus: SourceReleaseStatus;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string; // Lucide icon name
  repo: string; // GitHub owner/repo — required for backup/restore reinstall
  type?: PackageType; // defaults to "integration" for backward compat
  /** Curated recipe category (spec 137) — one of RECIPE_CATEGORIES; invalid values ignored. */
  category?: string;
  author?: string;
  sowelVersion?: string;
  settings?: IntegrationSettingDef[];
  /** Spec 238 — what the plugin needs beside itself, that Sowel can install. */
  requires?: PluginRequirement[];
  /** Spec 243 — how the Connections page presents it. The registry entry wins. */
  connection?: ConnectionInfo;
}

/** How devices come in through an integration (spec 243). */
export type ConnectionKind = "pairing" | "push" | "account" | "local" | "none";

/**
 * What an admin reads about an integration (spec 243). Everything is optional:
 * without it, the package's own name and description are shown.
 */
export interface ConnectionInfo {
  /** What it brings: "Zigbee", where the package is "Zigbee2MQTT". */
  name?: LocalizedText;
  examples?: LocalizedText;
  /** One of CONNECTION_GROUPS; anything else is listed under "Others". */
  group?: string;
  /** Offered in a house that has nothing yet. */
  featured?: boolean;
  /** What one must own: "Zigbee USB dongle". */
  own?: LocalizedText;
  /** The account it signs in to: "Netatmo". */
  account?: string;
  /** Where its credentials are created, host only: "dev.netatmo.com". */
  portal?: string;
  /** Brands and words someone would search for. */
  keywords?: string[];
  kind?: ConnectionKind;
  /** `push`: where the broker address is typed, on the device. */
  menu?: LocalizedText;
  guide?: { how: LocalizedText; trouble?: LocalizedText[] };
  /** Setting key → what the plugin's own definition does not say. */
  settings?: Record<string, SettingInfo>;
}

/** Texts and limits of one plugin setting (spec 243). */
export interface SettingInfo {
  label?: LocalizedText;
  help?: LocalizedText;
  unit?: LocalizedText;
  min?: number;
  max?: number;
  /** Regular expression the whole value must match. */
  pattern?: string;
  /** Technical: folded in the form. */
  advanced?: boolean;
}

/** A capability a plugin needs, and which of its settings it fills (spec 238). */
export interface PluginRequirement {
  /** e.g. "mqtt-broker", "zigbee2mqtt". */
  capability: string;
  /** Field of the capability → key of the plugin's own setting. */
  settings: Record<string, string>;
  /** How several instances share a setting. Default: one instance only. */
  combine?: "single" | "comma-list";
  optional?: boolean;
}

/** A requirement of an installed plugin, as the API gives it. */
export interface PluginRequirementView {
  capability: string;
  optional: boolean;
  multiple: boolean;
  /** Setting keys it fills. */
  settings: string[];
  /** Managed instances linked to it; empty when met by hand or not at all. */
  instances: string[];
  /** Linked services that take this capability from elsewhere: nothing would
   * pass between them and the plugin. */
  differsFrom: string[];
  /** True when linked, or when its required settings have a value. */
  met: boolean;
}

/** The managed service that keeps an integration from connecting (FR20). */
export interface ServiceIssue {
  instanceId: string;
  name: string;
  state: ServiceState;
  reason: string | null;
  /** What fixes it, when Sowel can. */
  action: "start" | "restart" | "recreate" | "choose_device" | null;
}

/** Raw package data from DB — no runtime info */
export interface InstalledPackage {
  manifest: PluginManifest;
  enabled: boolean;
  installedAt: string;
  type: PackageType;
  source: PackageSource; // spec 136 — which path installed it
}

/** Enriched with runtime integration info (status, device counts) */
export interface PluginInfo {
  manifest: PluginManifest;
  enabled: boolean;
  installedAt: string;
  status: IntegrationStatus; // connected/disconnected/error/not_configured
  deviceCount: number;
  offlineDeviceCount: number;
  latestVersion?: string; // set when a newer version is available in registry
  source: PackageSource; // spec 136 — which path installed it
}

// ============================================================
// Logging
// ============================================================

export type LogLevel = "debug" | "info" | "warn" | "error" | "fatal" | "silent";

export interface LogEntry {
  level: string;
  time: string;
  module?: string;
  msg: string;
  [key: string]: unknown;
}

// ============================================================
// Saved Charts
// ============================================================

export interface SavedChartSeriesConfig {
  equipmentId: string;
  alias: string;
  /** Series colour as `#rrggbb` (spec 145). Absent on charts saved before that
   * spec — the palette default by position applies. */
  color?: string;
}

export interface SavedChartConfig {
  series: SavedChartSeriesConfig[];
  /** Legacy relative window (`6h` / `24h` / `7d` / `30d`). Kept for backwards
   * compatibility with charts saved before the period navigator landed —
   * if `period` is present, it wins. */
  timeRange?: string;
  /** Absolute calendar period — present on charts saved with the new navigator. */
  period?: "day" | "week" | "month" | "year";
  /** Anchor date for the period (YYYY-MM-DD). Required when `period` is set. */
  date?: string;
  /** Fit the measurement Y axis to the visible data instead of anchoring it at
   * zero (spec 145). Absent = off, which is the pre-145 rendering. */
  yAxisFit?: boolean;
}

export interface SavedChart {
  id: string;
  name: string;
  config: SavedChartConfig;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// Annexes (spec 230): a Solite box attached to this Sowel
// ============================================================

/** Where the link with an annex stands. Kept in memory, not in the table. */
export type AnnexStatus = "connecting" | "connected" | "unreachable" | "detached";

/**
 * How the box runs, from its health at the last connection: `safe` when its
 * engine is stopped (safe mode, entered only through a reboot). A box that
 * sends no `mode` runs normally. Kept in memory, not in the table.
 */
export type AnnexBoxMode = "normal" | "safe";

/** One attached Solite box. Its token is never part of this shape. */
export interface Annex {
  id: string;
  /** Chosen in Sowel at the attach; the grafted zone's name (slice B). */
  name: string;
  /** The box's own name on the network (`solite-<6 hex>`, `solite` on a Mac): its identity. */
  boxName: string;
  /** `http://<private IPv4 or box name>[:port]`. */
  address: string;
  version: string | null;
  parentZoneId: string;
  /** The grafted zone; null until the first mirror (slice B). */
  zoneId: string | null;
  status: AnnexStatus;
  /** Why it is not connected, in plain words; null when connected. */
  statusDetail: string | null;
  /** From the box's health at the last connection; `normal` until one was read. */
  boxMode: AnnexBoxMode;
  attachedAt: string;
  /**
   * The names of the box's main or production meters, mirrored as plain
   * energy meters (Sowel keeps one of each for the house). From the last
   * reading of the box; empty until then.
   */
  retypedMeters: string[];
  /** #1377: what it has to update (software, recipes), from its last reads. */
  updates: AnnexUpdates;
}

/** #1377 — an installed recipe of a Solite that its catalogue has newer. */
export interface AnnexRecipeUpdate {
  id: string;
  name: string;
  version: string;
  latestVersion: string;
}

/** #1377 — what a Solite has to update; installed on Solite, never from Sowel. */
export interface AnnexUpdates {
  /** A newer release of Solite's software, known to Solite; null when none. */
  software: { latest: string; releaseUrl: string | null } | null;
  recipes: AnnexRecipeUpdate[];
}

/**
 * Spec 230 (FR12) — one recipe instance running on an annex's box, read-only
 * in Sowel. Its settings stay on the box.
 */
export interface AnnexRecipeInstance {
  /** The box's id. */
  id: string;
  recipeId: string;
  /** The box's recipe name, in the user's language when the box has it. */
  recipeName: string;
  /** The box recipe's Lucide icon name; absent when it declares none. */
  icon?: string;
  /**
   * Sowel's mirrored zone, from the instance's first zone parameter (the
   * box's root zone is the grafted zone). Null when the instance names no
   * zone Sowel knows: the interface shows it on the grafted zone.
   */
  zoneId: string | null;
  enabled: boolean;
  /**
   * The box's last error for this instance (`recipe.instance.error`), until it
   * starts or stops again. Kept in memory from the stream: null after a
   * restart of Sowel until the box reports one again.
   */
  error: string | null;
  /**
   * #1373: the deadline a running timer counts down to (the box's
   * `state.timerExpiresAt`, read with the instances); absent otherwise.
   */
  timerExpiresAt?: string;
}

/**
 * Spec 230 (FR13) — a Solite box heard on the network (mDNS `_solite._tcp`)
 * in the last minute, for the attach form.
 */
export interface DiscoveredBox {
  /** The box's TXT `name`, else its mDNS instance name. */
  boxName: string;
  /** `http://<private IPv4>[:port]`, as the attach form takes it. */
  address: string;
  /** The box's TXT `version`; null when it gives none. */
  version: string | null;
  /** An annex of this Sowel has this `boxName`. */
  attached: boolean;
  /** The box's own TXT `attached` (to this Sowel or another); null when it gives none. */
  boxAttached: boolean | null;
}

/** Spec 230 (FR12) — what runs on an annex: its recipe instances and its modes. */
export interface AnnexAutomations {
  recipeInstances: AnnexRecipeInstance[];
  modes: { id: string; name: string; active: boolean }[];
}

/**
 * Spec 230 (FR11) — what the box answered an order on one of its equipments.
 * `unreachable`: nothing reached the box (the link is down, or it did not
 * answer); the order fails at once and is never kept for later.
 */
export type AnnexOrderResult =
  | { ok: true }
  /** `noAnswer`: it was sent, and may have been carried out. */
  | { ok: false; error: string; unreachable: boolean; noAnswer?: true };

/**
 * Spec 230 (FR11) — sends an order on an annex's equipment to its box. Given
 * to the EquipmentManager at start, so that `src/equipments/` does not import
 * `src/annexes/`. Never throws: every failure is a result.
 */
export interface AnnexOrderDispatcher {
  sendOrder(equipmentId: string, alias: string, value: unknown): Promise<AnnexOrderResult>;
}

// ============================================================
// MQTT Brokers
// ============================================================

export interface MqttBroker {
  id: string;
  name: string;
  url: string;
  username?: string;
  password?: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// MQTT Publishers
// ============================================================

export interface MqttPublisher {
  id: string;
  name: string;
  brokerId: string | null;
  topic: string;
  enabled: boolean;
  onChangeOnly: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MqttPublisherMapping {
  id: string;
  publisherId: string;
  publishKey: string;
  sourceType: "equipment" | "zone" | "recipe";
  sourceId: string;
  sourceKey: string;
  enabled: boolean;
  createdAt: string;
}

export interface MqttPublisherWithMappings extends MqttPublisher {
  mappings: MqttPublisherMapping[];
}

// ============================================================
// Notification Publishers
// ============================================================

export interface TelegramChannelConfig {
  botToken: string;
  chatId: string;
}

/** Web Push (spec 127) has no per-publisher credentials: VAPID keys are
 *  server-global (in settings) and device subscriptions are stored separately
 *  in `push_subscriptions`. A web-push publisher broadcasts to all subscriptions. */
export type WebPushChannelConfig = Record<string, never>;

export type NotificationChannelType = "telegram" | "web-push";

export type NotificationChannelConfig = TelegramChannelConfig | WebPushChannelConfig;

export interface NotificationPublisher {
  id: string;
  name: string;
  channelType: NotificationChannelType;
  channelConfig: NotificationChannelConfig;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A browser Web Push subscription, owned by a user (spec 127). */
export interface PushSubscription {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  createdAt: string;
  /** Spec 199 — owner-given name; absent = the UI derives one from `userAgent`. */
  label?: string;
  /** Spec 199 — last send attempt to this endpoint. */
  lastSentAt?: string;
  /** Spec 199 — last time the push service accepted a send (2xx). Not proof of display. */
  lastSuccessAt?: string;
  /** Spec 199 — last failure (`<status> <message>`), cleared by a success. */
  lastError?: string;
  /** Spec 199 — failures since the last success; pruned at MAX_CONSECUTIVE_FAILURES. */
  consecutiveFailures: number;
}

export interface NotificationPublisherMapping {
  id: string;
  publisherId: string;
  message: string;
  sourceType: "equipment" | "zone" | "recipe";
  sourceId: string;
  sourceKey: string;
  throttleMs: number;
  /** Spec 128 — re-notify every `repeatMs` while the value stays active.
   *  null = no re-notification. */
  repeatMs?: number | null;
  /** Spec 128 — max reminders after the initial notification (excludes it).
   *  null = unlimited (only meaningful when `repeatMs` is set). */
  repeatMax?: number | null;
  createdAt: string;
}

export interface NotificationPublisherWithMappings extends NotificationPublisher {
  mappings: NotificationPublisherMapping[];
}

// ============================================================
// Dashboard Widget
// ============================================================

export type WidgetFamily =
  | "lights"
  | "shutters"
  | "awnings"
  // Spec 257 — motorised windows.
  | "windows"
  | "heating"
  | "sensors"
  | "water"
  | "pool"
  // Spec 120 — Sowel-supervised displays.
  | "displays"
  // Spec 153 — mechanical ventilation (VMC).
  | "ventilation"
  // Spec 156 — UPS / power protection.
  | "power";

export interface WidgetConfig {
  /** Sensor widget: list of binding aliases to display (undefined = show all) */
  visibleBindings?: string[];
  /**
   * Spec 174 phase 2 — this tile arms the equipment's timed command instead of
   * actuating it outright. Set on a SECOND widget for the same equipment, so
   * the ordinary tile keeps its behaviour beside it.
   */
  timed?: boolean;
}

export interface DashboardWidget {
  id: string;
  type: "equipment" | "zone" | "recipe";
  label?: string;
  icon?: string;
  config?: WidgetConfig;
  equipmentId?: string;
  zoneId?: string;
  /** Spec 169 — set on `recipe` widgets, whose recipe declares a tile. */
  recipeInstanceId?: string;
  family?: WidgetFamily;
  displayOrder: number;
  createdAt: string;
}

// ============================================================
// Config
// ============================================================

// ============================================================
// Audit log (spec 113)
// ============================================================

export type AuditActorKind = "user" | "api_token" | "system";

export interface AuditEntry {
  actorKind: AuditActorKind;
  actorUserId?: string | null;
  actorLabel: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  ip?: string | null;
  meta?: Record<string, unknown> | null;
}

export interface AuditEntryRow extends AuditEntry {
  id: string;
  timestamp: string;
}

export interface AuditQueryParams {
  actorUserId?: string;
  actionPrefix?: string;
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}

export interface AppConfig {
  sqlite: {
    path: string;
  };
  api: {
    port: number;
    host: string;
    /**
     * Socket peers whose `X-Forwarded-For` is believed (SOWEL_TRUSTED_PROXIES).
     * Empty = trust nobody: `request.ip` is the socket peer.
     */
    trustedProxies: string[];
  };
  jwt: {
    secret: string;
    accessTtl: number;
    refreshTtl: number;
  };
  log: {
    level: string;
  };
  cors: {
    origins: string[];
  };
  influx: {
    url: string;
    token: string;
    org: string;
    bucket: string;
  };
  /**
   * Spec 124 — when true, every outbound subsystem is gated off at
   * boot AND at runtime. Used to run a candidate build against a copy
   * of production state without affecting production. Set via
   * `SOWEL_SHADOW_MODE=1`.
   */
  shadowMode: boolean;
  /** Directory holding the SQLite file, marker files, and logs. */
  dataDir: string;
  /**
   * Issue #401 — pre-confirms adoption of a database restored from another
   * deployment, skipping the inert takeover-pending boot. Set via
   * `SOWEL_TAKEOVER=1`.
   */
  takeoverConfirmed: boolean;
}

// ============================================================
// Energy Dashboard
// ============================================================

export interface EnergyPoint {
  time: string;
  hp: number; // Wh attributed to Heures Pleines
  hc: number; // Wh attributed to Heures Creuses
  prod: number; // Wh total production
  autoconso: number; // Wh of sun the house used directly
  injection: number; // Wh exported to the grid
  /** Spec 258: Wh, all absent for a bucket without a home battery's figures.
   *  What the battery gave the house. */
  battery_to_house?: number;
  /** What charged the battery, sun and grid. */
  battery_charged?: number;
  /** The part of the charge bought from the grid. */
  battery_from_grid?: number;
  /** The measured grid import, per tariff. */
  grid_hp?: number;
  grid_hc?: number;
  /** The two shares above, per tariff: each is the sum of its two. */
  battery_to_house_hp?: number;
  battery_to_house_hc?: number;
  battery_from_grid_hp?: number;
  battery_from_grid_hc?: number;
  cost_hp: number; // € (spec 123)
  cost_hc: number; // € (spec 123)
  cost_total: number; // € = cost_hp + cost_hc (spec 123)
  /** Spec 258: € of the bucket's real import. The `cost_*` above price what the
   *  house used, whatever fed it. Present with `grid_hp` and `grid_hc`. */
  cost_grid_hp?: number;
  cost_grid_hc?: number;
  /** Spec 258: € that what the battery gave the house would have cost, and € paid
   *  to charge it from the grid. */
  cost_battery_to_house?: number;
  cost_battery_from_grid?: number;
}

export interface EnergyTotals {
  total_consumption: number; // hp + hc (Wh)
  total_hp: number; // Wh
  total_hc: number; // Wh
  total_production: number; // Wh
  total_autoconso: number; // Wh
  total_injection: number; // Wh
  /** Spec 258: Wh, absent when no point has a home battery's figures. */
  total_battery_to_house?: number;
  total_battery_from_grid?: number;
  /** The line above per tariff: the part of `total_hp` and `total_hc` the house did not use. */
  total_battery_from_grid_hp?: number;
  total_battery_from_grid_hc?: number;
  cost_hp: number; // € (spec 123)
  cost_hc: number; // € (spec 123)
  cost_total: number; // € = cost_hp + cost_hc (spec 123)
}

export interface EnergyHistoryResponse {
  period: string;
  from: string;
  to: string;
  resolution: "5min" | "1h" | "1d" | "1mo"; // "1mo" added in spec 119 for the year period
  points: EnergyPoint[];
  totals: EnergyTotals;
}

export interface EnergyStatus {
  available: boolean;
  hasProduction: boolean;
  sources: string[];
  lastDataAt: string | null;
  tariffConfigured: boolean;
}

export interface EnergyByUsagePoint {
  time: string;
  wh: number;
}

export interface SubmeterSeries {
  id: string;
  name: string;
  /** Hex from the pre-196 palette at `colorIndex % 8`, unchanged for API
   *  clients. The Sowel UI paints from `colorIndex` so the colour follows the
   *  theme, and falls back on this hex only against an older server. */
  color: string;
  /** Spec 196 (FR-E) — the series' index in the 8-entry series palette
   *  (`--series-N` in design-system/tokens.css, N = colorIndex % 8 + 1). Sort
   *  by id for the partition, then the separate-supply meters after it. */
  colorIndex: number;
  points: EnergyByUsagePoint[];
  cost: number; // € for the whole series (spec 123)
  /** Spec 173 — this series is the meter's own measurement MINUS the meters
   *  declared inside it, so it no longer matches the equipment's card. Set only
   *  when something was actually subtracted; the UI says so in the legend. */
  netOfChildren?: boolean;
}

export interface EnergyByUsageResponse {
  period: string;
  from: string;
  to: string;
  resolution: "5min" | "1h" | "1d" | "1mo"; // "1mo" added in spec 119 for the year period
  submeters: SubmeterSeries[];
  /** Spec 179 — meters fed by a separate supply: raw series, never part of the
   *  partition, Σ, `other` or cost (their tariff is unknown). Omitted when no
   *  equipment declares the flag, so existing payloads are byte-identical. */
  separateSupply?: SubmeterSeries[];
  /** Residual = main meter consumption minus sum of submeters (clamped ≥ 0). Empty if no main meter. */
  other: { points: EnergyByUsagePoint[] };
  totals: {
    byEquipment: Record<string, number>;
    other: number;
    total: number;
    costByEquipment: Record<string, number>; // € per equipment (spec 123)
    otherCost: number; // € (spec 123)
    totalCost: number; // € (spec 123)
  };
}

// ============================================================
// Energy Bilan (spec 200)
// ============================================================

export type BilanPeriod = "day" | "month" | "year";

/** One bar of the Bilan chart: what was paid and what solar avoided, in €. */
export interface BilanPoint {
  time: string;
  paidHp: number;
  paidHc: number;
  avoided: number;
  /** Spec 258: € the home battery saved, net of what charged it from the grid:
   *  negative when it was mostly charged for later. Absent without a battery. */
  batteryAvoided?: number;
  /** Year view only: the previous year's bill for the same month, null when
   *  that month has no data. */
  previousYearBill?: number | null;
}

/** Each kind carries its € figures and, since spec 207, the grid Wh they price. */
export type BilanComparison =
  /** Day: the average bill of the 7 days before, over those with consumption. */
  | { kind: "days"; days: number; averageBill: number; averageGridWh: number }
  /** Month: the projection (current month from day 3 on) and the same month a
   *  year earlier (when it has data). */
  | {
      kind: "month";
      projectedBill: number | null;
      previousYearBill: number | null;
      projectedGridWh: number | null;
      previousYearGridWh: number | null;
      /** Both months have data on all days but two (the year view's rule):
       *  only then does the kWh line carry a change in percent. */
      comparable: boolean;
    }
  /** Year: the months fully elapsed with consumption in both years ("YYYY-MM"). */
  | {
      kind: "year";
      months: string[];
      bill: number;
      previousYearBill: number;
      gridWh: number;
      previousYearGridWh: number;
    };

/** Spec 207 — what the Bilan period consumed, in Wh. */
export interface BilanEnergy {
  /** Wh bought from the grid, peak and off-peak (the /energy/history totals). */
  gridHpWh: number;
  gridHcWh: number;
  /** Self-consumed solar, each point clamped to its consumption. */
  solarWh: number;
  /** Spec 258: Wh the home battery gave the house. Absent without a battery. */
  batteryWh?: number;
  /** Spec 258: the part of the grid Wh that charged the battery, not in `consumedWh`. */
  batteryFromGridWh?: number;
  /** The same per tariff: `gridHpWh` less its own is what the house took at peak. */
  batteryFromGridHpWh?: number;
  batteryFromGridHcWh?: number;
  /** What the house used: grid plus self-consumed solar; with a battery, plus
   *  what it gave and less what the grid put in it. */
  consumedWh: number;
}

export interface BilanUsageRow {
  /** Equipment id, null for "other" (what no sub-meter accounts for). */
  id: string | null;
  name: string;
  colorIndex: number | null;
  wh: number;
  paid: number;
  avoided: number;
}

export interface BilanArbiterLoad {
  equipmentId: string;
  /** Null when the equipment no longer exists. */
  name: string | null;
  solarWh: number;
  avoided: number;
}

export interface BilanArbiter {
  enabled: boolean;
  /** First local day the gain meter ran with the arbiter enabled. */
  since: string | null;
  /** How much of the period the meter covers. */
  measured: "none" | "partial" | "full";
  solarWh: number;
  avoided: number;
  /** Sorted by avoided €, highest first. */
  loads: BilanArbiterLoad[];
}

/** Spec 205 — the fixed fee of a Bilan period, prorated by day. */
export interface BilanFee {
  /** € over the days counted (unrounded). */
  total: number;
  /** Local days counted, from the period start to min(period end, today). */
  days: number;
  /** Days among them whose version has no fee. */
  daysWithoutFee: number;
  /** Power of the version in force on the last day counted, null when unknown. */
  kva: number | null;
}

/** Spec 205 — one tariff version over the part of a Bilan period it covers. */
export interface BilanPriceSpan {
  /** First and last local day the version covers inside the period, "YYYY-MM-DD". */
  from: string;
  to: string;
  hp: number;
  hc: number;
  fixedFeeYear: number | null;
  kva: number | null;
}

export interface EnergyBilanResponse {
  period: BilanPeriod;
  from: string;
  to: string;
  resolution: "1h" | "1d" | "1mo";
  tariffConfigured: boolean;
  /** The prices the figures use, € per kWh (the method card states them). */
  prices: TariffPrices;
  hasProduction: boolean;
  /** The grid bill, the same figure as `/energy/history` totals. */
  bill: { total: number; hp: number; hc: number };
  /** € that self-consumed solar would have cost at each point's price. */
  avoided: number;
  selfConsumedWh: number;
  /** Spec 258: € the home battery saved, net of its charge from the grid; can be
   *  negative. Absent without a battery. */
  batteryAvoided?: number;
  points: BilanPoint[];
  comparison: BilanComparison | null;
  /** Empty without sub-meters. */
  usage: BilanUsageRow[];
  arbiter: BilanArbiter;
  /** Spec 205 — null on the day view, and when no counted day has a fee. */
  fee: BilanFee | null;
  /** Spec 205 — versions in force over the period, oldest first; one entry when nothing changes. */
  priceSpans: BilanPriceSpan[];
  /** Spec 207 — the period's consumption, in Wh. */
  energy: BilanEnergy;
}

// ============================================================
// Tariff Configuration
// ============================================================

export interface TariffSlot {
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  tariff: "hp" | "hc";
}

export interface DaySchedule {
  days: number[]; // 0=Sunday..6=Saturday
  slots: TariffSlot[];
}

export interface TariffPrices {
  hp: number; // €/kWh
  hc: number; // €/kWh
}

/**
 * Spec 204 — the summer half of a seasonal off-peak schedule. The season dates
 * are the Enedis ones by default, stored with the schedule.
 */
export interface TariffSeason {
  /** First day of summer, "MM-DD". */
  from: string;
  /** Last day of summer, "MM-DD". */
  to: string;
  schedules: DaySchedule[];
}

export interface TariffConfig {
  /** All year, or winter when `summer` is set. */
  schedules: DaySchedule[];
  /** Spec 204 — a second schedule for summer; absent for a single schedule. */
  summer?: TariffSeason;
  prices: TariffPrices;
}

export interface TariffSplit {
  hp: number; // Wh attributed to HP
  hc: number; // Wh attributed to HC
}

/**
 * Spec 202 — one dated set of prices. A version is valid from its start date
 * until the next one; every euro is computed at read time with the version in
 * force at the date of the energy.
 */
export interface TariffVersion {
  id: string;
  /** Local date `YYYY-MM-DD`. Null for the first version, open backwards. */
  startDate: string | null;
  /** €/kWh incl. tax. A Base contract stores its one price in both. */
  prices: TariffPrices;
  /** Fixed fee, €/year incl. tax. */
  fixedFeeYear: number | null;
  /** Subscribed power. */
  kva: number | null;
  /** Who wrote it: `migration`, `manual`, later `<writer>:<id>`. Never read by pricing. */
  origin: string;
  createdAt: string;
  updatedAt: string;
}

export interface TariffVersionInput {
  startDate?: string | null;
  prices: TariffPrices;
  fixedFeeYear?: number | null;
  kva?: number | null;
}

/**
 * Spec 203 — the electricity price file (`tariffs/electricity-prices.json`):
 * the prices suppliers publish, per contract type, subscribed power and period.
 */
export interface PriceFileRow {
  contractType: "hphc" | "base";
  /** Subscribed power. */
  kva: number;
  /** First day of the period, `YYYY-MM-DD`. */
  startDate: string;
  /** €/kWh incl. tax. A `base` row carries its one price in both. */
  hp: number;
  hc: number;
  /** Fixed fee, €/year incl. tax. */
  fixedFeeYear: number;
}

export interface PriceFileSupplier {
  /** Stable id, as in `TariffContract.supplier`. */
  id: string;
  name: string;
  /** Where the figures come from, in words, and the page that publishes them. */
  source: string;
  sourceUrl: string;
  /** Sorted and unique on (contract type, power, start date). */
  prices: PriceFileRow[];
}

export interface PriceFile {
  format: number;
  /** The day the rows last changed, `YYYY-MM-DD`. */
  generatedAt: string;
  suppliers: PriceFileSupplier[];
}

/** What a new list of price rows adds, changes and drops against the published one. */
export interface PriceRowChanges {
  added: PriceFileRow[];
  changed: Array<{ before: PriceFileRow; after: PriceFileRow }>;
  removed: PriceFileRow[];
}

/**
 * Spec 274 — what an energy display scales itself on. Any signed-in caller may
 * read it, so it never holds a price.
 */
export interface EnergyInstallation {
  /** The contract's power (spec 202), `null` when none is set. */
  subscribedKva: number | null;
  /** Declared peak power of the whole house (spec 160), `null` when not fully known. */
  solarPeakWc: number | null;
  /** The most those panels really give, on the best clear day of the year. */
  solarMaxW: number | null;
}

/** Spec 202 — the current contract (setting `energy.contract`). */
export interface TariffContract {
  supplier: "edf-tarif-bleu" | "other";
  contractType: "hphc" | "base";
  kva: number | null;
  /**
   * Spec 203 — follow the price file: add the supplier's new prices as tariff
   * versions. Always false for `other`, which the file does not hold.
   */
  autoUpdate: boolean;
}

/** Spec 203 — where the daily read of the price file stands, for the settings card. */
export interface PriceFileStatus {
  /** The contract follows the file: a supplier of the file, the option on, a power set. */
  following: boolean;
  /** ISO time of the last read attempted, and of the last one that succeeded. */
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  /** Why the last read failed; null when it succeeded or none was made. */
  error: string | null;
  /** Start date of the latest price the file holds for the contract. */
  latestStartDate: string | null;
  /** The file was read and holds no price for this contract type and power. */
  noPriceForContract: boolean;
  /** Prices waiting for the user's confirmation, newest first. */
  pending: PriceFileRow[];
  /** Prices the user set aside for this contract. */
  dismissedCount: number;
}

// ============================================================
// Spec 191 — EV charge sessions
// ============================================================

/** Who a session belongs to: still identifying, a vehicle, nobody sure, a guest. */
export type EvSessionAttribution = "pending" | "vehicle" | "unattributed" | "other";

/** Why Sowel decided as it did (automatic attribution only). */
export type EvSessionAttributionReason =
  | "single-match"
  | "only-vehicle"
  | "no-match"
  | "several-matches"
  | "usual-vehicle"
  | "power-match"
  | "energy-match";

/** One plug-in on one charger, with its energy split and its frozen cost. */
export interface EvChargeSession {
  id: string;
  chargerId: string;
  chargerName: string;
  startedAt: string;
  /** Null while the car is plugged. */
  endedAt: string | null;
  /** Automatic attribution is decided at this time (end + 2 h). */
  graceUntil: string | null;
  /** Energy the charger measured (Wh). */
  energyWh: number;
  gridHpWh: number;
  gridHcWh: number;
  /** Spec 258: from the home battery, priced 0. Absent when it gave nothing. */
  batteryWh?: number;
  solarWh: number;
  /** € per part; null when no tariff was configured. */
  costHpEur: number | null;
  costHcEur: number | null;
  costEur: number | null;
  vehicleId: string | null;
  vehicleName: string | null;
  /** The vehicle was deleted since: the session keeps its name, counts nowhere. */
  vehicleDeleted: boolean;
  attribution: EvSessionAttribution;
  /** `manual` is final: automatic attribution never changes it. */
  attributionSource: "auto" | "manual" | null;
  attributionReason: EvSessionAttributionReason | null;
  /** Battery level at the start / highest seen, when the car reported it. */
  batteryStart: number | null;
  batteryEnd: number | null;
  /** What each vehicle reported during the session, to help a person choose. */
  candidates: EvSessionCandidate[];
  updatedAt: string;
}

export interface EvSessionCandidate {
  vehicleId: string;
  chargingSeen: boolean;
  batteryFrom: number | null;
  batteryTo: number | null;
}

/** Why a vehicle's cost per 100 km cannot be shown this month. */
export type EvPer100kmUnavailable =
  "plug-in-hybrid" | "no-home-session" | "not-learned" | "too-few-km";

/** A vehicle's home charging for one local month (spec 191 FR5). */
export interface EvVehicleMonthSummary {
  vehicleId: string;
  /** `YYYY-MM`, local time. */
  month: string;
  sessions: number;
  energyWh: number;
  gridHpWh: number;
  gridHcWh: number;
  /** Spec 258: from the home battery, priced 0. Absent when it gave nothing. */
  batteryWh?: number;
  solarWh: number;
  costHpEur: number | null;
  costHcEur: number | null;
  costEur: number | null;
  /** Home cost ÷ home energy (solar included). */
  homePriceEurPerKwh: number | null;
  /** Measured consumption at the wall. */
  kWhPer100km: number | null;
  eurPer100km: number | null;
  eurPer100kmUnavailable: EvPer100kmUnavailable | null;
}

// ============================================================
// Managed services (spec 238)
// ============================================================

/** A sentence in the two languages of the UI. */
export interface LocalizedText {
  en: string;
  fr: string;
}

export type ServiceInputValue = string | boolean;

export interface ServiceInputDef {
  key: string;
  /** `serial`: a serial device of the host, or `tcp://host:port`. */
  type: "text" | "toggle" | "choice" | "serial";
  label: LocalizedText;
  help?: LocalizedText;
  default?: ServiceInputValue;
  required?: boolean;
  /** Two instances of the service cannot share a value (base topic, dongle). */
  unique?: boolean;
  /** `text` only: regular expression the whole value must match. */
  pattern?: string;
  /** `choice` only. */
  options?: Array<{ value: string; label: LocalizedText }>;
}

export interface ServiceSecretDef {
  key: string;
  /** Also derive `{{secrets.<key>.hash}}`, in the format the service reads. */
  hash?: "mosquitto";
}

export interface ServicePortDef {
  port: number;
  protocol: "tcp" | "udp";
  /** The admin may publish it on the host, with this toggle input. */
  publish?: { input: string; hostPort: number };
}

export interface ServiceFileDef {
  path: string;
  /** `managed`: rewritten at each recreate. `seed`: written once, at install. */
  mode: "managed" | "seed";
  content: string;
  /** Written only when this toggle has this value. */
  when?: { input: string; is: boolean };
}

export interface ServiceProvideDef {
  capability: string;
  values: Record<string, string>;
}

export interface ServiceRequireDef {
  capability: string;
  /** The values it must carry, checked for an external entry. */
  fields: Array<{ key: string; label: LocalizedText; secret?: boolean; required?: boolean }>;
}

export type ServiceHealthDef = (
  | { type: "tcp"; port: number }
  | { type: "http"; port: number; path: string }
  | { type: "command"; command: string[] }
) & { startTimeoutS: number };

/**
 * What a service asks for, in Sowel's terms and never as raw Docker options.
 * `validateManifest` refuses any field that is not listed here.
 */
export interface ServiceManifest {
  /** `uid:gid` the container runs as; the image's own user when absent. */
  user?: string;
  /** From a short allowlist; every other capability is dropped. */
  capabilities?: string[];
  memoryMb: number;
  network: "sowel" | "host";
  multiple: boolean;
  volumes: Array<{ name: string; path: string }>;
  ports: ServicePortDef[];
  /** An entry that is a single placeholder on an empty input is left out. */
  env: Record<string, string>;
  files: ServiceFileDef[];
  inputs: ServiceInputDef[];
  secrets: ServiceSecretDef[];
  requires: ServiceRequireDef[];
  provides: ServiceProvideDef[];
  health: ServiceHealthDef;
  /** Paths inside the volumes, or false: the data must not be copied. */
  backup: false | { paths: string[]; exclude: string[] };
  /** Data nobody can rebuild: deleting it asks for the instance's name. */
  preciousData?: boolean;
  /**
   * The service calls Sowel's API (spec 240): its env and files may use
   * `{{sowel.url}}`. Off, the placeholder does not exist.
   */
  sowelApi?: boolean;
  ui?: {
    port: number;
    path: string;
    websocket: boolean;
    tokenSecret?: string;
    /** Sites the interface loads its pictures from (#1447). */
    imageOrigins?: string[];
  };
}

export interface ServiceCatalogEntry {
  id: string;
  name: string;
  description: LocalizedText;
  icon: string;
  /** Version of the entry: what makes an update. */
  version: string;
  /** Version of the packaged software, for display. */
  upstreamVersion: string;
  image: string;
  /** Digest of the multi-architecture index. */
  digest: string;
  architectures: string[];
  sowelVersion?: string;
  owner: string;
  documentation: string;
  changelog: string;
  manifest: ServiceManifest;
}

/** A value to type for a service that runs elsewhere (spec 243). */
export interface CapabilityField {
  key: string;
  label: LocalizedText;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
}

/**
 * What the pages say of a capability (spec 243), from `services/capabilities.json`.
 * Apart from the service catalog: an installed Sowel refuses a catalog entry that
 * carries a field it does not know.
 */
export interface CapabilityInfo {
  label: LocalizedText;
  fields: CapabilityField[];
  /** How to try an address, and the field that holds it. */
  probe?: { kind: "mqtt" | "tcp"; url: string };
  /** Service id → what a device of the house signs in with. */
  deviceAccess?: Record<string, { username: string; secret: string }>;
}

/** Where an integration takes a capability from, as an admin chooses it (spec 243). */
export type SourceChoice =
  /** `inputs`: changed on the way, to open a port to the devices for example. */
  | { kind: "instance"; instanceIds: string[]; inputs?: Record<string, ServiceInputValue> }
  | {
      kind: "new";
      serviceId: string;
      name?: string;
      inputs?: Record<string, ServiceInputValue>;
      keptData?: string;
    }
  /** `key`: one already used by others, whose password the browser never had. */
  | { kind: "external"; key: string }
  | { kind: "external"; values: Record<string, string> }
  /** Optional requirements only. */
  | { kind: "none" };

export interface SetupRequest {
  /** Setting key of the integration → value. */
  settings?: Record<string, string>;
  /** Capability → its source, those only a new service asks for included. */
  sources?: Record<string, SourceChoice>;
  /** Capability → other integrations that take the same source. */
  alsoFor?: Record<string, string[]>;
  /** The admin knows that this integration, still to install, is a third party's (spec 089). */
  confirmed?: boolean;
}

export interface SetupStep {
  /**
   * `package`: download the integration itself. `service`: install one. `run`: start or repair one that was there. `open`:
   * change its inputs. `move`: give it another source.
   */
  kind: "package" | "service" | "run" | "open" | "move" | "settings" | "link" | "start";
  serviceId?: string;
  instanceId?: string;
  integrationId?: string;
  capability?: string;
  status: "pending" | "running" | "done" | "failed";
}

/** One setup at a time, carried by the server (spec 243, FR10). */
export interface SetupJob {
  /** Null when it changes a service elsewhere, for all who use it. */
  integrationId: string | null;
  status: "running" | "done" | "failed";
  steps: SetupStep[];
  /** `port`: the one already taken, when that is the reason. */
  error: { code: string; message: string; port?: number } | null;
  startedAt: string;
  /**
   * What was asked, without a secret, for a form opened again to go on from.
   * Only in the answer of the route: events never carry it.
   */
  request?: SetupRequest;
}

/** A service that runs on another machine, read from the values in use. */
export interface ExternalService {
  /** Made from the capability and its values, never from a secret. */
  key: string;
  capability: string;
  /** Without the secrets. */
  values: Record<string, string>;
  integrations: string[];
  /** Managed instances that take it. */
  instances: string[];
}

/** Where an installed integration takes a capability from. */
export interface IntegrationSource {
  capability: string;
  optional: boolean;
  multiple: boolean;
  /** Setting keys it fills. */
  settings: string[];
  instances: string[];
  /** Key of the external service, or null. */
  external: string | null;
}

/** `malformed`: not an address of this kind, nothing was tried. */
export type ProbeResult = "ok" | "unreachable" | "refused" | "malformed" | "unknown";

/** What an instance is doing, as Docker and Sowel see it (spec 238, FR8). */
export type ServiceState =
  | "installing"
  | "starting"
  | "running"
  | "unhealthy"
  | "stopped"
  | "updating"
  | "error"
  | "needs_attention"
  | "missing";

export type ServiceOperation = "install" | "update" | "reconfigure" | "uninstall" | "restore";

export type ServiceOperationStep =
  "check" | "backup" | "pull" | "prepare" | "create" | "start" | "health" | "wire" | "remove";

/** Where a service or a plugin takes a capability from. */
export type ServiceRequirementSource =
  { kind: "instance"; instanceId: string } | { kind: "external"; values: Record<string, string> };

export interface ServiceInstance {
  id: string;
  serviceId: string;
  /** The admin's name for it, unique. */
  name: string;
  containerName: string;
  /** The catalog entry it runs. The catalog may since have moved on. */
  entry: ServiceCatalogEntry;
  /** The entry before the last update, for its rollback. */
  previousEntry: ServiceCatalogEntry | null;
  /** Set while an update is not known to work: its data copy is the good one. */
  rollback: ServiceRollback | null;
  inputs: Record<string, ServiceInputValue>;
  /** Never leaves the backend, except through the audited reveal. */
  secrets: Record<string, string>;
  /** Capabilities taken from something Sowel does not manage. */
  external: Record<string, Record<string, string>>;
  /** Ports bound on 127.0.0.1 when Sowel does not share a Docker network. */
  hostPorts: Record<string, number>;
  /** What the admin last asked for, for when there is no container to look at. */
  desired: "running" | "stopped";
  /** Its volumes were made once: a missing one is data lost, not a first start. */
  hasData: boolean;
  state: ServiceState;
  stateReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What an update in progress goes back to if it fails or is cut short. */
export interface ServiceRollback extends Pick<
  ServiceInstance,
  "name" | "entry" | "inputs" | "secrets" | "external"
> {
  links: Record<string, string>;
  wasStopped: boolean;
  /** The update ended, on a service left stopped: its first run is the test. */
  unproven?: boolean;
}

/** A line of a service's log, made readable (spec 238, FR12). */
export interface ServiceLogEntry {
  /** UTC, to the nanosecond, as Docker gives it. */
  time: string;
  level: "info" | "warn" | "error";
  /** The device or topic it is about. */
  subject?: string;
  text: string;
  /** The message as sent, when `text` is only a reading of it. */
  detail?: string;
  /** Says nothing Sowel does not show elsewhere: a device's values, a health check. */
  routine: boolean;
}

export interface ServiceLog {
  entries: ServiceLogEntry[];
  /** Routine lines read, those left out of `entries` included. */
  routine: number;
  /** The time of the last line read, to read on from: later than the last entry's
   *  when that one is a message on several lines. */
  next?: string;
}

/** An instance as the API gives it. */
export interface ServiceInstanceView {
  id: string;
  serviceId: string;
  /** The catalog's name and icon, beside the admin's own name for it. */
  serviceName: string;
  icon: string;
  name: string;
  containerName: string;
  version: string;
  upstreamVersion: string;
  updateVersion: string | null;
  /** Version of the packaged software that update brings, for display. */
  updateUpstreamVersion: string | null;
  changelog: string;
  /**
   * An update that is not over: `unproven` waits for a first start, `undo` was
   * cut short and goes back to the version before with a recreate.
   */
  pendingUpdate: "unproven" | "undo" | null;
  /** What its settings form asks, in the version it runs. */
  form: Pick<ServiceManifest, "inputs" | "requires">;
  inCatalog: boolean;
  inputs: Record<string, ServiceInputValue>;
  /** Capability → the instance it comes from, or null when it is external. */
  requires: Record<string, string | null>;
  provides: string[];
  /** Instances that take a capability from this one. */
  usedBy: string[];
  /** Plugins whose settings it fills. */
  plugins: string[];
  hasUi: boolean;
  preciousData: boolean;
  /** An operation is running on it. */
  busy: boolean;
  /**
   * Its last change did not work, and it runs as it did before. Until the next
   * operation, or a restart of Sowel.
   */
  undone: { code: string; message: string; at: string } | null;
  state: ServiceState;
  stateReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceAvailability {
  available: boolean;
  reason: "shadow" | "no_socket" | "unreachable" | "not_linux" | null;
  architecture: string | null;
  /** False on Docker Desktop, or when Sowel publishes no port. */
  hostNetwork: boolean;
}

export interface SerialDevice {
  /** Stable path, `/dev/serial/by-id/…`. */
  path: string;
  /** Readable name, taken from the USB descriptors. */
  name: string;
  /** `10c4:ea60`, when known. */
  usbId: string | null;
  /** Zigbee adapter type of a known coordinator. */
  adapter: string | null;
  /** Name of the instance already using it. */
  usedBy: string | null;
}
