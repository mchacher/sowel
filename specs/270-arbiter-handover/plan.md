# Plan: spec 270

## Tasks

- [x] 1. Use cases on the simulated house, run on the former code first
- [x] 2. Hold, choice of the loads, wait, back-off
- [x] 3. Ends of a handover, higher claim
- [x] 4. Word in the roster, EN and FR
- [x] 5. Simulated days before and after
- [x] 6. Docs, EN and FR
- [x] 7. No budget raised during a wait; a load without a power reading

## On the former code

Of the 28 tests of `arbiter-handover.sim`, 24 fail on the former code. The other 4 guard what already worked:

- a big load gives its place to a small one, and comes back;
- a load is granted but draws nothing: the watts go to the next one;
- a budget load is turned down, then released, when the sun goes during the wait;
- the loads below a battery behave as before.

## Test plan

| Module                    | Scenario                                                                  | Expected                                                                                              |
| ------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `arbiter-handover.sim`    | 20 minute tail: metered, delay declared or not; unmetered, delay declared | One stop, one start                                                                                   |
| `arbiter-handover.sim`    | Three equal loads, meter every 5 s and 60 s                               | One stopped                                                                                           |
| `arbiter-handover.sim`    | A big and a smaller load run, small need                                  | The one that is enough, alone                                                                         |
| `arbiter-handover.sim`    | Small load above a big one                                                | Starts within minutes, the big one comes back                                                         |
| `arbiter-handover.sim`    | One gust; a gust every ten minutes                                        | Nothing stopped                                                                                       |
| `arbiter-handover.sim`    | The sun falls after the stop; the load draws nothing                      | Nothing else stopped, watts back to use                                                               |
| `arbiter-handover.sim`    | Each end of FR5                                                           | Watts back to use, nothing else stopped                                                               |
| `arbiter-handover.sim`    | A higher claim: watts on their way enough, not enough, not needed         | No more stop; one more; starts at once                                                                |
| `arbiter-handover.sim`    | A budget load that would not be enough                                    | Not stopped                                                                                           |
| `arbiter-handover.sim`    | A budget load above the two others: the wait works, fails, the sun goes   | The waiting load starts; the budget goes up after, nothing else stopped; it goes down and is released |
| `arbiter-handover.sim`    | Loads below a battery                                                     | The journal recorded before                                                                           |
| `arbiter-handover.sim`    | An average day                                                            | The big load runs, two water heater starts                                                            |
| `ArbitrationSurface` (UI) | A row with the reason `handover`                                          | "giving way"                                                                                          |
