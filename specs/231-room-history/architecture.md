# Spec 231 — Architecture

## Data model

No SQLite change, no migration. No new event.

`src/shared/history-defaults.ts`: `CATEGORY_DEFAULTS_ON` gains `motion`, `light_state`,
`pilot_wire_mode`, `contact_door`, `contact_window`. `HistoryWriter.refreshCache()` already reads
`resolveHistorize`, so the new defaults apply at the next start (and at every
`equipment.updated` refresh).

New types in `src/shared/types.ts` (mirrored in `ui/src/types.ts`):

```ts
/** Spec 231 — one series of a zone's history sheet. */
export interface ZoneHistorySeries {
  equipmentId: string;
  equipmentName: string;
  equipmentType: EquipmentType;
  alias: string;
  category: DataCategory;
  dataType: DataType; // number | boolean | enum
  enumValues: string[] | null;
  unit: string | null;
  points: HistoryPoint[]; // discrete: carry-in at `from`, extended to min(to, now)
}

export interface ZoneHistoryResult {
  zoneId: string;
  from: string; // ISO
  to: string; // ISO
  resolution: "raw" | "1h"; // of the continuous series
  nights: { start: string; end: string }[]; // sunset → sunrise, clipped to the window
  offline: string[]; // names of the zone's offline equipments that have a listed series
  series: ZoneHistorySeries[];
}
```

## Backend

### `src/history/zone-history.ts` (new)

```ts
export const ZONE_HISTORY_CATEGORIES: ReadonlySet<DataCategory>; // the 12 categories of spec §Lanes
export const ZONE_HISTORY_MAX_WINDOW_MS = 7 * 86_400_000;

export function selectZoneHistoryBindings(
  equipments: EquipmentWithDetails[], // the zone's own, enabled
  zoneId: string,
): SelectedBinding[]; // historized (resolveHistorize or recipe output) ∧ category ∈ set
// light_state kept only on light_* and relay heaters (a pilot-wire heater's state is left out, spec 217)

export function resolveZoneHistoryWindow(
  from: string | undefined,
  to: string | undefined,
  now: number,
): { from: Date; to: Date } | { error: string }; // default last 24 h; ≤ 7 d; from ≥ now − raw retention

export async function queryZoneHistory(deps, zoneId, window, logger): Promise<ZoneHistoryResult>;
```

- One `queryHistory` call per selected binding, run with `Promise.all`. Resolution: window ≤ 26 h
  → `raw` for every series; longer → `1h` for continuous series. Discrete series (boolean, enum)
  are already forced raw with carry-in (#498).
- **Shutter position** is numeric but stepped: queried `raw` with carry-in at every window. To get
  it, `queryHistory` gains an optional `stepped?: boolean` param that applies the existing
  discrete carry-in and end extension to a numeric series. The REST `/history/:equipmentId/:alias`
  route does not pass it (unchanged).
- A failing series query is logged by `queryHistory` (`error`, with `{ err, equipmentId, alias }`)
  and returned with empty points; the request still answers 200.
- `nights`: `SunlightManager.getNights(from, to)` (new, pure on suncalc `getTimes` with the home
  coordinates) returns sunset → next sunrise intervals clipped to the window; `[]` when the home
  has no coordinates.

### Route `src/api/routes/history.ts`

`GET /api/v1/history/zone/:zoneId?from=<ISO|-24h>&to=<ISO>` — authenticated, any role (like the
other history reads).

- 404 unknown zone; 400 window error (> 7 days, starts before raw retention, `to` ≤ `from`,
  unparsable); `{ series: [] … }` with InfluxDB disconnected.
- Registered **before** `/api/v1/history/:equipmentId/:alias`, which would otherwise match
  `zone/:zoneId`.

## UI

| File                                                   | Change                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui/src/api/history.ts`                                | `getZoneHistory(zoneId, { from, to })`                                                                                                                                                                                                                                                                                            |
| `ui/src/components/history/room-lanes.ts` (new, pure)  | `buildRoomLanes(result, highlight)` → ordered groups, each with its aggregate lane and detail lanes (`aggregateCurves(series, rule, grid)`, `aggregateBands(series, rule)`), (kind `line` / `step` / `band`, colours, log scale, comfort band); `valueAtCursor(lane, t)`; `bandIntervals(points, enumValues)`; `gapSplit(points)` |
| `ui/src/components/history/RoomHistoryPlot.tsx` (new)  | Custom SVG plot (no Recharts: shared label column, bands and one cursor across lanes do not fit its model). ResizeObserver for width; pointer events on the container, not the SVG (the SVG is redrawn under the pointer)                                                                                                         |
| `ui/src/components/history/RoomHistorySheet.tsx` (new) | Sheet shell: header, period `SegmentedControl`, arrows, chips, offline names, loading and empty states. Its own portal shell: centred dialog ≥ 640 px, bottom sheet below at 90 % height (`BottomSheet` stops at 60 %)                                                                                                            |
| `ui/src/components/home/ZoneAggregationPills.tsx`      | Pills with a series become buttons opening the sheet with their group as highlight; the #1140 names line and its toggle are removed; the sheet is mounted once per strip                                                                                                                                                          |
| `ui/src/components/home/ZoneAggregationPills.test.tsx` | Updated for the removed names line                                                                                                                                                                                                                                                                                                |
| `ui/src/i18n/locales/{en,fr}.json`                     | Sheet labels (groups, states, periods, « no history », « no data », offline)                                                                                                                                                                                                                                                      |

Which pill has a series: the sheet's data is not fetched until opened, so the strip decides from
the zone's equipments in the store (a category ∈ set on an enabled equipment of the zone) and
`historyEnabled`. A pill may thus open a sheet whose lane says « No data » (binding forced off):
accepted.

## Event flow

None new. The sheet fetches once on open and on each period or window change; it does not live
update (a « refresh » is reopening). Live update is a possible follow-up.

## Files changed (summary)

- `src/shared/history-defaults.ts`, `src/shared/types.ts`
- `src/history/history-query.ts` (`stepped`), `src/history/zone-history.ts` (+ test)
- `src/zones/sunlight-manager.ts` (`getNights`, + test)
- `src/api/routes/history.ts`
- `ui/src/types.ts`, `ui/src/api/history.ts`, `ui/src/components/history/{room-lanes.ts,room-lanes.test.ts,RoomHistoryPlot.tsx,RoomHistorySheet.tsx}`, `ui/src/components/home/ZoneAggregationPills.tsx` (+ test), i18n
- Docs per spec §Docs delta
