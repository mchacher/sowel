// ============================================================
// Data Types (mirrors src/shared/types.ts)
// ============================================================

import type { CameraNotify, DetectionKind } from "../../src/shared/camera-detection";
export type { CameraNotify, DetectionKind };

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
  // Spec 152 — solar command channel state feedback (states family, spec 144).
  | "solar_state"
  // Spec 120 — display equipment telemetry.
  | "firmware_version"
  | "uptime"
  | "rssi"
  | "language"
  | "display_brightness"
  // Spec 133 — camera equipment. Vendor-agnostic.
  | "camera_snapshot_url"
  | "camera_stream_url"
  | "camera_monitoring"
  | "camera_light_mode"
  | "camera_detection"
  // Spec 261 — the camera's saved positions: json, `[{ id, name }]`.
  | "camera_presets"
  // Spec 261 — whether the camera's own detection is on: a state, not a
  // detection (camera_detection). Unlike camera_monitoring, false does not mean
  // the camera is off: the picture stays.
  | "camera_detection_enabled"
  // Spec 156 — UPS. `ups_status` is a closed, severity-ordered enum;
  // `battery_runtime` is the remaining autonomy in seconds; `ups_load` is the
  // output load as a percentage of nominal power (never `power` — spec 156 FR3).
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
  // Spec 152 — solar force command channel (dedicated on/off, distinct from the
  // main on/off; driven by the surplus arbiter recipe).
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

/** How a device is powered, as declared by its integration (spec 143). */
export type PowerSource = "battery" | "mains" | "dc" | "unknown";

/** An active low-battery alert (spec 143). */
export interface BatteryAlert {
  deviceDataId: string;
  deviceId: string;
  deviceName: string;
  /** Raw low value: "12" for a percentage, "true" for a battery_low flag. */
  value: string;
  raisedAt: string;
  lastNotifiedAt: string;
  /** Names of the equipments bound to this device (spec 143/#472); empty when
   *  unbound. Lets the banner show the equipment, not just the device. */
  equipmentNames?: string[];
  /** Zone of the first bound equipment, null when unbound. */
  zoneId?: string | null;
}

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
  powerSource?: PowerSource;
  lastSeen: string | null;
  /** Spec 265 — since when its integration no longer announces it: kept for the equipments that use it. */
  missingSince?: string;
  rawExpose?: unknown;
  /** Spec 230 — the annex whose box this device belongs to; read-only in Sowel. */
  annexId?: string;
  /** Spec 263 — its readings are used, its commands are never bound; absent when off. */
  measuresOnly?: boolean;
  createdAt: string;
  updatedAt: string;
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
  /** Spec 265 — no longer announced by the device, kept for the equipment that uses it. */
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
  /** Spec 265 — no longer announced by the device, kept for the equipment that uses it. */
  missing?: true;
}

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
  /** Spec 230 — the annex that brought this zone; read-only in Sowel. */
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
  /** Spec 170 — live sum, in whole watts, of the consumption submeters in this
   *  zone and its descendants. `null` when there was nothing current to sum,
   *  which is not the same as a measured 0 W. */
  powerTotal: number | null;
  sunrise: string | null;
  sunset: string | null;
  isDaylight: boolean | null;
  /** Spec 120 — count of `display` equipments in this zone (+ descendants)
   *  whose EquipmentStatus === "online" vs total. */
  displaysOnline: number;
  displaysTotal: number;
  /** Per-DataCategory count of equipments excluded from aggregation because
   *  status === "offline" (spec 116). Kept for API clients; the UI marks
   *  the affected pill from `unavailableEquipmentNamesByCategory`. */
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
  // Spec 257 — a motorised window, driven like a door, counted on its own.
  | "window"
  | "switch"
  | "sensor"
  | "button"
  | "thermostat"
  | "weather"
  | "weather_forecast"
  | "gate"
  | "heater"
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

/** Spec 208 — what an equipment acts on or measures. Only a `switch` stores
 *  one (`Equipment.family`); every other type has a fixed family, or none. */
export type EquipmentFamily = "lighting" | "openings" | "climate" | "water" | "energy" | "sensors";

