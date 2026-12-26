# Architecture — Spec 255

UI only: no change to the data model, the API or the events.

## Flow diagram

```
click or tap on the tile of a metering plug
  ├─ phone     getMobileClickAction → sheet ─┐
  ├─ computer  EquipmentWidget → onOpenDetail ┴→ EquipmentDetailSheet → its button ─┐
  └─ computer, button of the tile ──────────────────────────────────────────────────┴→ onExecuteOrder
```

## Components

- `isMeteringPlug(equipment)` in `ui/src/lib/metering.ts`: `type === "switch"` and `isMeteringSwitch`, which also covers water heaters and chargers. The three places below ask it.
- `getMobileClickAction` returns the `sheet` action for a metering plug, before the toggle of its presentation. `needsDetailSheet` stays a rule on the type alone.
- `EquipmentWidget` gives `onOpenDetail` to `PresentationWidget` for a metering plug. There it replaces the toggle as the action of the card; the button keeps its own click (`useCardPrimaryAction`). In edit mode the grid passes no `onOpenDetail`: the card must then do nothing, not fall back to the toggle.
- `EquipmentDetailSheet` gains a branch for a metering plug. Drawing, state and order come from `resolveWidgetPresentation` (spec 149), so tile and panel cannot disagree. Below, `ElectricalMeteringPanel` then `EnergyDataPanel`, with `section`, as on the equipment page, fetched when the panel opens so that the first load keeps its budget (#1187).

## Files changed

| Domain    | File                                                              | Change                           |
| --------- | ----------------------------------------------------------------- | -------------------------------- |
| Metering  | `ui/src/lib/metering.ts`                                          | `isMeteringPlug`                 |
| Dashboard | `ui/src/components/dashboard/mobile-click-action.ts`              | Tap opens the panel              |
| Dashboard | `ui/src/components/dashboard/EquipmentWidget.tsx`                 | Passes the panel to the tile     |
| Dashboard | `ui/src/components/dashboard/presentation/PresentationWidget.tsx` | Click opens the panel when given |
| Dashboard | `ui/src/components/dashboard/WidgetDetailSheet.tsx`               | The panel                        |
