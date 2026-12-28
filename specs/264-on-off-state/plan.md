# Plan: spec 264

## Tasks

- [x] 1. Rename the category in the core and the UI, remove `light_state` from the types
- [x] 2. `legacy-on-off.ts`: names coming in, view going out
- [x] 3. Doors: discovery, Solite box, startup repair, recipe context
- [x] 4. Whose on/off, shared by the API and the UI
- [x] 5. Special cases removed
- [x] 6. History on one line
- [x] 7. Docs EN and FR
- [x] 8. A pull request on each plugin that declares a former name, with `sowelVersion >= 1.109.0`, and on each recipe that reads one (it reads both names); released after Sowel 1.109.0
- [x] 9. Issue for the cleanup (#1615), to be done once no package needs the translation
- [x] 10. The same for the order: `toggle_power` alone, through the same doors
- [x] 11. The relay of a plug is not the on/off of the thermostat or the TV beside it
- [ ] 12. The plugins that declare `light_toggle` declare `toggle_power`

## Test plan

| Module                            | Scenario                                                                          | Expected                                          |
| --------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------- |
| `legacy-on-off`                   | Each former and current name, with its type                                       | Right category; watts and modes untouched         |
| `legacy-on-off`                   | Manifest versions: none, older, equal, newer                                      | View, view, no view, no view                      |
| `legacy-on-off`                   | View: three readers, other methods, unknown equipment                             | Renamed copies; original untouched                |
| `legacy-on-off`                   | Search of the former name in the sources                                          | One file                                          |
| `on-off-packages` (real managers) | Ten equipments, plugin not updated and updated                                    | Same aliases, same categories                     |
| `on-off-packages`                 | Plugin updated after Sowel, then rolled back                                      | Bindings unchanged                                |
| `on-off-packages`                 | Lamp and pump on, plugin not updated                                              | One lamp counted                                  |
| `on-off-packages`                 | Database of an older Sowel, started twice                                         | Reads like a new one; second start writes nothing |
| `on-off-packages`                 | Recipe package on disk: no version, 1.108.0, 1.109.0                              | Former, former, current name                      |
| `on-off-packages`                 | Lamp bound under a name of its own, older recipe, `isAnyLightOn`                  | Seen lit                                          |
| `legacy-on-off`                   | Order names coming in; what an older recipe sees, by type                         | One name; the names of the published plugins      |
| `on-off-packages`                 | Lamp switched by its page and by the zone, plugin not updated                     | Two orders reach the device                       |
| `on-off-packages`                 | "All thermostats off" with a plug chosen first, last, or bound by hand            | The air conditioner alone                         |
| `on-off-packages`                 | TV created with a plug chosen first                                               | `state` is the TV's, the plug's has no category   |
| `on-off-packages`                 | Thermostat or player with no on/off of its own, beside a plug                     | Nothing sent, no `turn_off`                       |
| `on-off-packages`                 | Thermostat bound to its on/off alone; TV that is only a plug                      | Still switched                                    |
| `bindingUtils` (UI)               | Missing bindings of an older TV beside a plug                                     | `state_2`                                         |
| `annex-mirror`                    | Box recorded on an older Sowel                                                    | `on_off_state`                                    |
| `bindingUtils` (UI)               | Washer, thermostat, TV beside a plug, in both orders                              | Own on/off; relay neither bound nor offered       |
| `capacity-arbiter`                | Two on/off readings: heat pump and relay, charger and relay, thermostat and clamp | The load's own                                    |
| `media-player-contract`           | Player and plug both bound, plug first                                            | The player's                                      |
| `device-types` (UI)               | Machine with nothing but its on/off; relay; thermostat; TV                        | Offered; not offered; not guessed as a relay      |
| `history-query`                   | Raw query and carry-in                                                            | Grouped before sorting                            |

Checked by hand on an InfluxDB 2.7: points tagged with the former and the current category in the same window. Before, the older series came after the newer one; now they are in order of time.
