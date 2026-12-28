# Spec 264: one on/off category for every equipment, one order to switch it

Issue: [#1613](https://github.com/mchacher/sowel/issues/1613). Follows spec 256, which introduced `on_off_state` for media players.

## Why

"On or off" had four names. A relay or a lamp was `light_state`, whatever it drove: a plug, a pump, a valve, a water heater. A thermostat's was a boolean `power`, stored again as `appliance_state`. A washer's was a boolean `power` stored as `generic`. A TV's was `on_off_state`. Each reader had to know them all, and each new equipment type added a special case.

The order had four names too: `light_toggle` for a lamp or a relay, `toggle_power` for an appliance, `valve_toggle` for a valve, and `pool_pump_toggle`, which Sowel gave a pool pump itself. No published plugin declared `valve_toggle`. The orders were first left out of this spec, then added before its release, so that plugins and API clients follow one change and not two.

## What

- **`on_off_state`** says on or off, on any equipment, lamps included.
- **`toggle_power`** switches it, on any equipment, lamps included.
- **`power`** is watts, always.
- **`light_state`, `light_toggle`, `valve_toggle` and `pool_pump_toggle` are gone** from Sowel: no type, no reader, no writer. They are known in one file that translates them.
- What a person sees does not change: same equipments, same names, same controls, same history.

## Packages and Sowel update separately

| Sowel | Packages                     | Result                                                                                                                        |
| ----- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| new   | old plugin                   | Sowel renames what the plugin declares, when it discovers the device                                                          |
| new   | old recipe                   | The recipe reads the equipments through a view that has the former names                                                      |
| new   | new                          | Nothing to translate                                                                                                          |
| old   | new plugin or recipe         | Refused: their manifest asks for `sowelVersion >= 1.109.0`                                                                    |
| new   | Solite box on an older Sowel | Sowel renames what the box declares                                                                                           |
| old   | Solite box on a newer Sowel  | The main house does not know the category: the lamps of the box are left out of the room's count. Update the main house first |

A user never has to update the packages because of this change. That is what makes the cleanup possible later, with no hurry.

## Requirements

- FR1. `on_off_state` is the only category Sowel stores, reads and sends for on/off.
- FR2. A device declared with `light_state`, or with a boolean `power`, is stored with `on_off_state`; an order declared under a former name is stored as `toggle_power`. Same for a device mirrored from a Solite box.
- FR3. At each startup, what an older Sowel stored is corrected: the device readings and orders, and the categories forced on the bindings of thermostats, washers, TVs and pool pumps. It covers the update and the restore of an older backup. Running it again changes nothing.
- FR4. A recipe whose manifest asks for a Sowel older than 1.109.0, or asks for nothing, reads `light_state` where Sowel has `on_off_state`, and for `toggle_power` the name the published plugins gave: `light_toggle` for a relay, `pool_pump_toggle` for a pool pump's ON/OFF order, `toggle_power` for a charger and for a thermostat's or a TV's own. Everything else it gets is the real thing. What it publishes under the former name takes the current one.
- FR5. A washer, a thermostat or a TV bound with the plug that meters it reads its own on/off, not the relay of the plug. The interface and the API follow the same rule.
- FR6. The history of an equipment stays one line across the change.
- FR7. The former names are written in `src/shared/legacy-on-off.ts` alone. A test checks it.
- FR8. A thermostat or a TV bound with the plug that meters it is switched by its own order, never by the relay of the plug: its tile, its page, the zone orders, the intents and the recipes. `light_toggle` used to tell the two apart, by accident. Both stay bound (spec 256, decision 6), but the plug's is given without a category, also when the equipment has no on/off of its own. On a TV the plug's alias is `state_2`, never `state`.

## Acceptance criteria

- [x] AC1. Each kind of equipment gets the same bindings from a plugin not updated and from an updated one (ten cases: lamp, plug, valve, water heater, charger behind a relay, air conditioner, TV, TV on a plug, machine with nothing but its on/off, washer on a plug).
- [x] AC2. A database written by an older Sowel reads like a new one after one start, and the second start writes nothing.
- [x] AC3. An older recipe package, loaded from disk, reads `light_state`; one that asks for 1.109.0 reads `on_off_state`; the rest of Sowel never sees the former name.
- [x] AC4. A room counts its lamps and not its pump, with a plugin not updated.
- [x] AC5. A box recorded on an older Sowel is mirrored with `on_off_state`.
- [x] AC6. On a real InfluxDB, a series whose category changed inside the window comes back in order of time.

- [x] AC7. "All thermostats off" switches the air conditioner and not the plug beside it, whichever was chosen first, bound by the interface, the API or by hand.
- [x] AC8. A thermostat that has a setpoint and no on/off, bound with a plug, is not switched by "all thermostats off", and offers no "turn off".
- [x] AC9. An order sent to a lamp, by its page or by the zone, reaches a plugin not updated as before.

## Out of scope

- **`appliance_state`** stays: it says what a machine is doing (`running`, `paused`…). Some chargers use it for their on/off, and that still works.
- **Removing the translation**: #1615, once no package needs it.

## Edge cases

- An equipment bound before the change keeps its aliases, whatever they are: a thermostat or a TV may still have its on/off under `power`.
- A lamp behind a relay that declared `toggle_power` (ESPHome, Smart Life) was left out of "all lights off": it is now switched with the others.
- An older personal recipe that looks for `toggle_power` alone on a relay from ESPHome or Smart Life sees `light_toggle`: Sowel no longer knows which of the two was declared. No published recipe does this without a fallback on the alias.
- A thermostat built by hand from a relay of one device and a setpoint of another: the relay is taken for a plug, and "all thermostats off" skips it. With a Zigbee or Tasmota relay it already did.
- A TV with nothing but its on/off, beside a relay that measures nothing: nothing tells the two apart, and both keep their category.
- A TV bound with a Zigbee plug before the change: the plug's command, which was left out, is now offered as `state_2` among the missing bindings, as for any other plug.
- A plugin rolled back after its update declares the former name again: Sowel renames it again, and the equipment does not change.
- An older Sowel put back after the update writes its own names again when the plugins announce their devices.

## Docs delta

- `docs/technical/data-model/devices.md`, `equipments.md`, `zones.md`
- `docs/technical/plugin-development.md` and `.fr.md`: "On or off"
- `docs/technical/recipe-development.md` and `.fr.md`: the view given to older recipes
- `docs/technical/api-reference.md` and `.fr.md`: the category lists
- `docs/user/devices.md`: the table of categories
- `docs/user/equipments.md` and `.fr.md`: the plug beside a TV
- No screenshot: nothing on screen changes.
