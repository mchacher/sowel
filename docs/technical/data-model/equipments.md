# Equipments

What people see and control. An equipment belongs to a zone and is bound to one or several devices.
{ .sowel-lead }

Each binding has an **alias**, the name the rest of Sowel uses for that data or that order. The [contracts](contracts.md) give the aliases of each type. The [devices](devices.md) are the layer below.

## Equipment

An **equipment** is a functional unit: a light, a shutter, a thermostat. The interface, the recipes, the MQTT publishers and the notifications all work with equipments.

### Interface { #1-interface }

```typescript
type EquipmentType =
  | "light_onoff"
  | "light_dimmable"
  | "light_color"
  | "shutter"
  | "awning"
  | "door" // spec 190 — binds like a shutter, counted apart
  | "window" // spec 257 — binds like a door, counted apart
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
  | "media_player"
  | "appliance"
  | "washing_machine"
  | "water_valve"
  | "pool_pump"
  | "pool_cover"
  | "pool_heat_pump"
  | "vmc" // Spec 153 — 2-speed mechanical ventilation (OFF / V1 / V2)
  | "ups" // Spec 156 — uninterruptible power supply, read-only
  | "ev_charger" // Spec 182 — EV charger (contract: src/shared/ev-charger-contract.ts)
  | "electric_vehicle" // Spec 183 — electric or plug-in hybrid car (contract: src/shared/electric-vehicle-contract.ts)
  | "home_battery"; // Spec 258 — home battery (contract: src/shared/home-battery-contract.ts)

// Spec 208 — what an equipment acts on or measures. Every type has a fixed family
// in the UI (or none); only a switch stores one.
type EquipmentFamily = "lighting" | "openings" | "climate" | "water" | "energy" | "sensors";

interface Equipment {
  id: string; // UUID v4
  name: string;
  zoneId: string; // FK -> Zone (where the equipment functions)
  type: EquipmentType; // Drives UI rendering, aggregation, valid orders
  icon?: string; // Lucide icon name (overrides type default)
  description?: string;
  enabled: boolean; // Disabled equipments are ignored by the engine
  annexId?: string; // Spec 230: the annex that brought it; read-only in Sowel
  energyProfile?: EnergyLoadProfile; // Spec 140 — flexible-load declaration (class, nominal W, min-on/off, tolerated import W, learned)
  plugInHybrid?: boolean; // Spec 191 — electric_vehicle only: no cost per 100 km. Present only when true
  family?: EquipmentFamily; // Spec 208 — switch only: the family it sits in (a plug driving a radiator is climate). Present only when set
  usualVehicleId?: string; // Spec 193 — ev_charger only: breaks a tie between matching cars. Present only when set
  createdAt: string;
  updatedAt: string;
}
```

### Families (spec 208) { #1b-families-spec-208 }

The UI groups equipments by **family**, the family of what the equipment acts on or measures, and colours the tile and the section title with it. The type-to-family table and the rule live in `ui/src/lib/equipment-family.ts`. The backend only stores the one exception, a switch's `family`:

| Family     | Types                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `lighting` | `light_onoff`, `light_dimmable`, `light_color`                                                                                         |
| `openings` | `shutter`, `awning`, `door`, `window`, `gate`, `pool_cover`                                                                            |
| `climate`  | `thermostat`, `heater`, `vmc`                                                                                                          |
| `water`    | `water_valve`, `pool_pump`, `pool_heat_pump`, `water_heater`                                                                           |
| `energy`   | `main_energy_meter`, `energy_meter`, `energy_production_meter`, `solar_panel`, `ups`, `ev_charger`, `electric_vehicle`, `home_battery` |
| `sensors`  | `sensor`, `weather`, `weather_forecast`, `camera`                                                                                      |
| none       | `media_player`, `appliance`, `washing_machine`, `switch` (unless it carries a family), `button`, `display`                             |

### Equipment vs device { #2-equipment-vs-device }

|                      | Device                              | Equipment                         |
| -------------------- | ----------------------------------- | --------------------------------- |
| **Nature**           | Physical hardware                   | Functional abstraction            |
| **Discovery**        | Auto-discovered from a plugin       | Manually created by user          |
| **Identity**         | `(integrationId, sourceDeviceId)`   | UUID + user-chosen name           |
| **Location**         | Optional `zoneId` (where installed) | Required `zoneId` (where used)    |
| **Cardinality**      | 1 Device -> N Equipments possible   | 1 Equipment -> N Devices possible |
| **User interaction** | Never (technical layer)             | Always (primary interface)        |

