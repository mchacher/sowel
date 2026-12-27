# Implementation Plan — Spec 262

## Slices

### Slice A — Reading

- [ ] A.1 — Relay count from `StatusSTS`
- [ ] A.2 — `ir-climate.ts`: read an `IRHVAC` object, keys and readings
- [ ] A.3 — Recognition, `tele/+/RESULT`, vendor kept, saved state

### Slice B — Commands

- [ ] B.1 — Complete object from the last state, orders close together, errors
- [ ] B.2 — `ir_forget`
- [ ] B.3 — README, manifest

## Test Plan

| Module           | Scenario                                                    | Expected                                                |
| ---------------- | ----------------------------------------------------------- | ------------------------------------------------------- |
| `tasmota-parser` | One `FriendlyName`, `StatusSTS` without `POWER`             | No relay                                                |
| `tasmota-parser` | One relay; several relays; shutter; `StatusSTS` missing     | As before                                               |
| `ir-climate`     | Message of a Samsung remote; message of a second vendor     | Same keys, readings of FR2                              |
| `ir-climate`     | `Celsius: Off`                                              | Reading in °C; setpoint sent in °C                      |
| `ir-climate`     | `Command: Timer`; `IRHVAC` as a text; no `IRHVAC`           | No reading                                              |
| `ir-climate`     | Each order of FR2                                           | One field changes; vendor and model unchanged           |
| `ir-climate`     | Turn on with `Mode: Off`, with and without an earlier mode  | Earlier mode; `Auto`                                    |
| `TasmotaEngine`  | First message, before and after the discovery               | Relays and thermostat announced together                |
| `TasmotaEngine`  | Order sent, no answer                                       | No reading published                                    |
| `TasmotaEngine`  | Mode then setpoint before any answer                        | The second object holds both                            |
| `TasmotaEngine`  | Answer to the first of two commands, then a third command   | The third object holds all three changes                |
| `TasmotaEngine`  | Error answer; no answer for 5 s                             | The next command starts from the known state            |
| `TasmotaEngine`  | Restart with a saved state; saved state that cannot be read | All keys announced and state kept; logged, no crash     |
| `TasmotaEngine`  | Other vendor; `ir_forget`                                   | Ignored, one log line; next message recognised          |
| `TasmotaEngine`  | Two bridges with different vendors, and one relay device    | Each keeps its own state; the relay device is unchanged |
| `TasmotaEngine`  | Order before any state                                      | Error that asks for a press on the remote               |
| By hand          | Thermostat created from the bridge                          | On/off bound as `state`; order confirmed by the answer  |

## Validation Plan

- Plugin: `npm run build`, `npm test`
- This repository: `npm run validate`, docs and spec checks
- [ ] Manual test on a real bridge and unit: the acceptance criteria one by one
