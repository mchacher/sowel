# Spec 252: Camera tiles on the dashboard

- **Status**: implemented, shipped in v1.106.0
- **Related**: spec 248 (Cameras page, last view blurred), spec 196 (tiles and taps)

## Context

On a phone, the tile of a camera was a grey icon and a tap did nothing. On a computer it had the picture, with no way to act. The maintainer approved the renders of the real pages on 2026-12-24.

## Functional rules

- **FR1** The picture fills the tile, on a phone as on a computer, refreshed every minute. With monitoring off, the last view is blurred under the crossed-out shield (spec 248).
- **FR2** On a phone, a tap opens a sheet: the picture, the live view, the monitoring switch, the last detection. The siren and the spot light stay on the page of the camera. The tile itself never switches the monitoring: a tap meant to look must not turn a camera off.
- **FR3** On a computer, the switch is on the tile, and the picture opens the page of the camera.
- **FR4** Nothing acts while the dashboard is edited, nor on a disabled camera. A camera that takes no order shows its state without a switch. A failed order says why, on the tile and in the sheet.

## Non-goals

- A faster picture: a separate change.
