# Spec 266: one shared way to find a reading or an order, and lights on several modules

Issues: [#1623](https://github.com/mchacher/sowel/issues/1623), [#1626](https://github.com/mchacher/sowel/issues/1626), from the audit of 2026-12-28. Extends spec 110 (category first). Related: #1140, #1621, #1624, spec 263.

## Why

To show or drive an equipment, Sowel looks among its bindings for the one that plays a role: "is it on", "its position". 649 expressions do so, each with its own rule. The same light can be on in its page and off on the phone.

- **A light bound to two modules** is driven whole by "all lights off" and by the intents, but its own button, its slider and the recipes reach the first module only (#1626).
- **A main meter with two powers** shows its half-hour average instead of the live power (#1623).
- **A light or a shutter bound before the categories existed** shows off, or without a position, on some screens.
- **The order in which bindings come back is written nowhere.** Half of these rules say "the first one".

## What

1. The queries state their order. It is the one SQLite already follows.
2. One function, `pointsOf`, holds the rule "category, then alias, then pattern". The two copies of the resolver, core and interface, call it.
3. A light on several modules is one light: on when one module is on, and driven whole from everywhere.
4. The screens that find nothing today for a point that exists look one step further.

**The rule that protects an existing home**: a new step comes after today's answer, never before it. Where a screen finds a point today, it finds the same one. The three exceptions are B1 to B3 below.

## Behaviour changes

| #   | What changes                                                                                                                                                                                                                                                                                                  | Who sees it                                                                                                                             | Why it is right                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | A light with two modules or more: button, slider, phone tap, sheet and recipe helpers drive every module. It shows on when one module is on. The zone brightness order reaches every dimmer. The intent `toggle` reads the state the same way                                                                 | A light bound to several modules, or to several channels of one                                                                         | "All lights off" and the intents already do so (#1140). Today, off from the button leaves the second module lit                                                                        |
| B2  | A meter with several powers shows the one named `power`                                                                                                                                                                                                                                                       | A main meter that also publishes `demand_30min` (Legrand): tile, phone, row, page                                                       | The core has counted this one since #1621: the screen contradicted the zone total. The catch-up of `power-submeter-integrator` follows the same rule                                   |
| B3  | The light tile picks its order by category first, as the page and the sheet do                                                                                                                                                                                                                                | A light whose first yes/no order is a setting, such as a child lock                                                                     | The tile drove the setting                                                                                                                                                             |
| B4  | A light, water heater or valve without a category: the phone tap reads the alias `state`, or the reading under the key of its order. A light also shows its state that way on its own screens, and gets the tap when it had none                                                                              | Equipments bound before the order categories, or on a relay that publishes a generic switch                                             | The tap sent ON for ever, and the light always showed off                                                                                                                              |
| B5  | A shutter, awning or pool cover whose position has no category shows it, with its slider: page, sheet, tile, phone, row                                                                                                                                                                                       | Covers bound before the categories                                                                                                      | The position was there and hidden                                                                                                                                                      |
| B6  | An equipment behind a device in "Measures only" (spec 263), switched by another device: its on/off is that of the other device, on every screen, in the zone counts, the recipe helpers, the intents, the arbiter, the zone history and the order confirmation. A plug listed first gave its own, for ever on | A light, plug, heater, water heater, valve, pump, thermostat or EV charger with such a device. Added after the final review of v1.109.0 | The docs advise this setting for a plug that feeds a smart bulb. The screens and the zone said on, the phone tap could only send OFF, and a correct order raised "Order not confirmed" |
| B7  | A gate leaves out a contact whose device is gone (spec 265); with no contact left, it is unknown                                                                                                                                                                                                              | A gate whose contact sensor is no longer announced                                                                                      | It kept the last word of the contact. v1.108.0 said unknown                                                                                                                            |

Everything else keeps its answer. A light with one module sends exactly what it sends today, screen by screen.

### Lines of `known-defects.ts` that go

| Entry                                | Lines                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| #1626                                | All: the six lights, screens and core                                                        |
| #1623, main meter                    | All                                                                                          |
| #1623, lights without a category     | The screens of the equipment. The zone and core lines stay, and the light created by the API |
| #1623, covers without a category     | The screens of the equipment. The zone and core lines stay                                   |
| #1623, equipments created by the API | None                                                                                         |

They move to `surfaces.ts` and `core.ts` with their right value. No other line of the net changes.

## A light on several modules

- **What counts as a module**: a device's order of category `toggle_power` for the button, of category `set_brightness` and numeric for the slider, one per alias. Fewer than two, and nothing in this section applies: each screen keeps today's rule, first point included.
- **A plug that meters is not a module.** The plug is a bare relay that measures (`METERING_CATEGORIES`), beside a device that dims or colours, or beside a relay that measures nothing: its OFF would cut a smart bulb from the mains.
  - A device with a brightness or colour order is never the plug, even when it measures.
  - Relays alone that all measure, or none, are all modules.
  - A relay that measures nothing is a module, beside a bulb too: a dimmed ceiling lamp and a wall lamp are the case of #1626. A plug that only feeds a smart bulb is set to "Measures only" (spec 263), or not bound.
  - **When the plug is the light's first switch, nothing in this section applies**, whatever the number of devices: one send, the state and the level of today. A plug that is off must still be turned on by the button.
  - When it is not, the modules are driven without it.
  - The rule is in `own-on-off.ts`, beside the one of spec 264 for players and thermostats. It reads what the device declares, since the form binds a light to the plug's switch and never to its power. Zone orders and intents drive the plug as today.
- **What the button sends**: to the first module, what it sends today; to the others, their own word for on or off (`enumValues`), else `ON` or `OFF`, as the zone orders do. All get the same target, never each its opposite. The first module goes first on an ON and last on an OFF (see Risks).
- **State**: on when one module is on. Two readings are left out: one that belongs to no module (that plug, or a device used for its measures only, spec 263), and one of a module that is offline, unless all are. A dead module frozen on `ON` would keep the light on, and its button could only send OFF.
- **Brightness**: the slider keeps the scale of the first dimmer, and the value shown is that of the first dimmer. Each other dimmer gets the same proportion on its own scale: 64 of 254 gives 25 of 100. A value above the minimum never becomes the minimum, so a dimmed light does not go out.
- **Partial failure**: every module is tried. If one refuses, the screen shows its error, as for a single module today, and the others have moved. Recipes send and log, as today.
- **Confirmation and replay**: nothing to change. The tracker follows an equipment and an alias, so each module has its own check, its replay on return and its alarm. A new press replaces the pending order of every module. Two things become visible: a dead second module raises its own "Order not confirmed", and the activity feed shows one line per module, as after a zone order.
- **No double send**: the fan-out is done by the callers, never in `executeOrder`. Zone orders and intents keep their own loops, and a mode, a button action or an API client that names one alias still drives that one.

## Not in this release

| Left                                                                      | Why                                                                                                                                                                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zone counts and zone orders for lights and covers without a category      | "All off" and the modes would start to cut relays they never touched                                                                                                                      |
| Equipments created by the API with the device's keys as aliases           | About twenty screens to change for one cause: the names given at creation (#1624)                                                                                                         |
| The orders that move a cover                                              | The interface reads "alias or pattern" in one step, the shared rule in two. They differ on one case, a cover with both and no category, and there is no defect to fix                     |
| Modes, button actions, publishers, history, notifications, timed commands | They name one alias, chosen by a person                                                                                                                                                   |
| The `lightsOn` count of a zone                                            | It already counts a light when any reading is on. It does not leave out an offline module, so the zone may count a light its tile shows off, until the module comes back                  |
| Zone orders and intents on a database from before 1.0                     | Where one alias holds two device orders, they send the same order twice to the same devices, today as before. Without effect on an ON, an OFF or a level. The new sends go once per alias |
| The zone lights tile on a 0 to 254 scale                                  | Another defect, noted by the net, not filed                                                                                                                                               |

## Risks

- **A real metering relay beside a plain one** looks like that plug. With two devices, the light keeps today's behaviour, and its button drives the first one only. The same goes for any number of devices when the metering relay comes first.
- **A module that drops while another is already offline**: the equipment stays degraded, so the interface is not told, and may count its last state until the next full read. Not fixed here.
- **A light created by the API on a module with four relays** holds the four: its button drives them all.
- **Recipes that listen to the alias `state` only** (`switch-light`, `motion-light`, `state-trigger-light`): if the second module reports off last, their safety timer may stay armed, and later send one OFF too many, possibly to a light turned on again since. The OFF reaches the first module last, so the case is left to a module slow to report, to a zone order, and to a module turned off by hand. A small fix in those packages would close it.
- **Recipes that send `state` themselves** switch the first module only. The button now turns both on, so these would leave the others lit: `auto-off` (fixed in its own repository, to release with Sowel 1.109.0), `schedule-on-off`, and `runtime-guard` if it watches a light.
- **What names the alias `state` still reads the plug** when "Measures only" is set on the first device (B6): a recipe, a publisher or a timed command that follows that name. Bindings are never renamed. The state of the equipment is the first reading of category `on_off_state`.
- **A device in "Measures only" beside a relay that does not say whether it is on**: the state shown stays that of the device, as before. Nothing else is known.

## Decisions for the maintainer

The option proposed was approved on 2026-12-28, D2 excepted, which is written as decided.

| Question                                                                            | Retained                                                                                                                               | Instead                                                                               |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| D1. A light holding several channels of one device: does its button drive them all? | Yes, as "all lights off" and the intents do                                                                                            | Only modules on separate devices: the button and the zone would still disagree        |
| D2. A light bound with its metering plug                                            | It behaves as today: the plug is not a module (decided 2026-12-28; a bare relay only, and alone when it comes first, after the review) | Driving the plug too would cut a smart bulb from the mains                            |
| D3. Lights and covers without a category, in zone counts and zone orders            | Left out, as today                                                                                                                     | Include them: modes would drive relays they never touched                             |
| D4. Equipments that exist with raw aliases, as the API created them                 | They stay as they are. New ones get the right names with #1624                                                                         | About twenty screens to change now                                                    |
| D5. A module that is offline                                                        | Not counted in "is on"                                                                                                                 | Counted: a dead module frozen on `ON` keeps the light on and stops the motion recipes |

## Acceptance criteria

- [x] AC1. On each of the 8 queries, the stated order returns the rows as before and with the same plan, on a database of today and on one from before 1.0.
- [x] AC2. `pointsOf(...)[0]` gives the answer of the two former resolvers on every case of the net.
- [x] AC3. A light on two modules: one press sends one order to each, from the page, row, tile, sheet and phone, and through the recipe helpers.
- [x] AC4. It shows on when only the second module is on, and off when the only module on is offline.
- [x] AC4b. A light of one bulb, measuring or not, bound with its metering plug, in either order, and a light of any number of bulbs bound after that plug, shows and sends exactly what it does today, on every screen, in the recipe helpers, the zone orders and the intents.
- [x] AC5. A slider at 64 of 254 sends 25 to a dimmer of 0 to 100.
- [x] AC6. One module refuses: the other is driven, and the screen shows the error.
- [x] AC7. A zone order sends each module's order once, as today, and `allLightsBrightness` reaches every dimmer once.
- [x] AC8. Only the lines listed above move in the net.
- [x] AC9. The first load of the interface stays within its budget.
