# Plan: spec 251

- [x] Core: setting, notifier, page opened by a press
- [x] Camera's page, creation form
- [x] netatmo_camera declares its kinds (1.2.1)
- [x] Tests, docs, specs index
- [ ] On a real phone: a detection notifies, a press opens the camera
- [ ] Production: turn the switch on, remove the three lines added by hand

## Test Plan

| Module              | Scenario                                              | Expected                                     |
| ------------------- | ----------------------------------------------------- | -------------------------------------------- |
| `camera-notifier`   | Known kind                                            | Name, words in EN and FR, page of the camera |
| `camera-notifier`   | Kind not chosen, unknown, other data                  | Nothing                                      |
| `camera-notifier`   | Same kind twice, another kind, after the delay        | One, one more, one more                      |
| `camera-notifier`   | A push fails; stopped                                 | The next one goes out; nothing               |
| `equipment-manager` | No binding of the detection, defaults, kept, cleared  | As FR2 and FR4                               |
| `equipment-manager` | Disabled, other type, kind not reported, no detection | Nothing sent; refused                        |
| `equipments` route  | Valid and malformed bodies                            | 200; 400                                     |
| `CameraNotify`      | On, kinds, delay, last kind removed                   | Saved each time; off                         |
| `CameraNotify`      | One kind, refusal, no device                          | No choice; back with the reason; link        |
| `push-handler`      | Two notifications, press with and without a page      | No tag; page opened, or the dashboard        |
| By eye              | Phone and computer, creation form                     | As the captures                              |