**Examples:**

- 1 Device -> 1 Equipment: Aqara temperature sensor -> "Temperature Cuisine"
- 1 Device -> N Equipments: Double relay -> "Lumiere Cuisine" + "Lumiere Cellier"
- N Devices -> 1 Equipment: 3 PIR sensors -> "Detection Cuisine" (via multiple `motion`-aliased DataBindings)

### Equipment with details { #3-equipment-with-details }

```typescript
interface EquipmentWithDetails extends Equipment {
  dataBindings: DataBindingWithValue[];
  orderBindings: OrderBindingWithDetails[];
  /** Provider-supplied virtual data (e.g. energy aggregator cumuls). */
  computedData?: ComputedDataEntry[];
  /** Spec 174 -- the revert this equipment owes, while a window is running. */
  timedAction?: TimedAction;
}
```

### Timed action (spec 174) { #3b-timed-action-spec-174 }

An equipment can carry **one revert the engine owes it, and when**. The action itself is an ordinary order, already dispatched: this section describes its deadline.

```typescript
interface TimedAction {
  alias: string; // order alias carrying both the action and its revert
  value: unknown; // what was dispatched when the window opened
  revertValue: unknown; // what will be dispatched at the deadline
  expiresAt: string; // ISO-8601 -- a UI ticks it down
  armedAt: string;
  armedBy?: string;
}
```

Held by `TimedActionManager` (`src/equipments/timed-action-manager.ts`) in the `timed_actions` table, one row per equipment, cascading on delete. The row, not a `setTimeout`, carries the obligation across a restart. On boot, a deadline still ahead is re-scheduled on its remainder, and one that passed while the engine was down is fired once the integration of the equipment is connected.

Four rules govern its end. They live in the engine so that no recipe has to repeat them:

