# Plan: spec 252

- [x] Tiles, sheet, edit mode
- [x] Tests, docs, design system, specs index
- [ ] On the maintainer's house

## Test Plan

| Module                 | Scenario                               | Expected                            |
| ---------------------- | -------------------------------------- | ----------------------------------- |
| `EquipmentWidget`      | Switch pressed, picture pressed        | Order sent once; page of the camera |
| `EquipmentWidget`      | Dashboard edited; camera without order | Nothing acts; no switch             |
| `MobileWidgetCard`     | Monitoring on, off                     | Picture; blurred last view, shield  |
| `getMobileClickAction` | Tap on a camera                        | Opens the sheet, sends no order     |
| `EquipmentDetailSheet` | Switch pressed; disabled camera        | Order sent once; no switch          |
| By eye                 | Phone and computer, real pages         | As the captures                     |
