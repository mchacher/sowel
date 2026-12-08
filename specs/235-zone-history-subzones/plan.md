# Spec 235 — Plan

1. [x] Types: `ZoneHistorySeries.zoneId`.
2. [x] Backend selection over the zone and its descendants, power from submeters only, `zoneId` per series, `offline` over the set; route passes the ids; tests.
3. [x] UI: `subZoneDetail` helper, `buildRoomLanes` detail folding; tests.
4. [x] UI: `useZoneHistoryGroups` over descendants; page and plot wiring; sub-zone line name as a link.
5. [x] Docs EN/FR (zones, api-reference).
6. [x] Validate, review, PR.
7. [ ] Production check after release (AC1, AC2, AC5).

## Test Plan

### Modules to test

- `src/history/zone-history.ts` (selection, query result).
- `ui/src/components/history/sub-zone-detail.ts`.
- `ui/src/components/history/room-lanes.ts` (`buildRoomLanes` with `detailOf`).

### Scenarios

| Module          | Scenario                                              | Expected                                                      |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| zone-history    | Motion sensor in a grandchild zone, query on the root | Selected, series carries the grandchild's `zoneId`            |
| zone-history    | Equipment in a sibling zone                           | Not selected                                                  |
| zone-history    | Disabled equipment in a sub-zone                      | Not selected                                                  |
| zone-history    | `main_energy_meter` power in the zone                 | Not selected; a submetered plug's power is                    |
| zone-history    | Offline equipment in a sub-zone                       | Named in `offline`                                            |
| sub-zone-detail | Zone with no children                                 | `undefined` (per-equipment detail)                            |
| sub-zone-detail | Series in a grandchild                                | Mapped to the direct child (id, name)                         |
| sub-zone-detail | Series in the zone itself                             | Mapped to its equipment                                       |
| room-lanes      | Presence of two sensors in one floor, one in another  | Two detail bands (one per floor), aggregate on when any is on |
| room-lanes      | Temperature of two rooms of one floor                 | Floor line is the mean of the two                             |
| room-lanes      | No `detailOf`                                         | Detail unchanged (one per series)                             |
| room-lanes      | One sub-zone only, nothing in the zone itself         | One detail line, so no detail shown                           |

The core scenario (`buildRoomLanes` folding per sub-zone) is checked failing once with the folding removed.
