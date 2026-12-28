# Implementation Plan — Spec 260

## Slices

### Slice A — State

- [x] A.1 — `upsIconState(equipment)` in `upsStatus.ts`
- [x] A.2 — `renderWidgetIconWithState` in `widget-icons.ts`

### Slice B — Drawings

- [x] B.1 — `AvReceiverIcon`, `SpeakerIcon`, `HouseBatteryIcon`, `InverterChargerIcon`
- [x] B.2 — Four registry entries

### Slice C — UPS tiles

- [x] C.1 — Desktop `UpsEquipmentWidget` takes `iconKey`
- [x] C.2 — Mobile `ups` card hands the state

### Slice E — Charge in figures and current arrow (amendment)

- [x] E.1 — `upsIconState` reads `battery_current` and the ratings
- [x] E.2 — `HouseBatteryIcon`: rack narrowed, charge in figures, flow arrow
- [x] E.3 — Tests, docs

### Slice F: Home battery, size and readability (review of the pull request)

- [x] F.1: Drawings in `AudioEnergyIcons.tsx`, fetched on demand through `LazyDrawing`
- [x] F.2: `homeBatteryIconState`; the home battery tile and card honour the picked icon
- [x] F.3: The picked drawing gives way to the lines of the UPS tile
- [x] F.4: Charge figure in neutral ink, « 100 % » set smaller; one dead band
- [x] F.5: Receiver and speaker at 88 px on a computer

### Slice D — Docs

- [x] D.1 — `docs/user/dashboard.md` + `.fr.md`
- [x] D.2 — Specs index row, EN and FR

## Test Plan

