# Spec 244: Miele washing machine

Status: draft, for the maintainer's review before any registry change.
Issue: mchacher/sowel#1503.

## Context

No official plugin covers Miele appliances. Miele offers a cloud API for third parties (OAuth2, live events), which Home Assistant already uses. The first machine is a WCH870 washing machine with TwinDos (automatic detergent dosing from two containers).

Sowel already has the `appliance` equipment type, added by spec 044 for a Samsung washer. It is nearly enough. Four gaps show up with a second maker:

- A run state published as `appliance_state` is not bound automatically to an `appliance`, whose list is `generic` and `energy` only. The SmartThings plugin publishes that category too.
- The dashboard icon picker offers no washing machine, and an appliance tile ignores the icon chosen for it.
- The phase labels are written in French in `AppliancePanel.tsx` and cover three phases.
- Nothing shows the detergent levels or what a cycle used.

## Goals

1. A community plugin, `sowel-plugin-miele`, that publishes a Miele washing machine as a device: state, program, phase, times, door, consumption, detergent levels.
2. An `appliance` equipment that works with any maker's washing machine, with no Miele-specific code in Sowel.
3. A washing machine icon in the dashboard picker.

## Non-Goals

- Commands (start, pause, stop, power, program choice). Version 1 is read-only, like spec 044. Remote start usually needs Mobile Start or remote control enabled on the machine first.
- Other Miele appliances. The plugin ignores them in version 1.
- A new equipment type or a new data category.
- A low-detergent alarm: the existing `state-watch` recipe is the place to look first.

## Functional Requirements

### FR1: Connection

- Settings: `client_id`, `client_secret` (password), `redirect_uri`. The user gets the first two from the Miele developer portal.
- The existing OAuth button and callback route are used (`getOAuthUrl`, `handleOAuthCallback`). Scopes: `openid` and `mcs_thirdparty_read`. The write scope is not requested.
- Access and refresh tokens are kept in the plugin's own settings. The refresh token is replaced whenever the answer carries a new one. Only one refresh runs at a time: Miele limits the number of access tokens and may deactivate a client that asks for too many.
- A refused refresh puts the integration in error, with a status detail (spec 216) asking the user to connect again. It is not retried in a loop.

### FR2: Updates

