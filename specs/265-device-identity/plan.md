# Plan: spec 265

## Tasks

- [x] 1. Read what the published packages put in `ieeeAddress` and when they remove devices
- [x] 2. Migration 062
- [x] 3. Identity, clean-up and dead keys in `DeviceManager`
- [x] 4. Bindings, orders, zones, batteries and status of a missing device
- [x] 5. Device and equipment pages
- [x] 6. Docs EN and FR
- [ ] 7. A rename, a disable and an enable on a real Zigbee2MQTT

## Test plan

`src/devices/device-identity.test.ts`: real managers, in-memory database, the calls of the Zigbee2MQTT plugin in their order.

| Scenario                                                                                                                                                                                  | Expected                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Whole rename sequence, with availability first and a late message under the old name                                                                                                      | Same id, bindings, values; order to the new name; the events leave a client with one device |
| Rename of a device named in Sowel, used by no equipment                                                                                                                                   | Same id, name kept                                                                          |
| Rename while Sowel is stopped; device paired again then named again                                                                                                                       | Recognised                                                                                  |
| Swap through a temporary name; swap at once, Sowel stopped                                                                                                                                | Equipments follow the devices                                                               |
| Two channels of one meter, renamed                                                                                                                                                        | Two devices, each its own                                                                   |
| Two rows of one address announced together, one goes                                                                                                                                      | Not merged                                                                                  |
| Empty, zero, `f`, number, MAC, `undefined` as an address; another integration                                                                                                             | Not an identity                                                                             |
| Swap with a silent network, both orders, restart or not, the other network answering or not                                                                                               | Settled at once, no offline event, values kept                                              |
| Rename, restart, then the last network answers                                                                                                                                            | Recognised, value kept                                                                      |
| A device whose name was taken and that is not listed                                                                                                                                      | Orders refused, also after a restart, until it is announced                                 |
| Used device renamed while an unused or a new one takes its name, both orders; three names in a ring, every order                                                                          | Equipments follow the devices                                                               |
| The replaced device back in a later list                                                                                                                                                  | The replacement stands                                                                      |
| Values and a button pressed while a rename waits                                                                                                                                          | One change event, none for the button nor for an equal value; the zone follows              |
| Order to a missing device, back a minute later                                                                                                                                            | Alarm and end of the alarm of an offline device, nothing sent                               |
| Gate on a relay: `ON`, `OFF`, `true`, no value; relay offline, integration down                                                                                                           | Never sent again                                                                            |
| A network that never answers: rename and back, then a replacement; back to its name; a name free again; a pending name taken; a replacement that takes back its own name; clock gone back | The equipments follow the device or its replacement, no order to a `#` id                   |
| Replacement then rename with a silent network                                                                                                                                             | The used row is the one followed                                                            |
| Key reporting without being announced; key announced in two steps at each start                                                                                                           | No mark, no warning                                                                         |
| Missing device revived by an older version                                                                                                                                                | Freed at start                                                                              |
| Replacement, Sowel running or stopped                                                                                                                                                     | Inherits the equipments                                                                     |
| Replacement already used elsewhere, then the former device comes back                                                                                                                     | Each keeps its own                                                                          |
| Disabled, restart with retained topics, enabled                                                                                                                                           | Offline, still offline, then back; orders refused in between                                |
| Unused device, equipment deleted later, deletion by hand                                                                                                                                  | Deleted                                                                                     |
| Device used by an order only; `markRemoved`                                                                                                                                               | Kept                                                                                        |
| Zone motion, battery alert, remote, zone order                                                                                                                                            | The missing device takes no part                                                            |
| Two networks: rename twice while the other is silent; device moved                                                                                                                        | Decided when both have answered, last values kept                                           |
| Dropped value, dropped order, battery never announced                                                                                                                                     | Marked after a day with one warning, marked and still sent, not marked                      |
| Database from before 062                                                                                                                                                                  | Nothing marked, everything kept                                                             |

UI: `EquipmentDetailPage.test.tsx`, the mark on a folded and an unfolded list.

Checked by hand, not committed: 400 random runs of five lists over four devices and six names, with swaps, rings, restarts and a silent network. After each complete list every equipment commands its own device; in between no order goes to another device nor to a `#` id. The same runs were also made against the version before this spec, with a network that never answers or answers at the end (27,335 orders compared): 12,885 better, 2 worse, the case of two dead devices in the spec. And: the sources of the published plugin 2.13.1 (parser, registry, PJ-1203A, energy counter) run on this `DeviceManager` through the plugin proxy: rename, disable, plugin restart with retained topics, bridge down and up, enable.
