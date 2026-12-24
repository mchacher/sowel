# Spec 251: Notifications from the camera's page

- **Status**: implemented, shipped in v1.106.0
- **Related**: spec 250 (a notification at every detection), spec 133 (detection on demand), spec 127 (push)

## Context

With spec 250, being told of a detection takes two settings in two places: bind the detection on the camera, then add a line in Administration, Notifications. The maintainer asked on 2026-12-24 for one setting on the camera's page, the same for every maker, kept in the core with nothing to see in Administration. The drawing was agreed on captures of the real pages.

## Goals

1. One switch on the camera's page is enough to be told of what it sees.
2. A new maker only needs its plugin.

## Non-goals

- The picture of the detection: the next step, once a real event of each model has been read.
- Telegram, and texts of one's own: Administration, Notifications still does both (spec 250).
- Notifications per person: every device that turned them on gets them.

## Functional rules

- **FR1** The page of a camera that can detect shows « Receive notifications » to an admin. It is off at first.
- **FR2** Turned on, it tells of everything the camera can detect, at most once every five minutes for each kind. The kinds and the delay (1, 5, 15 or 60 minutes) are chosen under the switch. With no kind left, it is off.
- **FR3** Only the kinds the camera reports are offered. A camera with a single kind has no choice of kind. When the integration does not say, the four are offered.
- **FR4** The detection needs no binding, and no line appears in Administration. The page shows the last detection when it is bound or when the notifications are on.
- **FR5** The notification bears the name of the camera and « Person detected », « Animal detected », « Vehicle detected » or « Movement detected », in the language of each user. It goes to every device that turned notifications on in My account. A press opens the camera.
- **FR6** The same switch is asked when a camera is added, off, once a device that can detect is chosen.
- **FR7** When none of the devices of the user has notifications on, the setting says so, with a link to My account.
- **FR8** Notifications no longer replace one another on the phone: they shared one tag. Only the reminders of a same notification (spec 128) still do, and each one rings.

## Edge cases

| Case                                                | Behaviour                                                        |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| Camera disabled                                     | Nothing is sent; the setting is kept                             |
| Camera of an annex                                  | No switch: it is set on the box                                  |
| Equipment changed to another type                   | The setting is cleared                                           |
| Also a line on the detection in Administration      | Both send: remove one                                            |
| Restart                                             | The delays start again from zero; no old detection is sent again |
| Detection of a kind that was not chosen, or unknown | Nothing is sent                                                  |
