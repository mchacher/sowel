# Implementation Plan — Spec 263

One pull request.

### Slice A — Server

- [x] A.1 — Migration, types, reading and writing the column
- [x] A.2 — `bindingCandidatesOf`
- [x] A.3 — Gate in `addOrderBinding`, auto-binding, `setDeviceMeasuresOnly`
- [x] A.4 — Route: fields, 409, `suggest`

### Slice B — UI

- [x] B.1 — Plan, pickers and suggested types
- [x] B.2 — Switch and dialog on the device page, EN and FR texts
- [x] B.3 — Docs

## Test Plan

| Module                              | Scenario                                                       | Expected                                                      |
| ----------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| `device-manager`                    | New device; choice on, then discovered again with a new order  | Off; still on                                                 |
| `device-manager`                    | Choice on, manager built again on the same database            | Still on                                                      |
| `equipment-manager`                 | TV created with TV + plug in measures only, in both orders     | Plug's readings bound, none of its commands                   |
| `equipment-manager`                 | Same with the choice off                                       | Commands bound as today                                       |
| `equipment-manager`                 | `addOrderBinding` on such a device; after turning it off       | 409; bound                                                    |
| `equipment-manager`                 | Turned on with commands bound on two equipments, not confirmed | Refused, both named, nothing written                          |
| `equipment-manager`                 | Same, confirmed                                                | Only this device's commands removed, two events               |
| `equipment-manager`                 | Device of an annex                                             | 409 of spec 230                                               |
| `routes/devices`                    | `measuresOnly` not a boolean; name + refused choice            | 400; name unchanged                                           |
| `backup-manager`                    | Choice on, saved and restored; archive without the column      | On; off                                                       |
| `binding-candidates`                | Metering plug as switch, light, energy meter                   | None, none, readings only                                     |
| `binding-candidates`                | Gate relay with a contact; pool filtration relay               | Contact only; reading kept                                    |
| `bindingUtils`                      | Plan and missing bindings of a TV with such a plug             | No command; nothing missing                                   |
| `bindingUtils`                      | Choice turned off                                              | The commands are missing bindings again                       |
| `bindingUtils`                      | Pilot-wire module in measures only                             | Same readings and names as before                             |
| `DeviceSelector`, `AddBindingModal` | Device in measures only, two channels                          | Not listed for a plug nor for a command; the channel is asked |
| `device-types`                      | Suggested types of such a plug                                 | Energy meter, no plug nor light                               |
| `DeviceDetailPage`                  | Refused, then cancelled; refused, then confirmed               | Switch off, nothing sent; sent with the removal               |
| `DeviceDetailPage`                  | Annex device; device without commands; standard user           | No switch                                                     |

## Validation Plan

- `npm run validate`
- Docs and spec checks (skill, Phase 4)
- By eye: device page at 390 and 1280 px, light and dark
- Manual test on a real metering plug bound to a TV