/** Spec 160 — one coplanar group of panels. */
export interface SolarPlane {
  tiltDeg: number;
  azimuthDeg: number;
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

/** Spec 160 — one hour of the expected-production curve. */
export interface PvForecastPoint {
  at: string;
  watts: number;
}

export interface PvAccuracyPoint {
  at: string;
  forecastW: number;
  actualW: number;
}

export interface PvForecastResponse {
  active: boolean;
  declaredPeakWc: number;
  planes: SolarPlane[];
  curve: PvForecastPoint[];
  /** When the weather series behind the curve was issued. Null before the first. */
  issuedAt: string | null;
  /** False when no plugin publishes the irradiance series the curve needs. */
  weatherAvailable: boolean;
  /** Spec 161 — the declared "unchanged since" date, when there is one. */
  since?: string;
  accuracy: {
    samples: number;
    /** Hourly power MAE. Kept for compatibility, no longer displayed (#907). */
    maeW: number | null;
    /** Mean absolute error on the daily energy, Wh, over complete days. */
    dailyMaeWh: number | null;
    /** The same error as a share of the production over those days, percent. */
    dailyMaePct: number | null;
    /** Complete days behind the daily figures. */
    dailyDays: number;
    /** The running day so far: expected and measured over the SAME hours. */
    today: { day: string; forecastWh: number; actualWh: number; hours: number } | null;
    points: PvAccuracyPoint[];
    /**
     * Every hour the meter recorded over the window, paired or not. The chart's
     * measured line comes from here, never from `points` — a household with no
     * forecast history yet still has production worth drawing.
     */
    measured: { at: string; watts: number }[];
  };
  model: {
    gain: number;
    shape: Record<number, number>;
    fittedAt: string;
    samples: number;
  } | null;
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
  /** Flexible-load declaration (spec 140). Present only when arbitration is
   *  enabled for this equipment. */
  energyProfile?: EnergyLoadProfile;
  /** Spec 146 — opt-in confirmation before actuating on the mobile dashboard
   *  (gate equipments only in v1). */
  requireConfirmation?: boolean;
  /** Spec 188 O10 — follow orders to their outcome. Absent / `null` = the
   *  type's default (on for gate and door, off otherwise). */
  trackOrderOutcome?: boolean | null;
  /** Spec 173 — id of the meter that already counts this equipment's
   *  consumption. The by-usage breakdown renders that parent net of its direct
   *  children. `null`/absent = counted nowhere else. */
  meteringParentId?: string | null;
  /** Spec 179 — this meter is fed by a separate supply: its consumption never
   *  flows through the main meter. Rendered apart from every reconciliation
   *  (by-usage partition, live donut, `other`, cost). Default false. */
  separateSupply?: boolean;
  /** Spec 195 — negative power on this meter is local production (a panel
   *  wired behind it), not consumption. Default false. */
  localProduction?: boolean;
  /** Spec 208 — a switch's family; absent / null = the plugs. */
  family?: EquipmentFamily | null;
  /** Spec 191 — a plug-in hybrid shows no cost per 100 km. */
  plugInHybrid?: boolean;
  /** Spec 193 — an EV charger's usual vehicle: breaks a tie when several
   *  cars could have charged during a session. Absent = none. */
  usualVehicleId?: string;
  /** Spec 154 — invert shutter-family command direction (shutter_move
   *  OPEN<->CLOSE, set_shutter_position -> 100-value). Command-only; ignored for
   *  non-shutter-family types. */
  invertDirection?: boolean;
  /** Spec 174 phase 2 — the timed command this equipment offers, absent when it
   *  offers none. Configuration; the window running is `timedAction`. */
  timedCommand?: TimedCommand | null;
  /** Spec 251: the detections of this camera that notify; absent = none. */
  cameraNotify?: CameraNotify | null;
  /** Spec 160 — declared array geometry. */
  solarProfile?: SolarProfile;
}

// ============================================================
// Energy capacity arbiter (spec 140)
// ============================================================

export type EnergyLoadClass = "comfort" | "deferrable";

export interface EnergyLoadProfile {
  class: EnergyLoadClass;
  nominalPowerW: number;
  minOnS: number;
  minOffS: number;
  /** Grid import (W) this load accepts to run on a partial surplus (#550). */
  toleratedImportW?: number;
  /** Shutdown inertia (s) — how long the load keeps drawing after a revoke
   *  before its export returns; widens the arbiter's revoke-not-honored grace
   *  for this load only (#631). Absent = global releaseHoldS. */
  releaseDelayS?: number;
  /** Core-maintained measured estimate; read-only in the UI. */
  learned?: { watts: number; atIso: string; runs: number };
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
  | "unclaimed-run-ended"
  | "waiting"
  /** Spec 164 — granted, but the load's own measurement says nothing is
   *  consuming the surplus (`draw-started` = consuming again). */
  | "draw-stopped"
  | "draw-started"
  | "reset"
  /** Spec 185 — a modulating grant's budget moved (coalesced). */
  | "budget-changed"
  /** Spec 185 — the load did not follow a budget decrease. */
  | "budget-not-honored";

export interface ArbiterDecision {
  atIso: string;
  kind: ArbiterDecisionKind;
  equipmentId?: string;
  equipmentName?: string;
  watts?: number;
  reason?: string;
  note?: string;
  /** Load ON at decision time, when known (#535). Absent on legacy entries. */
  running?: boolean;
}

/**
 * Spec 165 — the state of one flexible load, now or in a past time step. One
 * union for the roster table and the timeline ribbon, so a state cannot be
 * added to one and forgotten on the other.
 */
export type ArbiterLoadState =
  | "granted"
  /** Spec 164 — granted, and measured consuming nothing. */
  | "granted-idle"
  | "pending"
  | "unmanaged"
  | "suspended"
  | "idle";

/** Spec 165 — one roster row, with its state resolved by the engine. Figures
 *  irrelevant to a state are null and render as a dash. */
export interface ArbiterLoadInfo {
  equipmentId: string;
  equipmentName: string;
  state: ArbiterLoadState;
  watts: number | null;
  /** #807 — `watts + margin - tolerated`, on every row that has watts, from
   *  the row's own basis: the reserved/measured draw of a grant, the claim's
   *  figure while waiting, the rating at rest. Negative when the tolerance
   *  exceeds the draw, which the roster renders as 0 W. */
  needW: number | null;
  /** #807 — pending only: the surplus still missing before the claim can be
   *  granted. Null on every other state. */
  shortfallW: number | null;
  toleratedImportW: number | null;
  sinceIso?: string;
  reasonWaiting?: string;
  /** #1262 — pending and covered: when the engage hold ends. */
  engageAtIso?: string;
  untilIso?: string;
  instanceId?: string;
  note?: string;
  /** Spec 185 — a modulating claim's range, and its budget while granted. */
  modulation?: { minW: number; maxW: number; stepW: number };
  budgetW?: number;
}

/** Spec 258: the home battery's place among the loads. It is never granted. */
export interface ArbiterBatteryInfo {
  equipmentId: string;
  name: string;
  /** Its place in the roster, counted from 1. */
  rank: number;
  /** Signed watts, positive while charging. */
  powerW: number | null;
  level: number | null;
  fresh: boolean;
  /** Not fresh because the other meters contradict it: a repeated old power, or
   *  a reversed sign. */
  contradicted: boolean;
}

export interface ArbiterPublicState {
  enabled: boolean;
  state: ArbiterRunState;
  availableSurplusW: number | null;
  productionDetected: boolean;
  /** Spec 165 — every declared flexible load, in priority order, state already
   *  resolved. The single source the roster renders. */
  loads: ArbiterLoadInfo[];
  /** Spec 165 (#577) — sun down and nothing to share: a waiting claim reads as
   *  at rest, in the roster AND in the ribbon's current cell. */
  dormant: boolean;
  /** #807 - the configured engage margin, stated under the roster table. */
  engageMarginW: number;
  /** #1262 — the configured engage hold, the length of the countdown bar. */
  engageHoldS?: number;
  /** Spec 258: null or absent in a house without a home battery. */
  battery?: ArbiterBatteryInfo | null;
  /** @deprecated Spec 165 — superseded by `loads`. */
  grants: Array<{
    equipmentId: string;
    equipmentName: string;
    instanceId: string;
    watts: number;
    sinceIso: string;
    note?: string;
  }>;
  /** @deprecated Spec 165 — superseded by `loads`. */
  pending: Array<{
    equipmentId: string;
    equipmentName: string;
    instanceId: string;
    watts: number;
    /** Surplus the claim waits for — `watts` minus what it will buy from the grid. */
    needW: number;
    /** Grid the claim accepts to buy; explains the gap between the two above. */
    toleratedImportW: number;
    reasonWaiting: string;
    /** Pending but its load is already running as a recipe must-run fallback
     *  (no surplus granted) — shown as "running (no surplus)", not "waiting" (#491). */
    running: boolean;
  }>;
  /** @deprecated Spec 165 — superseded by `loads`. */
  suspensions: Array<{ equipmentId: string; equipmentName: string; untilIso: string }>;
  /** @deprecated Spec 165 — superseded by `loads`. #561 — declared flexible
   *  loads with no active claim (at rest / running outside arbitration). */
  idle: Array<{
    equipmentId: string;
    equipmentName: string;
    watts: number;
    toleratedImportW: number;
    /** No claim yet running as a recipe must-run fallback — "running outside
     *  arbitration", not "at rest" (mirrors #491). */
    runningUnmanaged: boolean;
  }>;
  /** #616 — configured load priority, highest first (equipmentId order). Lets
   *  the roster table list loads in priority order, matching the timeline. */
  priority: string[];
  journal: ArbiterDecision[];
  surplusSeries: Array<{ atIso: string; availableW: number }>;
}

/**
 * Spec 148 (Phase B) — the Energy → arbitrage timeline read model. A step also
 * carries `revoked`: an EVENT inside the step, never a state a load is in. The
 * ribbon has emitted `suspended` since #960 (it used to fold into
 * unmanaged/idle).
 */
export type ArbiterQuarterState = ArbiterLoadState | "revoked";

export interface ArbiterTimelineLoad {
  equipmentId: string;
  name: string;
  quarters: ArbiterQuarterState[];
}

export interface ArbiterTimeline {
  windowStartIso: string;
  windowEndIso: string;
  stepMin: number;
  loads: ArbiterTimelineLoad[];
  surplus: Array<{ atIso: string; availableW: number }>;
  journal: ArbiterDecision[];
}

/** Derived availability of an equipment (spec 116). Computed server-side
 *  from devices.status + streaming bindings freshness. Never persisted. */
export type EquipmentStatus = "online" | "degraded" | "offline";

export interface EquipmentStatusReason {
  offlineDevices: string[];
  /** Their ids: two devices may share a name (spec 266). */
  offlineDeviceIds?: string[];
  staleBindings: string[];
  offlineSince: string | null;
}

export interface DataBinding {
  id: string;
  equipmentId: string;
  deviceDataId: string;
  alias: string;
  historize?: number | null;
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
  /** True iff category is streaming AND lastUpdated > category timeout (spec 116). */
  stale: boolean;
  /**
   * How old this reading may be and still be drawn as live, derived from the
   * source's own cadence (spec 175). Power bindings only; absent means the
   * engine did not resolve it and the surface falls back to the learning
   * window, never that there is no budget.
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

/** Spec 265 — why nothing is behind a binding any more: the whole device is gone, or its key. */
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

/** Spec 174 phase 2 — what a timed control arms. `value` may equal `revertValue`
 *  (an impulse gate is opened and closed by one command) and either may be null. */
export interface TimedCommand {
  alias: string;
  value: unknown;
  revertValue: unknown;
  durationMs: number;
  /** Spec 178 — the ladder of window lengths a press walks up, shortest first.
   *  Absent = one length, extended in place. `durationMs` mirrors its first
   *  entry, so a surface showing "what the first press does" needs no change. */
  durationStepsMs?: number[];
}

/** Spec 174 — the window currently running on an equipment. */
export interface TimedAction {
  alias: string;
  value: unknown;
  revertValue: unknown;
  /** ISO-8601 instant the revert is owed at. */
  expiresAt: string;
  armedAt: string;
  armedBy?: string;
  /** Spec 178 — the rung this window is on. 0 without a ladder. */
  stepIndex: number;
  /** Spec 178 — how long the next press would make the window, or null when
   *  the next press gives the deadline up. Resolved by the engine. */
  nextDurationMs: number | null;
}

export interface EquipmentWithDetails extends Equipment {
  /** Spec 251: a camera whose device reports detections, bound or not. */
  cameraDetection?: {
    /** The device data it is read from: `device.data.updated` carries the next ones. */
    dataId: string;
    kinds: DetectionKind[];
    last: { value: string; at: string } | null;
  };
  dataBindings: DataBindingWithValue[];
  orderBindings: OrderBindingWithDetails[];
  computedData?: ComputedDataEntry[];
  /** Derived availability (spec 116). Always present. */
  status: EquipmentStatus;
  /** Populated only when status !== "online". */
  statusReason?: EquipmentStatusReason;
  /** Spec 174 — present only while a timed window is running. */
  timedAction?: TimedAction;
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
  /** Name of the backing physical device. Used as a disambiguator when an
   * equipment has multiple bindings sharing the same category. */
  deviceName: string;
  type: string; // "number" | "boolean" | "enum"
  historize: number | null;
  effectiveOn: boolean;
  /** Spec 214 — published by a recipe, not a device: always historized. */
  virtual?: boolean;
  /** Declared values of an enum series, in their charted order. */
  enumValues?: string[];
}

export interface HistoryPoint {
  time: string; // ISO 8601
  value: number;
  min?: number;
  max?: number;
}

export interface HistoryQueryResult {
  points: HistoryPoint[];
  resolution: "raw" | "1h" | "1d";
  dataType?: string; // "number" | "boolean" | "enum"
  category?: string;
}

/** Spec 231 — one series of a zone's room history sheet (mirror of src/shared/types.ts). */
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
  points: HistoryPoint[];
}

/** Spec 231 — `GET /api/v1/history/zone/:zoneId`. */
export interface ZoneHistoryResult {
  zoneId: string;
  from: string;
  to: string;
  resolution: "raw" | "1h";
  nights: { start: string; end: string }[];
  offline: string[];
  series: ZoneHistorySeries[];
}

export interface RetentionStatus {
  buckets: {
    raw: { name: string; retentionSeconds: number } | null;
    hourly: { name: string; retentionSeconds: number } | null;
    daily: { name: string; retentionSeconds: number } | null;
  };
  tasks: {
    hourly: { id: string; status: string; lastRunAt?: string } | null;
    daily: { id: string; status: string; lastRunAt?: string } | null;
  };
  setupComplete: boolean;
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
  | { kind: "shared_access"; accessId: string; label: string; pressId?: string };

/** Spec 188 — what became of a tracked order (mirrors src/shared/types.ts). */
export type OrderOutcomeStatus =
  | "pending"
  | "moving"
  | "confirmed"
  | "fault"
  | "unconfirmed"
  // Spec 188 O7 — a cover order a person stopped on the way with STOP.
  | "stopped";

/** Spec 188 — the movement a tracked order should cause. */
export type OrderOutcomeExpected = "open" | "close";

// ============================================================
// Shared access (spec 181) — mirrors src/shared/types.ts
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

/** A gate listed on an access or a profile, as sent to the server (R2.5). */
export interface SharedAccessGateInput {
  equipmentId: string;
  /** Null = what the gate's own button sends (an impulse gate). */
  value?: string | null;
}

export type SharedAccessKind = "manual" | "external";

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
  | "gate_error";

export type SharedAccessStatus =
  "live" | "outside_hours" | "not_yet" | "ended" | "suspended" | "revoked" | "no_gate";

export interface SharedAccessGateView {
  equipmentId: string;
  name: string;
  value: unknown;
}

export interface SharedAccessSource {
  pluginId: string;
  externalId: string;
  profileId: string | null;
  profileName: string | null;
  from: string | null;
  until: string | null;
  earlyOpenAt: string | null;
  extendedUntil: string | null;
}

export interface SharedAccessView {
  id: string;
  kind: SharedAccessKind;
  label: string;
  /** Clear and already formatted (`4K7M-9QT2`); null when the access has none. */
  code: string | null;
  /** Null while no public address is set (R5.18). */
  invitationUrl: string | null;
  gates: SharedAccessGateView[];
  validFrom: string | null;
  validUntil: string | null;
  timeWindows: SharedAccessTimeWindow[];
  status: SharedAccessStatus;
  suspendedAt: string | null;
  revokedAt: string | null;
  source: SharedAccessSource | null;
  phones: number;
  useCount: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface SharedAccessGateSummary {
  equipmentId: string;
  name: string;
  armed: boolean;
  people: number;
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
  publicUrl: string | null;
  accesses: SharedAccessView[];
  gates: SharedAccessGateSummary[];
  profiles: SharedAccessProfileView[];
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
  phoneTag: string | null;
  /** Spec 188 — the outcome of an `opened` row's press; null when it was not tracked. */
  outcome: "pending" | "confirmed" | "unconfirmed" | null;
  /** Spec 188 — the movement that press should cause; null when not tracked. */
  outcomeExpected: OrderOutcomeExpected | null;
}

export interface SharedAccessPhoneView {
  id: string;
  platform: "iphone" | "ipad" | "android" | "mac" | "windows" | "other";
  tag: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

/** The body of POST /accesses and PATCH /accesses/:id. Dates: `YYYY-MM-DDTHH:MM`, house time. */
export interface SharedAccessWrite {
  label?: string;
  gates?: SharedAccessGateInput[];
  withCode?: boolean;
  validFrom?: string | null;
  validUntil?: string | null;
  timeWindows?: SharedAccessTimeWindow[];
  earlyOpenAt?: string | null;
  extendedUntil?: string | null;
}

export interface SharedAccessProfileWrite {
  name?: string;
  gates?: SharedAccessGateInput[];
  validFrom?: string | null;
  validUntil?: string | null;
  timeWindows?: SharedAccessTimeWindow[];
  withCode?: boolean;
  pluginId?: string | null;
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
// Engine Events (received via WebSocket)
// ============================================================

export type EngineEvent =
  | { type: "annex.created"; annex: Annex }
  | { type: "annex.updated"; annex: Annex }
  | { type: "annex.removed"; annexId: string }
  | {
      type: "annex.status.changed";
      annexId: string;
      status: AnnexStatus;
      statusDetail: string | null;
    }
  | { type: "annex.automations.changed"; annexId: string }
  | {
      type: "service.status.changed";
      instanceId: string;
      state: ServiceState;
      reason: string | null;
    }
  | { type: "service.removed"; instanceId: string }
  | { type: "service.setup.changed"; job: SetupJob | null }
  | ({ type: "service.operation.progress" } & ServiceProgress)
  | { type: "device.discovered"; device: Device }
  | { type: "device.removed"; deviceId: string; deviceName: string }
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
    }
  | { type: "device.heartbeat"; deviceId: string; timestamp: string }
  | { type: "zone.created"; zone: Zone }
  | { type: "zone.updated"; zone: Zone }
  | { type: "zone.removed"; zoneId: string; zoneName: string }
  | { type: "zone.data.changed"; zoneId: string; aggregatedData: ZoneAggregatedData }
  | { type: "equipment.created"; equipment: Equipment }
  | { type: "equipment.updated"; equipment: Equipment }
  | { type: "equipment.removed"; equipmentId: string; equipmentName: string; zoneId: string }
  | {
      type: "equipment.data.changed";
      equipmentId: string;
      alias: string;
      value: unknown;
      previous: unknown;
    }
  | {
      type: "equipment.status.changed";
      equipmentId: string;
      equipmentName: string;
      oldStatus: EquipmentStatus;
      newStatus: EquipmentStatus;
    }
  | { type: "equipment.home_battery.changed"; equipmentId: string }
  /* Spec 188 — a tracked order's outcome changed (gate impulse, cover OPEN / CLOSE). */
  | {
      type: "equipment.order.outcome";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      status: OrderOutcomeStatus;
      expected?: OrderOutcomeExpected;
      /** The device's reason for a `fault` (e.g. `BOTTOM`). */
      detail?: string;
      source?: OrderSource;
    }
  /* Spec 174 — a timed window opening, ending, or failing to end. The equipment
     row itself is untouched, so these are not `equipment.updated`. */
  | {
      type: "equipment.timed_action.armed";
      equipmentId: string;
      equipmentName: string;
      orderAlias: string;
      value: unknown;
      revertValue: unknown;
      expiresAt: number;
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
      type: "equipment.order.executed";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      source?: OrderSource;
      /** Issue #1122 — a step of this logical order (VMC `speed` → relays). */
      partOf?: string;
      /** Issue #1122 — a summary of steps already sent; nothing new dispatched. */
      composite?: true;
    }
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
      /** Spec 188 — the engine's i18n key for the banner; `message` is the English fallback. */
      messageKey?: string;
      messageParams?: Record<string, string | number>;
      /** Zone the alarm belongs to; absent or null for a global alarm (#1184). */
      zoneId?: string | null;
    }
  | {
      type: "system.alarm.resolved";
      alarmId: string;
      source: string;
      message: string;
      messageKey?: string;
      messageParams?: Record<string, string | number>;
    }
  | { type: "system.update.available"; current: string; latest: string; releaseUrl: string }
  | { type: "system.update.progress"; step: string; message: string }
  | { type: "system.update.error"; error: string; operation: "update" | "restart" }
  | { type: "system.restart_required"; reason: string }
  | {
      type: "equipment.order.failed";
      equipmentId: string;
      orderAlias: string;
      value: unknown;
      error: string;
      source?: OrderSource;
    }
  | { type: "activity.added"; item: ActivityItem }
  // Spec 140 — energy capacity arbiter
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
      reason: string;
    }
  | { type: "energy.capacity.denied"; equipmentId: string; instanceId: string; reason: string }
  | { type: "energy.capacity.released"; equipmentId: string; instanceId: string }
  | { type: "energy.capacity.budget"; equipmentId: string; instanceId: string; watts: number }
  | { type: "energy.arbiter.status"; state: ArbiterRunState; availableSurplusW: number | null }
  | { type: "energy.battery_control.changed"; reason: string | null }
  | { type: "energy.ev_session.updated"; session: EvChargeSession }
  | { type: "energy.ev_session.deleted"; sessionId: string; chargerId: string }
  | { type: "shared_access.changed" }
  | { type: "shared_access.opened"; accessId: string; label: string; equipmentId: string }
  | {
      type: "shared_access.refused";
      accessId: string | null;
      label: string | null;
      equipmentId: string | null;
      reason: SharedAccessRefusal;
    }
  | { type: "connected"; message: string; version: string };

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
  list?: boolean;
  defaultValue?: unknown;
  /** For `type: "select"` — the closed list of choices rendered as a dropdown.
   *  `label` is the English fallback; per-language labels live in the recipe's
   *  i18n under `slots[id].options[value]`. Spec 126. */
  options?: { value: string; label: string }[];
  /** Hide this slot in the recipe form (removed from the layout) when a sibling
   *  slot's value matches (e.g. hide a fixed-time picker when a "kind" select is
   *  sunrise/sunset). Spec 126. */
  hiddenWhen?: { slot: string; equals: string | string[] };
  constraints?: {
    equipmentType?: EquipmentType | EquipmentType[];
    min?: number;
    max?: number;
    /** When true on an `equipment` slot, the picker shows equipments
     *  from any zone (not just the recipe's zone) and disambiguates
     *  by appending the zone name in the dropdown. */
    crossZone?: boolean;
    /** When true on an `equipment` slot, the picker also includes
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

export interface RecipeInfo {
  id: string;
  name: string;
  description: string;
  slots: RecipeSlotDef[];
  actions?: RecipeActionDef[];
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
  state: Record<string, unknown>;
}

export interface RecipeLogEntry {
  id: number;
  instanceId: string;
  timestamp: string;
  message: string;
  level: "info" | "warn" | "error";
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

/** What a restricted token may do; `null` = everything its owner may (specs 241, 274). */
export type ApiTokenScope = "assistant" | "display";

export interface ApiToken {
  id: string;
  name: string;
  scope: ApiTokenScope | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
}

// ============================================================
// Two-factor authentication (spec 151)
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

export interface ModeWithDetails extends Mode {
  impacts: ZoneModeImpact[];
}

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

export type ZoneModeImpactAction =
  | { type: "order"; equipmentId: string; orderAlias: string; value: unknown }
  | { type: "recipe_toggle"; instanceId: string; enabled: boolean }
  | { type: "recipe_params"; instanceId: string; params: Record<string, unknown> };

export interface ZoneModeImpact {
  id: string;
  modeId: string;
  zoneId: string;
  actions: ZoneModeImpactAction[];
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

export interface LogsResponse {
  entries: LogEntry[];
  total: number;
  capacity: number;
  currentLevel: string;
  modules: string[];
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
// MQTT Brokers
// ============================================================

// Spec 230 — annexes: Solite boxes attached to this Sowel
export type AnnexStatus = "connecting" | "connected" | "unreachable" | "detached";
/** Spec 230 — `safe` when the box's engine is stopped (safe mode), from its health at the last connection. */
export type AnnexBoxMode = "normal" | "safe";

export interface Annex {
  id: string;
  name: string;
  boxName: string;
  address: string;
  version: string | null;
  parentZoneId: string;
  zoneId: string | null;
  status: AnnexStatus;
  statusDetail: string | null;
  boxMode: AnnexBoxMode;
  attachedAt: string;
  /** Spec 230 — the box's main or production meters, shown in Sowel as plain energy meters. */
  retypedMeters?: string[];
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

/** Spec 230 (FR12) — one recipe instance running on an annex's box (read-only in Sowel). */
export interface AnnexRecipeInstance {
  id: string;
  recipeId: string;
  /** In the user's language when the box has it. */
  recipeName: string;
  icon?: string;
  /** Sowel's mirrored zone; null when it names none (shown on the grafted zone). */
  zoneId: string | null;
  enabled: boolean;
  error: string | null;
  /** #1373: the deadline a running timer counts down to; absent otherwise. */
  timerExpiresAt?: string;
}

/** Spec 230 (FR13) — a Solite box heard on the network in the last minute. */
export interface DiscoveredBox {
  boxName: string;
  address: string;
  version: string | null;
  /** An annex of this Sowel has this box name. */
  attached: boolean;
  /** The box says it is attached to a Sowel (this one or another); null when it does not say. */
  boxAttached: boolean | null;
}

/** Spec 230 (FR12) — what runs on an annex: its recipe instances and its modes. */
export interface AnnexAutomations {
  recipeInstances: AnnexRecipeInstance[];
  modes: { id: string; name: string; active: boolean }[];
}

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

/** Web Push publisher config (spec 127) — empty; VAPID is server-global and
 *  subscriptions are stored per user. */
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

/** A browser Web Push subscription owned by a user (spec 127). */
export interface PushSubscription {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  createdAt: string;
  /** Spec 199 — owner-given name; absent = derived from `userAgent`. */
  label?: string;
  lastSentAt?: string;
  /** Last 2xx from the push service: accepted, not proof the phone displayed it. */
  lastSuccessAt?: string;
  lastError?: string;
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
  /** Spec 128 — re-notify every `repeatMs` while the value stays active (null = off). */
  repeatMs?: number | null;
  /** Spec 128 — max reminders (null = unlimited; only with `repeatMs`). */
  repeatMax?: number | null;
  createdAt: string;
}

export interface NotificationPublisherWithMappings extends NotificationPublisher {
  mappings: NotificationPublisherMapping[];
}

// ============================================================
// Plugin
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
  repo: string;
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
  icon: string;
  type?: PackageType;
  /** Curated recipe category (spec 137) — one of RECIPE_CATEGORY_ORDER minus "other". */
  category?: string;
  author?: string;
  repo?: string;
  sowelVersion?: string;
  settings?: IntegrationSettingDef[];
  i18n?: Record<string, { name: string; description: string }>;
  /** Free-form registry tags — feed the search index (spec 137). */
  tags?: string[];
  /** Spec 238 — what the integration needs beside itself. */
  requires?: PluginRequirement[];
  /** Spec 243 — how the Connections page presents it. */
  connection?: ConnectionInfo;
}

/** How devices come in through an integration (spec 243). */
export type ConnectionKind = "pairing" | "push" | "account" | "local" | "none";

/** What an admin reads about an integration (spec 243). Everything is optional. */
export interface ConnectionInfo {
  name?: LocalizedText;
  examples?: LocalizedText;
  group?: string;
  featured?: boolean;
  own?: LocalizedText;
  account?: string;
  portal?: string;
  keywords?: string[];
  kind?: ConnectionKind;
  menu?: LocalizedText;
  guide?: { how: LocalizedText; trouble?: LocalizedText[] };
  settings?: Record<string, SettingInfo>;
}

export interface SettingInfo {
  label?: LocalizedText;
  help?: LocalizedText;
  unit?: LocalizedText;
  min?: number;
  max?: number;
  pattern?: string;
  advanced?: boolean;
}

export interface PluginRequirement {
  capability: string;
  /** Field of the capability → key of the integration's own setting. */
  settings: Record<string, string>;
  combine?: "single" | "comma-list";
  optional?: boolean;
}

/** Spec 243 — what a capability is when it runs elsewhere. */
export interface CapabilityInfo {
  label: LocalizedText;
  fields: CapabilityField[];
  probe?: { kind: "mqtt" | "tcp"; url: string };
  /** Service id → what a device of the house signs in with. */
  deviceAccess?: Record<string, { username: string; secret: string }>;
}

export interface CapabilityField {
  key: string;
  label: LocalizedText;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
}

/** Where an integration takes a capability from, as sent to the server. */
export type SetupSource =
  | { kind: "instance"; instanceIds: string[]; inputs?: Record<string, ServiceInputValue> }
  | {
      kind: "new";
      serviceId: string;
      name?: string;
      inputs?: Record<string, ServiceInputValue>;
      keptData?: string;
    }
  | { kind: "external"; key: string }
  | { kind: "external"; values: Record<string, string> }
  | { kind: "none" };

export interface SetupRequest {
  settings?: Record<string, string>;
  sources?: Record<string, SetupSource>;
  alsoFor?: Record<string, string[]>;
  confirmed?: boolean;
}

export interface SetupStep {
  kind: "package" | "service" | "run" | "open" | "move" | "settings" | "link" | "start";
  serviceId?: string;
  instanceId?: string;
  integrationId?: string;
  capability?: string;
  status: "pending" | "running" | "done" | "failed";
}

/** One setup at a time, carried by the server. */
export interface SetupJob {
  integrationId: string | null;
  status: "running" | "done" | "failed";
  steps: SetupStep[];
  /** `port`: the one already taken, when that is the reason. */
  error: { code: string; message: string; port?: number } | null;
  startedAt: string;
  /** What was asked, without a secret. Only when it is read, never in an event. */
  request?: SetupRequest;
}

export interface ExternalService {
  key: string;
  capability: string;
  /** Without the secrets. */
  values: Record<string, string>;
  integrations: string[];
  instances: string[];
}

export interface IntegrationSource {
  capability: string;
  optional: boolean;
  multiple: boolean;
  /** Setting keys it fills. */
  settings: string[];
  instances: string[];
  external: string | null;
}

/** `malformed`: not an address of this kind, nothing was tried. */
export type ProbeResult = "ok" | "unreachable" | "refused" | "malformed" | "unknown";

export interface PluginInfo {
  manifest: PluginManifest;
  enabled: boolean;
  installedAt: string;
  status: IntegrationStatus;
  deviceCount: number;
  offlineDeviceCount: number;
  latestVersion?: string;
  source?: PackageSource;
}

// ============================================================
// Integration
// ============================================================

export type IntegrationStatus = "connected" | "disconnected" | "error" | "not_configured";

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
  configured: boolean;
  settings: IntegrationSettingDef[];
  settingValues: Record<string, string>;
  polling?: { lastPollAt: string; intervalMs: number };
  /** Spec 216: why the integration is not connected, from the plugin. */
  statusDetail?: string;
  /** Spec 238: the managed service at fault, when there is one. */
  serviceIssue?: ServiceIssue;
  /** Spec 243: every service at fault, the one that causes the others first. */
  serviceIssues?: ServiceIssue[];
  /** Spec 243: where each requirement comes from, and the capabilities missing. */
  sources?: IntegrationSource[];
  missing?: string[];
  connection?: ConnectionInfo;
  deviceCount: number;
  offlineDeviceCount: number;
  /** Spec 243: the last time one of its devices was heard. */
  lastSeen?: string;
  pluginVersion?: string;
  latestVersion?: string;
  /** Persistent enable flag from the plugins table. When false the plugin is
   * not loaded at boot, regardless of `configured` or its runtime `status`. */
  enabled?: boolean;
  supportsOAuth?: boolean;
  /** Spec 243: Sowel can open its network to a new device. */
  supportsPairing?: boolean;
  /** Spec 243: it can read its list of devices again. */
  supportsRefresh?: boolean;
  /** Spec 230 — a core integration (Solite, the annexes' devices): no settings, no actions. */
  core?: boolean;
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
  // Spec 156 — power protection (UPS).
  | "power";

export interface WidgetConfig {
  /** Sensor widget: list of binding aliases to display (undefined = show all) */
  visibleBindings?: string[];
  /** Spec 174 phase 2 — this tile arms the equipment's timed command. Set on a
   *  second widget for the same equipment, beside the ordinary one. */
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
  cost_total: number; // € (spec 123)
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
  cost_total: number; // € (spec 123)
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
  /** Light-theme hex; the UI paints from `colorIndex` (spec 196, FR-E). */
  color: string;
  /** Index in the series palette (`--color-series-N`). Absent from servers
   *  older than spec 196, where `color` is used instead. */
  colorIndex?: number;
  points: EnergyByUsagePoint[];
  cost: number; // € (spec 123)
  /** Spec 173 — shown net of the meters declared inside this one. */
  netOfChildren?: boolean;
}

export interface EnergyByUsageResponse {
  period: string;
  from: string;
  to: string;
  resolution: "5min" | "1h" | "1d" | "1mo"; // "1mo" added in spec 119 for the year period
  submeters: SubmeterSeries[];
  /** Spec 179 — meters on a separate supply: raw, uncosted, never in the
   *  partition. Absent when no equipment declares the flag. */
  separateSupply?: SubmeterSeries[];
  other: { points: EnergyByUsagePoint[] };
  totals: {
    byEquipment: Record<string, number>;
    other: number;
    total: number;
    costByEquipment: Record<string, number>; // spec 123
    otherCost: number; // spec 123
    totalCost: number; // spec 123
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

export interface TariffSlot {
  start: string;
  end: string;
  tariff: "hp" | "hc";
}

export interface DaySchedule {
  days: number[];
  slots: TariffSlot[];
}

export interface TariffPrices {
  hp: number;
  hc: number;
}

// ============================================================
// Spec 191 — EV charge sessions (mirror of src/shared/types.ts)
// ============================================================

export type EvSessionAttribution = "pending" | "vehicle" | "unattributed" | "other";
export type EvSessionAttributionReason =
  | "single-match"
  | "only-vehicle"
  | "no-match"
  | "several-matches"
  | "usual-vehicle"
  | "power-match"
  | "energy-match";

export interface EvChargeSession {
  id: string;
  chargerId: string;
  chargerName: string;
  startedAt: string;
  endedAt: string | null;
  graceUntil: string | null;
  energyWh: number;
  gridHpWh: number;
  gridHcWh: number;
  /** Spec 258: from the home battery, absent when it gave nothing. */
  batteryWh?: number;
  solarWh: number;
  costHpEur: number | null;
  costHcEur: number | null;
  costEur: number | null;
  vehicleId: string | null;
  vehicleName: string | null;
  vehicleDeleted: boolean;
  attribution: EvSessionAttribution;
  attributionSource: "auto" | "manual" | null;
  attributionReason: EvSessionAttributionReason | null;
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

export type EvPer100kmUnavailable =
  "plug-in-hybrid" | "no-home-session" | "not-learned" | "too-few-km";

export interface EvVehicleMonthSummary {
  vehicleId: string;
  month: string;
  sessions: number;
  energyWh: number;
  gridHpWh: number;
  gridHcWh: number;
  /** Spec 258: from the home battery, absent when it gave nothing. */
  batteryWh?: number;
  solarWh: number;
  costHpEur: number | null;
  costHcEur: number | null;
  costEur: number | null;
  homePriceEurPerKwh: number | null;
  kWhPer100km: number | null;
  eurPer100km: number | null;
  eurPer100kmUnavailable: EvPer100kmUnavailable | null;
}

export type EvAttributionChoice =
  { target: "vehicle"; vehicleId: string } | { target: "other" } | { target: "unattributed" };

/** Spec 204 — the summer half of a seasonal schedule; dates are `MM-DD`, inclusive. */
export interface TariffSeason {
  from: string;
  to: string;
  schedules: DaySchedule[];
}

export interface TariffConfig {
  /** All year, or winter when `summer` is set. */
  schedules: DaySchedule[];
  summer?: TariffSeason;
  prices: TariffPrices;
}

// ============================================================
// Spec 202 — dated electricity prices (mirror of src/shared/types.ts)
// ============================================================

/** One price period: in force from `startDate` until the next version starts. */
export interface TariffVersion {
  id: string;
  /** Local `YYYY-MM-DD`; null for the first version, which is open backwards. */
  startDate: string | null;
  /** € per kWh, tax included. A Base contract stores the same price twice. */
  prices: TariffPrices;
  /** € per year, tax included. */
  fixedFeeYear: number | null;
  kva: number | null;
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

export type TariffSupplier = "edf-tarif-bleu" | "other";
export type TariffContractType = "hphc" | "base";

export interface TariffContract {
  supplier: TariffSupplier;
  contractType: TariffContractType;
  /** Subscribed power, kVA. */
  kva: number | null;
  /**
   * Spec 203 — follow the price file. The server forces it to false for
   * « Autre fournisseur » and turns it on for a supplier of the file.
   */
  autoUpdate: boolean;
}

// ============================================================
// Spec 203 — electricity price file (mirror of src/shared/types.ts)
// ============================================================

/** One price of the file, for a contract type and a subscribed power. */
export interface PriceFileRow {
  contractType: TariffContractType;
  kva: number;
  /** Local `YYYY-MM-DD`. */
  startDate: string;
  /** € per kWh, tax included. A Base contract carries the same price twice. */
  hp: number;
  hc: number;
  /** € per year, tax included. */
  fixedFeeYear: number;
}

/** Where the read of the price file stands for the configured contract. */
export interface PriceFileStatus {
  /** The supplier is in the file, the option is on and the power is set. */
  following: boolean;
  /** ISO time of the last read, whatever its outcome. */
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  /** Why the last read failed (engine text, English); null when it succeeded. */
  error: string | null;
  /** The start date of the latest price the file holds for the contract. */
  latestStartDate: string | null;
  /** The file was read and has no row for this contract type and power. */
  noPriceForContract: boolean;
  /** The prices waiting for a confirmation, newest first. */
  pending: PriceFileRow[];
  /** The prices the user set aside for this contract. */
  dismissedCount: number;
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

export interface ServiceRequireDef {
  capability: string;
  /** The values it must carry, checked for an external entry. */
  fields: Array<{ key: string; label: LocalizedText; secret?: boolean; required?: boolean }>;
}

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

/** What a form asks: the settings of a service, and what it needs from others. */
export interface ServiceFormDef {
  inputs: ServiceInputDef[];
  requires: ServiceRequireDef[];
}

/** A service of the catalog; the page reads this much of its manifest. */
export interface ServiceCatalogItem {
  id: string;
  name: string;
  description: LocalizedText;
  icon: string;
  version: string;
  upstreamVersion: string;
  architectures: string[];
  sowelVersion?: string;
  documentation: string;
  changelog: string;
  manifest: ServiceFormDef & {
    multiple: boolean;
    network: "sowel" | "host";
    provides: { capability: string }[];
    preciousData?: boolean;
    /** Set when it has pages of its own. */
    ui?: object;
    /** `publish`: opened to the home network when this input is on. */
    ports?: { port: number; protocol: string; publish?: { input: string; hostPort: number } }[];
  };
  /** This Sowel is recent enough for it. */
  compatible: boolean;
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
  form: ServiceFormDef;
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
  /** Its last change did not work, and it runs as it did before. */
  undone?: { code: string; message: string; at: string } | null;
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

/** The same service to install by hand (FR14). */
export interface ManualInstall {
  compose: string;
  files: { path: string; content: string }[];
  provides: { capability: string; values: Record<string, string> }[];
}

export interface ServiceProgress {
  instanceId: string;
  operation: ServiceOperation;
  step: ServiceOperationStep;
  status: "running" | "done" | "failed";
  percent?: number;
  message?: string;
}

/** Spec 273 — `GET /energy/battery-control`, as src/energy/battery-control.ts gives it. */
export interface BatteryControlView {
  enabled: boolean;
  available: boolean;
  /** What the house lacks for Sowel to run the battery. */
  missing: "battery" | "order" | "level" | "meter" | "reversed" | null;
  reason:
    | "following"
    | "peak-only"
    | "min-level"
    | "nearly-empty"
    | "low-voltage"
    | "self-charge"
    | "full-charge"
    | "meter-silent"
    | "battery-silent"
    | "level-silent"
    | "contradicted"
    | "other-controller"
    | "refused"
    | null;
  setpointW: number | null;
  limits: { minW: number; maxW: number } | null;
  batteryId: string | null;
  settings: {
    maxDischargeW: number | null;
    maxChargeW: number | null;
    minLevel: number;
    minCellVoltage: number;
    discharge: "always" | "peak";
    /** Days between two full charges, null for never. */
    fullChargeDays: number | null;
  };
  /** ISO dates. `dueAt` is null when it is due at once, or never. */
  fullCharge: { lastAt: string | null; dueAt: string | null; missed: boolean };
  /** The lowest and highest cell (V), null when the battery does not give them. */
  cells: { minV: number; maxV: number } | null;
  accepts: { dischargeW: number; chargeW: number } | null;
  offPeakHours: boolean;
}
