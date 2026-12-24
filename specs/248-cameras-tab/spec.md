# Spec 248: Cameras tab

- **Status**: implemented, shipped in v1.103.0
- **Related**: spec 133 (camera equipment), spec 196 (navigation), spec 208 (phone bar), issue #1264

## Context

A camera is an equipment of a room (spec 133). To look at the cameras of a house, one has to know in which room each one is. On the phone, the dashboard tile of a camera shows an icon and no picture.

A camera whose monitoring is off serves no picture (measured on a Netatmo Indoor Camera Advance, 2026-12-24: HTTP 500). Sowel shows « Snapshot unavailable » in red with a retry button, as for a fault.

The maintainer chose this design on 2026-12-24, on a clickable mockup.

## Goals

1. One place that shows every camera of the house, one tap away on a phone.
2. A camera stays an equipment of its room: nothing moves, nothing to configure.
3. A camera switched off by the household does not look broken.

## Non-goals

- Live view in the list. It stays on the camera's page.
- A picture in the phone dashboard tile: the tile would only show a narrow strip of it. The tab replaces that need.
- Choosing or reordering the tabs.

## Functional rules

- **FR1** `/cameras` lists the enabled `camera` equipments, in the order of the rooms, then by name. Any signed-in user can open it.
- **FR2** Each card has the picture (refreshed every 30 s), its age, the name, and the monitoring (FR11) when the camera has that order, its room otherwise. The picture opens the camera's page, whose back link returns to Cameras.
- **FR3** The phone bar has a Cameras tab when the house has at least one enabled camera. The bar holds five tabs at most, « Plus » included.
- **FR4** When the house has both cameras and energy data, Modes leaves the bar and becomes the first entry of « Plus ». Otherwise it stays in the bar. Without a camera, nothing changes.
- **FR5** On a computer, the sidebar has a Cameras entry after Maison under the same condition. Modes stays where it is.
- **FR6** The Cameras tab stays selected on a camera's page opened from it.
- **FR7** While a camera reports its monitoring off, every view says so in a neutral colour: words on the Cameras page and the camera's page, an icon on the dashboard tile (computer) and the room's row. No picture is fetched, and none is shown sharp, even from a camera that would still serve one. A live view in progress stops. (Amended 2026-12-24 with FR12. Before, a picture still served was shown.)
- **FR8** A change of monitoring asks for a new picture at once.
- **FR9** The last detection is written in the user's language: person, animal, vehicle, movement. An unknown kind is shown as the camera sent it.
- **FR10** An order that fails says why under the camera.
- **FR11** Monitoring is a switch, with its state in words and a shield beside it. The switch moves at once, and the words say « Turning on » or « Turning off » until the camera reports the state asked. After 70 s without it (longer than a one-minute poll), the switch returns to the reported state and a line says that the camera did not confirm. It can be turned back while it waits, and then holds the last order for 5 s, since the first one may still show up. (Amended 2026-12-24, after the first day in production: the button wrote the state in green, looked like a label, and did not move until the next poll. The maintainer pressed it three times.)
- **FR12** Behind the words of FR7 is the camera's last view, blurred and darkened. Each picture received leaves a copy 32 pixels wide in the browser's storage, one per camera, on that device only; signing out erases them. The same blurred view, without the words, fills the frame until the first picture arrives, at opening or once monitoring is back. Without a copy, the ground stays grey. (The maintainer chose this level among three on a mockup, 2026-12-24.)

## Edge cases

| Case                                         | Behaviour                                                        |
| -------------------------------------------- | ---------------------------------------------------------------- |
| No camera, `/cameras` opened by its address  | « No camera », with how one gets there                           |
| Camera without the monitoring order          | No switch                                                        |
| Camera that does not report its monitoring   | « Monitoring unknown », never « off »; a failure stays a failure |
| Camera switched back on                      | No fault while it wakes up: Sowel retries for about 12 s         |
| Equipments that could not be loaded          | The reason, not « No camera »                                    |
| Camera whose room is not loaded              | Listed last, without a room                                      |
| Refresh that fails after a picture was shown | The last picture stays, its age tells how old it is              |

## Acceptance criteria

- [x] AC1 The four combinations of cameras and energy give the tabs of FR3 and FR4.
- [x] AC2 Modes opens from « Plus » when it left the bar.
- [x] AC3 The page shows picture, room and monitoring, and switches the monitoring.
- [x] AC4 Monitoring off without a picture is said in words, without a retry; a fault keeps its retry.
- [x] AC5 The camera's page returns to Cameras, with the tab selected.
- [x] AC7 The switch moves at once, waits, returns when nothing comes or the order fails, and follows the camera afterwards.
- [x] AC8 Monitoring off: no fetch, the blurred last view, and the sharp one from before the cut never returns.
- [ ] AC6 Checked on a real installation with three Netatmo cameras.

## Docs delta

- `docs/user/equipments.md` and `.fr.md`: the Cameras page, the monitoring-off notice.
- `docs/user/modes.md` and `.fr.md`: where Modes is on a phone.
- `docs/user/dashboard.md` and `.fr.md`: where the pictures are.
- `design-system/components/mobile-tabbar.md`, `design-system/components.md`: the tab rule.
