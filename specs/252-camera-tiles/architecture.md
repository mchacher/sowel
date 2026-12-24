# Architecture: spec 252

UI only.

- `CameraPicture` draws what a tile shows (picture, blurred last view, or icon) for `EquipmentWidget` and `MobileWidgetCard`.
- `EquipmentWidget` uses `useCameraMonitoring` and `Switch`, as the Cameras page does.
- `camera` joins `needsDetailSheet`. `EquipmentDetailSheet` shows `CameraPanel` with `bare` (no card, no title), fetched when a camera opens so that the first load keeps its budget (#1187).
- `useCameraSwitch` holds the switch and the words of a failure for the Cameras page and the tile, an annex's camera included (spec 230).
