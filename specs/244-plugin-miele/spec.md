# Spec 244: Miele washing machine

Status: in the registry since plugin 0.2.1 (#1576), after a full cycle on the real machine.
Issue: mchacher/sowel#1503.

## Context

No official plugin covers Miele appliances. Miele offers a cloud API for third parties (OAuth2, live events), which Home Assistant already uses. The first machine is a WCH870 washing machine with TwinDos (automatic detergent dosing from two containers).

The Sowel side is spec 246 (#1510, in v1.102.1): the `washing_machine` type, its categories, its panel and its icon. This spec covers the plugin only.

## Goals

A community plugin, `sowel-plugin-miele`, that publishes a Miele washing machine as a device following the cycle machine contract of spec 246. What only Miele has (program, spin speed, detergent levels) is published as `generic`.

## Non-Goals

- Commands (start, pause, stop, power, program choice). Version 1 is read-only, like spec 044. Remote start usually needs Mobile Start or remote control enabled on the machine first.
- Other Miele appliances. The plugin ignores them in version 1.
- Any change in Sowel: spec 246 has it.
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
- Reconnection waits longer after each failure, up to 5 minutes, and also after an HTTP 503 (Miele's rate limit). Each reconnection reads all devices again, so a change missed meanwhile is caught. A stream that closes without an event is a failure too.
- When only the stream fails, the machines stay online and the status detail says that live updates are unavailable.
- Detergent levels have their own endpoint and are not known to be in the stream. They are read at start, every 30 minutes, and when a cycle ends.

### FR3: Device data

One device per washing machine. Sowel binds by category, so the keys are the plugin's own.

| Key                 | Type   | Category               | Unit | Source and meaning                                               |
| ------------------- | ------ | ---------------------- | ---- | ---------------------------------------------------------------- |
| `state`             | enum   | `appliance_state`      |      | `status` and `signalFailure`, see FR4                            |
| `job_phase`         | enum   | `cycle_phase`          |      | `programPhase`, see FR5                                          |
| `progress`          | number | `cycle_progress`       | %    | `elapsedTime / (elapsedTime + remainingTime)`; 100 when finished |
| `remaining_time`    | number | `cycle_remaining_time` | min  | `remainingTime` ([hours, minutes])                               |
| `cycle_energy`      | number | `cycle_energy`         | kWh  | `ecoFeedback.currentEnergyConsumption`, for the current cycle    |
| `cycle_water`       | number | `cycle_water`          | L    | `ecoFeedback.currentWaterConsumption`, for the current cycle     |
| `door`              | enum   | `appliance_door`       |      | `signalDoor`: `open` or `closed`                                 |
| `energy`            | number | `energy`               | Wh   | Energy used since the previous reading, see FR6                  |
| `program`           | text   | `generic`              |      | Localized name from `ProgramID`                                  |
| `spin_speed`        | number | `generic`              | rpm  | `spinningSpeed`                                                  |
| `detergent_level_1` | number | `generic`              | %    | `twinDosContainer1FillingLevel`                                  |
| `detergent_level_2` | number | `generic`              | %    | `twinDosContainer2FillingLevel`                                  |

The states, phases and door positions the plugin uses are declared in `enumValues`.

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

`signalFailure` gives `failure`, whatever the status. An unknown code is logged once and leaves `state` unchanged.

### FR5: Phase

The plugin turns Miele's numeric phase codes into the closed list of spec 246: `none`, `pre_wash`, `soak`, `wash`, `rinse`, `rinse_hold`, `drain`, `spin`, `anti_crease`, `steam`, `drying`. Miele's "finished" phase is `none`: the state already says it. Any other code is published as `other`.

### FR6: Energy

Miele reports the energy of the current cycle in kWh and resets it. Sowel's `energy` category expects the Wh used since the last reading.

- The last cycle reading is kept in the plugin's settings, so a restart in the middle of a cycle loses nothing and counts nothing twice.
- A higher reading publishes the difference. A lower one means a new cycle: the plugin publishes the new reading.
- The very first reading is only a baseline.
- The last reading is kept while the machine is off. Miele may start a cycle by reporting the total of the previous one, and only then go back to 0: counting from zero would count that total twice (found in review, fixed in 0.2.1).
- The cost: if Sowel misses the start of a cycle and the first reading is already above the last total, only the difference is counted.

A machine that also sits behind a metering plug has two sources for the same energy. The user binds one of them.

### FR7: Presentation

The manifest carries a `connection` block (spec 243), for an install from a personal source. The registry entry carries the same one.

### FR8: Privacy

Miele uses the serial number as the device id. Sowel only gets a stable name made of the model and the last four digits (`Miele WCH870 1234`), because the core uses it as the source id and logs it. The plugin logs neither the full serial number, nor tokens, nor raw payloads.

## Acceptance Criteria

- [x] AC1: after Connect, the WCH870 appears as a device with the FR3 data.
- [ ] AC2: a state change on the machine reaches Sowel through the stream, without waiting for a poll.
- [x] AC3: the levels shown match those in the Miele app.
- [ ] AC4: a new `washing_machine` equipment on that device binds every point with no manual step, and its panel lists the detergent levels under Other data, also with the machine off.
- [ ] AC5: over a full cycle, the sum of `energy` equals the machine's final figure, including with a plugin restart in the middle.
- [ ] AC6: over a full cycle, every state and phase is one of the closed lists, and `other` is not used for a phase the Miele app names.
- [ ] AC7: with a revoked token the integration says to connect again, and makes no further token request.

## Edge Cases

- **Network or Miele cloud down**: the integration is disconnected, and its devices follow the existing availability rules (spec 116).
- **Consent without the machine**: Miele asks which appliances to share. With none, the status detail says so.
- **Machine that stops reporting when off**: its last values stay, and it goes offline when Miele says 255.
- **Home Assistant on the same account**: use separate client credentials, so that the two do not share a token limit.

## Decisions (#1503)

- Split: the plugin is a community plugin under `luca95b`; the contract and the display are in Sowel (spec 246).
- A notion every maker shares has its own category. The program, the spin speed and the detergent levels stay `generic`. A second maker reporting a detergent level would give it a category.
- `failure` (boolean) and `remaining_time_str` are dropped: the state and the minutes cover them.
- The registry entry carries a `connection` block: #1491 is merged.

## Checked on the Real Machine

Read on a WCH870 (EK057 module), switched off, on 2026-12-24:

- The new login server, `auth.domestic.miele-iot.com`, accepts new credentials and a `http://localhost` redirect.
- An access token lasts 1 hour, a refresh token 1 year, and the refresh token changes at each use.
- The machine stays readable when off: status 1, `ecoFeedback` null, both detergent levels present.
- The answer for one machine's levels has the fields at its top level, with no `fillingLevels` wrapper.
- The stream sends the state of every device right after the connection.

A full Delicates wash at 900 rpm, on 2026-12-26, with plugin 0.2.0 on a real installation, compared with the Miele app:

- The values shown in Sowel agree with those in the app, during the wash and at its end.
- The phase (seen on the rinse), the remaining time and the energy of the cycle follow the app.
- The state ends on `finished`.
- Miele reports the energy in steps of 0.1 kWh, so Sowel's hourly figures move in steps of 100 Wh.

Still to check: a second cycle with 0.2.1 after the machine was switched off, a plugin restart in the middle of a cycle, a revoked token on the real account, a local network address as `redirect_uri`, and the full list of phases (AC6): not every phase of this wash was noted.

## Docs Delta

None in Sowel besides the specs index: spec 246 updated the user pages. The plugin's README covers the setup.

## References

- Miele: [authorization](https://developer.miele.com/docs/authorization2), [events](https://developer.miele.com/docs/eventing), [best practices](https://developer.miele.com/docs/best-practices)
- Codes and payloads: [pymiele](https://github.com/astrandb/pymiele), [Home Assistant's Miele integration](https://github.com/home-assistant/core/tree/dev/homeassistant/components/miele)
