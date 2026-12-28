# Spec 267: one binding plan, held by the server

Issues: [#1624](https://github.com/mchacher/sowel/issues/1624) and the "Bindings" group of [#1642](https://github.com/mchacher/sowel/issues/1642), from the audit of 2026-12-28. Built on spec 266. Extends specs 150, 217, 258, 263, 264.

## Why

Creating an equipment means choosing which readings and orders of its devices it holds, and under which names. The form has one rule, `POST /equipments` with `deviceIds` has another. Of the 96 creations of the safety net, 68 differ.

- **A gate created by the API on a Zigbee relay writes a setting.** Its `command` is the relay's `power_on_behavior`. The gate never moves.
- An equipment created by the API holds every channel and every setting, under the device's own names. About twenty screens do not find them.
- A second reading of the same name is lost without a word: the second module of a light, the second contact of a gate.
- "Change device" deletes first, then creates, one request at a time, and ignores failures. An equipment can end up with nothing.

## What

1. The plan of the form moves to `src/shared`, as it is. The server applies it.
2. An equipment is created, or its devices are changed, in one transaction: all of it or nothing.
3. New creations by the API get the names of the form.
4. Five small defects of the plan are corrected, each on its own.
5. A gate whose command is a setting is shown to its owner.

**The rule that protects an existing home**: no stored binding is renamed, moved or removed, there is no migration, and every present route stays with its present body.

## What an API creation gets

The plan of the form. The maintainer approved this for spec 266 (D4: "new ones get the right names with #1624"). Two things soften it for a client written before this version:

- **No device is lost.** When the plan takes nothing from a device, its points are bound as today, under its own names. The same for the orders of a heater, a valve or a charger of which the plan takes none, and for the consumption of the plug that switches it. On a gate, the one order that opens and closes a cover's module is `command`. Without this, an API client would lose the clamp of a water heater, or both motors of a Zigbee module.
- **The channel can be named.** `channels: { "<deviceId>": "<channel>" }`, new and optional, takes the choice the form offers (`power2`, `shutter1`, `ch2`). Without it: the first free channel, else the first; for a pool heat pump, which only listens, the relay a `pool_pump` switches, else the first. A type without channels refuses one with 400. A client that sends `channels`, even empty, gets the plan of the form and nothing more: this is what the form sends.

### The 68 differences

A case may be in several rows. The counts are those of the first 58, out of 86 creations; the ten that spec 266 added to the net are lights on several modules, or beside their metering plug.

| Difference                                                                                                      | Cases                          | Does a client rely on it?                                                                                                                             | Decision                                                                                             |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Other names, `power1` for `state`, `targetTemperature` for `setpoint`                                           | 33, of which 29 for an order   | Possible: a script that creates, then sends `/orders/power1`. None known (below)                                                                      | Names of the form. The answer to the creation lists them, and equipments already created keep theirs |
| Settings and extras bound beside the useful points: `power_on_behavior`, `child_lock`, `effect`, `energy_total` | 22 differ only by extra points | Unlikely for a setting. Possible for a reading: `voltage` of a meter, `humidity` of a thermostat, `co2` of a weather station, `detection` of a camera | Not bound, as in the form. They can be added with `POST .../data-bindings`                           |
| Every channel of the device                                                                                     | 8                              | Possible                                                                                                                                              | One channel, the named one or the first free                                                         |
| A second reading lost                                                                                           | 6                              | No                                                                                                                                                    | Bound with a number, `state_2`, `contact_2`                                                          |
| A gate's `command` on a setting                                                                                 | 2                              | No: the gate does not move                                                                                                                            | The relay                                                                                            |
| The form takes nothing from the device, or no order                                                             | 5                              | Yes                                                                                                                                                   | Kept as today, or corrected in the plan (heater, valve)                                              |

Looked for callers in the 47 published packages, the sibling repositories (showroom, 3D house, simulator, energy display, ops) and the maintainer's repositories on GitHub: none sends `deviceIds`, except the demo of spec 258 in this repository, for a home battery, whose plan is the same. A Solite box has its own engine and never calls this route. Scripts written by owners cannot be known.

## Paths that write bindings

| Path                                         | Today                                    | Against the form                            | A failure halfway                            |
| -------------------------------------------- | ---------------------------------------- | ------------------------------------------- | -------------------------------------------- |
| Form (Equipments, Home)                      | Creates, then one request per point      | Reference                                   | Equipment without some of its points, silent |
| Connections page                             | Same plan, first free channel            | Same                                        | Equipment kept, "partial" and a retry        |
| New bindings available                       | Plan of the channel owned                | **Wrong channel** when channels share a key | Some added; an error only when none is       |
| Change device                                | Deletes all, then the plan               | Same                                        | **Nothing bound**, silent                    |
| Add a binding by hand                        | One point, alias offered                 | One name typed by a person                  | One request, whole                           |
| `POST /equipments` with `deviceIds`          | Its own rule                             | The 68 differences                          | Conflicts swallowed                          |
| `PUT /equipments/:id` with `type`            | Bindings kept, categories computed again | Skips three rules of creation               | One write                                    |
| Annex mirror                                 | The box's bindings, as they are          | Not concerned                               | Already one transaction                      |
| Measures only (spec 263)                     | Removes orders                           | Not concerned                               | Already one transaction                      |
| Rename or replacement of a device (spec 265) | Bindings follow                          | Not concerned                               | Already one transaction                      |
| Recipes, plugins, modes                      | No access                                |                                             |                                              |

## Behaviour changes

| #   | Change                                                                                                                                                              | Who sees it                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| B1  | A new equipment created with `deviceIds` gets the names of the form, one channel, its second readings, and no setting                                               | API clients, new creations only                                             |
| B2  | A creation from the form or the Connections page that fails leaves no equipment, and says why                                                                       | Everyone. The "partial" message and its retry go                            |
| B3  | "Change device" replaces everything or changes nothing. A device that gives nothing to this type is refused, where it left the equipment empty                      | Everyone                                                                    |
| B4  | A device with several channels, none chosen: the first free one, where the form took the first even if used                                                         | Form and change of device                                                   |
| B5  | "New bindings available" stays on the channel owned. When only a shared reading is bound, it offers nothing                                                         | Panels, two-channel dimmers, gates                                          |
| B6  | A two-channel dimmer binds the brightness of its channel, as `brightness`                                                                                           | New lights. An existing one keeps its bindings; "Change device" corrects it |
| B7  | A heater or a valve on a relay with a single on/off order gets this order, whatever its name                                                                        | New ones. An existing one is offered it under "New bindings available"      |
| B8  | A yes/no reading without a category, with the same key as the on/off order, is bound as `state` (ESPHome)                                                           | New lights, plugs, pumps                                                    |
| B9  | A change of type that creation would refuse answers 409 or 400: a second main meter, a second production meter, a home battery without a power or on a shared meter | API clients. The form never offers it                                       |
| B10 | A gate whose command is a setting shows a notice on its page, with "Change device"                                                                                  | Owners of such a gate                                                       |

A point the core refuses (the meter of a home battery on another equipment) is still left out, as today: creation goes on, the log says so, and the point stays under "New bindings available".

## A gate whose command is a setting

**It is shown, not repaired.** The order writes a setting today and the gate stays still. After a silent repair, every mode, recipe or button that has been sending `command` for months would start to move a gate, perhaps at night with nobody there. A person has to decide.

The notice appears when all of this is true, read from the bindings the page already has:

1. the type is `gate` and the equipment is not an annex's;
2. an order named `command` is not one that can move a gate (`isGateTriggerOrder`, the rule the form uses to offer a gate's channels);
3. another order **of the same device**, bound on the same gate, can.

A gate made by the form cannot meet it: its command is always taken among the orders of rule 2. A gate made by hand on an unusual order meets it only if its owner also bound the relay of that module, and then it only gets a notice: nothing is written, no order changes. On the net, one gate of the five is marked, the right one. On a database from before 1.0, where `command` may hold several orders, the rule reads each of them.

The text says what the button does: "This gate's command changes a setting of its module (power_on_behavior). To repair it, choose its device again. Automations that use this gate will then move it."

## Lines of the net

| Table                                     | What happens                                                                                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_PLANS`                               | 65 of 68 go. "Water heater" and "relay with a metering clamp" lose the setting of their relay and keep the clamp. "Shutter on a two-motor Zigbee module" does not move |
| #1624, dimmer with two channels           | Goes                                                                                                                                                                   |
| #1624, other channel offered              | Both go                                                                                                                                                                |
| #1642, valve or heater on a Tasmota relay | Both plans go. Two lines are added to `OFFERED_BINDINGS`: the missing order                                                                                            |
| #1642, ESPHome relay                      | Goes                                                                                                                                                                   |
| #1624, gate created by the API            | Stays, since it exists in homes. Its `page` line gains the notice                                                                                                      |
| #1642, two motors; relay and clamp        | Stay                                                                                                                                                                   |

The equipments behind B6, B7 and B8 stay in the net under a new name ("bound before 1.109"), with today's lines. No other line moves.

## Each point of the issues

| Point                                                                             | When                       | Why                                                                                                                                  |
| --------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Plan in `src/shared`, used by both                                                | Now                        |                                                                                                                                      |
| One call, one transaction                                                         | Now                        |                                                                                                                                      |
| "One declaration per equipment type"                                              | **Not worth it now**       | Merging six tables into one changes nothing for anyone and puts the 28 creations that agree at risk. The tables move word for word   |
| Gate: new, existing, readings dropped                                             | Now                        |                                                                                                                                      |
| Points of another channel; slider of the dimmer; change of device; change of type | Now                        |                                                                                                                                      |
| Valve or heater without its order                                                 | Now, one on/off order only | With several, choosing a channel needs a picker the form does not have for these types                                               |
| ESPHome reading                                                                   | Now                        | One condition. The plugin's own fix (luca95b/sowel-plugin-esphome#5) remains the right one                                           |
| Two motors in one Zigbee module                                                   | **Later**                  | The module gives no category. Bound as is, the zone would neither count nor drive the shutters: the plugin has to declare them first |
| Relay and clamp chosen together                                                   | **Later** for the form     | The switch would become a meter and enter the consumption split. The API keeps the clamp as today                                    |

## Decisions for the maintainer

| Question                                                 | Recommended                                 | Instead                                                                                        |
| -------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| D1. A gate whose command is a setting                    | Notice on its page                          | Repair at startup: automations would start to move the gate                                    |
| D2. API creation, several free channels, none named      | The first free one, and the answer shows it | Refuse with 400: breaks a client. All, as today: one button would drive every relay (spec 266) |
| D3. A device the form takes nothing from                 | The API binds it as today                   | Exactly the form: a client loses its clamp                                                     |
| D4. Changing a type to a second main or production meter | 409, as at creation                         | Accept, as today: two references for the energy                                                |
| D5. Two motors, relay with clamp                         | After v1.109.0                              | More to change for new creations only                                                          |

## Acceptance criteria

- [x] AC1. For the 96 creations, the request of the form gives today's bindings of the form, except B6 to B8.
- [x] AC2. `POST` with `deviceIds` alone gives the tables above; `POST` without `deviceIds` and the binding routes answer as before.
- [x] AC3. A write that fails at any point of a creation leaves no equipment, no binding and no event.
- [x] AC4. The same during a change of device leaves the former bindings, with their ids.
- [x] AC5. A change of device that would bind nothing answers 400 and changes nothing.
- [x] AC6. The notice appears on the one gate of the net that needs it, on no other equipment, and starting Sowel writes nothing.
- [x] AC7. Only the lines listed above move in the net.
- [x] AC8. The first load of the interface stays within its budget.
