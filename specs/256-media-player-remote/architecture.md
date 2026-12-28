# Architecture — Spec 256

No migration, no new route, no new event. Four categories, one shared contract, one panel.

## Flow diagram

```
tile ── click / tap ──→ EquipmentDetailSheet ──→ MediaPlayerControls ─┐
  └── on/off button ──────────────────────────────────────────────────┤
equipment page ── MediaPlayerPanel ──→ MediaPlayerControls ───────────┤
                                                                      ▼
                         POST /equipments/:id/orders/:alias (unchanged)
                                                                      ▼
            EquipmentManager ─→ plugin: from the model to its protocol
                                                                      ▼
   device.data.updated ─→ equipment.data.changed ─→ WebSocket ─→ tile, panel
```

## Where the line is

| Sowel knows                                 | The plugin knows                              |
| ------------------------------------------- | --------------------------------------------- |
| The categories, the closed list of keys     | The protocol, the pairing, the device's codes |
| A source is a name in a list                | Which input or app this name opens, and how   |
| While off, only power and source are usable | How to turn the device on, how long to wait   |
| The channel is a text to show               | How to read it and word it                    |

## Components

### New: `src/shared/media-player-contract.ts`

Pure TypeScript, bundled by the UI too. It holds:

- `MEDIA_KEYS`, the closed list, and its type `MediaKey`;
- `MEDIA_PLAYER_CATEGORY_ALIASES`, category → alias, for data and orders;
- `mediaPlayerHasPanel(orderBindings)`, the rule of FR1, asked by the tap, the tile and the sheet.

`ui/src/lib/media-player-contract.ts` re-exports it, as for the cycle machine contract.

### Binding

On the API side, `media_player` joins `CONTRACT_CATEGORY_ALIASES` of `equipment-manager.ts`. In `bindingUtils.ts` it joins `CONTRACT_FIRST_TYPES`, `RELEVANT_DATA` and `RELEVANT_ORDER_CATEGORIES`, and the contract replaces its entry in `TYPE_CATEGORY_ALIASES`; `toggle_power` gives `state`, as on the other types: since #932 the surfaces find that order by its category. Both paths bind the categories of `MEDIA_PLAYER_DATA_CATEGORIES` and `MEDIA_PLAYER_ORDER_CATEGORIES`, and nothing else.

### On/off and watts

