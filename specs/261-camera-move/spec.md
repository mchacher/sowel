# Spec 261 — Move, zoom, saved positions and own detection on a camera's page

## Context

Many home cameras can turn: pan (left, right) and tilt (up, down); some zoom; most remember a few
positions ("viewpoints", "presets") the owner returns to in one press. Their maker's app shows
arrows on the picture, a zoom and the saved positions. Sowel's `camera` type (spec 133) has none of
these, so a plugin that can move a camera (EZVIZ, Tapo, Reolink, ONVIF...) has nowhere to put those
orders: they reach no page, and the owner goes back to the maker's app to look at another corner of
the garden.

## Goals

1. A plugin declares that a camera can move, zoom and recall saved positions, with order and data
   categories the core and the UI know.
2. On the camera's picture, arrows aim the camera: one press, one small step.
3. Every camera picture can be zoomed: by the camera when it zooms, otherwise in the browser.
4. The saved positions show under the picture: a press goes there; the current view can be saved
   under a name; a position can be deleted.
5. The camera's own detection can be turned on and off from its page, without hiding
   the picture.

## Non-Goals

- Keeping the camera moving while an arrow is held (start / stop). A lost connection during a hold
  would leave it turning to its stop; one step per press needs no stop.
- Renaming a saved position (delete it and save it again), reordering them, their thumbnails.
- Patrols, auto-tracking, tap-to-aim on the picture.
- Arrows, zoom and positions on the dashboard tile and on the Cameras page (spec 248). They open
  the camera's page or sheet, which have them.
- Keyboard arrows, pinch-to-zoom gestures.
- A new order route: the existing one, its checks and its rights apply. Only the retries change
  (FR8). The core does not check enum membership (`order-value-shape.ts`): the plugin refuses a
  value it does not know.

## Functional Requirements

### FR1 — The `move_camera` order category

A new `OrderCategory`, `move_camera`: an `enum` order whose value is one of `up`, `down`, `left`,
`right`, `zoom_in`, `zoom_out`. One order moves the camera one small step in that direction, or
zooms it one step. The plugin picks the size of the step. The order's `enumValues` list what the
camera accepts (a camera that only pans lists `left` and `right`; one that zooms adds `zoom_in`
and `zoom_out`). A missing or empty list means the four directions, no zoom.

### FR2 — Saved positions: one data, three orders

- Data category `camera_presets`, type `json`: the saved positions, an array of
  `{ "id": string, "name": string }`, in the order to show. An empty array: none saved.
- `go_to_camera_preset` (`text` order): the value is a position's `id`; the camera goes there.
- `save_camera_preset` (`text` order): the value is a name (1 to 32 characters); the camera saves
  its current view under it. The plugin publishes the new list.
- `delete_camera_preset` (`text` order): the value is a position's `id`. The plugin publishes the
  new list.

The plugin makes the names it publishes distinct (two "Untitled" become "Untitled 1",
"Untitled 2").

### FR3 — Bound when the camera is created

Creating a camera equipment from a device binds its `move_camera`, `go_to_camera_preset`,
`save_camera_preset` and `delete_camera_preset` orders and its `camera_presets` data with the
others, as `set_camera_monitoring` is. Moving a camera changes what it sees, not what it records or
sends: unlike the light and the siren, it needs no opt-in. An existing equipment gets them by
"Add binding", as for any binding.

### FR4 — Arrows on the picture

When the camera has a bound `move_camera` order, its picture (snapshot or live view) shows one arrow
per accepted direction, on the middle of the matching edge: up on the top edge, left on the left
edge... The arrows are round, half-transparent buttons over the picture, at least 44 px on a phone,
with a label for screen readers ("Move the camera left").

### FR5 — Zoom

Every camera picture has a `−` and a `+` button in its bottom-right corner, with the zoom level
in the top-right corner when it is not ×1 (between the buttons, it would push `−` under the down
arrow on a phone).

- When the bound `move_camera` order accepts `zoom_in` and `zoom_out`, they send those orders
  (optical zoom); no level is shown, the camera knows it.
- Otherwise the zoom is done in the browser (digital zoom): ×1, ×2, ×4. Above ×1 the picture can
  be dragged to look at another part of it, never past its edges. `−` at ×1 and `+` at ×4 are
  disabled. The level resets to ×1 when the camera is turned off. It does not move the camera and
  sends nothing. In the phone's sheet, a drag that starts on a zoomed picture never moves nor closes
  the sheet; at ×1 it does, as anywhere on the sheet.

From 320 px wide, page and sheet, no two buttons on the picture touch.

### FR6 — Saved positions under the picture

When `go_to_camera_preset` and `camera_presets` are bound, a "Positions" row lists one button per
position, by name (a position with an empty name shows "Saved position <id>"). A press sends
`go_to_camera_preset` with its id.

- When `save_camera_preset` is bound, a "Save this view" button opens a name field (32 characters
  at most, not empty) with "Save" and "Cancel"; "Save" sends the name.
- When `delete_camera_preset` is bound, an "Edit" toggle shows a × on each position; a press asks
  for confirmation ("Delete the position <name>?"), then sends its id.