| Module           | Scenario                                                                                                 | Expected                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| upsStatus        | Charge 62, `charging` true, status `online`                                                              | `{ chargePct: 62, charging: true, discharging: false, on: true, severity: "ok" }`    |
| upsStatus        | Status `on_battery`, `charging` true                                                                     | `discharging: true`, `charging: false`, `on: true`                                   |
| upsStatus        | No charge binding, status `online`, not charging                                                         | `chargePct: null`, `on: false`                                                       |
| upsStatus        | Charge `"abc"`                                                                                           | `chargePct: null`                                                                    |
| upsStatus        | Status `low_battery`                                                                                     | `severity: "error"`, `discharging: true`                                             |
| WidgetIcons      | `HouseBatteryIcon` chargePct −5, 130, 47                                                                 | `data-level` 0, 100, 47                                                              |
| widget-icons     | `renderWidgetIconWithState` with no key or an unknown key                                                | the type icon, same element                                                          |
| widget-icons     | `renderWidgetIconWithState("house_battery", …, state)`                                                   | registry component, props carry `chargePct`, `charging`                              |
| widget-icons     | Registry: receiver and speaker on `media_player`, battery on `ups`, inverter on `sensor` and `ups`       | `types` contain them                                                                 |
| widget-icons     | Every new entry's `previewProps` render a drawing                                                        | an `<svg>`                                                                           |
| WidgetIcons      | `HouseBatteryIcon` charging, chargePct 62                                                                | `data-state="charging"`, `data-level="62"`, charging badge, `text-active`            |
| WidgetIcons      | `HouseBatteryIcon` discharging                                                                           | discharge badge, no charging badge                                                   |
| WidgetIcons      | `HouseBatteryIcon` idle, no chargePct                                                                    | `text-illu`, no badge, no `data-level`                                               |
| WidgetIcons      | `HouseBatteryIcon` severity `error` / `warning`                                                          | `text-error` / `text-warning-ink`                                                    |
| upsStatus        | `battery_current` +12, `max_charge_current` 160, online                                                  | `charging`, `currentA: 12`, `ratedCurrentA: 160`                                     |
| upsStatus        | `battery_current` −30 on mains, `charging` flag true                                                     | `discharging: true`, `charging: false`, `ratedCurrentA` from `max_discharge_current` |
| upsStatus        | `battery_current` 0.05, `charging` flag true                                                             | neither charging nor discharging                                                     |
| upsStatus        | `battery_current` +5 while `on_battery`                                                                  | `charging: true`, `ratedCurrentA` from `max_charge_current`                          |
| upsStatus        | No current, `on_battery`                                                                                 | `discharging: true`, `ratedCurrentA` from `max_discharge_current`                    |
| WidgetIcons      | `HouseBatteryIcon` discharging with a current                                                            | flow arrow, no discharge badge                                                       |
| EquipmentWidget  | UPS tile, `house_battery`, `battery_current` −20                                                         | flow arrow down in the tile                                                          |
| upsStatus        | No rating, or rating 0                                                                                   | `ratedCurrentA: 100`                                                                 |
| WidgetIcons      | `HouseBatteryIcon` chargePct 31                                                                          | `level-text` reads 31 %                                                              |
| WidgetIcons      | `HouseBatteryIcon` no chargePct                                                                          | no `level-text`                                                                      |
| WidgetIcons      | `HouseBatteryIcon` charging 80 A of 160 vs 160 A of 160                                                  | `flow` up; stroke grows; capped at 4 above the rating                                |
| WidgetIcons      | `HouseBatteryIcon` discharging −20 A                                                                     | `flow` down                                                                          |
| WidgetIcons      | `HouseBatteryIcon` no `currentA`                                                                         | no `flow`                                                                            |
| WidgetIcons      | `house_battery` picked for a plug, on / off                                                              | `data-state` charging / idle                                                         |
| WidgetIcons      | `house_battery` picked for a pool cover at 40                                                            | no `data-level`                                                                      |
| widget-icons     | `pool_cover` picked for a UPS                                                                            | no `position`, no `level` prop                                                       |
| WidgetIcons      | `AvReceiverIcon` / `SpeakerIcon` on / off                                                                | `text-active` + display / sound arcs; `text-illu` without them                       |
| WidgetIcons      | `InverterChargerIcon` with no prop                                                                       | `text-illu`                                                                          |
| WidgetIcons      | `LazyDrawing` while the drawing loads                                                                    | an empty 120 px drawing, then the drawing                                            |
| WidgetIcons      | `LazyDrawing` when the chunk cannot be fetched                                                           | the plain icon; the text beside it stays                                             |
| WidgetIcons      | Charge figure while charging, in error, at rest                                                          | `text-text`                                                                          |
| WidgetIcons      | `HouseBatteryIcon` at 99, 99.6 and 100                                                                   | 99.6 and 100 share the smaller size                                                  |
| home-battery     | House battery picked, on the tile and the phone tile: 1900 W, -1140 W, -4 W, silent for 25 min, no level | `data-state` and `data-level` follow; no Lucide icon left                            |
| home-battery     | Another drawing picked                                                                                   | lit while the battery works                                                          |
| home-battery     | Nothing, or an unknown key, picked                                                                       | its own glyph                                                                        |
| home-battery     | Picker of a home battery                                                                                 | « Batterie maison » first                                                            |
| EquipmentWidget  | UPS widget, no icon                                                                                      | `BatteryCharging` drawn (unchanged)                                                  |
| EquipmentWidget  | UPS widget, icon `house_battery`, charge 40, charging                                                    | battery drawing with `data-level="40"`, `data-state="charging"`                      |
| EquipmentWidget  | Media player widget, icon `av_receiver`, power on                                                        | receiver drawing in `text-active`                                                    |
| MobileWidgetCard | UPS card, icon `house_battery`, on battery at 55 %                                                       | `data-level="55"`, `data-state="discharging"`                                        |
| MobileWidgetCard | UPS card, no icon                                                                                        | `BatteryCharging`                                                                    |

The core test (UPS tile with `house_battery`) is seen failing once on broken code (icon ignored), then restored. So are the home battery, stand-in, ink and « 100 % » tests.

The markup of the UPS, home battery, media player and sensor tiles without a picked icon, on a computer and a phone, is compared with `main` once: identical.

## Validation Plan

- `npm run validate` (run in a `node:24` container: the development PC has no Node.js)
- `check-specs-complete`, `check-specs-index folders`, `check-docs-parity`, `check-docs-impact`
- Captures of the tiles with the real fonts and components, simulated data, on a computer and a phone, light and dark
- Manual: a local build on the user's installation, with the user's go, to see the four drawings on the real tiles (Ampli Salon, Ampli Extérieur, Batterie maison, Onduleurs Victron)
