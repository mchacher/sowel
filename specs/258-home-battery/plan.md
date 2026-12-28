# Implementation plan: Spec 258

Nine slices, one pull request each, in two phases: **measure right, then decide**. The arbiter acts on the measurements, so it comes last, once they have been checked on a real battery. Every slice is inert without a battery, so each one can be merged and released on its own. The form offers the type in the last slice only (FR9).

| Slice | Phase   | Content                                                    | Depends on |
| ----- | ------- | ---------------------------------------------------------- | ---------- |
| A     | Measure | Contract, `splitHomeFlows`, test bench                     |            |
| B     | Measure | Live, tile, equipment page                                 | A          |
|       |         | **The real-battery check starts**: a wrong sign shows here |            |
| C     | Measure | Stored series                                              | A          |
| D     | Measure | Prices, Bilan, API                                         | C          |
| E     | Measure | Consumption, Production, Bilan screens                     | B, D       |
| F     | Measure | EV sessions                                                | C          |
|       |         | **Checkpoint: figures checked on a real battery**          | A to F     |
| G     | Decide  | Arbiter engine, public state, priority list                | checkpoint |
| H     | Decide  | Arbiter metrics, timeline, roster                          | G          |
|       |         | **Trial of the arbiter on a real installation**            | G, H       |
| I     | Open    | The form, the display firmware, remaining docs             | trial      |

The code of slices G and H is written before the checkpoint, at the maintainer's request (2026-12-27); their pull requests are merged only after it.

Until slice G, an installation that has both a battery and the arbiter keeps today's behaviour: the arbiter ignores the battery. The trial installations are told so. The trial works with the type hidden: `POST /equipments` accepts it.

Each slice that touches `src/` or `ui/src/` updates its own pages of the docs delta, or carries a `Docs-Impact` line.

## Slices

### Slice A: contract and test bench

- [x] A.1 Contract module, type, categories, history defaults, validation of values
- [x] A.2 Binding candidates, non-submeter type, energy family, annex battery mirrored as a `sensor`
- [x] A.3 One enabled battery per house (409)
- [x] A.4 `splitHomeFlows` and its tests
- [x] A.5 The test bench: `home-energy-sim.ts` (below), first run on the current code
- [x] A.6 Reference recordings of the current code, without a battery

### Slice B: Live

- [x] B.1 Mockup from the real page, approved by the maintainer on 2026-12-27
- [x] B.2 Colour token, series palette without violet in a home with a battery
- [x] B.3 `FlowDiagram` fourth slot, Live page, headline, staleness, breakdown
- [x] B.4 Tile, compact card, equipment page (no detail sheet: a tap on the phone tile does nothing, as for the UPS)

### Slice C: stored series

- [x] C.1 `HomeBatteryIntegrator`, `ownsGridSeries`
- [x] C.2 `SelfConsumptionWriter`: third input, closing delay, new series
- [x] C.3 Guard in the energy repair scripts

### Slice D: prices, Bilan, API

- [x] D.1 `gridSide` with a measured import, history points and totals
- [x] D.2 Bilan: every function that assumes grid = consumption − sun; saving net of the grid charge

### Slice E: history screens

- [x] E.1 Consumption and Production: charts, headlines, tooltips
- [x] E.2 Bilan: bar, tile, chart, by usage, method text

### Slice F: EV sessions

- [x] F.1 Battery share in the ledger, the session and its table (migration)
- [x] F.2 Session view and monthly summary

### Checkpoint: the figures on a real battery

- [ ] Several days on a real installation, type created through the API
- [ ] Sign, level and power agree with the maker's application
- [ ] Charged and discharged energy of each day within 5 % of the maker's figures, or of a separate meter
- [ ] The bill of each day equals the import of the grid meter
- [ ] When comparing with the maker's or the supplier's figures, allow for the net per minute: Sowel stores the difference between what is bought and sold within a minute, so its import and its export both read a little lower (about 0.1 kWh a day each in the simulated house, 0.2 at most)
- [ ] Findings fixed before slice G starts
- [ ] How often the battery drops off the network: each drop withdraws the grants at once. Add a grace period if that makes loads cycle

### Slice G: arbiter engine

- [x] G.1 `arbiter-balance.ts`, battery intake and smoothing at every evaluation, staleness
- [x] G.2 Release, grant, preemption, tolerance, budgets, watchdogs
- [x] G.3 Priority list with the battery, default rank, public state, settings card
- [x] G.4 Measure the known limit (S7) and report it

### Slice H: what the arbiter shows

- [x] H.1 Surplus samples with the battery's power (migration), daily metrics
- [x] H.2 Timeline, roster

### Slice I: opening

