# Spec 232 — Plan

## Tasks

- [x] 1. Series tokens in `index.css` (light, dark) and `design-system/tokens.md`.
- [x] 2. `room-lanes.ts`: stepped luminosity, `splitEmptyGroups`, `liveValueOf`, `GROUP_COLOR`; tests.
- [x] 3. `useZoneHistoryGroups` hook, moved out of the pills.
- [x] 4. `RoomHistoryPlot`: labels without values, top-label mode, colours, heating labels, log
      halo labels, cursor dots and chip, no min/max, no hatching.
- [x] 5. `RoomHistoryTiles`.
- [x] 6. `RoomHistoryPage` + route + breadcrumb segment.
- [x] 7. Pills navigate and carry the outline; History button on `HomePage`; sheet deleted.
- [x] 8. i18n EN/FR.
- [x] 9. Docs: `zones.md` / `.fr.md` section and screenshots; specs index rows 231 and 232.
- [x] 10. Visual check against the shadow data (24 h, 7 d, phone, light and dark).

## Test Plan

### Modules to test

- `ui/src/components/history/room-lanes.ts` (pure).
- `ui/src/components/home/ZoneAggregationPills.test.tsx` (existing test of the pill buttons).
- `ui/src/i18n` typography and parity tests (existing, run as is).

### Scenarios

| Module     | Scenario                                                                        | Expected                                                     |
| ---------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| room-lanes | Luminosity lane built from on-change points                                     | Lane is stepped; value between two points is the earlier one |
| room-lanes | Temperature lane                                                                | Not stepped (linear interpolation kept)                      |
| room-lanes | `splitEmptyGroups` with a presence group whose series have no point             | Presence in `empty`, not in `shown`                          |
| room-lanes | `splitEmptyGroups` with a band that has one point                               | In `shown`                                                   |
| room-lanes | `splitEmptyGroups` keeps the highlight order of `buildRoomLanes`                | Same order as input                                          |
| room-lanes | `liveValueOf("temp", agg)` with temperature 20.8                                | `{ kind: "number", value: 20.8 }`                            |
| room-lanes | `liveValueOf("lights", agg)` with 1 of 2 on                                     | `{ kind: "state", state: "on", on: 1, of: 2 }`               |
| room-lanes | `liveValueOf("presence", agg)` with motion false                                | `{ kind: "state", state: "calm", on: 0, of: … }`             |
| room-lanes | `liveValueOf("temp", agg)` with temperature null                                | `null` (tile falls back to the cursor value)                 |
| room-lanes | `liveValueOf("heating", agg)`                                                   | `null`                                                       |
| pills      | A pill with a series is a button that navigates to `/home/z/history?group=temp` | `navigate` called with that path                             |
| pills      | A pill without a series is not a button and has no outline                      | Rendered as a `div`                                          |
