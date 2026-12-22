# Spec 232 — Architecture

> **Amended 2026-12-22**: `RoomHistoryTiles.tsx` is deleted, each lane carries its value on its name
> line. What follows about the tiles is superseded; `liveValueOf` now feeds `groupReading`.

UI only. No backend, API, data model or event change: the page reads `GET /api/v1/history/zone/:zoneId`
(spec 231) as the sheet did.

## Route

`ui/src/App.tsx`: `/home/:zoneId/history` → `RoomHistoryPage`, inside the authenticated app shell,
next to `/home/:zoneId`. Query `group` (a `GroupKey`) highlights a group.

`AppLayout` breadcrumb: the zone match `^/home/([^/]+)` already resolves the zone path; when the path
ends with `/history`, « History » is appended to the desktop breadcrumb. On a phone the page's own header names it.

## Files

| File                                                | Change                                                                                                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ui/src/pages/RoomHistoryPage.tsx`                  | New. Fetch, period/offset/cursor state (the 231 sheet's logic), header, cursor row, tiles, plot card, footnote, empty and error states.                                                    |
| `ui/src/components/history/RoomHistoryTiles.tsx`    | New. The readout tiles.                                                                                                                                                                    |
| `ui/src/components/history/RoomHistoryPlot.tsx`     | Labels without values; « top » label mode below 560 px; series colours; heating mode labels; stepped luminosity; log labels with halo; cursor dots and axis chip; no min/max; no hatching. |
| `ui/src/components/history/room-lanes.ts`           | `step` flag on luminosity lanes; `splitEmptyGroups`; `liveValueOf` (zone aggregate → tile value); `GROUP_COLOR`; hatching data kept (`firstKnown`) but only used to start the band.        |
| `ui/src/components/history/useZoneHistoryGroups.ts` | New hook: the groups a zone has a historized series of, from the equipments store (moved out of `ZoneAggregationPills`, used by the pills and the History button).                         |
| `ui/src/components/history/RoomHistorySheet.tsx`    | Deleted.                                                                                                                                                                                   |
| `ui/src/components/home/ZoneAggregationPills.tsx`   | A pill with a series navigates to the page (`useNavigate`) instead of opening the sheet; it gets the outline; `zoneName` prop removed.                                                     |
| `ui/src/pages/HomePage.tsx`                         | History button (≥ lg next to the h1; < lg icon-only at the end of the strip row).                                                                                                          |
| `ui/src/components/layout/AppLayout.tsx`            | « History » breadcrumb segment.                                                                                                                                                            |
| `ui/src/index.css` + `design-system/tokens.md`      | Series tokens, light and dark: `--color-room-temp`, `-hum`, `-lux`, `-presence`, `-shutter`, `--color-room-comfort-bg/-ink`, `--color-room-eco-bg/-ink`.                                   |
| `ui/src/i18n/locales/{en,fr}.json`                  | `roomHistory.*` keys added and removed.                                                                                                                                                    |

## Colours (artifact charter)

| Token                      | Light     | Dark      | Use                            |
| -------------------------- | --------- | --------- | ------------------------------ |
| `--color-room-temp`        | `#C4572E` | `#F0936B` | Temperature curve, setpoint    |
| `--color-room-hum`         | `#247EB5` | `#5DA8F0` | Humidity curve                 |
| `--color-room-lux`         | `#3E7FA3` | `#7FB8D4` | Luminosity curve               |
| `--color-room-presence`    | `#13794A` | `#3DDB89` | Presence band                  |
| `--color-room-shutter`     | `#4F5763` | `#94A3B8` | Shutters line and fill         |
| `--color-room-comfort-bg`  | `#FBE7DF` | `#3E241B` | Heating band, comfort segments |
| `--color-room-comfort-ink` | `#A8441C` | `#F0936B` | Their label                    |
| `--color-room-eco-bg`      | `#E3EBF1` | `#243240` | Heating band, eco segments     |
| `--color-room-eco-ink`     | `#4A545B` | `#A8B1B7` | Their label                    |

Lights keep `--color-active` (amber, on). CO₂, power and openings keep the primary ink.

## Live tile values

`liveValueOf(key, agg: ZoneAggregatedData)` maps a group to the zone's live aggregate:
`temp → temperature`, `hum → humidity`, `lux → luminosity`, `power → powerTotal`,
`presence → motion` (+ count of sensors is not live: « présent » / « calme »),
`lights → lightsOn / lightsTotal`, `shutters → averageShutterPosition`. Others return `null` and the
tile falls back to the value at the cursor. Used only while the cursor sits on now on the current
window.
