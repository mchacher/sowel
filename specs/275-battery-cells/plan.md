# Plan: spec 275

## Slices

- [ ] A. **Recording**: category, roles, bucket, recorder; plugin 0.3.0. Released first: each evening without it is a curve lost.
- [ ] B. **The stop**: `battery-cells`, the setting, the reasons `nearly-empty`, `low-voltage` and `self-charge`. Same release as A if ready.
- [ ] C. **The full charge**: `battery-full-charge`, its setting, the reason, the date on the page.
- [ ] D. Two or three evenings recorded, threshold confirmed (AC10), then the first full charge and the evening after it (AC11).

One pull request per slice in the core, one for the plugin.

## Test Plan

### Modules to test

`battery-cells`, `battery-full-charge`, `battery-recorder`, `battery-setpoint`, `battery-control` (service and simulated house), the contract and category tables, the settings route, `report.ts` of the plugin.

### Scenarios per module

| Module                | Scenario                                                                                          | Expected                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `battery-cells`       | Under the threshold 40 s, then 60 s, and again; readings a minute apart; a load that just stopped | Nothing, 450 W, 225 W, rest; four readings at least; a step from the most given |
| `battery-cells`       | An oven that beats 30 s on, 40 s off, sagging under the threshold                                 | Nothing                                                                         |
| `battery-cells`       | Voltage back to 3.23 V at rest                                                                    | Still stopped                                                                   |
| `battery-cells`       | Level falls to 0 then climbs to 7 %, 10 %, 13 %; level stuck at 40 %, then 50 %                   | Resumes at 13 % (minimum 10 %), at 50 %                                         |
| `battery-cells`       | Readings every 10 s, 60 s, none, frozen                                                           | The minimum level alone when they cannot be trusted                             |
| `battery-full-charge` | Due, not due, never seen full, sun reaching 100 %, 99 %                                           | FR4                                                                             |
| `battery-full-charge` | Two off-peak periods, none, clock changes, period too short three times                           | Starts in the long one, at 02:00, given up                                      |
| `battery-full-charge` | A water heater and a car start during it, contract unknown                                        | Under 80 %, down to 0; 1 000 W                                                  |
| `battery-control.sim` | The evening of 2026-12-30 replayed, with a model of the cells (sag, wrong level)                  | AC1, AC3                                                                        |
| `battery-control.sim` | Fourteen days without sun, loads above and below the battery                                      | One full charge, AC6                                                            |
| `battery-control.sim` | A battery without cells, before and after                                                         | Same setpoints, AC4                                                             |
| `battery-control`     | The battery charges alone at 730 W while asked 0                                                  | `self-charge` within 90 s, no fault, no alarm                                   |
| `battery-control`     | Restart in a full charge, option turned off                                                       | Goes on, at rest                                                                |
| `battery-recorder`    | One report, a report at rest, a restart, no battery, InfluxDB away                                | One point with every field, one per 5 minutes, none                             |
| settings route        | 2.5 V, 3.5 V, `lastFullAt` from outside                                                           | 400                                                                             |
| plugin `report`       | The three real reports; no pack; two packs; current in both directions                            | The table of the architecture, signs right                                      |
| Local Sowel           | The real plugin on the simulated battery, cells included                                          | On, stop on the voltage, self charge, full charge                               |
