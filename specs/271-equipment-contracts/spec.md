# Spec 271: one contract per equipment type, fewer categories

Closes #1506. Follows specs 245, 264, 267 and 268.

## Context

A **category** says what a reading or an order is: its meaning, unit and values. Spec 268 put all of them in one table. What an **equipment type** reads and accepts has no such table. Seven types have a contract module; the others are described by lists spread over `binding-plan.ts`, `binding-candidates.ts` and `device-types.ts`. Two consequences:

- readings are lost for no reason. The same metering relay keeps its power as a water heater and loses it as a pool pump, a light or a ventilation;
- categories repeat the equipment. `pool_water_temperature` is `temperature_water` on a pool, and a missing contract calls for one more category each time. `appliance_state` ended with three meanings (#1506).

## Goals

1. One contract per type, for the 34 types, in one table. Binding, recognition and the reference page derive from it.
2. Fewer categories: 123 to 115, data and orders together.
3. **Nothing an installation has today changes by updating**: see "Compatibility".

## Vocabulary

| Term     | Definition                                                                                                                   | Set by                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Category | The nature of a reading or an order: what it stands for, its unit, its possible values. It does not depend on the equipment. | Sowel lists them, the plugin picks |
| Role     | The name a reading or an order has in an equipment (the binding's alias).                                                    | The contract                       |
| Contract | The roles of an equipment type. For each: the category read, the order category accepted, and whether the role is required.  | Sowel, once per type               |

Two points that measure the same thing share a category, unless one of these holds:

1. one device publishes both;
2. a computation must tell them apart without knowing the type;
3. it is what tells which type a device is;
4. confusing them could move or switch the wrong thing.

## Functional Requirements

### FR1: The table

`src/shared/equipment-contracts.ts` holds `EQUIPMENT_CONTRACTS`, a record exhaustive over `EquipmentType`: a type without its contract does not compile. Each role has its name, data category, order category and presence (`required`, `if-published`, `computed`, `by-hand`). The lists of `binding-plan.ts` are derived from it. The existing contract modules keep their logic and take their categories from the table.

### FR2: What the contracts add, on new bindings

| Types                                                                             | Added                                                                 |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Lights, `vmc`, `pool_pump`, `pool_heat_pump`, `water_valve`, `heater`             | `power`, `energy`, `voltage`, `current`                               |
| `thermostat`                                                                      | `energy`, `voltage`, `current`, `humidity`                            |
| `media_player`, `appliance`, `washing_machine`, `energy_meter`, both house meters | `voltage`, `current`                                                  |
| `shutter`, `awning`, `thermostat`                                                 | `battery`                                                             |
| `weather`                                                                         | `co2`                                                                 |
| `light_color`                                                                     | `light_color_temp` and `light_color`, whose orders were already bound |

The four measures of a type whose job is not to measure are bound only from a device that switches one thing (or, for a ventilation, its two speeds), and only if no other equipment has its power or its energy. A heater takes them from a pilot-wire module or a clamp, not from a relay: the relay only drives the wire, and would say 0 W while the radiator heats. A meter's voltage and current say nothing of its health, since many meters report them on change only. A battery goes with a shutter or an awning when its module has one motor.

An order that has a category is bound by it, never by its key: a heater made on a shutter's module no longer takes the motor's `state`, from the form or from the API.

### FR3: Categories merged

| Kept                   | Replaces                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `temperature_water`    | `pool_water_temperature`                                                                  |
| `setpoint`             | `pool_temperature_setpoint`                                                               |
| `set_setpoint`         | `set_pool_temperature_setpoint`                                                           |
| `battery_level` (new)  | `home_battery_level`, `ev_battery_level`                                                  |
| `session_energy` (new) | `cycle_energy`, `ev_session_energy`                                                       |
| `opening_state` (new)  | `gate_state`, `cover_state`, and the end state of a door or a window, `generic` until now |
| `wake` (new)           | `display_wake`, `ev_wake`                                                                 |

Added: `water_flow`, which Sowel recognised by the name `flow`. Removed: `uv` and `solar_radiation`, which no package of the registry publishes and nothing reads; a plugin that declares one gets `generic`.

Some readings are recorded by default from now on, as the category they join already was: a pool's water and setpoint, a pool heat pump's mode, a car's level, a charger's on/off. The owner's own choice wins.

`opening_state` compares its words without case. The values themselves do not change: a gate still says `open`, a pool cover `OPEN`.

### FR4: `appliance_state` has one meaning (#1506)

- A pool heat pump's mode is `operation_mode`. The contract gives the vocabulary: Sowel's closed list on a thermostat, the maker's words on a heat pump.
- An EV charger's on/off, a boolean, is `on_off_state`.
- A pool heat pump is suggested before a washing machine, with today's plugin too.

### FR5: Recognition

The contract says what identifies a type. `pool_heat_pump`: a setpoint and a water temperature, no room temperature; tested before `thermostat`. `electric_vehicle`: `ev_range`, `ev_plugged` or `ev_charging_state`. The setpoint of a pool stays out of the room's climate sheet.

## Compatibility

The rule: **the update renames categories, never a role, and never adds or removes a binding.**

| What reads a name                                                                          | What happens                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modes, buttons, charts, notifications, MQTT publishers, timed commands (they store a role) | Nothing changes: no role is renamed                                                                                                                                                                                                                                                                                                                                 |
| History (InfluxDB is read by equipment and role)                                           | Curves go on through the change: the series are put together when they are read. Past points keep their category. `energy` and `rain` are not touched                                                                                                                                                                                                               |
| Published plugins, not updated                                                             | Former names are translated when the device is declared                                                                                                                                                                                                                                                                                                             |
| Published recipes, not updated                                                             | They are given the former names, according to the Sowel version their manifest asks for                                                                                                                                                                                                                                                                             |
| Solite boxes, not updated                                                                  | Former names are translated when the box is mirrored                                                                                                                                                                                                                                                                                                                |
| A backup made by an older version                                                          | Repaired at startup, after the restore                                                                                                                                                                                                                                                                                                                              |
| An updated plugin on an older Sowel                                                        | Not offered: its manifest asks for this version (#1654)                                                                                                                                                                                                                                                                                                             |
| Going back to the previous version                                                         | Plugins declare their former names again; no table changes. One exception: a pool heat pump's mode keeps its new name, so the surplus arbiter of that version tells whether the pump runs from the filtration relay; and a `presence-display` recipe may need a second restart, since its display declares `display_wake` again only after the recipes have started |
| An external program that reads categories from the API                                     | It must follow. Listed in the release notes                                                                                                                                                                                                                                                                                                                         |

## Non-Goals, and why

- **Renaming a role**, such as `power` for the on/off of some thermostats: modes, buttons and recipes (`smart-cooling`) name it.
- **Merging `solar_state` / `solar_toggle` into the on/off.** Main and solar channels sit on the same water heater, and several readers take the first `toggle_power`: an order could reach the wrong relay.
- **Merging `pool_cover_move` / `pool_cover_position` into the shutters'.** The type already protects the zone orders. The category is a second barrier on something that can close over a person: it stays.
- **Merging `ev_charge_power` into `power`.** A car would become a possible meter for a home battery and enter readings by category that do not look at the type.
- **Merging `light_brightness` and `display_brightness`.** It would rename the level of every lamp, for one screen.
- **Merging the temperatures and humidities of spec 245.** A sensor's contract cannot say what it measures: only the category does.
- **Removing `lock_state`.** Zigbee2MQTT publishes it for locks.
- A category for rain totals, the `RS` keys of a LoRa gate, and a colour control for lights: separate subjects.
- Adding the missing readings to existing equipments by itself: humidity would shift a room's average and power the energy breakdown. The owner adds them by hand.

## Edge Cases

- A pool heat pump without a mode, or whose plugin declares `appliance_state`: same result.
- A heating thermostat with a water temperature and a room temperature stays a thermostat.
- One metering relay for two equipments: each new binding would count the same consumption. The second equipment does not get the measures by default. A meter or a plug created second still takes them, as it always did: the owner declares it "Already counted by".
- A light on two metering relays shows the consumption of the first one only, as a plug and its bulb do.
- A recipe that declares no minimum version gets the former names.
- A gate whose relay publishes a boolean `gate_state` (LoRa): the computed state is read, whatever the order of the bindings.

## Acceptance Criteria

- [x] AC1. The 34 types have a contract; removing one breaks the build.
- [x] AC2. With the table alone (first lot), the safety net gives exactly the same bindings, screens and orders as before.
- [x] AC3. After the update of a copy of a real database: same bindings, same roles, same values, same orders sent; only the categories of FR3 and FR4 differ. Two differences of the third lot come on top: readings that now have a category are recorded in the history, and a silent voltage or current no longer marks a meter as stale.
- [x] AC4. Every published plugin and recipe of the registry works unchanged on the new version.
- [x] AC5. A new pool pump, light or ventilation on a metering relay keeps its four measures.
- [x] AC6. A pool heat pump is suggested first, with the published plugin and with the new one.
- [x] AC7. No former name is left in `src/` or `ui/src/` outside the translation file.
- [x] AC8. "Close the shutters" never reaches a pool cover, and an on/off never reaches the solar channel.
- [x] AC9. A published Solite box, mirrored, keeps its equipments, values and orders.
- [x] AC10. A chart over the update shows one continuous curve.
- [x] AC11. The previous version starts on the updated database and shows the same equipments.

## Docs Delta

- `docs/technical/data-model/equipments.md`: the 34 contracts, generated from the table; `docs/technical/data-model/devices.md`: categories.
- `docs/technical/plugin-development.md`, `docs/technical/recipe-development.md` (and `.fr.md` where they exist): names to declare, former names.
- `docs/technical/api-reference.md` and its French page: renamed categories.
- `docs/user/equipments.md` and `.fr.md`: what each type keeps.
- Release notes, EN and FR, at the release: names for API clients, how to add the missing readings.
- No screenshot changes.
