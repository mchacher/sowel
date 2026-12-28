# Spec 270: a reliable handover between two loads

Issue: [#1619](https://github.com/mchacher/sowel/issues/1619). Extends specs 140 (arbiter), 185 (budgets) and 258 (home battery).

## Why

While a big load waits at the top of the list, a smaller one uses the surplus. When the sun is enough for the big one, the arbiter stops the small one. The principle stays. The handover failed in three ways:

- **A load that keeps drawing after its stop** (20 minutes for some water heaters) was granted again before the big one, then stopped again, all day.
- **Too many loads were stopped**: one more on each pass, until the meter showed what the first had freed.
- **A sunny minute was enough** to stop a load, while a start waits for the surplus to hold.

## Requirements

- FR1. Nothing is stopped for a claim before what it misses has been coverable for `engageHoldS`. The count starts again after any grant or release for a deficit: the meters do not show them yet.
- FR2. Only what is needed is stopped, once: the lowest load that is enough alone, else several from the bottom, less those the others make useless. The minimum run and unresponsive loads are respected, as before.
- FR3. The freed watts are kept for the waiting claim. No claim served after it is granted meanwhile, and no budget (spec 185) is raised, whatever its rank. A claim served before it can still be granted. Budgets still go down, and a deficit still releases.
- FR4. The wait ends when the claim is granted, or after the longest `releaseDelayS` of the stopped loads plus `releaseHoldS` (never less than the smoothed meter needs to follow). Once every stopped load is known to draw nothing, only the second part is waited for. It does not end while the claim serves its engage hold.
- FR5. It ends at once when its reason is gone: the claim is released, removed, suspended or now ranked below the battery; a stopped load runs again outside arbitration; a reading goes silent; the arbiter is switched off. A restart keeps nothing.
- FR6. A wait that ends without a start blocks the next one for that load for 30 minutes, whatever the reason.
- FR7. One handover at a time. A claim ranked above the one served takes it over when it needs it, and counts the watts still on their way before stopping anything more.
- FR8. A load that follows a budget counts for its minimum only: what it holds above is already counted without stopping it (spec 185, FR9).
- FR9. Nothing changes between two loads below a home battery (spec 258). A claim with a `slack` still never has a load stopped for it. It is served after the others wherever it is in the list, so FR3 holds it back even at the top.
- FR10. A load held back by FR3 says so in the roster.

## Acceptance criteria

- [x] A low load draws 20 minutes after its stop: the high one starts, the low one does not loop. This holds for a load with a power reading, its delay declared or not, and for a load without one **whose delay is declared**.
- [x] Three low loads run, the need is covered by one: one is stopped, with a meter every 5 s and every 60 s.
- [x] A 60 second gust stops nothing.
- [x] A small load still starts, and keeps running, while a bigger one waits.
- [x] Loads below a home battery: the same journal as before, line for line.
- [x] A budget load above the two others leaves the freed watts to the waiting one, and takes them only once the wait has failed.
- [x] The end of each handover of FR5 gives the watts back and stops nothing else.

## Result

Simulated days, a 1,800 W load above a 550 W water heater that draws 20 minutes after its stop. Sun used, and number of starts:

| Day                         | Big load, before | after         | Water heater, before | after         | Bought for both, before | after   |
| --------------------------- | ---------------- | ------------- | -------------------- | ------------- | ----------------------- | ------- |
| Clear, 5 kW peak            | 16.3 kWh, 1      | 16.5 kWh, 1   | 6.2 kWh, 5           | 5.9 kWh, 3    | 0.3 kWh                 | 0.3 kWh |
| Average, 2.6 kW             | 0 kWh, 0         | 8.0 kWh, 1    | 5.5 kWh, 24          | 3.0 kWh, 2    | 0.3 kWh                 | 0.5 kWh |
| Passing clouds, 4 kW (of 3) | 11.2 kWh, 3.3    | 12.0 kWh, 3.7 | 4.8 kWh, 9.3         | 4.6 kWh, 6    | 2.1 kWh                 | 2.1 kWh |
| Broken clouds, 4 kW (of 3)  | 7.0 kWh, 8.3     | 7.0 kWh, 8.3  | 3.7 kWh, 14.3        | 3.5 kWh, 11.7 | 4.8 kWh                 | 4.7 kWh |
| Weak winter sun, 2.3 kW     | 0 kWh, 0         | 2.5 kWh, 1    | 2.8 kWh, 7           | 2.3 kWh, 2    | 0.2 kWh                 | 0.3 kWh |

## Limits

- **A load that keeps drawing, with no power reading and no declared delay, still loops**: the arbiter reads it off, gives up after the release hold and starts it again, about every 40 minutes, and the high one never starts. Nothing tells it that the load still draws. The user sets the shutdown delay; the docs say so.
- A gust much larger than what the load misses (more than about five times, with the default settings) stays visible in the smoothed meter past the engage hold. It can still stop one load, once per half hour.
- With several small loads under a bigger one and clouds every few minutes, the bigger one can use a little less sun than before (5.5 instead of 6.1 kWh on the worst day tried). All the loads used to be stopped for it, which left it more room.
- During a wait that fails, the loads below use nothing of what was freed: ten minutes by default, plus the shutdown delay while the stopped load draws.

## Out of scope

Whether a claim that declares itself flexible (`slack`, the pool pump) should take the place of another load.
