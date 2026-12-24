# Spec 253: Faster camera pictures

- **Status**: implemented, shipped in v1.106.0
- **Related**: spec 133 (media proxy), spec 248 (last view blurred), spec 252 (dashboard tiles)

## Context

The maintainer found the thumbnails slow on 2026-12-24. Measured on three real cameras: each one is a 1920 x 1080 picture of 105 to 181 KB, read from the camera again at every page, in 0.5 to 0.9 s.

## Functional rules

- **FR1** While the app is open, a picture already seen shows at once on any page, then is refreshed. Past 10 minutes it does not: the blurred copy shows meanwhile (spec 248).
- **FR2** The server keeps the last picture of each camera for one minute. A page opens on it; a refresh, by time, by the button or on leaving the live view, reads the camera. Requests at the same moment share one read.
- **FR3** Tiles and rows ask for a thumbnail 480 pixels wide, the cards of the Cameras page 960. The page of a camera and the sheet of a tile get the full picture. On the same three cameras: 7 to 14 KB, and 19 to 43 KB, instead of 102 to 178.
- **FR4** Sharp pictures live in memory only, on the server as in the app, never on a disk. They are erased when the monitoring is turned off, and in the app on sign-out.
- **FR5** Where thumbnails cannot be made (an old processor, an unknown format), the full picture is sent.
- **FR6** Without parameters, the route behaves as before: a full picture, read from the camera. It must now arrive whole within 10 seconds.

## Non-goals

- Reading the cameras when nobody is watching.
- The live view.
