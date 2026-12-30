# Plan: spec 273

## Slices

- [ ] A. The order and its reading: categories, contract, quiet path, refusals, shutdown order. The plugin drops its switch.
- [ ] B. The regulation: the pure function, then the service, on the simulated house. Nothing sends yet outside the tests.
- [ ] C. The tariff strategy: the pure plan, a year replayed, then the simulated house.
- [ ] D. Settings card and line on the battery's page, after the mockup is approved. The option becomes usable.
- [ ] E. Trial on the real battery, with the maintainer (AC12, AC13), then the figures of FR2 and FR4 are adjusted if needed.

One pull request per slice. No release before E.

## Test plan

| Module                   | Scenario                                                                                                  | Expected                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `battery-setpoint`       | Need under and over the maximum, sun, dead band, start threshold, both signs                              | FR2                                          |
| `battery-setpoint`       | Minimum level and its 3 points, with sun, need and purchase                                               | FR3, one stop                                |
| `battery-plan`           | Sun ahead, winter, excess, small price gap, no price, no forecast, under 2 days of history, unknown level | FR4, each decision                           |
| `battery-plan`           | Subscribed power, end of the period, sun during a purchase                                                | Lowered at once, stopped, less to buy        |
| `battery-plan`           | A year of hourly data, made up, committed with the test                                                   | AC5c                                         |
| `battery-control`        | Silent meter, silent, offline and contradicted battery, refusal, no answer, another controller            | Rest, reason, alarm after 10 minutes, return |
| `battery-control`        | Unchanged setpoint for 5 minutes                                                                          | Repeated every 20 s                          |
| `battery-control`        | Option turned off, battery removed or replaced, limits changed while running                              | Rest once, then nothing                      |
| `battery-control.sim`    | A day with meters every 1, 5 and 10 s, a late battery, loads above and below, clock change days           | AC2, AC3, AC5, AC5b, AC8                     |
| `battery-control.sim`    | Option off, with and without a battery                                                                    | The journal recorded before                  |
| `equipment-manager`      | The order from the API, a recipe, a mode, the assistant, a zone order                                     | Refused, with the reason                     |
| `integration-registry`   | Shutdown with a slow integration registered first                                                         | The battery is at rest within the 4 s        |
| Local Sowel, real plugin | The simulated battery of the plugin's repository, over HTTP                                               | On, follows, off, killed and restarted       |

## Documentation

EN and FR: `user/energy.md` (the option, the maker's app, what happens if Sowel dies), `technical/architecture/energy.md`, `technical/architecture/surplus-arbiter.md`, `technical/data-model/contracts.md`, `technical/api-reference.md`, `technical/plugin-development.md` (the order for another maker), release notes.
