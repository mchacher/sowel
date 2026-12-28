# Architecture — Spec 261

## Flow

```
press on an arrow, optical +/-, or a position (CameraPanel)
  → onExecuteOrder(alias of the bound order, value)
    → POST /api/v1/equipments/:id/orders/:alias {value}               (existing route)
      → EquipmentManager.executeOrder: binding, shape check, plugin    (one attempt)
        → plugin.executeOrder(device, orderKey, value)                 (moves, zooms, recalls, saves, deletes)
          → plugin publishes camera_presets after a save or a delete   (existing data path)
  ← success: snapshot shown → refresh after 1 s (3 s for a position); live → nothing
  ← failure: CameraPanel's message line

digital +/-  → CameraView state only (scale, offset): CSS transform on the <img>/<video>
```

No new route, event, table or migration. The backend learns the category names, and that four of the
orders are presses:

- `src/shared/camera-contract.ts`: `CAMERA_MOVES`, the six values of `move_camera`, and
  `CAMERA_PRESET_ORDER_CATEGORIES`. The UI re-exports it (`ui/src/lib/camera-contract.ts`).
- `PRESS_ORDER_CATEGORIES` (`order-confirmation-tracker.ts`): `media_key` (spec 256) and these four.
  `EquipmentManager` gives them one attempt; the tracker neither follows, holds nor replays them.
- `ActivityBuffer` skips `move_camera`, and words the three others by their category (`momentary`).

The texts only the camera's panel shows live in `i18n/locales/equipment.*.json`, loaded with it, so
the first load does not grow.

## Components

### New: `ui/src/lib/camera-move.ts`

Pure, unit-tested:

- `cameraMoveDirections(enumValues?)`: the arrows to draw, in the order up, down, left, right;
  the four when the list is missing or empty; unknown words ignored.
- `cameraHasOpticalZoom(enumValues?)`: true when both `zoom_in` and `zoom_out` are listed.
- `cameraPresets(value)`: the `camera_presets` value read safely, `[{ id, name }]`.
- `DIGITAL_ZOOM_LEVELS = [1, 2, 4]`, `nextZoom(level, ±1)`, `clampPan(offset, scale)`: the drag
  offset (in fractions of the box) kept so the picture never leaves the box.
- `PRESET_NAME_MAX = 32`, `presetNameValid(name)`.

### New: `ui/src/components/cameras/CameraMoveArrows.tsx`

The arrows over the picture box (absolute positioning inside CameraView's `relative` box).
Props: `directions`, `busy`, `onMove(direction)`. Lucide `ChevronUp/Down/Left/Right`.

### New: `ui/src/components/cameras/CameraZoom.tsx`

`−` / `+` in the bottom-right corner, the level in the top-right one. Props: `level` (null for optical),
`canOut`, `canIn`, `busy`, `onZoom(±1)`.

### New: `ui/src/components/cameras/CameraPresets.tsx`

The positions row: buttons, "Save this view" with its field, "Edit" with the × and the
confirmation. Props: `presets`, `busy`, `onGo(id)`, `onSave?(name)`, `onDelete?(id)`.

### Changed: `ui/src/components/equipments/CameraPanel.tsx`

Finds the new bindings; one `busy` state and one `send(alias, value, refreshAfterMs)` helper used by
arrows, optical zoom and positions (failure → `setFailure`). `CameraView` gets `move` props, draws
the arrows and the zoom over the picture, applies the digital zoom as a CSS transform on the
`<img>` and `<video>` (pointer drag to pan), and exposes a delayed snapshot refresh. The positions
row sits under the picture. A second `Switch` for `set_camera_detection_enabled` sits next to
the monitoring one, with its own pending value (it moves nothing, so it does not share the busy
state).

## Files changed

| Domain    | File                                                                                                                           | Change                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Types     | `src/shared/types.ts`, `camera-contract.ts`                                                                                    | 5 order categories, 2 data categories, the values of `move_camera`                           |
| Orders    | `order-confirmation-tracker.ts`, `equipment-manager.ts`, `activity-buffer.ts`                                                  | Sent once, never late; the feed                                                              |
| UI types  | `ui/src/types.ts`                                                                                                              | Same                                                                                         |
| Bindings  | `ui/src/components/equipments/bindingUtils.ts`                                                                                 | The 4 orders in `RELEVANT_ORDER_CATEGORIES.camera`, `camera_presets` in the camera data list |
| Type meta | `ui/src/components/equipments/equipment-type-meta.tsx`                                                                         | `camera_presets` among the camera signals                                                    |
| UI        | `CameraPanel.tsx`, `cameras/CameraMoveArrows.tsx`, `cameras/CameraZoom.tsx`, `cameras/CameraPresets.tsx`, `lib/camera-move.ts` | As above                                                                                     |
| i18n      | `ui/src/i18n/locales/{en,fr}.json`                                                                                             | `cameras.move.*`, `cameras.zoom.*`, `cameras.presets.*`, `category.camera_presets`           |
| Docs      | user equipments EN/FR, plugin development EN/FR                                                                                | Docs delta                                                                                   |
| Index     | `docs/specs-index.md` + `.fr.md`                                                                                               | Row 261                                                                                      |
