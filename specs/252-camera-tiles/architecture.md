# Architecture: spec 252

UI only.

- `CameraPicture` draws what a tile shows (picture, blurred last view, or icon) for `EquipmentWidget` and `MobileWidgetCard`.
- `EquipmentWidget` uses `useCameraMonitoring` and `Switch`, as the Cameras page does.
- `camera` joins `needsDetailSheet`. `EquipmentDetailSheet` shows `CameraPanel` with `bare` (no card, no title), fetched when a camera opens so that the first load keeps its budget (#1187).
- The sheet gives no `annexId` to `CameraPanel`: it words the refusals itself, which only the page of an equipment does elsewhere (spec 230).
