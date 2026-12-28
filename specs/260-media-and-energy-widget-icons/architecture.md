# Architecture — Spec 260

UI only. No type, migration, event, API or WebSocket change.

## Flow

```
widget.icon ("house_battery")            equipment (ups)
        │                                      │
        │                          upsIconState(equipment)
        │                   { chargePct, charging, discharging, severity, on,
        │                     currentA, ratedCurrentA }
        ▼                                      ▼
CUSTOM_ICON_REGISTRY[key] ── renderWidgetIconWithState(key, typeIcon, state)
        │                                      │
        ▼                                      ▼
 picked drawing with the live state    or the type icon, unchanged

home_battery: the same, with homeBatteryIconState(readHomeBattery(equipment))
media_player: resolveWidgetPresentation → withCustomIcon({ on: isActive }) (as today)
sensor:       renderWidgetStateIcon(key, <MultiSensorIcon />)            (as today)
```

## Components

### New drawings in `ui/src/components/dashboard/AudioEnergyIcons.tsx`

Same grammar as the existing drawings (56×56 viewBox, `currentColor`, low-opacity fills, `text-illu` at rest, `text-active` running, halo ellipse when running, `data-*` attributes for tests):

- `AvReceiverIcon({ on })`, display marked `data-part="display"`.
- `SpeakerIcon({ on })`, sound arcs marked `data-part="sound"`.
- `HouseBatteryIcon({ chargePct, charging, discharging, severity, currentA, ratedCurrentA })`: three modules, fill clipped to the level (`data-level` when known), badges `data-part="charging"` / `data-part="discharging"`, the charge in figures (`data-part="level-text"`), the flow arrow (`data-part="flow"`, `data-direction`, stroke from `currentA / ratedCurrentA`), `data-state` = `charging` | `discharging` | `idle`. The figure is `text-text`, and smaller from 99.5 %, which reads 100 %. The level is clamped to 0–100 inside the drawing (a private helper: react-refresh lint keeps non-component exports out of the drawings file).
- `InverterChargerIcon({ on })`.

The file is a chunk of its own. The budget of the entry chunk (#1187) had 4.7 KB left and the drawings weigh about 8 KB:

| Entry chunk                 | Size      | Budget    |
| --------------------------- | --------- | --------- |
| Without this spec           | 1264.8 KB | 1269.5 KB |
| Drawings in the entry chunk | 1273.1 KB | over      |
| Drawings on demand          | 1267.0 KB | under     |

### `ui/src/components/dashboard/LazyDrawing.tsx`

Wraps a drawing fetched on demand: a `Suspense` whose fallback is an empty 120 px drawing (same viewBox, so that a tile sizes it like the real one), and an error boundary that shows the plain icon of the registry entry instead of letting the failure reach the page. The import goes through `importWithReload`, like every other chunk.

### `ui/src/components/dashboard/widget-icons.ts`

- Four registry entries: `av_receiver` and `speaker` (`types: ["media_player"]`), `house_battery` (`["home_battery", "ups"]`), `inverter_charger` (`["sensor", "sensors", "ups"]`). `house_battery` has a `fromState`: off a UPS (no `charging` nor `discharging` in the state) it charges while `on`.
- `lazyDrawing(name, failed)` makes the component of the four entries: the drawing by its export name, and the plain icon that stands in when it cannot be fetched.
- `renderWidgetIconWithState(iconKey, typeIcon, state)`: the picked drawing with `customIconProps(entry, state)`, else `typeIcon` unchanged. `renderWidgetStateIcon` stays for the types whose type icon already carries the state in its props; the UPS type icon is a Lucide element, whose props must not carry `chargePct` or `charging` (they would reach the DOM).

### `ui/src/components/equipments/upsStatus.ts`

- `upsIconState(equipment)`: `{ chargePct, charging, discharging, severity, on, currentA, ratedCurrentA }`. The battery current and the ratings are read by alias (`battery_current`, `max_charge_current`, `max_discharge_current`) inside `upsIconState`, leaving `readUpsBindings`, which the UPS panel uses, as it is; the rest comes from `readUpsBindings` and `upsStatusOf`. The current's sign wins; without it, discharge wins over charge.
- `BATTERY_CURRENT_DEADBAND_A` is defined here only: the drawing takes the direction it is given.

### `ui/src/lib/home-battery.ts`

- `homeBatteryIconState(battery)`: `{ chargePct, charging, discharging, on }` from what `readHomeBattery` returns, with the sign, the 5 W dead band and the freshness of spec 258.

### UPS and home battery tiles

- `EquipmentWidget.tsx`: `UpsEquipmentWidget` and `HomeBatteryWidget` take `iconKey`. `BatteryTileIcon` draws the type icon as it is, or the picked drawing in a slot of 80 px that shrinks when the lines under it need the room (`batteryTileBody`).
- `MobileWidgetCard.tsx`: the `ups` branch switches from `renderWidgetStateIcon` to `renderWidgetIconWithState` with the same state; the `home_battery` branch does the same with its own, and sets the picked drawing at 80 px (40 on screen, the card halves its icons).

### `presentation/resolveWidgetPresentation.tsx`

- On a computer, a drawing made for a media player is 88 px wide: the state is beside it, and a source's name breaks in two next to 120 px. Other picked drawings keep their size.

## Files changed

| Domain | File                                                                                                                          | Change                                                       |
| ------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| UI     | `ui/src/components/dashboard/AudioEnergyIcons.tsx`                                                                            | Four drawings, fetched on demand                             |
| UI     | `ui/src/components/dashboard/LazyDrawing.tsx`                                                                                 | Placeholder and stand-in of a drawing fetched on demand      |
| UI     | `ui/src/components/dashboard/widget-icons.ts`                                                                                 | Registry entries, `lazyDrawing`, `renderWidgetIconWithState` |
| UI     | `ui/src/components/equipments/upsStatus.ts`                                                                                   | `upsIconState`                                               |
| UI     | `ui/src/components/dashboard/EquipmentWidget.tsx`                                                                             | UPS and home battery tiles honour `iconKey`                  |
| UI     | `ui/src/components/dashboard/MobileWidgetCard.tsx`                                                                            | UPS and home battery cards hand the state to the drawing     |
| UI     | `ui/src/components/dashboard/presentation/resolveWidgetPresentation.tsx`                                                      | Size of the receiver and the speaker on a computer           |
| UI     | `ui/src/lib/home-battery.ts`                                                                                                  | `homeBatteryIconState`                                       |
| Tests  | `WidgetIcons.test.tsx`, `upsStatus.test.ts`, `EquipmentWidget.test.tsx`, `MobileWidgetCard.test.tsx`, `home-battery.test.tsx` | See plan                                                     |
| Docs   | `docs/user/dashboard.md` + `.fr.md`                                                                                           | Custom icons paragraph                                       |
