# Plan: spec 273

## Slices

- [x] A. The order and its reading: categories, contract, quiet path, refusals, shutdown order. The plugin drops its switch.
- [x] B. The regulation: the pure function, then the service, on the simulated house. Nothing sends yet outside the tests: `src/index.ts` does not build it. A battery whose direction was reversed by hand is refused (`reversed`) when its power and its order come from the same device: its plugin's sign is wrong, and nothing says that the setpoint's is right.
- [x] C. Settings card and line on the battery's page. The option becomes usable. The maintainer asked to go on to the update without a stop (2026-12-30): the screens are shown as captures of a real Sowel instead of a mockup.
- [ ] D. Trial on the real battery, with the maintainer (AC12, AC13), then the figures of FR2 are adjusted if needed.

One pull request per slice. Released before D, off and as a beta: the trial needs it on the real house (maintainer, 2026-12-30).

## Figures of slice B

Simulated, with the delays of the real battery (900 W at most):

| House                                                                      | Supplied of what the battery could | Lost to the grid |
| -------------------------------------------------------------------------- | ---------------------------------- | ---------------- |
| A busy made-up day (oven, hob, washing machine), meter every 1, 5 and 10 s | 89, 90 and 91 %                    | 0.4, 0.9, 1.5 %  |
| Three recorded days of a real house (a reading every 30 s), same meters    | 99 %                               | 0.1 to 0.3 %     |

An oven that beats every 90 s for a third of the time is the worst case tried: 83 %, 2 to 8 % lost.

## Test plan

| Module                   | Scenario                                                                                        | Expected                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `battery-setpoint`       | Need under and over the maximum, sun, dead band, start threshold, both signs                    | FR2                                          |
| `battery-setpoint`       | Off-peak, minimum level and its 3 points, both together                                         | FR3, never a discharge                       |
| `battery-control`        | Silent meter, silent, offline and contradicted battery, refusal, no answer, another controller  | Rest, reason, alarm after 10 minutes, return |
| `battery-control`        | Unchanged setpoint for 5 minutes                                                                | Repeated every 20 s                          |
| `battery-control`        | Option turned off, battery removed or replaced, limits changed while running                    | Rest once, then nothing                      |
| `battery-control.sim`    | A day with meters every 1, 5 and 10 s, a late battery, loads above and below, clock change days | AC2, AC3, AC5, AC8                           |
| `battery-control.sim`    | Clouds each minute and a load that beats; a hob that beats at rest                              | AC14; no start of a charge                   |
| `battery-control.sim`    | Steady sun, steady use, every pace of the two meters, up to 15 s late                           | AC15                                         |
| `battery-control.sim`    | Option off, with and without a battery                                                          | The journal recorded before                  |
| `equipment-manager`      | The order from the API, a recipe, a mode, the assistant, a zone order                           | Refused, with the reason                     |
| `integration-registry`   | Shutdown with a slow integration registered first                                               | The battery is at rest within the 4 s        |
| Local Sowel, real plugin | The simulated battery of the plugin's repository, over HTTP                                     | On, follows, off, killed and restarted       |

## Documentation

EN and FR: `user/energy.md` (the option, the maker's app, what happens if Sowel dies), `technical/architecture/energy.md`, `technical/architecture/surplus-arbiter.md`, `technical/data-model/contracts.md`, `technical/api-reference.md`, `technical/plugin-development.md` (the order for another maker), release notes.
