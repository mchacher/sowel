# Spec 268: one table of categories, and a check of what plugins declare

Issue: [#1625](https://github.com/mchacher/sowel/issues/1625), from the audit of 2026-12-28. Extends spec 150 (expected types). Related: #1506, #935, #930.

## Why

A category promised a name and, for 60 of 86, a type. Its unit, its direction (is `true` open or closed?), whether it counts increments or a total, and its closed list of values were in comments at best. Nothing checked them, so the author of a plugin learned of a mistake from a user:

- an unknown category was stored without a word in the log;
- the unit was stored and never read: 2.3 kW counts as 2.3 W, and a probe in °F is averaged with those in °C;
- the docs lacked 31 data categories and 15 order categories.

## What

- **One table**, `src/shared/category-table.ts`: every data category and every order category, with its type, unit, direction, way of counting, closed list and one sentence of meaning. A category without its entry does not compile.
- **One check**, `checkDeclaration(device)` in `src/shared/category-check.ts`: a declaration in, a list of findings out.
- **At discovery, Sowel logs the findings.** It refuses nothing, changes nothing, converts nothing.
- **The reference in the docs** is written from the table.

## Requirements

- FR1. The table covers every member of `DataCategory` and `OrderCategory`, and the interface's copy of these types holds the same members.
- FR2. The types given by `CATEGORY_EXPECTED_TYPE` (spec 150) are unchanged. The map is replaced by the table.
- FR3. The check finds: a category or a type Sowel does not know, a type that contradicts the category, a unit Sowel does not read, a value outside a closed list, a `toggle_power` whose state is not an `on_off_state`, a brightness in % on another scale, and an `energy` or a `rain` that is a running total.
- FR4. Each finding has a level. `error`: Sowel ignores the point or reads it wrong. `notice`: outside the table, and it still works.
- FR5. The check is pure and imports no manager and no logger, so that a plugin's tests or the registry check can call it later.
- FR6. The former names (spec 264) and the measures corrected by key (spec 245) are translated before the check: a plugin older than Sowel 1.109.0 raises nothing for them.
- FR7. At discovery, an `error` is a `warn` line and a `notice` a `debug` line, once per device, point and finding for the life of the process. A check that fails never costs the discovery.
- FR8. A healthy published plugin raises no warning. The declarations of all of them are recorded and checked in a test, which names every finding.

## What it finds today

Run on the 25 published integrations, on the one recipe that publishes a reading, and on the 4824 devices known to Zigbee2MQTT (through the plugin's own code). The other 21 recipes declare nothing.

Warnings, each a real defect:

| Plugin        | Point                        | Finding                                                                                                                                                                                                                                                                                                                                     |
| ------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `esphome`     | sensor of class `energy`     | The node's lifetime counter, usually in kWh, published as `energy`                                                                                                                                                                                                                                                                          |
| `esphome`     | `switch`                     | Its state is `generic`: Sowel does not know whether it is on                                                                                                                                                                                                                                                                                |
| `lora2mqtt`   | `contact` without a category | Declared `contact`, which does not exist: the opening is never counted                                                                                                                                                                                                                                                                      |
| `zigbee2mqtt` | 10 devices of 4824, by name  | A usual property name with another meaning: `rain` as yes or no (eWeLink WS01, Tuya RB-SRAIN01, HOBEIAN ZG-223Z-z), `brightness` (Tesla SV60_TVR), `pressure` (Tuya C3007), `position` (SODA S8), `power` (Ensystec), `noise` (Wiren Board v.4), `illuminance` in % (Tuya TS0601_cover_6). And a `current` in mA, shown in A (AVATTO ZBS16) |

Notices, nothing breaks: `apsystems` (`rssi` in %), `polytropic_master` (the program of the heat pump in `appliance_state`), `renault`, `tuya` and `simulator` (type `string` for `text`), `simulator` (`appliance_state` with `on`), `smart_life` (`generic` on orders), `zigbee2mqtt` (19 devices with a pressure in kPa, 353 with a voltage in mV).

One defect the check cannot see, found while recording: `esphome` publishes a door, garage door or window sensor as the node sends it, `true` when open, where `contact_door` and `contact_window` are `true` when closed. No declaration carries the direction of a value.

## Not in this release

**Converting units** (kW to W, °F to °C). It would change the values of a home that has been recording them: its history would jump at the update. A later step needs the plugin to say what it means and the history to be handled, and its own spec.

**The check in the plugins' CI and in the registry check.** The function is ready for it; a package or a script that exposes it is a separate change.

## Acceptance criteria

- [x] AC1. Removing an entry from the table is a compile error.
- [x] AC2. Every type of the former map is in the table, unchanged.
- [x] AC3. A device declared with an unknown category is stored as before, with one warning, whatever the number of discoveries.
- [x] AC4. A plugin with the names from before 1.109.0 raises nothing.
- [x] AC5. The recorded declarations raise the findings above and no other.
- [x] AC6. The docs list every category, and a test fails when they differ from the table.
- [x] AC7. The interface does not load the table.
