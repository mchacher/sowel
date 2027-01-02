# Architecture: Spec 277

No migration, event, route or type change.

## Flow

```
period + date ─► calendarBuckets()          (local calendar)
                       │
GET /history/:eq/:alias│ aggregation=1h (day, week) | 1d (month, year)
   rain, energy ───────► sumIntoBuckets() ─► bars + total
   measurements ───────► centreMeans() ─────► curve rows
                                                │
                            addBarsToRows() ◄───┘ ─► ComposedChart
```

## Why the buckets are built in the UI

The server already returns hours and days stamped at their start, and adding them up into the seven or twelve buckets of a period is a pure function. A `1mo` aggregation on the server would have added an API value, and the axis would still have needed the empty buckets.

Hours and days are asked explicitly rather than with `auto`: `auto` returns days for a week of 169 hours, and a month of hours would pass the 500-point limit.

## Time stamps

| Series                          | Point stamped at       | Used as              |
| ------------------------------- | ---------------------- | -------------------- |
| Rain and energy, from the API   | Start of hour or day   | As is                |
| Measurements, `1h` and `1d`     | End of hour or UTC day | Moved to its middle  |
| Rain in `sowel-hourly` (stored) | End of hour            | Shifted in the query |

A point goes to the bucket that holds the **middle** of what it covers. At worst half a day away from an edge, it does not depend on the edge being exact.

## Drawing the bars

Recharts gives the bars of a numeric axis one width, from the two closest rows, and centres them on the row. With a curve of hundreds of points the bars would be threads, and the first one overflowed the axis.

`CalendarBar`, the `shape` of each `<Bar>`, takes only the height from Recharts. Its place and width come from the bounds of its bucket, on an axis whose domain is the period. Several series share the bucket side by side.

A bar's value sits on the curve row nearest the middle of its bucket, so that one hover finds both. The tooltip looks the bar up by bucket for the other rows.

## Files changed

| Domain  | File                                            | Change                                                      |
| ------- | ----------------------------------------------- | ----------------------------------------------------------- |
| History | `src/history/history-query.ts`                  | Rain range, hour windows, `readEnergyPeriods`               |
| UI      | `ui/src/components/history/calendar-buckets.ts` | New: buckets, sums, curve alignment, labels                 |
| UI      | `ui/src/components/history/CalendarBar.tsx`     | New: one bar, from its bucket                               |
| UI      | `ui/src/components/history/PeriodTotals.tsx`    | New: the totals above the chart                             |
| UI      | `ui/src/components/history/AnalyseView.tsx`     | Requests, bar axes, one chart for bars and curves           |
| UI      | `ui/src/components/history/ChartTooltip.tsx`    | `bars`: the bar under the pointer                           |
| UI      | `ui/src/components/history/history-utils.ts`    | `familiesCompatible`, `barUnits`, `barAxisId`, energy in Wh |

## Other readers of the rain and energy history

| Reader                          | Effect                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------ |
| `HistoryPanel` (equipment page) | Starts with the first hour that begins in the window; energy reads its buckets |
| Rain gauge sheet (spec 186)     | None: it asks one day more than it shows                                       |
| Room history (spec 231)         | None: raw bucket only                                                          |
| Recipe history (spec 211)       | None: raw bucket only, same stamps as before                                   |
| Sparklines                      | None: queries of their own                                                     |