- `on_off_state` is an ordinary category: expected type boolean, historized as `light_state` is, a state a timed command can follow, alias `state`. Zones read nothing from it.
- For a plugin that files on/off as a boolean `power`, `mediaPlayerAlias(category, valueType)` gives `state` and `inferDataBindingCategory` files the binding as `on_off_state`: metering, the capacity arbiter and the submeter integrator look for the category `power` and must not find it.
- `mediaPlayerOnBinding(bindings)`, in the contract too, is the helper of FR11. It replaces the direct reads of `power` in `resolveMediaPlayer`, `MediaPlayerPanel`, `CompactMediaPlayer` and `mediaPlayerOnOff`.
- The order and the reading share the alias `state`, so `resolveMirror` needs nothing about media players. Two gaps of every type are closed on the way: an order held while its integration is away goes through `resolveMirror` too (before, it was compared with any reading of the same alias, a wattage included), and a number of the ordered device no longer mirrors a boolean order, as was already so for a reading of another device (#901).

### Keys and volume in the engine

- `dispatchWithRetry` tries again 2 s after a failure. An order of category `media_key` gets one attempt.
- The order confirmation tracker (spec 141) holds a failed order when its integration is disconnected, even one that no data can confirm, and sends it again if the integration connects within 5 minutes. An unconfirmed order leaves again if its device comes back within an hour. `media_key` is exempt from the start, on both paths: neither followed nor held.
- `set_volume` is followed and confirmed as today, but never sent again: it is not held on a dispatch failure, and its entry starts as already retried, as a gate impulse does (spec 188).
- `ActivityBuffer.onOrderExecuted` skips `media_key`. The event itself is still emitted.

### New: `ui/src/components/equipments/MediaPlayerControls.tsx`

The rows of FR3, found by category first, then by alias for older bindings. `MediaPlayerPanel` (equipment page) and the dashboard sheet both wrap it, so they cannot drift apart. It reuses:

- the grouped taps, pending value and flush on close of `SetpointStepper`; the component itself if it suits a volume, else its commit hook;
- `SegmentedControl` for Arrows / Digits;
- `useAnnexOrders` for the reason of a failure.

### Dashboard

- `resolveMediaPlayer` adds the channel as `state.secondary`.
- `getMobileClickAction` returns `sheet` when `mediaPlayerHasPanel`, before the toggle of the presentation.
- `EquipmentWidget` passes `onOpenDetail` to `PresentationWidget`, which already opens a panel and keeps its button (spec 255). There the icon becomes a button that opens the panel, for a keyboard and a screen reader; a metering plug gets it too.
- `MobileWidgetCard` is one `<button>` today, and a button cannot hold another. For a tile with its own action, the card becomes a `<div>` with two sibling buttons: one that covers the tile, and the on/off one above it. The other tiles keep their markup.
- `EquipmentDetailSheet` gains a branch. `BottomSheet` accepts an optional taller limit: at 60 % of a phone's screen, the arrows would be cut.

## Files changed

| Domain     | File                                                                         | Change                                               |
| ---------- | ---------------------------------------------------------------------------- | ---------------------------------------------------- |
| Model      | `src/shared/types.ts`, `ui/src/types.ts`                                     | Four categories                                      |
| Model      | `src/shared/media-player-contract.ts`, `ui/src/lib/media-player-contract.ts` | New: the contract                                    |
| Model      | `src/shared/constants.ts`                                                    | Expected types of `on_off_state` and `media_channel` |
| Equipments | `src/equipments/equipment-manager.ts`                                        | Binding by category; one try for a key               |
| Equipments | `src/equipments/order-confirmation-tracker.ts`                               | Keys exempt; volume never sent again                 |
| Equipments | `src/equipments/intent-handlers.ts`                                          | On/off read by the helper                            |
| Model      | `src/shared/binding-candidates.ts`                                           | A boolean `power` filed as `on_off_state`            |
| UI         | `CompactEquipmentCard.tsx` (zone page)                                       | On/off read by the helper                            |
| Activity   | `src/activity/activity-buffer.ts`                                            | No line for a key                                    |
| UI         | `ui/src/components/equipments/bindingUtils.ts`                               | Binding by category                                  |
| UI         | `ui/src/components/equipments/MediaPlayerControls.tsx`                       | New: the controls                                    |
| UI         | `ui/src/components/equipments/MediaPlayerPanel.tsx`                          | Wraps the controls                                   |
| UI         | `ui/src/components/equipments/SetpointStepper.tsx`                           | Optional `formatValue`                               |
| Dashboard  | `ui/src/components/dashboard/widget-utils.ts`                                | `tileOpensPanel`: which tiles open one               |
| Dashboard  | `ui/src/components/dashboard/presentation/resolveWidgetPresentation.tsx`     | Channel                                              |
| Dashboard  | `ui/src/components/dashboard/mobile-click-action.ts`                         | Tap opens the panel                                  |
| Dashboard  | `ui/src/components/dashboard/EquipmentWidget.tsx`                            | Passes the panel to the tile                         |
| Dashboard  | `ui/src/components/dashboard/MobileWidgetCard.tsx`, `WidgetGrid.tsx`         | On/off button beside the icon                        |
| Dashboard  | `ui/src/components/dashboard/WidgetDetailSheet.tsx`, `BottomSheet.tsx`       | The panel                                            |
| UI         | `ui/src/i18n/locales/en.json`, `fr.json`                                     | Rows, names of the keys                              |

## Existing installations

- No data changes. The aliases already bound (`input_source`, `mute`) are those of the contract. A boolean already bound as `power` keeps that alias, and so does its order; it is still read as the on/off state.
- A Samsung TV through SmartThings with its source or mute order bound: the tile opens the panel instead of switching. It gets volume and keys when its plugin declares them.
- SmartThings declares its sources with an empty `enumValues`: FR4 keeps the five of today.
