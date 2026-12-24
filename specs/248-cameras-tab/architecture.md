# Architecture: spec 248

UI only. No table, no route, no event, no change to the plugin contract.

## Pieces

| File                                                  | Role                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `ui/src/lib/phone-tabs.ts`                            | `phoneTabs({ energy, cameras })`: the tabs of the bar. The « Plus » menu shows Modes when it is absent |
| `ui/src/lib/cameras.ts`                               | `isUsedCamera`, `listCameras`, `isMonitoringOff`, `detectionLabel`                                     |
| `ui/src/pages/CamerasPage.tsx`                        | The page, its own chunk                                                                                |
| `ui/src/components/cameras/CameraCard.tsx`            | One camera: picture, age, name, room, monitoring                                                       |
| `ui/src/components/cameras/useCameraMonitoring.ts`    | What the switch shows: asked, reported, waiting, never confirmed                                       |
| `ui/src/components/cameras/CameraMonitoringState.tsx` | The state in words, with its shield                                                                    |
| `ui/src/components/cameras/CameraOffNotice.tsx`       | « No picture », in words or as an icon                                                                 |
| `ui/src/hooks/useCameraSnapshot.ts`                   | `takenAt`, a new picture when monitoring changes                                                       |

`AppLayout` and `Sidebar` read the equipments store, which the layout already loads. The selectors return a boolean, so a data change does not redraw the navigation.

## Decisions

- **Modes gives way, not Energy.** The maintainer's choice. Modes keeps its place whenever there is room for it.
- **The notice needs both signs**: monitoring reported off and no picture. Another brand may serve a picture with monitoring off, and hiding it would be wrong.
- **The picture's blob outlives a refresh.** The hook used to revoke it as soon as a refresh began, while the page still showed its address: a component mounted at that moment would have drawn a broken picture. It is now revoked when replaced, or when the component goes.
- **The tab is selected from `state.from`** (`lib/equipment-origin.ts`), which already carries where an equipment page was opened from. The sidebar keeps placing that page under its room (spec 196).
