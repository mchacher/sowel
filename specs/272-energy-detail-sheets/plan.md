# Implementation Plan: Spec 272

## Slices

### Slice A: Meters keep the maker's readings

- [x] A.1: `extras` in the contract of the three meters; an extra never takes a role's name
- [x] A.2: `ExtraReadings`, used by the battery's page; `meterExtras`; the list in the Energy card of a meter
- [x] A.3: names in English and French
- [x] A.4: `contracts.md` and `equipments.md`, EN and FR

### Slice B: The sheets

- [x] B.1: `needsDetailSheet`, click on the two tiles
- [x] B.2: the two branches of `EquipmentDetailSheet`
- [x] B.3: `dashboard.md`, EN and FR, and the design system

## Test Plan

| Module                   | Scenario                                                                     | Expected                                                     |
| ------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `equipment-contracts`    | Readings of the three meters                                                 | The four roles and `generic`                                 |
| `computeBindingPlan`     | New meter on a device with `generic` readings                                | Bound, not historized                                        |
| `computeBindingPlan`     | Metering plug (`switch`) on the same device                                  | As before: no `generic`                                      |
| `computeBindingPlan`     | Two devices, the first with a `generic` reading named `energy`               | The real energy keeps `energy`, the extra is `energy_2`      |
| `computeBindingPlan`     | `generic` readings named `energy_day`, `production`…                         | `energy_day_2`, `production_2`…                              |
| `computeBindingPlan`     | Meter that only reports power, `generic` readings named `energy` and `power` | `energy_2`, `power_2`; its energy still comes from its power |
| `computeMissingBindings` | Existing meter that only reports power, the same readings and `energy_day`   | Offered with a number                                        |
| `computeMissingBindings` | Existing meter with its four roles                                           | Only the extra readings are offered                          |
| Energy aggregation       | Main meter with and without extra readings                                   | Same consumption                                             |
| `meterExtras`            | Roles, power factor, second `power`, `generic` readings                      | Only the `generic` readings, sorted                          |
| `meterExtras`            | No extra reading                                                             | Empty                                                        |
| `ExtraReadings`          | Number, text, yes/no, no value; known and unknown name                       | Right text; name from the key when unknown                   |
| `ExtraReadings`          | Offline equipment                                                            | Dashes                                                       |
| `HomeBatteryPanel`       | On the page                                                                  | As before while online                                       |
| `getMobileClickAction`   | Battery and three meters: online, offline, disabled                          | Opens the sheet, sign ›                                      |
| `getMobileClickAction`   | Solar panel, UPS                                                             | Nothing, as before                                           |
| `EquipmentWidget`        | Click on a battery's and a meter's tile; same in edit mode                   | Sheet, no order; nothing                                     |
| `EquipmentDetailSheet`   | Battery with extra readings                                                  | State, power, level, extra readings; no control              |
| `EquipmentDetailSheet`   | Meter: everything; only power; nothing                                       | The three sections; one measure; the line of FR3             |
| `EquipmentDetailSheet`   | Offline meter                                                                | Dashes, totals kept                                          |
| By eye                   | 390 and 1280 px, light and dark, 20 extra readings                           | Scrolls, link to the page in view                            |

The existing test that expects no tap on the three meters (`getMobileClickAction.test.tsx`) changes with FR1. So do the lists of `OfflineTile.test.tsx` and the lines of the safety net (`src/test-helpers/safety-net/`) for the meters and the battery: a sheet, the sign, and the extra readings of a new meter. No other line changes.

## Validation Plan

- `npm run validate`
- Docs and spec checks (skill, Phase 4)
- [ ] Manual test on a hybrid inverter with its battery and its grid meter: figures compared with the maker's app
