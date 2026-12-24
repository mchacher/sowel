# Architecture: spec 251

## Data

Migration 056: `equipments.camera_notify`, JSON `{ kinds, throttleMs }`, NULL when off.

`EquipmentWithDetails.cameraDetection` (`dataId`, `kinds`, `last`) is read from the data of category `camera_detection` of the device behind the camera, whichever of its data is bound.

## API

`PUT /api/v1/equipments/:id` takes `cameraNotify: { kinds?, throttleMs? } | null`. An absent field takes its default, so `{}` turns everything on. 400 on another type, on a camera without detection, or when it reports none of the kinds.

## Contract of the plugins

The `camera_detection` data declares the kinds in `enumValues`, in the maker's words: `human` and `person` are one kind, `motion` and `movement` too. netatmo_camera does from 1.2.1.

## Code

| File                                         | Role                                                           |
| -------------------------------------------- | -------------------------------------------------------------- |
| `src/shared/camera-detection.ts`             | Kinds, setting, words of the makers                            |
| `src/notifications/camera-notifier.ts`       | From `device.data.updated` to the push, with the delay by kind |
| `src/equipments/equipment-manager.ts`        | Stores the setting, finds the cameras behind a detection       |
| `src/notifications/channels/`                | `url` in the content, passed on by web-push                    |
| `ui/public/push-handler.js`                  | No shared tag; a press opens `url`                             |
| `ui/src/components/cameras/CameraNotify.tsx` | The setting, and its switch for the creation form              |

Not started in shadow mode, like the notification service.
