# Zones

> **Layer 1 -- Topology**: the spatial structure of the home. Zones form a tree hierarchy and aggregate equipment data automatically.

## Zone

A **Zone** represents a spatial area in the home. Zones form a **tree hierarchy**.

### 1 Interface

```typescript
interface Zone {
  id: string; // UUID v4
  name: string; // "Cuisine", "Etage 1", "Maison"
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

### 2 Hierarchy

Zones are nestable to any depth. Typical structure:

```
Maison                    (root, parentId: null)
+-- RDC                   (floor, parentId: Maison)
|   +-- Cuisine             (room, parentId: RDC)
|   +-- Salon              (room, parentId: RDC)
|   +-- Entree            (room, parentId: RDC)
+-- Etage                 (floor, parentId: Maison)
|   +-- Chambre Parentale (room, parentId: Etage)
|   +-- Salle de Bain     (room, parentId: Etage)
+-- Exterieur             (area, parentId: Maison)
    +-- Jardin            (area, parentId: Exterieur)
    +-- Garage            (area, parentId: Exterieur)
```

### 3 Zone Aggregated Data

The engine **automatically computes** aggregated data for each Zone based on the Equipments it contains. Aggregation is **recursive**: a parent Zone aggregates its own Equipments plus all children Zones.

```typescript
interface ZoneAggregatedData {
  temperature: number | null; // AVG of bindings with category=temperature
  humidity: number | null; // AVG, category=humidity
  luminosity: number | null; // AVG, category=luminosity
  motion: boolean; // OR over category=motion
  motionSensors: number; // COUNT of motion sensors in zone subtree
  motionSince: string | null; // ISO timestamp of last motion edge
  openDoors: number; // COUNT(open), category=contact_door
  openWindows: number; // COUNT(open), category=contact_window
  waterLeak: boolean; // OR, category=water_leak
  smoke: boolean; // OR, category=smoke
  lightsOn: number; // COUNT(on), light equipments only, category=on_off_state
  lightsTotal: number; // COUNT(all light equipments)
  shuttersOpen: number; // COUNT(open), category=shutter_position, type=shutter ONLY
  shuttersTotal: number; // COUNT(all shutter equipments), type=shutter ONLY; one with two motors counts once, open when one motor is
  averageShutterPosition: number | null; // AVG of shutter_position (%) on shutters only, one value per shutter (the mean of its motors)
  // Awnings (type=awning) and pool covers (type=pool_cover) share the
  // shutter_position category but are intentionally NOT aggregated at the
  // zone level — their dashboard widgets compute their own counts locally.
  // Aggregating them here would surface phantom zone-level "all shutters"
  // commands on zones that contain only awnings or pool covers.
  doorsOpen: number; // spec 190 — COUNT(type=door not proven closed: open, moving, fault)
  doorsTotal: number; // spec 190 — COUNT(type=door), independent from openDoors (contacts)
  windowsOpen: number; // spec 257 — COUNT(type=window not proven closed: open, moving, fault)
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

> **Temperature and humidity** (spec 245): the mean of every reading of category `temperature`, or `humidity`, whatever its alias. These two categories mean the air of a room. Weather stations are left out.

> **Note**: aggregation rules are encoded in `src/zones/zone-aggregator.ts`. New attributes are added there as new EquipmentTypes and DataCategories appear (energy totals, CO2/VOC, etc. -- see roadmap entries in specs).

### 4 Zone Auto-Orders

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

### 5 SQLite Schema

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

> **Removed**: `EquipmentGroup` no longer exists. Earlier versions of this document described it; the entity and its table were removed before 1.0. Use Zones (with deeper nesting if needed) and bulk zone orders instead.

---
