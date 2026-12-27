# Architecture — Spec 257

## Flow

```
device (shutter_move order, optional shutter_position, optional end-state enum)
  → equipment type "window" (candidate-based, shutter grouping, door end-state rule)
    → src/shared/door-state.ts  doorState(bindings) → open | closed | moving | fault | unknown
        ├─ zone-aggregator  accumulateWindow → windowsOpen / windowsTotal → zone.data.changed
        └─ UI (useEquipmentState, ShutterControl, tiles, sheet, windows family widget)
zone order allWindowsOpen/Stop/Close → EquipmentManager.ZONE_ORDERS (types ["window"]) → shutter_move
edit form type selector → typesOfferedOnEdit(type) (cover family + window) → PUT /equipments/:id { type }
```

## Components

### Window state

No new module: the door's rule (`doorState`, `isDoorOpenForCount` in `src/shared/door-state.ts`)
is generic over `{ alias, category, value }[]` and is reused as is. Its header comment says it
serves doors and windows.

### Types and constants

- `EquipmentType` (`src/shared/types.ts`, `ui/src/types.ts`): `"window"`.
- `ZoneAggregatedData` (both): `windowsOpen`, `windowsTotal`.
- `WidgetFamily` (both): `"windows"`; `WIDGET_FAMILY_TYPES.windows = ["window"]`.
- `VALID_EQUIPMENT_TYPES` (equipment-manager), `CANDIDATE_BASED_TYPES` and the shutter branch of
  `binding-candidates.ts` (the door's end-state rule extended to `window`).
- `COVER_FAMILY_TYPES` (`equipment-type-change.ts`), `COVER_TYPES` (order-confirmation-tracker),
  `ORDER_OUTCOME_TYPES` (not `ORDER_OUTCOME_DEFAULT_ON`).

### Zone aggregation

`accumulateWindow(acc, bindings)` beside `accumulateDoor`, called for `equipmentType === "window"`.
`windowsOpen` / `windowsTotal` added to `Accumulator`, the merge, `accumulatorToPublic`,
`aggregatedDataEqual`. The existing `shutter_position` branch counts only `shutter`, and
`contact_window` only feeds `openWindows`, so neither is touched.

### Zone commands

Three entries in `EquipmentManager.ZONE_ORDERS`:

```ts
allWindowsOpen: { types: ["window"], orderCategory: "shutter_move", value: "OPEN" },
allWindowsStop: { types: ["window"], orderCategory: "shutter_move", value: "STOP" },
allWindowsClose: { types: ["window"], orderCategory: "shutter_move", value: "CLOSE" },
```

`VALID_ZONE_ORDER_KEYS` derives from it, so the route accepts them with no other change.

### UI

- `useEquipmentState`: `isWindow`; `isShutterFamily` includes it; state and icon follow
  `doorState` for a window as for a door.
- `ShutterControl`, `EquipmentWidget`, `MobileWidgetCard`, `WidgetDetailSheet`: window branch for
  the pill and the `WindowIcon` picto. The words are the door's own keys (`controls.door*`):
  « fenêtre » is feminine like « porte », so « Ouverte / Fermée » fit unchanged.
- `door-pill.ts`: `isDoorLike(type)` (door or window); the pill helper accepts both.
- `intent-handlers.ts`: a window opens and closes like a door (`opening`).
- Zone view: windows land in the « Openings » section through `equipment-family` (no change to
  `ZoneEquipmentsView`); `row-state-icon` is unchanged, so the row keeps its pill.
  `ZoneAggregationPills`: windows pill.
  `mapping-source.ts`: the two zone sources.
- Family widget: `AddWidgetModal` FAMILIES, `widget-utils`, `WidgetGrid`, `ZoneWidget` (count +
  the three zone commands), `WidgetDetailSheet` (family sheet), `widget-icons` (family icon).
- `ButtonActionsSection`: a `windows` group with the three keys; Stop hidden by the existing rule.
- `EquipmentForm` type option, `equipment-type-meta` (label, `Grid2x2`), `equipment-family`
  (`openings`), `mode-impacts`, `ZoneModesSection`, `ModeDetailPage` (window like
  door).
- New `WindowIcon` (closed / open) next to `GarageDoorIcon`.
- i18n EN / FR: type, group, pill words, zone commands, family widget.

## Files changed

| Domain     | File                                                                                                                                                              | Change                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Shared     | `src/shared/types.ts`, `ui/src/types.ts`                                                                                                                          | `window`, counters, family      |
| Shared     | `src/shared/constants.ts`                                                                                                                                         | `WIDGET_FAMILY_TYPES.windows`   |
| Shared     | `src/shared/binding-candidates.ts`, `equipment-type-change.ts`, `order-outcome-tracking.ts`, `door-state.ts` (comment)                                            | type lists                      |
| Equipments | `src/equipments/equipment-manager.ts`, `order-confirmation-tracker.ts`                                                                                            | valid type, zone orders, covers |
| Zones      | `src/zones/zone-aggregator.ts`                                                                                                                                    | `accumulateWindow`, counters    |
| UI         | equipments: `useEquipmentState`, `ShutterControl`, `door-pill`, `EquipmentForm`, `equipment-type-meta`, `bindingUtils`, `ButtonActionsSection`                    | type, controls, pill, picker    |
| UI         | dashboard: `EquipmentWidget`, `MobileWidgetCard`, `WidgetDetailSheet`, `ZoneWidget`, `WidgetGrid`, `AddWidgetModal`, `widget-icons`, `widget-utils`, `WindowIcon` | tile, sheet, family widget      |
| UI         | home / modes: `ZoneAggregationPills`, `ZoneModesSection`, `ModeDetailPage`, `mode-impacts`, `equipment-family`, `mapping-source`                                  | group, pill, modes              |
| UI         | `ui/src/i18n/locales/{en,fr}.json`                                                                                                                                | wording                         |
| Docs       | user equipments / zones / dashboard, technical data-model / api-reference (EN + FR)                                                                               | docs delta                      |

`equipments.type` is free text validated by the code: no migration for it. The widget family is
constrained by a CHECK on `dashboard_widgets`: migration `058_dashboard_windows_widget.sql`
recreates the table with `windows` and `awnings` added (the 029 pattern, tested the same way), and the
dashboard route's `VALID_FAMILIES` gains both. 058, not 057: 057 is taken by spec 256 (PR #1589).
