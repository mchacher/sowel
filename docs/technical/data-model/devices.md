# Devices

> **Layer 3 -- Physical**: hardware discovered from integration plugins, with their raw data and orders. Never directly manipulated by the end user.
>
> See also: [Equipments](equipments.md) for the user-facing layer that binds to devices.

## Device

Devices are auto-discovered by integration plugins. They are documented here for completeness; users do not create them manually.

### 1 Interface

```typescript
type DeviceSource =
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
  | (string & {}); // open: a plugin may name its own source (issue #937)

type DeviceStatus = "online" | "offline" | "unknown";

// Spec 143 — declared by the integration at discovery, `unknown` when it does
// not report one. Drives the low-battery monitor.
type PowerSource = "battery" | "mains" | "dc" | "unknown";

interface Device {
  id: string; // UUID v4 (Sowel-internal)
  integrationId: string; // Plugin id that owns this device (e.g. "zigbee2mqtt")
  sourceDeviceId: string; // Plugin-side stable id (e.g. friendly_name, serial)
  name: string; // User-editable display name
  manufacturer?: string;
  model?: string;
  ieeeAddress?: string; // Hardware address; in the form 0x + 16 hex digits it identifies the device across a rename (spec 265)
  zoneId: string | null; // Optional placement (used by integrations for context)
  source: DeviceSource;
  status: DeviceStatus;
  powerSource: PowerSource; // Spec 143
  lastSeen: string | null; // ISO 8601
  missingSince?: string; // Spec 265: its integration no longer announces it; kept for the equipments that use it
  annexId?: string; // Spec 230: an annex's device (integrationId "solite"); read-only
  rawExpose?: unknown; // Raw plugin-specific metadata
  createdAt: string;
  updatedAt: string;
}
```

The pair `(integrationId, sourceDeviceId)` is unique across all devices and is the natural key used by plugins on rediscovery.

**A device keeps its identity (spec 265).** When a device is announced under a new `sourceDeviceId` with the Zigbee address and the model of a device already known, and the former `sourceDeviceId` is gone from the integration, it is the same device: the row takes the new `sourceDeviceId` and keeps its id, its data, its orders and its bindings. Its name follows only when nobody changed it in Sowel. Two devices announced together are never merged, whatever their address. When the former `sourceDeviceId` now belongs to another device, or was already gone, the change is immediate. Otherwise it waits for `removeStaleDevices()`, and `renamed_from` keeps the link until then, across a restart.

**A device that disappears** from its integration is deleted when no equipment uses it. Otherwise it stays, `offline`, with `missingSince`. Orders to it are refused, with the alarm of an offline device, and the last one is sent again if it is back within the hour. The values and statuses still received for it are ignored, until its integration announces it again.

### 2 DeviceData

```typescript
interface DeviceData {
  id: string;
  deviceId: string;
  key: string; // Plugin-side property name
  type: DataType;
  category: DataCategory; // Drives binding suggestions and aggregation
  value: unknown;
  unit?: string;
  lastUpdated: string | null;
  missing?: true; // Spec 265: not announced by the device for a day, kept because an equipment uses it
}
```

### 3 DeviceOrder

```typescript
interface DeviceOrder {
  id: string;
  deviceId: string;
  key: string; // Plugin-side command name
  type: DataType;
  category?: OrderCategory; // Semantic category, drives equipment-level aliasing
  min?: number;
  max?: number;
  enumValues?: string[];
  unit?: string;
  valueOn?: string | number | boolean; // Boolean orders: wire value for true (e.g. "ON")
  valueOff?: string | number | boolean; // Boolean orders: wire value for false (e.g. "OFF")
}
```

For boolean orders, `valueOn` / `valueOff` carry the wire representation the device actually accepts (e.g. Zigbee2MQTT binary exposes expect `"ON"`/`"OFF"`). When declared by the integration at discovery time, `EquipmentManager.executeOrder` maps boolean-ish values onto them before dispatching to the plugin; orders without them are dispatched untouched (migration `014_device_orders_value_on_off.sql`).

> **Note**: earlier versions exposed MQTT-specific fields (`mqttSetTopic`, `payloadKey`, `dispatch_config`) on `DeviceOrder`. These are no longer part of the runtime API. Migration `004_drop_dispatch_config.sql` deprecated them; the underlying SQLite columns remain (SQLite cannot drop columns without rebuilding the table) but are ignored. Order delivery is now fully delegated to the integration plugin via `IntegrationPlugin.executeOrder()`.

### 4 DataType / DataCategory / OrderCategory