1. A **hand-revert disarms** it: the mirror binding reporting the revert value means the user already did it, and firing later would undo their own hand.
2. A **second arm of the same action replaces** the deadline and dispatches nothing.
3. A **failed revert alarms and stops**. It is never replayed blindly, because a dedicated `CLOSE` is a no-op while a sequential impulse re-opens what it just closed. A revert whose integration is not connected has not failed: it was not sent, so the row stays and the manager looks again every 2 s (#1698). Once late, a command that toggles is sent only to a gate whose contacts have confirmed it open since the outage, in two reports at least a minute apart.
4. **Deleting the equipment** takes the deadline with it.

The manager reaches `executeOrder` for both halves, so inversion (spec 154), value resolution (spec 150) and delivery confirmation (spec 141) all apply unchanged. It is registered through `registerTimedActionProvider`, which takes one provider and not a list, since an equipment has at most one deadline standing.

### SQLite schema { #4-sqlite-schema }

```sql
CREATE TABLE equipments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  zone_id TEXT NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'generic',
  icon TEXT,
  description TEXT,
  enabled INTEGER DEFAULT 1,
  energy_profile TEXT,            -- Spec 140: EnergyLoadProfile JSON, NULL = not claimable
  metering_parent_id TEXT REFERENCES equipments(id) ON DELETE SET NULL,
                                  -- Spec 173: this meter's consumption is already counted by that one
  plug_in_hybrid INTEGER NOT NULL DEFAULT 0,
                                  -- Spec 191: a plug-in hybrid shows no cost per 100 km
  usual_vehicle_id TEXT,          -- Spec 193: an ev_charger's usual vehicle (cleared on its removal)
  family TEXT,                    -- Spec 208 (migration 045): a switch's family, NULL = the plugs;
                                  -- cleared when the equipment stops being a switch
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Spec 174: the revert the engine owes an equipment, and when.
CREATE TABLE timed_actions (
  equipment_id  TEXT PRIMARY KEY REFERENCES equipments(id) ON DELETE CASCADE,
  alias         TEXT NOT NULL,
  action_value  TEXT NOT NULL,  -- JSON: false and "false" must stay distinguishable
  revert_value  TEXT NOT NULL,  -- JSON: NULL is a legitimate value (a gate impulse)
  expires_at    INTEGER NOT NULL,
  armed_at      INTEGER NOT NULL,
  armed_by      TEXT
);
```

## Data binding

A **DataBinding** maps a `DeviceData` row to an Equipment-level alias. The alias is the stable name used in the UI, recipes, and history queries.

### Interface { #1-interface_1 }

```typescript
interface DataBinding {
  id: string;
  equipmentId: string; // FK -> Equipment
  deviceDataId: string; // FK -> DeviceData
  alias: string; // Equipment-level name: "state", "brightness", "temperature"
  /** NULL = follow category default. 1 = force historize ON. 0 = force OFF. */
  historize?: number | null;
}

interface DataBindingWithValue extends DataBinding {
  deviceId: string;
  deviceName: string;
  key: string;
  type: DataType;
  category: DataCategory;
  value: unknown;
  unit?: string;
  enumValues?: string[];
  lastUpdated: string | null;
  lastChanged: string | null;
  historize?: number | null;
}
```

### How it works { #2-how-it-works }

```
Device "Variateur #1"
+-- DeviceData: key="state",       category=on_off_state      <--+
+-- DeviceData: key="brightness",  category=light_brightness  <--+ DataBinding
+-- DeviceData: key="linkquality", category=generic              |
                                                                  |
Equipment "Spots Cuisine"                                         |
+-- alias "state"      ----------------------------------------- +
+-- alias "brightness" -----------------------------------------
```

### Constraints { #3-constraints }

- `UNIQUE(equipment_id, alias)`: each alias is unique per Equipment.
- When `DeviceData.value` changes, the bound alias reflects the new value immediately and `equipment.data.changed` is emitted.
- `src/shared/binding-plan.ts` decides what a device gives an equipment and under which alias. The creation form, "New bindings available", `POST /equipments` and `PUT /equipments/:id/devices` all use it (spec 267).
- What a type takes is its [contract](contracts.md), `src/shared/equipment-contracts.ts` (spec 271): one per type, each role with its categories. A role marked `ownUse` is what the equipment draws beside its own job (`power`, `energy`, `voltage`, `current` of a light, a pump, a valve...). It is bound only from a device that switches one thing, and only if no other equipment has its `power` or `energy`. A meter or a plug always takes them, since they are its job: created second on the same relay, it counts them again unless `metering_parent_id` says so.
- An update adds no binding. An existing equipment is offered the readings a contract gained under "New bindings available".
- The alias is used in zone aggregation (looked up by `category`), recipe slots, MQTT publisher mappings, notification mappings, history queries, and chart series.

### Historization control { #4-historization-control }

Each binding may override the default historization decision per category. Resolution order: explicit `historize` override -> alias name default -> category default. `effectiveOn` is exposed via `HistoryBindingState`.

### SQLite schema { #5-sqlite-schema }

```sql
CREATE TABLE data_bindings (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipments(id) ON DELETE CASCADE,
  device_data_id TEXT NOT NULL REFERENCES device_data(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  historize INTEGER DEFAULT NULL,
  category_override TEXT, -- set by Sowel from the equipment type and the alias
  user_category TEXT, -- what the owner says the reading measures (spec 245)
  UNIQUE(equipment_id, alias)
);
```

A binding's effective category is `COALESCE(user_category, category_override, device_data.category)`. When the owner chose one, `defaultCategory` carries the category without that choice.

A binding read with its value also carries `missing: "device" | "key"` when its device, or the value it is bound to, is no longer announced (spec 265), and `ofMeter: true` when it is the on/off of a device in measures only beside the device that switches the equipment (spec 266).

## Order binding

An **OrderBinding** maps a `DeviceOrder` to an Equipment-level command alias.

### Interface { #1-interface_2 }

```typescript
interface OrderBinding {
  id: string;
  equipmentId: string;
  deviceOrderId: string;
  alias: string; // Equipment-level command: "turn_on", "set_brightness"
}

interface OrderBindingWithDetails extends OrderBinding {
  deviceId: string;
  deviceName: string;
  key: string;
  type: DataType;
  category?: OrderCategory;
  min?: number;
  max?: number;
  enumValues?: string[];
  unit?: string;
  missing?: "device" | "key"; // what is no longer announced (spec 265); absent otherwise
  ofPlug?: true; // the relay of the plug that meters this light (spec 266); absent otherwise
}
```

### Multi-device dispatch { #2-multi-device-dispatch }

An Equipment can have multiple OrderBindings sharing the **same alias** but pointing to different Devices. Executing the alias dispatches to all of them in parallel:

```
Equipment "Eclairage Cuisine"
+-- OrderBinding alias="state" -> DeviceOrder on Relais #1
+-- OrderBinding alias="state" -> DeviceOrder on Relais #2
```

<!-- MISMATCH: src/shared/types.ts comments suggested UNIQUE(equipment_id, alias, device_order_id) for multi-dispatch, but the live migration 001_initial.sql declares UNIQUE(equipment_id, alias). Multi-device dispatch in the current code is achieved by EquipmentManager iterating bindings and matching the alias across multiple device orders -- not by storing multiple rows with the same alias. Verify before relying on multi-row dispatch. -->

### VMC speed order (spec 153) { #2b-vmc-speed-order-spec-153 }

A `vmc` equipment binds up to two on/off relay orders under fixed aliases `low` (petite vitesse, required) and `high` (grande vitesse, optional). It also accepts a **logical** order `speed` (`off`/`v1`/`v2`) with no device binding: `EquipmentManager.executeOrder` decomposes it into sequenced, **break-before-make** relay orders: the two windings are never energized at once, as the wiring of any VMC requires. See `src/equipments/vmc-controller.ts`. The observed speed is exposed as a computed `speed` value derived from the `low`/`high` relay state.

### UPS telemetry (spec 156) { #2c-ups-telemetry-spec-156 }

A `ups` equipment is **read-only**: it declares no orders. It binds whatever
telemetry its plugin reports, as a single "all data" candidate, and renders only
the rows that are bound.

Three categories are specific to it:

| Category          | Type     | Unit | Meaning                                      |
| ----------------- | -------- | ---- | -------------------------------------------- |
| `ups_status`      | `enum`   |      | Where the load is powered from               |
| `battery_runtime` | `number` | s    | Autonomy remaining at the current load       |
| `ups_load`        | `number` | %    | Output load as a percentage of nominal power |

`ups_status` is a closed, severity-ordered set (`UPS_STATUS_VALUES` in
`src/shared/constants.ts`): `online`, `on_battery`, `bypass`, `overload`,
`low_battery`, `offline`. Vendor protocols report status as an _additive_ flag
set (NUT: `OL CHRG`, `OB LB`), so the plugin resolves the flags to exactly one
value, keeping the most severe. Secondary flags worth showing (charging,
self-test result, model) stay `generic` bindings.

Two rules bind the plugin rather than the core:

- **The load is a percentage, never the `power` category.** Submeter enrolment
  is a blocklist, so any equipment carrying a numeric `power` binding joins the
  house consumption breakdown. A UPS wattage is an estimate, derived from
  `load % × nominal`, and would double-count whatever real meter already covers
  the circuit. Expose it as a `generic` numeric if you want it visible.
- **Declare `powerSource: "mains"` on the device.** The low-battery monitor
  (spec 143) assumes a device with a `battery` category and no declared power
  source runs on a cell. Left undeclared, every outage would raise a
  "replace the battery" alarm against the UPS. Outage alarms belong to the
  plugin, worded for what actually happened.

### Thermostat contract (spec 177) { #2d-thermostat-contract-spec-177 }

A `thermostat` equipment has a declared **core**, in `src/shared/thermostat-contract.ts` and nowhere else. The UI binding tables, the device selector and the thermostat card import it.

| Alias                | Data | Order | Resolved from                                                                                                                |
| -------------------- | ---- | ----- | ---------------------------------------------------------------------------------------------------------------------------- |
| `temperature`        | ✓    |       | data category `temperature`                                                                                                  |
| `setpoint`           | ✓    | ✓     | data category `setpoint`, order category `set_setpoint`                                                                      |
| `state`              | ✓    |       | the unit's own on/off, data category `on_off_state` (spec 264)                                                               |
| `power`              | ✓    | ✓     | order category `toggle_power`; data: the wattage on a submetered unit, or the on/off of a unit bound before spec 176         |
| `operationMode`      | ✓    | ✓     | data category `operation_mode`, order category `set_operation_mode`; values `auto` / `heat` / `cool` / `dry` / `fan` / `off` |
| `outsideTemperature` | ✓    |       | data category `temperature_outdoor` (optional)                                                                               |

**Identity.** A device is offered as a thermostat when it exposes a `setpoint` data point or a `set_setpoint` order. No raw key is ever required.

**Extras.** A thermostat auto-binds every order and every data point its device exposes: the core resolves to the aliases above, everything else binds under its own key. Those bindings are **extras**: they stay usable and vary per equipment, but no core code path, recipe contract or card layout keys off them. The card renders them generically from the order's type (enum → buttons, boolean with a data mirror → toggle, boolean without → one-shot action, number → stepper; data without an order → read-only chip).

Until issue #922 makes the plugins publish canonical names, `STANDARD_ALIASES.thermostat` in `binding-plan.ts` still maps `targetTemperature → setpoint` and `insideTemperature → temperature`. It is the compatibility layer, not the contract.

### EV charger contract (spec 182) { #2e-ev-charger-contract-spec-182 }

An `ev_charger` is defined by a contract module, `src/shared/ev-charger-contract.ts`, imported by the binding code, the type metadata and every charger surface (the spec 177 pattern). Each core point is identified by its **category**, never by a plugin key; auto-binding turns the category into the contract alias.

| Alias            | Side         | Category                                      | Unit | Meaning                                                     |
| ---------------- | ------------ | --------------------------------------------- | ---- | ----------------------------------------------------------- |
| `state`          | data + order | `on_off_state` / `toggle_power`               |      | Charging enabled; start / stop                              |
| `vehicle`        | data         | `ev_vehicle_state`                            |      | `disconnected`, `connected`, `charging` (IEC 61851 A/B/C)   |
| `power`          | data         | `power`                                       | W    | Live power delivered                                        |
| `energy`         | data         | `energy`                                      | Wh   | Additive increments, for the energy history                 |
| `charge_current` | data + order | `ev_charge_current` / `set_ev_charge_current` | A    | Charging current setpoint; the order's `min`/`max` bound it |
| `session_energy` | data         | `session_energy`                              | kWh  | Energy since the vehicle was plugged in (resets)            |
| `current`        | data         | `current`                                     | A    | Measured current                                            |
| `voltage`        | data         | `voltage`                                     | V    | Measured voltage                                            |

A device is offered for an `ev_charger` when it declares `ev_vehicle_state` data or a `set_ev_charge_current` order. Any other device with a `power` reading comes after, marked _metered only_ (spec 193, `isMeteredChargerDevice`). A charger bound without a `vehicle` point is a **metered charger**: its sessions follow its power (500 W, 30 minutes). Both creation paths, the UI and `POST /api/v1/equipments` with `deviceIds` (`createWithAutoBindings`), bind the contract points first, under their contract alias. A vendor point whose key equals a contract alias cannot take it. The charger's temperature binds as `charger_temperature`, out of the zone average. `generic` data points bind as extras, shown on the detail page; other categorised points and configuration orders are opt-in. Three rules bind the plugin:

- **`set_ev_charge_current` is not `set_setpoint`**, which is the thermostat identity: reusing it would offer the charger as a thermostat.
- **`session_energy` is not `energy`.** `energy` is an additive delta: a per-session counter there would be summed into nonsense. Publish increments under `energy`, the session total under `session_energy`.
- **Declare `valueOn` / `valueOff` on the start/stop order.** Sowel's on/off surfaces send `"ON"` / `"OFF"`, mapped to the device's wire values only when it declares them.

For the arbiter, `ev_charger` defaults to **deferrable**, 10 min on / 5 min off; its `power` binding is the live draw and its `state` binding the on/off state.

### Electric vehicle contract (spec 183) { #2f-electric-vehicle-contract-spec-183 }

An `electric_vehicle` (battery-electric or plug-in hybrid) is defined by `src/shared/electric-vehicle-contract.ts`. Every core point is identified by its category; both creation paths bind contract points first, under their contract alias.

| Alias            | Side         | Category                                  | Unit | Meaning                                                                         |
| ---------------- | ------------ | ----------------------------------------- | ---- | ------------------------------------------------------------------------------- |
| `battery_level`  | data         | `battery_level`                           | %    | Traction battery (not `battery`, the device-battery category)                   |
| `range`          | data         | `ev_range`                                | km   | Electric range                                                                  |
| `plugged`        | data         | `ev_plugged`                              |      | A cable is connected to the car                                                 |
| `charging_state` | data         | `ev_charging_state`                       |      | `unplugged`, `idle`, `scheduled`, `waiting`, `charging`, `completed`, `error`   |
| `reported_at`    | data         | `ev_reported_at`                          | ISO  | When the car itself last reported                                               |
| `at_home`        | data         | `ev_at_home`                              |      | At the home location (no coordinates are ever published)                        |
| `mileage`        | data         | `ev_mileage`                              | km   | Odometer                                                                        |
| `charge_limit`   | data + order | `ev_charge_limit` / `set_ev_charge_limit` | %    | The limit the car applies by itself; set it where allowed                       |
| `wake`           | order        | `wake`                                    |      | Wake the car (momentary); the plugin chooses the means                          |
| `charge_start`   | order        | `ev_charge_start`                         |      | Start a charge (momentary), where the maker allows it                           |
| `refresh`        | order        | `ev_refresh`                              |      | Read the car's latest report now (momentary, spec 184); never wakes the car     |
| `charge_power`   | data         | `ev_charge_power`                         | W    | The power the car says it charges at, optional (spec 194: tells two cars apart) |

Spec 191 builds charge sessions on these two contracts: the charger's `vehicle`, `power` and `energy`, and the car's `plugged`, `charging_state`, `battery_level`, `at_home`, `reported_at` and `mileage` (see the [data model index](../data-model.md#ev-charge-sessions-spec-191)). A device is offered for an `electric_vehicle` when it declares `ev_range`, `ev_plugged` or `ev_charging_state`. A vehicle is never a submeter (`NON_SUBMETER_TYPES`), never a flexible load and never carries a timed command: the charger (spec 182) measures and is the load. Fuel and climate values of a plug-in hybrid are extras.

### Heater contract (spec 217) { #2g-heater-contract-spec-217 }

A `heater` has one contract module, `src/shared/heater-contract.ts`, and two wirings. `resolveHeaterState` is the only reader of both:

- **pilot**: a `pilot_wire_mode` data point or a `set_pilot_wire_mode` order is bound, both under the alias `pilot_wire_mode`. Values: `comfort`, `comfort_minus_1`, `comfort_minus_2`, `eco`, `frost_protection`, `off`; the order's `enumValues` say which ones the module accepts. Any `state` is ignored; a missing or foreign value is unknown.
- **relay**: otherwise. The `state` relay ON is eco, OFF is comfort; a missing or foreign value is unknown (`mode: null`, #1331).

A device with a pilot-wire point binds its mode and its metering (`power`, `energy`, `voltage`, `current`) only, from the UI and from `createWithAutoBindings` alike. A heater runs in its three comfort modes.

### Motion sensitivity (spec 234) { #2h-motion-sensitivity-spec-234 }

A `sensor` binds a `motion_sensitivity` data point and a `set_motion_sensitivity` order, both under the device's key (`sensitivity` from Zigbee2MQTT). The values are the plugin's enum (`low`, `medium`, `high` for Tuya PIRs); the UI labels those three and shows any other as is. Neither is historized by default nor aggregated by zones. The equipment page's Configuration card shows the row when the order is bound, and waits for the data point to report a pick: a battery sensor takes it at its next wake-up. For the same reason the order confirmation tracker (spec 141) never follows a `set_motion_sensitivity` order (`WAKE_DELIVERED_ORDER_CATEGORIES`): it would raise one alarm per sleeping sensor after 30 s.

### Cycle machine contract (spec 246) { #2i-cycle-machine-contract-spec-246 }

`src/shared/cycle-machine-contract.ts` says what a machine that runs a cycle reports. It covers `washing_machine` and `appliance`. Points are bound by category, from the UI and from `POST /equipments`, under the alias below:

| Alias            | Category               | Values                                                                                                                |
| ---------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `state`          | `appliance_state`      | `off`, `ready`, `running`, `paused`, `finished`, `interrupted`, `failure`                                             |
| `phase`          | `cycle_phase`          | `none`, `pre_wash`, `soak`, `wash`, `rinse`, `rinse_hold`, `drain`, `spin`, `anti_crease`, `steam`, `drying`, `other` |
| `progress`       | `cycle_progress`       | %                                                                                                                     |
| `remaining_time` | `cycle_remaining_time` | min                                                                                                                   |
| `cycle_energy`   | `session_energy`       | kWh since the start of the cycle                                                                                      |
| `cycle_water`    | `cycle_water`          | L since the start of the cycle                                                                                        |
| `door`           | `appliance_door`       | `open`, `closed`; not counted by the zone                                                                             |
| `on`             | `on_off_state`         | the machine's own on/off, never the relay of its plug (`src/shared/own-on-off.ts`)                                    |
| `power`/`energy` | `power` / `energy`     | as everywhere                                                                                                         |

No order is bound, nor the relay reading of a metering plug: `state` stays free for the recipe that reads its watts (spec 214). `power` is watts; the machine's own on/off is `on`. `generic` readings are shown under "Other data" and nothing relies on them. Bindings made before the contract keep their names (`job_phase` for the phase), which the UI still reads.

### Home battery contract (spec 258) { #2j-home-battery-contract-spec-258 }

`src/shared/home-battery-contract.ts` says what a `home_battery` reports. Its points are bound by category, whatever their key:

| Alias              | Category                                 | Unit | Meaning                                                                  |
| ------------------ | ---------------------------------------- | ---- | ------------------------------------------------------------------------ |
| `battery_power`    | `battery_power`                          | W    | Signed, **positive while charging**                                      |
| `battery_level`    | `battery_level`                          | %    | State of charge, optional                                                |
| `battery_setpoint` | `battery_setpoint` / `set_battery_power` | W    | Data and order: the power asked for, signed as `battery_power`, optional |

- Its cells, category `battery_cell_voltage` (V, spec 275), are bound under the device's keys, usually `cell_voltage_min` and `cell_voltage_max`. `homeBatteryCells` takes the lowest and the highest by category, so a plugin may also publish every cell.
- One order is bound, `battery_setpoint` (spec 273), and **nobody may send it**: `executeOrder` refuses its category with a 403 whoever asks, on any equipment it is bound to, no list of orders offers it, and no timed command. Sowel sends it through the sender of `takeBatterySetpointSender`, handed out once at startup, which leaves no event, tries once and raises no alarm. Nothing calls it yet: the regulation comes with the next steps of the spec.
- It never carries an energy profile.
- A separate meter may give the power: its `power` is bound as `battery_power`, with that category in `category_override`. `invert_direction` turns the sign where the equipment manager gives the value out (`homeBatteryValue`), for a meter mounted the other way round.
- `battery_power` is not `power`, which would make the battery a consumption submeter; the type is in `NON_SUBMETER_TYPES` as well. `battery_level` is not `battery`, the level of a cell someone replaces, watched by the low battery alarm.
- One enabled battery per house: a second one is refused with a 409, at creation, when it is enabled and when an equipment changes type.
- An annex's battery is mirrored as a `sensor`: it never enters the main house's energy model.
- A reading older than its freshness budget is silence, 0 W included: nothing tells a battery at rest from a plugin that stopped (`isHomeBatteryReadingFresh`).
- Flags on its bindings, absent otherwise: `deviceOffline` when the device of that reading is offline, `contradicted` on a power that the other meters prove false, `suspect` on a frozen power that unread panels leave without a proof, which only the arbiter ignores. `readHomeBattery` turns them into `fresh`, for every reader.

`splitHomeFlows` (`src/shared/home-flows.ts`) is the only place that shares measured energy or power between the sun, the battery, the grid and the house.

The type is in beta until it has run on a real battery (`specs/258-home-battery/plan.md`).

### Media player contract (spec 256) { #2k-media-player-contract-spec-256 }

`src/shared/media-player-contract.ts` says what a `media_player` is: a TV, a soundbar, an AV receiver, whatever its maker. Points are bound by category, from the UI and from `POST /equipments`, under the alias below. All are optional.

| Alias            | Data category      | Order category | Values                                                            |
| ---------------- | ------------------ | -------------- | ----------------------------------------------------------------- |
| `state`          | `on_off_state`     | `toggle_power` | on or off, a boolean                                              |
| `power`/`energy` | `power` / `energy` | none           | watts and energy, of the player or of a plug                      |
| `input_source`   | `media_input`      | `set_input`    | a name to show, inputs and apps in one list (`enumValues`)        |
| `volume`         | `media_volume`     | `set_volume`   | number, with the order's `min`, `max`, `step` and `unit`          |
| `mute`           | `media_mute`       | `toggle_mute`  | boolean                                                           |
| `channel`        | `media_channel`    | none           | text ready to show, empty when not on live TV                     |
| `key`            | none               | `media_key`    | `MEDIA_KEYS`: arrows, `ok`, `back`, `home`, playback, digits, ... |

- **On/off is `state`, as on any equipment**, and `power` is watts. A player bound before spec 256 may have it under `power`: every reader goes through `mediaPlayerOnBinding`, which looks at the category.
- **Only the points above and `generic` readings are bound**, from the UI and from the API: not the relay reading or the voltage of a plug.
- **A metering plug beside the player** has its command bound like any device, as `state_2`: `state` is the player's own, whichever device was chosen first (2l). The owner removes the plug's by hand.
- **A panel** opens from the tile when `mediaPlayerHasPanel` finds one of `set_input`, `set_volume`, `toggle_mute` or `media_key`.
- **Late orders**: `media_key` gets one attempt, is neither followed nor held by the order confirmation tracker, and writes no activity line. `set_volume` is confirmed as usual but never sent again.

### Whose on/off (spec 264) { #2l-whose-onoff-spec-264 }

Every relay and every appliance is switched by `toggle_power`. When a thermostat or a media player is bound with the plug that meters it, the plug's order is still bound and still sent by its alias, but `orderBindings` gives it no category (`withoutPlugRelay`, `src/shared/own-on-off.ts`): whoever looks for the equipment's on/off finds its own, or nothing when it has none, and never the switch of its mains.

### Per-binding category override { #3-per-binding-category-override }

Migration `006_pool_runtime_and_category_override.sql` added `category_override` so an equipment can re-tag a device's order without touching the device definition: the relay of a pool cover becomes `pool_cover_move`, the second channel of a water heater `solar_toggle`. A pool pump's ON/OFF order becomes `toggle_power`, also when its device does not say what it does. Effective category is `COALESCE(order_bindings.category_override, device_orders.category)`.

### SQLite schema { #4-sqlite-schema_1 }

```sql
CREATE TABLE order_bindings (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipments(id) ON DELETE CASCADE,
  device_order_id TEXT NOT NULL REFERENCES device_orders(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  category_override TEXT,
  UNIQUE(equipment_id, alias)
);
```

## Computed data

Sowel does **not** persist computed data in a SQLite table: there is no `computed_data` table, and no expression language. The EquipmentManager exposes a **provider registry** that internal modules use to attach virtual data points to an Equipment at read time:

```typescript
interface ComputedDataEntry {
  alias: string;
  value: unknown;
  unit?: string;
  category?: DataCategory;
  lastUpdated: string | null;
}

type ComputedDataProvider = (equipmentId: string) => ComputedDataEntry[];
```

Current providers in the codebase:

- **Energy aggregator** (`src/energy/energy-aggregator.ts`): exposes daily and monthly totals on `main_energy_meter` and `energy_production_meter` equipments.
- **Power submeter integrator** (`src/energy/power-submeter-integrator.ts`): integrates instantaneous power into Wh on `energy_meter` equipments without an energy counter (state persisted in `submeter_integrator_state`).
- **Pool runtime tracker** (`src/equipments/pool-runtime-tracker.ts`): daily ON-time of `pool_pump` equipments (state in `pool_runtime_state`).
- **Pool water temperature tracker** (`src/equipments/pool-water-temp-tracker.ts`): last active water temperature on `pool_heat_pump` (state in `pool_water_temp_state`).

Computed entries appear in `EquipmentWithDetails.computedData` and can be referenced from MQTT publishers, notifications, and chart series like any other binding alias.

### Virtual data bindings

A few values that no device reports are injected at read time into `dataBindings` itself, so that recipes, surfaces and pickers read them as ordinary bindings. Their id starts with `virtual:`:

| Id                                    | Equipment                                 | Alias / category                | Historized |
| ------------------------------------- | ----------------------------------------- | ------------------------------- | ---------- |
| `virtual:gate_state:<id>`             | `gate`                                    | `state` / `opening_state`       | no         |
| `virtual:cover_state:<id>`            | `pool_cover`                              | `cover_state` / `opening_state` | no         |
| `virtual:recipe:<instanceId>:<alias>` | the equipment of a recipe slot (spec 214) | declared by the recipe          | yes        |

The recipe ones live in memory (`src/equipments/recipe-outputs.ts`) from the instance's start to its stop, `null` until the recipe publishes; a device binding with the same alias wins. Each publish that changes the value emits `equipment.data.changed`. See [recipe development](../recipe-development.md#publishing-data-on-an-equipment-spec-214).

> **Removed from the data model**: the legacy expression language (`OR()`, `AVG()`, `IF()`, `binding.<alias>`, etc.) and the `internal_rules` table mentioned in earlier versions of this document. They were never implemented. Automation logic lives in [recipes](recipes.md).
