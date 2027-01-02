# Zones

The rooms of the home, in a tree. Each zone sums up the equipments it contains.
{ .sowel-lead }

## Zone

A **zone** is a room, a floor, a garden, or the whole home.

### Interface { #1-interface }

```typescript
interface Zone {
  id: string; // UUID v4
  name: string; // "Kitchen", "First floor", "Home"
  parentId: string | null; // null = root zone
  icon?: string; // Lucide icon name
  description?: string;
  displayOrder: number; // Sort order among siblings (0-based)
  annexId?: string; // Spec 230: the annex that brought it (its grafted zone or a room); read-only
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

interface ZoneWithChildren extends Zone {
  children: ZoneWithChildren[];
}
```

### Hierarchy { #2-hierarchy }

Zones are nested to any depth. A typical home:

```
Home                  root, parentId: null
├── Ground floor      parentId: Home
│   ├── Kitchen       parentId: Ground floor
│   ├── Living room   parentId: Ground floor
│   └── Hallway       parentId: Ground floor
├── First floor       parentId: Home
│   ├── Main bedroom  parentId: First floor
│   └── Bathroom      parentId: First floor
└── Outside           parentId: Home
    ├── Garden        parentId: Outside
    └── Garage        parentId: Outside
```

### Zone aggregated data { #3-zone-aggregated-data }

The engine computes aggregated data for each Zone from the Equipments it contains. Aggregation is recursive: a parent Zone aggregates its own Equipments plus all children Zones.

```typescript
interface ZoneAggregatedData {
  temperature: number | null; // AVG of bindings with category=temperature
  humidity: number | null; // AVG, category=humidity
  luminosity: number | null; // AVG, category=luminosity
  motion: boolean; // OR over category=motion
  motionSensors: number; // COUNT of motion sensors in zone subtree
  motionSince: string | null; // ISO timestamp of last motion edge
  openDoors: number; // COUNT(not proven closed), category=contact_door
  openWindows: number; // COUNT(not proven closed), category=contact_window
  waterLeak: boolean; // OR, category=water_leak
  smoke: boolean; // OR, category=smoke
  lightsOn: number; // COUNT(on), light equipments only, category=on_off_state
  lightsTotal: number; // COUNT(all light equipments)
  shuttersOpen: number; // COUNT(position not known to be 0), category=shutter_position, type=shutter ONLY
  shuttersTotal: number; // COUNT(all shutter equipments), type=shutter ONLY; one with two motors counts once, open when one motor is
  averageShutterPosition: number | null; // AVG of shutter_position (%) on shutters only, one value per motor
  // Awnings (type=awning) and pool covers (type=pool_cover) share the
  // shutter_position category but are intentionally NOT aggregated at the
  // zone level — their dashboard widgets compute their own counts locally.
  // Aggregating them here would surface phantom zone-level "all shutters"
  // commands on zones that contain only awnings or pool covers.
  doorsOpen: number; // spec 190 — COUNT(type=door not proven closed: open, moving, fault, unknown)
  doorsTotal: number; // spec 190 — COUNT(type=door), independent from openDoors (contacts)
  windowsOpen: number; // spec 257 — COUNT(type=window not proven closed: open, moving, fault, unknown)
  windowsTotal: number; // spec 257 — COUNT(type=window), independent from openWindows (contacts)
  waterValvesOpen: number;
  waterValvesTotal: number;
  waterFlowTotal: number | null; // SUM of current water flow (when supported)
  // Spec 170 — SUM, in whole watts, of the live power over the zone subtree's
  // consumption submeters (isSubmeterEquipment: everything metered except the
  // grid total and the production meters). Reads `power`, falling back to
  // `demand_5min` for a meter that has no `power` channel. Readings past their
  // freshness budget are dropped, not counted as 0 W, re-judged on a 60 s tick
  // so a meter that goes quiet clears itself. `null` = nothing current to sum,
  // distinct from a measured 0.
  powerTotal: number | null;
  sunrise: string | null; // From SunlightManager (computed from home location)
  sunset: string | null;
  isDaylight: boolean | null;
  displaysOnline: number; // spec 120 — COUNT(type=display, status=online)
  displaysTotal: number;
  // Spec 116 / #1134 — offline equipments are left out of the values above and
  // listed here instead, once per equipment, keyed by the category they would
  // have fed. Same rule as the values: an offline pool pump with an on_off_state
  // binding is not an unavailable light, a pool cover not a shutter.
  unavailableEquipmentsByCategory: Partial<Record<DataCategory, number>>;
  unavailableEquipmentNamesByCategory: Partial<Record<DataCategory, string[]>>; // sorted names
}
```

**Temperature and humidity** (spec 245): the mean of every reading of category `temperature`, or `humidity`, whatever its alias. These two categories mean the air of a room. Weather stations are left out.

The rules are in `src/zones/zone-aggregator.ts`. An attribute for a new equipment type or a new category is added there.

### Zone auto-orders { #4-zone-auto-orders }

Zones expose bulk commands that fan out to all Equipments of matching types within the zone subtree. The valid keys are defined in `EquipmentManager.ZONE_ORDERS`:

| Order Key                | Target EquipmentTypes                    | OrderCategory dispatched | Value                    |
| ------------------------ | ---------------------------------------- | ------------------------ | ------------------------ |
| `allLightsOn`            | light_onoff, light_dimmable, light_color | `toggle_power`           | `"ON"`                   |
| `allLightsOff`           | light_onoff, light_dimmable, light_color | `toggle_power`           | `"OFF"`                  |
| `allLightsBrightness`    | light_dimmable, light_color              | `set_brightness`         | from request body        |
| `allShuttersOpen`        | shutter                                  | `shutter_move`           | `"OPEN"`                 |
| `allShuttersStop`        | shutter                                  | `shutter_move`           | `"STOP"`                 |
| `allShuttersClose`       | shutter                                  | `shutter_move`           | `"CLOSE"`                |
| `allAwningsRetract`      | awning                                   | `shutter_move`           | `"OPEN"`                 |
| `allAwningsStop`         | awning                                   | `shutter_move`           | `"STOP"`                 |
| `allAwningsExtend`       | awning                                   | `shutter_move`           | `"CLOSE"`                |
| `allWindowsOpen`         | window                                   | `shutter_move`           | `"OPEN"`                 |
| `allWindowsStop`         | window                                   | `shutter_move`           | `"STOP"`                 |
| `allWindowsClose`        | window                                   | `shutter_move`           | `"CLOSE"`                |
| `allThermostatsPowerOn`  | thermostat                               | `toggle_power`           | `true`                   |
| `allThermostatsPowerOff` | thermostat                               | `toggle_power`           | `false`                  |
| `allThermostatsSetpoint` | thermostat                               | `set_setpoint`           | from request body (°C)   |
| `allHeatersMode`         | heater                                   | per wiring (spec 218)    | from request body (mode) |

The three `Stop` orders skip an equipment whose order lists its values without `STOP`: such a motor cannot stop midway.

`allHeatersMode` takes one of the six pilot-wire modes (anything else answers 400). Each heater's order comes from `heaterModeOrder` (`src/shared/heater-contract.ts`): a pilot module gets `set_pilot_wire_mode` when it accepts the mode, a relay gets its toggle OFF for `comfort` and ON for `eco`, and any other heater is skipped (neither executed nor an error).

### SQLite schema { #5-sqlite-schema }

```sql
CREATE TABLE zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES zones(id) ON DELETE SET NULL,
  icon TEXT,
  description TEXT,
  display_order INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

`EquipmentGroup` no longer exists: the entity and its table were removed before 1.0. Nested zones and the zone orders above replace it.
