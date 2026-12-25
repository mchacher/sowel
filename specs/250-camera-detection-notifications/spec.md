# Spec 250: Camera detection notifications

- **Status**: implemented, shipped in v1.105.0
- **Related**: spec 133 (cameras, detection bound on demand), spec 128 (reminders), spec 248 (Cameras page)

## Context

A camera reports what it sees as a text (`human`, `animal`, `vehicle`, `movement`). A notification on a text goes out only when the text changes, so two visitors an hour apart gave one notification, and its body was the raw word of the maker. The maintainer asked on 2026-12-24 for a notification at every detection, whatever the kind, to be adjusted with use.

## Goals

1. Every detection can notify, even when the same kind comes twice in a row.
2. The notification says what was seen, in the language of the reader.

## Non-goals

- The picture in the notification.
- Choosing the kinds that notify.
- Binding the detection by default: it stays a choice, for privacy (spec 133).
- A faster detection: that depends on the integration.

## Functional rules

- **FR1** A notification on a data of category `camera_detection` goes out at each detection, even when the value is the same as the one before.
- **FR2** The « Anti-spam » delay of the notification (5 minutes by default, 0 for none) applies to each kind apart: after an animal, a person still notifies at once. `human` and `person` are one kind, `motion` and `movement` too.
- **FR3** The title is the message typed in the settings. The body is « Person detected », « Animal detected », « Vehicle detected » or « Movement detected », in the language of the user for a push, in English on Telegram. A kind Sowel does not know is sent as it came.
- **FR4** Reminders (spec 128) do not apply: nothing says a detection is over.
- **FR5** The test of a publisher uses the same words.
- **FR6** Any other text keeps its behaviour: it notifies when it changes.

## Edge cases

| Case                               | Behaviour                                                    |
| ---------------------------------- | ------------------------------------------------------------ |
| Restart of Sowel                   | The delays start again from zero; no old detection is resent |
| Several kinds in one event         | One notification for each kind                               |
| A detection held back by the delay | Lost, not sent later                                         |
| Same detection on two publishers   | Each has its own delay                                       |
