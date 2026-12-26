# Implementation Plan — Spec 255

## Slices

### Slice A — The tile

- [x] A.1 — `isMeteringPlug`
- [x] A.2 — Phone tap, computer click

### Slice B — The panel

- [x] B.1 — Panel of a metering plug
- [x] B.2 — Tests, docs EN and FR, design system

## Test Plan

| Module                 | Scenario                                               | Expected                             |
| ---------------------- | ------------------------------------------------------ | ------------------------------------ |
| `metering`             | Switch with power; plain switch; boolean power; heater | Only the first is a metering plug    |
| `getMobileClickAction` | Tap on a metering plug, enabled and disabled           | Opens the sheet, no order, sign ›    |
| `getMobileClickAction` | Tap on a plain plug                                    | Toggles, as before                   |
| `EquipmentWidget`      | Metering plug: click on the tile, then on the button   | Panel, no order; one order, no panel |
| `EquipmentWidget`      | Metering plug in edit mode; plain plug clicked         | Nothing; toggles, as before          |
| `EquipmentDetailSheet` | Plug on, button pressed                                | OFF sent once                        |
| `EquipmentDetailSheet` | Disabled plug; plug without an order                   | Measures shown, no button            |
| `EquipmentDetailSheet` | Only power bound; old reading                          | No other measure; dash and age       |
| `EquipmentDetailSheet` | Plug of an annex that does not answer                  | The reason is shown                  |
| By eye                 | 390 and 1280 px, light and dark                        | As the mockup                        |

## Validation Plan

- `npm run validate`
- Docs and spec checks (skill, Phase 4)
- [x] Manual test on two real metering plugs