```typescript
type DataType = "boolean" | "number" | "enum" | "text" | "json";

type DataCategory =
  | "motion"
  | "temperature" // the air inside a room, nothing else (spec 245)
  | "humidity" // same
  | "pressure"
  | "luminosity"
  | "contact_door"
  | "contact_window"
  | "on_off_state" // on or off, a boolean, on any equipment, lamps included (spec 264)
  | "light_brightness"
  | "light_color_temp"
  | "light_color"
  | "shutter_position"
  | "lock_state"
  | "battery"
  | "power"
  | "energy"
  | "voltage"
  | "current"
  | "water_leak"
  | "smoke"
  | "co2"
  | "voc"
  | "noise"
  | "rain"
  | "wind"
  | "action"
  | "gate_state"
  | "cover_state"
  | "runtime_daily"
  | "weather_condition"
  | "uv"
  | "solar_radiation"
  | "setpoint"
  | "temperature_outdoor"
  | "temperature_device" // the device itself: a chip, an inverter
  | "temperature_water"
  | "temperature_soil"
  | "temperature_other" // a freezer, a closed box
  | "humidity_outdoor"
  | "humidity_soil"
  | "humidity_other"
  | "media_volume"
  | "media_mute"
  | "media_input"
  | "media_channel" // text ready to show (spec 256)
  | "appliance_state"
  | "cycle_phase"
  | "cycle_progress"
  | "cycle_remaining_time"
  | "cycle_energy"
  | "cycle_water"
  | "appliance_door"
  | "pool_water_temperature"
  | "pool_temperature_setpoint"
  | "generic";

type OrderCategory =
  | "set_brightness"
  | "set_color_temp"
  | "set_color"
  | "shutter_move"
  | "set_shutter_position"
  | "toggle_power" // on or off, on any equipment, lamps included (spec 264)
  | "set_setpoint"
  | "gate_trigger"
  | "toggle_mute"
  | "set_input"
  | "set_volume" // spec 256
  | "media_key" // one press of a remote key (spec 256)
  | "pool_cover_move"
  | "pool_cover_position"
  | "set_pool_temperature_setpoint";
```

### 5 SQLite Schema

```sql
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  mqtt_base_topic TEXT,        -- legacy, kept for migration compatibility
  mqtt_name TEXT,              -- legacy, kept for migration compatibility
  name TEXT NOT NULL,
  manufacturer TEXT,
  model TEXT,
  ieee_address TEXT,
  zone_id TEXT,
  source TEXT NOT NULL DEFAULT 'zigbee2mqtt',
  status TEXT NOT NULL DEFAULT 'unknown',
  power_source TEXT NOT NULL DEFAULT 'unknown',  -- spec 143
  last_seen DATETIME,
  missing_since TEXT,          -- spec 265: set while the integration no longer announces it
  renamed_from TEXT,           -- spec 265: the device this one may be, until its integration settles it
  settled_source_id TEXT,      -- spec 265: its source id before a rename its integration has not settled yet
  announced_at INTEGER,        -- spec 265: last announcement, in ms
  raw_expose JSON,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  integration_id TEXT NOT NULL DEFAULT '',
  source_device_id TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX idx_devices_integration_source
  ON devices(integration_id, source_device_id);

CREATE TABLE device_data (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  type TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'generic',
  unit TEXT,
  value TEXT,
  last_updated DATETIME,
  last_changed TEXT,
  enum_values JSON,
  announcement TEXT,           -- spec 265: 'announced', the date since when it is not, 'reports' (a value never announced), NULL not known
  UNIQUE(device_id, key)
);

-- Spec 143 — active low-battery alerts. One row per battery device data under
-- the threshold; deleted when the battery recovers. `last_notified_at` drives
-- the weekly reminder across restarts. No FK: the monitor reconciles orphans
-- itself so it can emit system.alarm.resolved before dropping the row.
CREATE TABLE battery_alerts (
  device_data_id   TEXT PRIMARY KEY,
  device_id        TEXT NOT NULL,
  device_name      TEXT NOT NULL,
  value            TEXT NOT NULL,
  raised_at        TEXT NOT NULL,
  last_notified_at TEXT NOT NULL
);

CREATE TABLE device_orders (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  type TEXT NOT NULL,
  category TEXT,
  min_value REAL,
  max_value REAL,
  enum_values JSON,
  unit TEXT,
  announcement TEXT,           -- spec 265: as in device_data
  -- Legacy columns kept for backward compatibility (ignored at runtime):
  mqtt_set_topic TEXT,
  payload_key TEXT,
  dispatch_config JSON NOT NULL DEFAULT '{}',
  UNIQUE(device_id, key)
);
```

---
