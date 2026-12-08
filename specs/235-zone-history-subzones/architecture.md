# Spec 235 — Architecture

## Backend

`src/history/zone-history.ts`:

- `selectZoneHistoryBindings(equipments, zoneIds: ReadonlySet<string>)`: an equipment is kept when `zoneIds.has(equipment.zoneId)`; a `power` binding is kept only when `isSubmeterEquipment(equipment.type, equipment.dataBindings)` (`src/equipments/metering.ts`).
- `queryZoneHistory(deps, zoneId, window, logger)`: gains `deps.zoneIds` (the zone and its descendants), passed by the route from `zoneManager.getDescendantIds(zoneId)` (which includes the zone itself). Each series gets `zoneId: equipment.zoneId`. `offline` filters on the same set.

`src/shared/types.ts` and `ui/src/types.ts`: `ZoneHistorySeries.zoneId: string`.

`src/api/routes/history.ts`: passes `zoneIds`.

## UI

`ui/src/components/history/room-lanes.ts`:

- `buildRoomLanes(result, highlight, detailOf?)`. `detailOf(series)` returns the detail line a series belongs to: `{ id, name, zoneId? }`. Without it, one line per series as today.
- Members of one detail line are folded with the group's rule: `aggregateCurves` (curves), `aggregateSteps` (shutters), `aggregateBands` (bands). A line with one member keeps the raw series.
- New pure helper `subZoneDetail(zoneId, tree)` in `ui/src/components/history/sub-zone-detail.ts`: maps each descendant zone id to its direct child of `zoneId` (id, name); returns `detailOf` (a series in the zone itself → its equipment; in a descendant → that direct child). Returns `undefined` when the zone has no children.

`useZoneHistoryGroups(zoneId, historyEnabled)`: uses the zone tree (`useZones`) to accept equipments of descendants; power only from submeters (`isSubmeterEquipment` in `ui/src/lib/metering.ts`).

`RoomHistoryPage` / `RoomHistoryPlot`: pass `detailOf`; a detail line with `zoneId` renders its name as a `Link` to `/home/<zoneId>/history?group=<key>`.
