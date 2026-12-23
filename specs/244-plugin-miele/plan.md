# Implementation Plan: Spec 244

## Slices

### Slice A: API check

- A.1: get client credentials from the Miele developer portal.
- A.2: a throwaway script logs in, reads the devices, the levels and the stream of the WCH870. It settles what the documentation leaves open (see `spec.md`). Payloads are anonymized (serial number) before they become test fixtures.

### Slice B: Plugin (own repository)

- B.1: `mapping.ts` with its tests.
- B.2: `miele-client.ts` with its tests.
- B.3: `index.ts`, manifest, README.
- B.4: release 0.1.0, installed on our own instance as a personal source (spec 136). No registry change.

### Slice C: Sowel UI

- C.1: `appliance_state` binding, labels, panel rows.
- C.2: icon drawing, picker entry, both tiles.
- C.3: docs, EN and FR.

### Slice D: Publication, after the maintainer's agreement

- D.1: the Sowel PR with slice C.
- D.2: the registry PR.

Slices A to C can go ahead on our own instance during the review. Slice D cannot.

## Test Plan

| Module            | Scenario                                                    | Expected                                            |
| ----------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| plugin `mapping`  | Each status of FR4                                          | The listed `state`; 255 gives offline               |
| plugin `mapping`  | Unknown status, unknown phase                               | State unchanged; phase `other`                      |
| plugin `mapping`  | `null`, `-32768`, missing field                             | Key left out                                        |
| plugin `mapping`  | Elapsed and remaining both 0                                | No division by zero, progress 0                     |
| plugin `mapping`  | Energy: first reading, rise, same, reset, restart mid-cycle | Baseline, difference, nothing, new value, no double |
| plugin `client`   | Event cut across two network chunks                         | Parsed once, complete                               |
| plugin `client`   | No data for 120 s; HTTP 503                                 | Reconnects; waits longer each time                  |
| plugin `client`   | Two calls with an expired token                             | One refresh                                         |
| plugin `client`   | Refresh refused                                             | Error status, no retry                              |
| plugin `index`    | Other Miele appliance on the account                        | Ignored                                             |
| `bindingUtils`    | Appliance device with an `appliance_state` point            | Bound as `state`                                    |
| `appliance`       | New states and phases, unknown phase                        | Locale key; raw value for an unknown one            |
| `AppliancePanel`  | Machine off, levels bound                                   | Levels shown                                        |
| `AppliancePanel`  | SmartThings bindings only                                   | Same content as before                              |
| `EquipmentWidget` | Appliance with and without a chosen icon                    | Chosen icon; today's icon                           |

## Validation Plan

- `npm run validate`, docs and specs checks.
- One full wash on the real machine, compared with the Miele app: state, phase, times, levels, consumption.
- Restart of the plugin in the middle of a cycle; network cut and return.
