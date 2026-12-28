# Architecture: spec 270

All in `src/energy/capacity-arbiter.ts`. No migration, no setting, no new event or journal entry.

## State

- `ClaimRecord.coverableSince`: since when a pending claim is covered, alone or with what lower loads would free. Reset with `engageSince`, and by `resetCoverable()` after a grant or a release.
- `handover`: the claim served, the loads stopped, what they drew, the balance at the stop, the deadline. One or none.
- `handoverBackoffUntil`: by load, the end of the 30 minutes.

In memory only, like the grants.

## In a pass

1. `checkHandover` ends the handover whose claim is gone or blocked, or whose time is over.
2. The release pass is unchanged.
3. The grant pass skips the claims behind the one served (`isBehindHandover`, on the order of the pass itself: slack, then the list). For a claim that is short, `makeRoomFor` waits for the hold, chooses the loads (`loadsToStop`), records the handover, then revokes them with the reason `priority-preempted`, as before.
4. `grant` closes the handover of its claim.

`onTakenBack` ends it when a stopped load is started by hand, at the wall or by its recipe.

A claim ranked above the one served subtracts the watts on their way: what the loads drew, less what the balance has gained since the stop.

## Surface

`reasonWaiting` can be `handover`. The roster says "giving way" when nothing else is missing. The reasons and the kinds of the journal do not change; the start and the failure of a handover are `info` log lines.
