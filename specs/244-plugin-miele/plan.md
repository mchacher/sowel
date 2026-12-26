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

### Slice C: Contract of spec 246

- C.1: categories, closed lists, door, failure in the state.
- C.2: `connection` block, `sowelVersion` 1.102.1, README, release 0.2.0.

### Slice D: Publication

- D.1: a full cycle on the real machine, with 0.2.0 on Sowel 1.102.1. What does not fit goes back to #1503.
- D.2: the registry PR (#1576). Its review found the energy counted twice at the start of a cycle: release 0.2.1.

## Test Plan

| Module           | Scenario                                                    | Expected                                            |
| ---------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| plugin `mapping` | Each status of FR4                                          | The listed `state`; 255 gives offline               |
| plugin `mapping` | Unknown status, unknown phase                               | State unchanged; phase `other`                      |
| plugin `mapping` | `null`, `-32768`, missing field                             | Key left out                                        |
| plugin `mapping` | Elapsed and remaining both 0                                | No division by zero, progress 0                     |
| plugin `mapping` | Energy: first reading, rise, same, reset, restart mid-cycle | Baseline, difference, nothing, new value, no double |
| plugin `index`   | A cycle that starts with the previous total                 | Not counted again                                   |
| plugin `index`   | Only the stream fails, or closes at once                    | Waits longer each time, machine stays online        |
| plugin `client`  | Event cut across two network chunks                         | Parsed once, complete                               |
| plugin `client`  | No data for 120 s; HTTP 503                                 | Reconnects; waits longer each time                  |
| plugin `client`  | Two calls with an expired token                             | One refresh                                         |
| plugin `client`  | Refresh refused                                             | Error status, no retry                              |
| plugin `index`   | Other Miele appliance on the account                        | Ignored                                             |
| plugin `mapping` | Fault signalled during a cycle                              | `failure`                                           |
| plugin `mapping` | Door open, closed, not reported                             | `open`, `closed`, key left out                      |
| plugin `mapping` | Declared categories and values                              | Those of the contract, and only them                |

## Validation Plan

- Plugin: `npm test` and `npm run build`. Sowel: docs and specs checks.
- One full wash on the real machine, compared with the Miele app: state, phase, times, levels, consumption.
- Restart of the plugin in the middle of a cycle; network cut and return.
