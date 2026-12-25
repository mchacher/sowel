# Plan: spec 248

- [x] `phone-tabs.ts`, `cameras.ts`
- [x] Snapshot hook: `takenAt`, monitoring, blob lifetime
- [x] Shared button and notice, used by the four camera views
- [x] Page, route, phone bar, « Plus » menu, sidebar, top bar title
- [x] Texts in English and French
- [x] Tests, docs, specs index

## Test Plan

| Module                   | Scenario                                                | Expected                                            |
| ------------------------ | ------------------------------------------------------- | --------------------------------------------------- |
| `phone-tabs`             | The four combinations of energy and cameras             | Tabs of FR3 and FR4, four at most beside « Plus »   |
| `cameras`                | List with a disabled camera, another type, two rooms    | Enabled cameras, by room then name                  |
| `cameras`                | Room not loaded                                         | Listed last, without a room                         |
| `cameras`                | Monitoring true, false, null, absent                    | Off only for false                                  |
| `cameras`                | Known and unknown detections                            | Translated, or as sent                              |
| `useCameraSnapshot`      | Picture received                                        | Dated                                               |
| `useCameraSnapshot`      | Monitoring changes, the fetch fails, then works         | Refetched; the shown picture is not revoked early   |
| `useCameraSnapshot`      | Switched back on: wakes up late, or never               | No fault, then the picture; fault after the retries |
| `useCameraSnapshot`      | Another camera, whose fetch fails                       | Not the first one\'s picture                        |
| `CamerasPage`            | Monitoring unknown; equipments not loaded               | Unknown, both orders reachable; the reason          |
| `CameraPanel`            | Order refused, own camera and annex                     | Reason said once                                    |
| Dashboard tile, room row | No picture, monitoring off and on                       | Sign for one only                                   |
| `CamerasPage`            | Nominal                                                 | Picture, room, monitoring; no private address       |
| `CamerasPage`            | No picture, monitoring off and on                       | Notice for one, fault for the other                 |
| `CamerasPage`            | Monitoring off, picture served                          | Picture                                             |
| `CamerasPage`            | Monitoring switched, order refused, order absent        | Order sent; reason shown; room, no switch           |
| `useCameraMonitoring`    | Reported, never reported, refused, turned back, unknown | State asked at once, then the camera's own          |
| `CamerasPage`            | Picture pressed, no camera                              | Camera's page with its origin; empty state          |
| `CameraPanel`            | No picture, monitoring off and on                       | Notice without retry; fault with retry              |
| `AppLayout`              | No camera, cameras only, cameras and energy             | Bar and « Plus » menu                               |
| `AppLayout`              | Camera's page opened from the tab, from its room        | Tab selected, or not                                |
| `Sidebar`                | House with a camera                                     | Cameras and Modes both there                        |
