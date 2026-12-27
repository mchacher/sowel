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

media_player: resolveWidgetPresentation → withCustomIcon({ on: isActive }) (as today)
sensor:       renderWidgetStateIcon(key, <MultiSensorIcon />)            (as today)
```

## Components

### New drawings in `ui/src/components/dashboard/WidgetIcons.tsx`

Same grammar as the existing drawings (56×56 viewBox, `currentColor`, low-opacity fills, `text-illu` at rest, `text-active` running, halo ellipse when running, `data-*` attributes for tests):

- `AvReceiverIcon({ on })`, display marked `data-part="display"`.
- `SpeakerIcon({ on })`, sound arcs marked `data-part="sound"`.
- `HouseBatteryIcon({ chargePct, charging, discharging, severity, currentA, ratedCurrentA })`: three modules, fill clipped to the level (`data-level` when known), badges `data-part="charging"` / `data-part="discharging"`, the charge in figures (`data-part="level-text"`), the flow arrow (`data-part="flow"`, `data-direction`, stroke from `currentA / ratedCurrentA`), `data-state` = `charging` | `discharging` | `idle`. The level is clamped to 0–100 inside the drawing (a private helper: react-refresh lint keeps non-component exports out of the drawings file).
- `InverterChargerIcon({ on })`.

### `ui/src/components/dashboard/widget-icons.ts`

- Four registry entries: `av_receiver` and `speaker` (`types: ["media_player"]`), `house_battery` (`["ups"]`), `inverter_charger` (`["sensor", "sensors", "ups"]`). `house_battery` has a `fromState`: off a UPS (no `charging` nor `discharging` in the state) it charges while `on`.
- `renderWidgetIconWithState(iconKey, typeIcon, state)`: the picked drawing with `customIconProps(entry, state)`, else `typeIcon` unchanged. `renderWidgetStateIcon` stays for the types whose type icon already carries the state in its props; the UPS type icon is a Lucide element, whose props must not carry `chargePct` or `charging` (they would reach the DOM).

### `ui/src/components/equipments/upsStatus.ts`

- `upsIconState(equipment)`: `{ chargePct, charging, discharging, severity, on, currentA, ratedCurrentA }`. The battery current and the ratings are read by alias (`battery_current`, `max_charge_current`, `max_discharge_current`) inside `upsIconState`, leaving `readUpsBindings` as it is (spec 259 extends it on its own branch); the rest comes from `readUpsBindings` and `upsStatusOf`. The current's sign wins; without it, discharge wins over charge.
- Merging with spec 259: whichever branch lands second makes `upsIconState` use spec 259's `batteryCurrentA` reading and its dead-band constant instead of its own.

### UPS tiles

- `EquipmentWidget.tsx`: `UpsEquipmentWidget` takes `iconKey`; when the key is in the registry, draws, in an 80 px slot, `renderWidgetIconWithState(iconKey, <BatteryCharging …/>, upsIconState(equipment))`.
- `MobileWidgetCard.tsx`: the `ups` branch switches from `renderWidgetStateIcon` to `renderWidgetIconWithState` with the same state.

## Files changed

| Domain | File | Change |
| --- | --- | --- |
| UI | `ui/src/components/dashboard/WidgetIcons.tsx` | Four drawings |
| UI | `ui/src/components/dashboard/widget-icons.ts` | Registry entries, `renderWidgetIconWithState` |
| UI | `ui/src/components/equipments/upsStatus.ts` | `upsIconState` |
| UI | `ui/src/components/dashboard/EquipmentWidget.tsx` | UPS tile honours `iconKey` |
| UI | `ui/src/components/dashboard/MobileWidgetCard.tsx` | UPS card hands the state to the drawing |
| Tests | `WidgetIcons.test.tsx`, `upsStatus.test.ts`, `EquipmentWidget.test.tsx`, `MobileWidgetCard.test.tsx` | See plan |
| Docs | `docs/user/dashboard.md` + `.fr.md` | Custom icons paragraph |