- [ ] I.1 Trial of the arbiter on a real installation, several days (AC12)
- [ ] I.2 `sowel-energy-display` firmware
- [x] I.3 The form offers the type, in beta (maintainer's decision of 2026-12-27, before I.1); docs, EN and FR; release notes

### Slice J: a separate meter for the power (FR10)

Added on 2026-12-27, for the beta.

- [x] J.1 Candidates and binding: a meter's power as `battery_power`, one power for all the devices, shared by the form and the API
- [x] J.2 `invertDirection` on a battery: turned once in the equipment manager, followed by the integrator and the arbiter
- [x] J.3 Creation form and Connections: what measures the battery, the direction question, nothing without a power, the second battery said
- [x] J.4 Equipment page: which device is read, **Reverse the direction**; arbiter: a battery that never reported
- [x] J.5 Walked in a built Sowel with a test plugin, phone and desktop, French and English
- [ ] J.6 Later: meters with two counters, direction found from the other meters

## Test plan

Sowel already has strong tests here: 215 on the arbiter, 23 on the household writer, 36 on Bilan, 36 on prices, and one integration test on the two writers. They are kept unchanged and are the first net. What is missing is a house that behaves like one, with a battery that reacts. Hence five levels.

### Level 1: the formulas, on random cases

`home-flows.test.ts`. Seeded random draws, no new dependency; a failure prints its seed. The rules of FR2 on 100 000 cases: nothing negative, the three sums, and `battery = 0` giving today's formula exactly. The billed energy never exceeds the import, readings that disagree included.

### Level 2: the simulated house

`src/test-helpers/home-energy-sim.ts`, a small physical model on fake timers: sun curve and clouds, base load, switchable and modulating loads, inertial loads, and a battery with capacity, power limits, losses, reserve and reaction delay. Each meter has its own cadence and offset.

It drives the **real** event bus, arbiter, integrator, household writer and history writer, not copies. The model knows the true flows, so the test compares what Sowel stored and decided with what really happened. A simulated day takes about 0.1 s.

| Id  | Day                                                                      | Checked                                                              |
| --- | ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| S1  | Clear day, load above the battery                                        | Starts before the battery is full, stops at the end of the surplus   |
| S2  | Clear day, load below the battery                                        | Starts on a real export only                                         |
| S3  | Clouds from 14:00 to 15:30                                               | Released within the hold, granted again after                        |
| S4  | Evening and night                                                        | No grant after sunset, no watt-hour from the battery beyond the hold |
| S5  | Water heater, battery, car in that order                                 | Each served at its rank, the car's budget follows                    |
| S6  | Night charge from the grid, off-peak                                     | No grant; bill at the off-peak price; not consumption                |
| S7  | Load below the battery, sun dropping slowly                              | Loss measured in kWh, reported (known limit)                         |
| S8  | Battery silent for 20 minutes, then back                                 | Grants withdrawn, no grant during the silence, normal recovery       |
| S9  | Plugin that stops while the battery rests at 0 W, a load running         | Grant withdrawn, nothing taken from the battery                      |
| S10 | Battery full, then empty                                                 | Real export and real import seen as such                             |
| S11 | Inertial load that stops 20 minutes late                                 | No false "revoke not honoured"                                       |
| S12 | Three combinations of reaction delay (0 to 10 s) and cadence (1 to 60 s) | Same grants, within one hold; no flapping                            |
| S13 | Battery without panels                                                   | Consumption and bill right                                           |
| S14 | Battery declared at midday, in the middle of a month                     | Bill of the day and of the month right                               |
| S15 | Battery deleted, then replaced by another                                | Past consumption and bills unchanged                                 |
| S16 | Battery silent for an hour, figures only                                 | Nothing invented past the freshness budget                           |
| S17 | Battery at its maximum power, one load on each side                      | No double grant                                                      |
| S18 | Report on change only, smoothing of 60 s, charge to 0 W                  | No load granted on a charge that has stopped                         |
| S19 | Two loads below the battery, the first one waiting                       | No start and stop loop                                               |
| S20 | Charge frozen by the maker's cloud at noon                               | Load stopped at sunset, none started at night                        |
| S21 | Rest frozen at 0 W, battery full                                         | Load stopped at nightfall                                            |
| S22 | Battery and panels frozen together                                       | Load stopped within the hour                                         |
| S23 | Frozen charge through the next day's sun, then back                      | No start and stop loop, one restart once the value moves             |
| S24 | Charge limit reached for hours, meters 5 % apart                         | Never refused                                                        |
| S25 | Broken clouds, production meter read every five minutes                  | Never refused                                                        |
| S26 | Ten seconds offline every hour                                           | One pump start in the day                                            |
| S27 | Battery read with the wrong sign                                         | Load stopped in the evening, and the card says why                   |

Slice A builds the bench; slices C and D run S6, S13 to S16 and the figures of every day; slice G runs the grant and release scenarios.

An ideal battery hides mistakes: the independent review of 2026-12-27 found four that S1 to S14 would have let through. The model therefore always has losses, meters that disagree by up to 5 %, and a grid held at −50 to +50 W instead of zero.

Checked in every scenario: stored consumption within 2 % of what the meters read (`asMetered()`, their own errors included), bill equal to the import, nothing negative, never two authors for a series.

### Level 3: a house without a battery does not move

- The existing tests of `src/energy/` pass **without being edited**. A slice that needs to edit one says so in its pull request, with the reason.
- Differential run: S1 to S5 without a battery, on the code before and after. The arbiter's journal and every stored point must be identical. The reference is recorded in slice A, before anything changes.

### Level 4: unit tests per module

| Module                        | Scenario                                                       | Expected                                                               |
| ----------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| home-battery-contract         | Device with the two categories, any key                        | Bound to the contract's aliases                                        |
| equipment-manager             | Second enabled battery, created or enabled                     | 409, first one untouched                                               |
| equipment-manager             | Clamp, clamp and level, both powers, hybrid inverter           | One `battery_power`, the meter's first, never the grid's               |
| equipment-manager             | No power, or a meter another equipment reads                   | 400, 409, nothing created                                              |
| equipment-manager             | `invertDirection` on a battery                                 | Sign turned once, in the reading and in the event                      |
| home-battery-integrator       | Direction turned between two readings                          | The minute counts on the right side, whole                             |
| capacity-arbiter              | Direction turned on a contradicted battery                     | Trusted again at the next reading                                      |
| home-battery-watch            | True charge at its limit, panels' meter stuck or silent        | Stored whole and shown; the arbiter alone waits                        |
| home-battery-watch            | Another source of the power, a meter added, replaced or gone   | No verdict left, the pages are told                                    |
| home-battery-watch            | Grid meter or panels' meter silent after a proof               | The verdict stands                                                     |
| home-battery-watch            | Inverter at 3 W all night                                      | Read as a night: the verdict stands                                    |
| HomeBatteryDevices (UI)       | Meter positive or negative, each answer, at rest, silent       | The right direction, or no question                                    |
| annex-mirror                  | Annex box with a `home_battery`                                | Mirrored as `sensor`, not a submeter                                   |
| metering                      | `home_battery` with a stray `power` binding                    | Not a submeter                                                         |
| battery-monitor               | `home_battery_level` at 5 %, power source unknown              | No alarm                                                               |
| zone-aggregator               | Battery charging at 2 kW                                       | Zone power unchanged                                                   |
| home-battery-integrator       | Constant charge, sign change, gap over the stale limit         | Exact Wh; split at zero; nothing invented                              |
| self-consumption-writer       | Battery delta 30 s after its minute                            | Counted in its own minute                                              |
| self-consumption-writer       | Battery removed at runtime                                     | Back to today's series at the next minute                              |
| history and household writers | Battery, no production meter                                   | One author for the grid series                                         |
| pricing                       | Discharge in peak hours, charge in off-peak hours, daily point | Bill = import at each price                                            |
| pricing                       | Point spanning the declaration day                             | Total right, rest shared in proportion                                 |
| pricing                       | Point without the new fields                                   | Same result as today                                                   |
| bilan                         | Sun, battery and grid in one month                             | paid + sun + net battery saving = consumed value, grid charge included |
| capacity-arbiter              | Claim above and claim below, same surplus                      | Different needs met, order kept                                        |
| capacity-arbiter              | Discharge with a tolerated import                              | Released: the tolerance covers the grid only                           |
| capacity-arbiter              | Preemption across the battery's rank                           | Lower load revoked, battery not counted twice                          |
| capacity-arbiter              | Priority list with a deleted battery                           | Ignored                                                                |
| arbiter-metrics               | Surplus taken by a battery ranked above a waiting load         | Not missed                                                             |
| arbiter-gain-meter            | Granted load during a discharge                                | No gain booked for that part                                           |
| ev-session-tracker            | Car charged from the battery, from the sun, from both          | Three shares, price of the grid part only                              |
| routes/energy                 | House without a battery                                        | Response identical, no new field                                       |
| home-battery-watch            | False power, arbiter on, off or absent                         | Refused by the arbiter, the stored energy and the API, then trusted    |
| home-battery-watch            | Meter offline alone, then the battery's device alone           | Power lost at once, two minutes in the engine; then the level alone    |
| routes/equipments             | Battery fresh, silent, offline, refused, unread, on a meter    | `powerReadingCurrent` true, false or null, on no other equipment       |
| live-headline (UI)            | Charge, discharge, night on battery, grid charge               | Right consumption, share and sentence                                  |
| FlowDiagram (UI)              | Three nodes, UPS                                               | Same markup as before                                                  |
| energy-palette (UI)           | `--energy-battery` against its neighbours                      | Contrast and hue rules met, light and dark                             |

### Level 5: the real thing

- `npm run test:e2e`: three weeks of the simulated house, with and without a battery, in a built Sowel with a real InfluxDB, through the real downsampling scripts and API.
- A local Sowel with a real InfluxDB and a test plugin publishing a battery: hourly and daily downsampling, real API, real pages, captures for the maintainer.
- Replay of real days, once, not a merge gate: the grid and solar minutes of an existing installation, read only, with a simulated battery added. Real clouds and real loads, compared with the model.
- Trial on a real battery before the beta is lifted (AC12).

### A test that cannot fail proves nothing

For each core rule, the code is broken once on purpose and the test must turn red: discharge not counted, wrong sign, rank ignored, import not priced, predicate not shared. Listed in the pull request.

## Validation plan

- `npm run validate`, then the four documentation and spec checks
- `sowel-reviewer` on each slice; slices C, D and G ask it to look at the house without a battery first
- The simulated scenarios run in the normal test suite and stay under 5 s in total
