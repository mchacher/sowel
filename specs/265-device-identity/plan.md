# Plan: spec 265

## Tasks

- [x] 1. Read what the published packages put in `ieeeAddress` and when they remove devices
- [x] 2. Migration 061
- [x] 3. Identity, clean-up and dead keys in `DeviceManager`
- [x] 4. Bindings, orders, zones, batteries and status of a missing device
- [x] 5. Device and equipment pages
- [x] 6. Docs EN and FR
- [ ] 7. A rename, a disable and an enable on a real Zigbee2MQTT

## Test plan

`src/devices/device-identity.test.ts`: real managers, in-memory database, the calls of the Zigbee2MQTT plugin in their order.

| Scenario                                                                             | Expected                                                                                    |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Whole rename sequence, with availability first and a late message under the old name | Same id, bindings, values; order to the new name; the events leave a client with one device |
| Rename of a device named in Sowel, used by no equipment                              | Same id, name kept                                                                          |
| Rename while Sowel is stopped; device paired again then named again                  | Recognised                                                                                  |
| Swap through a temporary name; swap at once, Sowel stopped                           | Equipments follow the devices                                                               |
| Two channels of one meter, renamed                                                   | Two devices, each its own                                                                   |
| Two rows of one address announced together, one goes                                 | Not merged                                                                                  |
| Empty, zero, `f`, number, MAC, `undefined` as an address; another integration        | Not an identity                                                                             |
| Replacement, Sowel running or stopped                                                | Inherits the equipments                                                                     |
| Replacement already used elsewhere, then the former device comes back                | Each keeps its own                                                                          |
| Disabled, restart with retained topics, enabled                                      | Offline, still offline, then back; orders refused in between                                |
| Unused device, equipment deleted later, deletion by hand                             | Deleted                                                                                     |
| Device used by an order only; `markRemoved`                                          | Kept                                                                                        |
| Zone motion, battery alert, remote, zone order                                       | The missing device takes no part                                                            |
| Two networks: rename twice while the other is silent; device moved                   | Decided when both have answered, last values kept                                           |
| Dropped value, dropped order, battery never announced                                | Marked, marked and still sent, not marked                                                   |
| Database from before 061                                                             | Nothing marked, everything kept                                                             |

UI: `EquipmentDetailPage.test.tsx`, the mark on a folded and an unfolded list.

Checked by hand: the sources of the published plugin 2.13.1 (parser, registry, PJ-1203A, energy counter) run on this `DeviceManager` through the plugin proxy: rename, disable, plugin restart with retained topics, bridge down and up, enable.