- The plugin reads all devices once at start, then listens to the event stream for all devices (one connection).
- The server sends a ping when nothing else was sent for 20 s. With no data for 120 s, the plugin closes the stream and opens a new one.
- Reconnection waits longer after each failure, up to 5 minutes, and also after an HTTP 503 (Miele's rate limit). Each reconnection reads all devices again, so a change missed meanwhile is caught.
- Detergent levels have their own endpoint and are not known to be in the stream. They are read at start, every 30 minutes, and when a cycle ends.

### FR3: Device data

One device per washing machine. All keys are maker-neutral, and the first six are those of the SmartThings plugin.

| Key                  | Type    | Category          | Unit | Source and meaning                                                      |
| -------------------- | ------- | ----------------- | ---- | ----------------------------------------------------------------------- |
| `state`              | enum    | `appliance_state` |      | `status`, see FR4                                                       |
| `job_phase`          | enum    | `generic`         |      | `programPhase`, see FR5                                                 |
| `progress`           | number  | `generic`         | %    | `elapsedTime / (elapsedTime + remainingTime)`; 100 when finished        |
| `remaining_time`     | number  | `generic`         | min  | `remainingTime` ([hours, minutes])                                      |
| `remaining_time_str` | text    | `generic`         |      | Same, `HH:MM`                                                           |
| `energy`             | number  | `energy`          | Wh   | Energy used since the previous reading, see FR6                         |
| `program`            | text    | `generic`         |      | Localized name from `ProgramID`                                         |
| `spin_speed`         | number  | `generic`         | rpm  | `spinningSpeed`                                                         |
| `door_open`          | boolean | `generic`         |      | `signalDoor`. Not `contact_door`: a zone would count it as an open door |
| `failure`            | boolean | `generic`         |      | `signalFailure`                                                         |
| `cycle_energy`       | number  | `generic`         | kWh  | `ecoFeedback.currentEnergyConsumption`, as the machine reports it       |
| `cycle_water`        | number  | `generic`         | L    | `ecoFeedback.currentWaterConsumption`                                   |
| `detergent_level_1`  | number  | `generic`         | %    | `twinDosContainer1FillingLevel`                                         |
| `detergent_level_2`  | number  | `generic`         | %    | `twinDosContainer2FillingLevel`                                         |

A value of `null` or `-32768` means "not available" and is never published as a number. The two detergent keys are declared only on a machine that reports at least one level.

### FR4: State

| Miele `status`                                              | `state`                                      |
| ----------------------------------------------------------- | -------------------------------------------- |
| 1 off                                                       | `off`                                        |
| 2 on, 3 programmed, 4 waiting to start, 10 idle, 12 service | `ready`                                      |
| 5 in use                                                    | `running`                                    |
| 6 pause, 11 rinse hold                                      | `paused`                                     |
| 7 program ended                                             | `finished`                                   |
| 8 failure                                                   | `failure`                                    |
| 9 program interrupted                                       | `interrupted`                                |
| 255 not connected                                           | device offline, `state` keeps its last value |

An unknown code is logged once and leaves `state` unchanged. `failure` and `interrupted` are new to the UI and get a label.

### FR5: Phase

The plugin turns Miele's numeric phase codes into neutral names: `none`, `pre_wash`, `soak`, `wash`, `rinse`, `rinse_hold`, `drain`, `spin`, `anti_crease`, `steam`, `drying`, `finished`. `none`, `wash`, `rinse` and `spin` are the names the panel already knows. Any other code is published as `other`. The labels move from `AppliancePanel.tsx` to the EN and FR locale files.

### FR6: Energy

Miele reports the energy of the current cycle in kWh and resets it. Sowel's `energy` category expects the Wh used since the last reading.

- The last cycle reading is kept in the plugin's settings, so a restart in the middle of a cycle loses nothing and counts nothing twice.
- A higher reading publishes the difference. A lower one means a new cycle: the plugin publishes the new reading.
- The very first reading is only a baseline.
- A machine that is off and no longer reports the cycle counts as zero, so the next cycle is counted from its start.
- The panel hides `energy` when `cycle_energy` is bound: the last difference means nothing next to the cycle's total.

A machine that also sits behind a metering plug has two sources for the same energy. The user binds one of them.

### FR7: Appliance equipment in Sowel

- `appliance_state` joins the categories bound automatically to an `appliance`. On an existing SmartThings washer, the state is then offered through the existing "missing bindings" path (#707). Nothing is bound without the user's action.
- The panel shows, when they are bound: program, phase, spin speed, door, cycle energy and water, and each detergent level.
- Detergent levels, energy and water stay visible when the machine is off: that is when the user refills it.

### FR8: Dashboard icon

- `CUSTOM_ICON_REGISTRY` gains `washing_machine`, a drawing in the style of the others with an `on` state, offered first for `appliance`.
- The appliance tile, on desktop and mobile, shows the chosen icon. With no choice, the tile looks as it does today.

### FR9: Appliance tile opens its panel

A click or a tap on an appliance tile opens a sheet with the content of the equipment page's panel (FR7), and the link to that page. Until now such a tile did nothing. In edit mode it still does nothing.

### FR10: Privacy

Miele uses the serial number as the device id. Sowel only gets a stable name made of the model and the last four digits (`Miele WCH870 1234`), because the core uses it as the source id and logs it. The plugin logs neither the full serial number, nor tokens, nor raw payloads.

## Acceptance Criteria

- [ ] AC1: after Connect, the WCH870 appears as a device with the FR3 data.
- [ ] AC2: a state change on the machine reaches Sowel through the stream, without waiting for a poll.
- [ ] AC3: the levels shown match those in the Miele app.
- [ ] AC4: a new `appliance` equipment on that device binds `state` with no manual step.
- [ ] AC5: over a full cycle, the sum of `energy` equals the machine's final figure, including with a plugin restart in the middle.
- [ ] AC6: the user can pick the washing machine icon, and the tile shows it on desktop and mobile.
- [ ] AC7: clicking the tile, on desktop and mobile, shows the detergent levels, also with the machine off.
- [ ] AC8: phases and states read in English and in French.
- [ ] AC9: a SmartThings washer already in use looks and works as before.
- [ ] AC10: with a revoked token the integration says to connect again, and makes no further token request.

## Edge Cases

- **Network or Miele cloud down**: the integration is disconnected, and its devices follow the existing availability rules (spec 116).
- **Consent without the machine**: Miele asks which appliances to share. With none, the status detail says so.
- **Machine that stops reporting when off**: its last values stay, and it goes offline when Miele says 255.
- **Recipe already publishing `state`** (spec 214, behind a metering plug): the alias is taken, so the machine's own state is offered as `state_2`. The user removes the one they do not want.
- **Home Assistant on the same account**: use separate client credentials, so that the two do not share a token limit.

## Open Questions for the Maintainer

1. Is a community plugin under `luca95b`, plus one Sowel PR for FR7 and FR8, the right split?
2. Are the neutral keys of FR3 (`cycle_energy`, `cycle_water`, `detergent_level_1`, `detergent_level_2`) the ones you want other appliance plugins to follow?
3. Spec 243 (#1491, open) adds a `connection` block to each registry entry. Should the Miele entry carry one from the start, if #1491 is merged first?

## Checked on the Real Machine

Read on a WCH870 (EK057 module), switched off, on 2026-12-24:

- The new login server, `auth.domestic.miele-iot.com`, accepts new credentials and a `http://localhost` redirect.
- An access token lasts 1 hour, a refresh token 1 year, and the refresh token changes at each use.
- The machine stays readable when off: status 1, `ecoFeedback` null, both detergent levels present.
- The answer for one machine's levels has the fields at its top level, with no `fillingLevels` wrapper.
- The stream sends the state of every device right after the connection.

Still to check: a full cycle (phases, times, consumption, status codes), and a local network address as `redirect_uri`.

## Docs Delta

| Page (EN and FR)                     | Change                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `docs/user/equipments.md` + `.fr.md` | Appliance row: program, door, cycle consumption, detergent levels, new states        |
| `docs/user/dashboard.md` + `.fr.md`  | The washing machine icon can be picked for an appliance tile; the tile opens a panel |

Screenshots to retake: none planned.

## References

- Miele: [authorization](https://developer.miele.com/docs/authorization2), [events](https://developer.miele.com/docs/eventing), [best practices](https://developer.miele.com/docs/best-practices)
- Codes and payloads: [pymiele](https://github.com/astrandb/pymiele), [Home Assistant's Miele integration](https://github.com/home-assistant/core/tree/dev/homeassistant/components/miele)
