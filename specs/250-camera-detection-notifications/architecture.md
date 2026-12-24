# Architecture: spec 250

No table, no event, no route. The change is in `NotificationPublishService`.

A device data that arrives with the same value already goes through to `equipment.data.changed`. The integration writes a detection only when a new one happens, so each arrival is a detection. The service dropped it because the value had not changed.

| File                                            | Change                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `notifications/notification-publish-service.ts` | `isDetection` reads the category of the binding when the value arrives, so a binding added later counts. `notifyDetection` keeps the last time sent by mapping and kind. |
| `notifications/detection-words.ts`              | The kinds, and their words in both languages                                                                                                                             |

The words are sent through `localized` of `NotificationContent`, which web-push already reads for each user.