- With no position saved, the row says so and still offers "Save this view".

### FR6b — The switch of the camera's own detection

Many cameras turn their detection on and off apart from the camera itself (EZVIZ "alarm notify",
Reolink "push"...). The `camera_monitoring` switch cannot carry it: off, it means the
camera is off, and the page hides the picture (spec 248). Two new categories carry it:

- data `camera_detection_enabled` (`boolean`): the camera's own detection is on. A state, not to be
  confused with `camera_detection` (spec 133), which is one detection;
- order `set_camera_detection_enabled` (`boolean`).

When `set_camera_detection_enabled` is bound, the panel shows a second switch, "Detection by the
camera", next to the monitoring one: the label tells it from Sowel's own notifications (spec 251),
which may stop with it since the camera reports nothing any more. Without a reading, it says
"Detection by the camera: unknown", as monitoring does. It behaves as the monitoring switch does (spec 248, `useCameraMonitoring`): it
moves at once and shows the value asked until the camera reports it, which a polled camera does
at its next poll; without a report within 70 s it goes back to the reported value and says so. A
failure shows its reason in the message line and the switch goes back. It never hides the picture, and it stays shown when monitoring is off. Both are bound when
the camera is created, like the monitoring switch.

### FR7 — While an order runs, and after it

Arrows, optical zoom and positions share one "busy" state: while one of their orders runs, they are
disabled, so that presses do not pile up behind a slow cloud. When it succeeds:

- in live view, nothing else: the stream shows the camera turning, with its own delay;
- on the snapshot, the picture is read again from the camera, 1 s after a step or a zoom, 3 s after
  going to a position (a longer move).

When it fails, the panel's existing message line says why (the same wording as a failed monitoring
switch), and the controls come back.

All of it is hidden when monitoring is off (the picture is hidden too). The arrows and the zoom are
also hidden while the picture area shows an error; the positions row stays, since going to a
position can be what brings the view back. The positions row is in every place that shows the camera's panel: the equipment's
page and the sheet of its dashboard tile (spec 252), like the arrows and the zoom.

### FR8 — Sent once, never late

`move_camera` and the three orders on saved positions are presses, as a remote key is (spec 256):

- one attempt: a failure is not tried again 2 s later, the first attempt may have moved the camera;
- never held for an integration or a device that comes back, never followed, no alarm on them;
- in the activity feed, a step leaves no line; going to a position, saving and deleting one leave a
  line that names the action, not the id.

`set_camera_detection_enabled` is a state: it is retried and confirmed as monitoring is.

## Acceptance Criteria

- [x] `move_camera`, `go_to_camera_preset`, `save_camera_preset`, `delete_camera_preset` are
      `OrderCategory`s and `camera_presets` a `DataCategory`, in `src/shared/types.ts` and
      `ui/src/types.ts`, with EN and FR labels.
- [x] Creating a camera from a device that has them binds them.
- [x] Arrows: those of `enumValues` (four when missing), on the picture, page and sheet; none
      without the binding (no change for the cameras of today).
- [x] Optical zoom when `zoom_in` and `zoom_out` are accepted; otherwise digital ×1/×2/×4 with drag.
- [x] Positions: one button per position; go, save (name checked), delete (confirmed).
- [x] "Detection by the camera" switch: shown with `set_camera_detection_enabled`, sends the value asked, shows
      the asked value while it runs, goes back on failure, never hides the picture.
- [x] One busy state; a fresh snapshot 1 s after a step or zoom, 3 s after a position; a failure
      shows its reason.
- [x] Monitoring off: no arrow, no zoom, no positions; digital zoom back to ×1.
- [x] A step or a position order that failed is never sent again: not after 2 s, not when the
      integration or the camera comes back.
- [x] A zoomed picture dragged down does not close the phone's sheet.
- [x] User docs (EN, FR) and plugin docs (EN, FR) describe them.

## Edge Cases

- `enumValues` with an unknown word: ignored (no button for it).
- `camera_presets` not an array, or rows without a string `id`: those rows are skipped; nothing at
  all is a list of none.
- Two positions with the same name: both are shown (the plugin should make them distinct).
- The camera does not answer: the order fails, its reason shows, the controls come back.
- Saving a name of only spaces, or over 32 characters: "Save" stays disabled.
- An annex's camera (spec 230): the orders go to the annex like any other; nothing special.
- A user who may not order this equipment: the route refuses as today, the reason shows.

## Docs Delta

| Page (EN and FR)                                  | Change                                                                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/user/equipments.md` + `.fr.md`, Cameras     | Move, zoom, saved positions and the switch of the camera's own detection in the controls; how the arrows, the zoom and the positions work; bound at creation                                                                     |
| `docs/technical/plugin-development.md` + `.fr.md` | A paragraph "Moving cameras": `move_camera` and its six words, `enumValues`, one small step per order; `camera_presets` and the three preset orders, distinct names; `camera_detection_enabled` / `set_camera_detection_enabled` |

Screenshots to retake: none (the camera pages of the docs have no screenshot).
