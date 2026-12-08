# Spec 235 — A zone's history includes its sub-zones

## Context

A zone's live data aggregates its sub-zones: the root zone `Maison` shows presence as soon as any motion sensor in the house detects, and that is what a whole-house heat pump follows (spec 233). The room history page (specs 231, 232) does not: it reads the zone's own equipments only (spec 231 non-goal « Sub-zones »). On production (2026-12-08), `Maison` holds the heat pump and no motion sensor, so its history has no presence lane, and the question « what kept the heat pump in comfort? » cannot be answered there. Its presence pill does not even open the history.

The data is there: every sensor's series is recorded under its equipment. Only the selection is narrow.

## Goals

1. A zone's history reads its own equipments and those of all its sub-zones, like its live aggregation.
2. Each group's lane is computed over all of them, as the pill is.
3. Under a parent zone, the per-group detail stays short: one line per direct sub-zone, not one per equipment.

## Non-Goals

- The desktop sparklines next to the pills (unchanged).
- Historizing the zones' aggregated values themselves.
- A sub-zones toggle (the activity panel has one; the history always includes them, like the pills).
- Periods past seven days.

## Functional Requirements

### FR1 — Selection (backend)

- `GET /api/v1/history/zone/:zoneId` selects the enabled equipments of the zone and of every descendant zone (`zoneManager.getDescendantIds`), with the existing category, light-state and historize filters.
- A `power` series counts only when its equipment is a submeter (`isSubmeterEquipment`), the rule the live zone power sum follows: the grid total and the production meters never add to a zone's power. This also applies to a zone's own equipments.
- Each series carries the `zoneId` of its equipment.
- `offline` names the offline equipments of the zone and its descendants, as the pills' offline dot does (#1134).

### FR2 — Lanes (UI)

- Each group's aggregate lane is computed over every series of the group, with the group's existing rule (mean, OR, sum, warmest mode, count).
- Detail lines, for a zone with sub-zones:
  - one line per **direct sub-zone** that has series in the group, named after the sub-zone, computed over its series with the group's rule;
  - one line per equipment placed directly in the zone, named after the equipment, as today.
- A zone with no sub-zone keeps today's detail: one line per equipment.
- A sub-zone line's name links to that sub-zone's history on the same group (`/home/<subZoneId>/history?group=<key>`).
- The detail opens only when it has more than one line, as today.

### FR3 — Opening (UI)

- A pill, and the History button, open the history when the zone **or one of its sub-zones** has a historized series of that group (`useZoneHistoryGroups`).

## Acceptance Criteria

- [ ] AC1 — On production, `Maison`'s history shows a presence lane that is on whenever a sensor of the house detected motion, with one detail line per floor.
- [ ] AC2 — `Maison`'s presence pill opens its history on presence.
- [ ] AC3 — A room with no sub-zone shows exactly what it showed before.
- [ ] AC4 — A zone's power lane never adds the grid total or a production meter.
- [ ] AC5 — A floor's detail line opens that floor's history.

## Edge Cases

- **Disabled equipment in a sub-zone**: left out, as in the zone itself.
- **A sub-zone with no series in a group**: no line for it in that group.
- **Deep trees**: a sub-zone line covers its whole subtree (a floor line includes every room of the floor).
- **Annex (Solite) zones under a zone**: they are sub-zones like any other.
- **Many series at the root** (about 90 bindings on production): one request still, queries in parallel as today.
- **Temperature at the root**: the mean of every thermometer of the house, as the live pill computes it.

## Docs delta

- `docs/user/zones.md` / `zones.fr.md`, « Room history »: a parent zone's history includes its sub-zones, with one detail line per sub-zone that opens its history; power counts the loads only.
- `docs/technical/api-reference.md` / `api-reference.fr.md`: the `/history/zone/:zoneId` row (descendants, `zoneId` per series, submeters only for power).
- No screenshot to retake (the room capture is a room without sub-zones).
