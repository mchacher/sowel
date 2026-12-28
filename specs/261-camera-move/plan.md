# Implementation Plan — Spec 261

## Slices

### Slice A — The categories

- [x] A.1 — 4 order categories and `camera_presets` in both type unions; EN/FR category label.
- [x] A.2 — Auto-binding lists (`bindingUtils.ts`) and the camera signals (`equipment-type-meta.tsx`).

### Slice B — The controls

- [x] B.1 — `lib/camera-move.ts` and its tests.
- [x] B.2 — `CameraMoveArrows`, `CameraZoom`, `CameraPresets` (texts EN/FR).
- [x] B.4 — "Detection by the camera" switch (FR6b).
- [x] B.3 — `CameraPanel` / `CameraView`: bindings, busy, failure line, delayed refresh, digital zoom.

### Slice C — Docs

- [x] C.1 — User docs EN/FR, plugin docs EN/FR, specs index EN/FR.

### Slice D — After the review

- [x] D.1 — Moves and positions sent once, never late (FR8), with the real managers.
- [x] D.2 — The zoomed picture and the phone's sheet; touch sizes; nothing overlaps from 320 px.
- [x] D.3 — `camera_detection_enabled`, `CAMERA_MOVES` shared, "unknown", bindings list.

## Test Plan

| Module                        | Scenario                                                                 | Expected                                                                       |
| ----------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| camera-move                   | directions, `enumValues` missing or empty                                | `[up, down, left, right]`                                                      |
| camera-move                   | directions, `["right", "left", "zoom_in"]`                               | `[left, right]`                                                                |
| camera-move                   | directions, unknown word                                                 | ignored                                                                        |
| camera-move                   | optical zoom with both / one / none                                      | true / false / false                                                           |
| camera-move                   | `cameraPresets` of a good list, of junk, of rows without id              | rows kept / `[]` / bad rows skipped                                            |
| camera-move                   | `nextZoom` 1→2→4, 4 stays, 2→1, 1 stays                                  | as said                                                                        |
| camera-move                   | `clampPan` at ×1, ×2 inside, ×2 past the edge                            | 0 / unchanged / clamped                                                        |
| camera-move                   | `presetNameValid` "", " ", 33 chars, "Portail"                           | false, false, false, true                                                      |
| bindingUtils                  | camera + each new order category                                         | relevant                                                                       |
| bindingUtils                  | light + `move_camera`                                                    | not relevant                                                                   |
| CameraPanel                   | no new binding                                                           | no arrow, no positions; the digital zoom is there                              |
| CameraPanel                   | `move_camera` `["left","right"]`                                         | two arrows, labelled                                                           |
| CameraPanel                   | press "left"                                                             | `onExecuteOrder(alias, "left")` once; every control disabled until it resolves |
| CameraPanel                   | press succeeds on the snapshot                                           | refresh called after 1 s, not before (fake timers)                             |
| CameraPanel                   | press fails                                                              | its reason in the message line; controls enabled again                         |
| CameraPanel                   | optical zoom `+`                                                         | sends `zoom_in`                                                                |
| CameraPanel                   | digital zoom `+` twice, then `−`                                         | level shown ×2, ×4, ×2; `+` disabled at ×4; nothing sent                       |
| CameraPanel                   | positions listed, press one                                              | `onExecuteOrder(goAlias, id)`; refresh after 3 s                               |
| CameraPanel                   | save "Portail"                                                           | `onExecuteOrder(saveAlias, "Portail")`; Save disabled for a blank name         |
| CameraPanel                   | delete, confirmed / cancelled                                            | sends the id / sends nothing                                                   |
| CameraPanel                   | monitoring false                                                         | no arrow, no zoom, no positions                                                |
| CameraPanel                   | detection switch bound, off, switched on                                 | `onExecuteOrder(detectAlias, true)`; switch on while it runs                   |
| CameraPanel                   | detection order fails                                                    | reason shown, switch back to off                                               |
| CameraPanel                   | detection order succeeds, camera reports later                           | switch stays on the value asked                                                |
| CameraPanel                   | digital zoom, camera off then on                                         | back to x1                                                                     |
| CameraTile (sheet)            | arrows and detection switch bound, spot light too                        | arrows and both switches shown, no spot light                                  |
| CameraPanel                   | detection off, monitoring on                                             | the picture still shows                                                        |
| CameraPanel                   | detection order without its reading                                      | "unknown"                                                                      |
| CameraPanel in the sheet      | drag down, zoomed / at x1                                                | sheet stays / closes                                                           |
| CameraPanel                   | positions row on a phone                                                 | each control 44 px high                                                        |
| camera-orders (real managers) | move, go, save, delete fail once                                         | one attempt each; monitoring two                                               |
| camera-orders                 | sent while the integration, then the camera, is away                     | none sent again; monitoring is                                                 |
| camera-orders                 | feed                                                                     | no line for a step, one for each position order                                |
| format                        | a list of positions in the bindings list                                 | their names, never `[object Object]`                                           |
| bindingUtils                  | camera + `set_camera_detection_enabled`, data `camera_detection_enabled` | relevant                                                                       |

The core scenario (a press sends the order once) is seen failing on broken code once.

## Validation Plan

- `npm run validate`
- `check-specs-complete`, `check-specs-index folders`, `check-docs-parity`, `check-docs-impact`
- Manual, on the real EZVIZ cameras (plugin declaring the categories), with the owner's yes: a step
  left and right, the digital zoom, recall a position, save one and delete it; on a phone too.
