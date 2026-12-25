# Plan: spec 250

- [x] Service: each detection, delay by kind, no reminder
- [x] Words in both languages, test publish
- [x] Tests, docs, specs index
- [ ] On real cameras: bind the detection, add the notifications, walk past

## Test Plan

| Module                         | Scenario                               | Expected                       |
| ------------------------------ | -------------------------------------- | ------------------------------ |
| `notification-publish-service` | Same kind at 0, 4 and 5 minutes        | Sent, held back, sent          |
| `notification-publish-service` | Animal, human, animal, person, vehicle | One for each kind              |
| `notification-publish-service` | Delay of 0                             | All sent                       |
| `notification-publish-service` | Known kind, unknown kind               | Words in EN and FR; as it came |
| `notification-publish-service` | Reminder set on the mapping            | One notification, no reminder  |
| `notification-publish-service` | Test of the publisher                  | Same words                     |
| `notification-publish-service` | Repeated value of another category     | One notification, as before    |
