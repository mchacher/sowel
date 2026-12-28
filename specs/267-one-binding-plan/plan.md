# Plan: spec 267

Starts once spec 266 is merged. One commit per line, all tests green at each one, riskiest last.

## Tasks

- [x] 1. Move the plan and `freeCandidates` to `src/shared`, word for word, with re-exports. No line of the net moves
- [x] 2. Core: `insertEquipment`, `insertData`, `insertOrder`; `createWithAutoBindings` in one transaction, events after the commit, with today's rule. No line of the net moves
- [x] 3. B5: the channel owned
- [x] 4. B6: the brightness of the channel
- [x] 5. B7: the order of a heater or a valve
- [x] 6. B8: the reading beside its order
- [x] 7. B9: change of type
- [x] 8. B10: the gate notice
- [x] 9. `planFor`, `replaceDevices` and its route; "Change device" uses it (B3, B4)
- [x] 10. `POST /equipments`: the plan, `channels`, the leftovers (B1). `API_PLANS` shrinks here and nowhere else
- [x] 11. The two forms and the Connections page make one call (B2)
- [ ] 12. Docs EN and FR: `api-reference`, `data-model/equipments`, `plugin-development`, `user/equipments`; release note for API clients

Each of 3 to 8 can be left out alone if it does not hold. 11 can wait for a later version: 10 stands without it.

## Test plan

| Module               | Scenario                                                                                                   | Expected                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Net, interface       | The 86 creations                                                                                           | One request, with the devices and the channel chosen     |
| Net, core            | The same request, with `channels`, on real managers                                                        | The plan of the form, line by line                       |
| Net, core            | `deviceIds` alone; the channel for the cases that choose one                                               | `API_PLANS`, three lines                                 |
| Net                  | "New bindings available" on the 119 equipments                                                             | Two defects gone, two orders offered, the rest as is     |
| `binding-plan`       | Tests of `bindingUtils`, moved                                                                             | Same                                                     |
| `binding-plan`       | One node with `luce_a` and `luce_b`; `luce` and `luce_2`; a lone `brightness` with two channels            | Each its own; the longest name; both, as today           |
| `binding-plan`       | Heater on four relays; on a plug with one order; pilot wire                                                | No order; the order; unchanged                           |
| `binding-plan`       | Gate with a yes/no reading of the same key as its relay                                                    | No `state`                                               |
| `equipment-manager`  | The Nth write throws, for each N, at creation                                                              | No row, no event                                         |
| `equipment-manager`  | The same during a change of device                                                                         | Same rows, same ids, no event                            |
| `equipment-manager`  | Change to a device that gives nothing; unknown; an annex's; same device again                              | 400, 404, 409, bound again                               |
| `equipment-manager`  | Events of a creation and of a change                                                                       | Created then updated once; updated once                  |
| `equipment-manager`  | Two lights created on four relays, no channel named                                                        | `power1`, then `power2`                                  |
| `equipment-manager`  | Meter of a home battery on a new switch                                                                    | Switch created without the power, one warning            |
| `equipment-manager`  | Leftovers: heater on four relays, uncategorised relay, clamp, measures only, washer with an unknown device | As today; no order for the last two                      |
| `equipment-manager`  | Gate: one unknown order; several; a relay beside a sensor with a setting                                   | `command`; own keys; the relay                           |
| `equipment-manager`  | Type to a second main meter; the present type sent back where two exist; to `electric_vehicle`             | 409; accepted; accepted                                  |
| `binding-candidates` | The notice on every equipment of the net, a gate made by hand, `command` with several orders               | One marked; none; marked                                 |
| Routes               | Former bodies; `channels` malformed; standard user on `PUT .../devices`                                    | As before; 400; 403                                      |
| Interface            | Creation refused; change refused; Connections page                                                         | Form open with the reason; nothing changed; no equipment |

Each correction is proved once by breaking the code.

## By hand, before the release

- [ ] On a copy of a real database: start, and compare the two binding tables before and after. No difference
- [ ] Create a light, a gate and a shutter from the form; change the device of each; stop the server in the middle of a change
- [ ] On a real Zigbee relay: a gate created by the API moves; a gate created by the former version shows the notice, and "Change device" repairs it
- [ ] An interface of the former version left open against the new server: creation and change of device work
