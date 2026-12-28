# Plan: spec 270

## Tasks

- [x] 1. Use cases on the simulated house, seen failing on the former code
- [x] 2. Hold, choice of the loads, wait, back-off
- [x] 3. Ends of a handover, higher claim
- [x] 4. Word in the roster, EN and FR
- [x] 5. Simulated days before and after
- [x] 6. Docs, EN and FR

## Test plan

| Module                    | Scenario                                                          | Expected                                      |
| ------------------------- | ----------------------------------------------------------------- | --------------------------------------------- |
| `arbiter-handover.sim`    | 20 minute tail, declared or not                                   | One stop, one start                           |
| `arbiter-handover.sim`    | Three equal loads, meter every 5 s and 60 s                       | One stopped                                   |
| `arbiter-handover.sim`    | A big and a smaller load run, small need                          | The one that is enough, alone                 |
| `arbiter-handover.sim`    | Small load above a big one                                        | Starts within minutes, the big one comes back |
| `arbiter-handover.sim`    | One gust; a gust every ten minutes                                | Nothing stopped                               |
| `arbiter-handover.sim`    | The sun falls after the stop; the load draws nothing              | Nothing else stopped, watts back to use       |
| `arbiter-handover.sim`    | Each end of FR5                                                   | Watts back to use, nothing else stopped       |
| `arbiter-handover.sim`    | A higher claim: watts on their way enough, not enough, not needed | No more stop; one more; starts at once        |
| `arbiter-handover.sim`    | A budget load that would not be enough                            | Not stopped                                   |
| `arbiter-handover.sim`    | Loads below a battery                                             | The journal recorded before                   |
| `arbiter-handover.sim`    | An average day                                                    | The big load runs, two water heater starts    |
| `ArbitrationSurface` (UI) | A row with the reason `handover`                                  | "giving way"                                  |
