# Spec 277: Rain and energy follow the calendar on the Analyse page

Issue: [#1769](https://github.com/mchacher/sowel/issues/1769).

Amends:

- **Spec 118**: F2 (the bar chart draws the points received) and F7 (one family per chart) for the `cumulative` family.
- **Spec 144**: goal 3, "the bar family keeps its exclusivity". It now shares a chart with measurements.

## Context

An amount (rain, energy) only means something over a known length of time. The Analyse page drew whatever points the history returned: a week showed hours, a year showed days, and only the days with data were on the axis, pushed to its edges. Each period also began with the last hour of the one before.

Rain and temperature are often read together, and the page refused to draw them on one chart.

## Goals

1. The period decides the bars, not the data received.
2. Each cumulative series gives its total for the period.
3. A cumulative series and measurements share a chart.

## Non-goals

- Cumulative series with on/off states: still refused. Steps between 0 and 1 over bars read as neither.
- A new aggregation on the server, or a change in how points are written.
- The charts of the equipment page (`HistoryPanel`), whose windows are relative ("last 7 days") and not calendar ones.

## Functional requirements

### FR1: Calendar bars

| Period | One bar per      | Bars              |
| ------ | ---------------- | ----------------- |
| Day    | hour             | 24 (23 or 25)     |
| Week   | day, from Monday | 7                 |
| Month  | day              | days of the month |
| Year   | month            | 12                |

The axis runs over exactly the period. A bucket without data keeps its place, and a bar never leaves the plot.

### FR2: Period total

Above the chart, the sum of the bars of each cumulative series, in the project's formats ("32 mm", "14.3 kWh"). The series is named when the chart has several.

### FR3: Query bounds

- Downsampled rain: an hour is stamped at its end, and the query shifts it back after `range()`. The range is now moved by the same hour, so it reads the hours that **start** in the period. Both branches (with and without `sowel-rain-hourly`).
- Raw rain was right: its points carry the start of their hour.
- The hours of the downsampled rain are no longer cut in the local zone: the day the clock goes back, the two passes of the repeated hour fell in one window.

### FR4: Energy periods

Found while checking how energy is stamped. Without this, a year of energy showed at most seven days, on the wrong bars:

- The energy buckets store their sums as `value_number`; the query read `mean`, found nothing and fell back to the raw bucket (7 days).
- That fallback stamped periods at their end and cut days in UTC.

The query now reads the energy buckets, and sums the periods they do not have yet (the hour and the day in progress) from the raw bucket, stamped the same way. Where both hold a period, the raw one counts: a late report is there first. Recipes (spec 211) keep their own read, unchanged.

Energy values are in Wh, and were labelled kWh. `CATEGORY_UNITS.energy` is now `Wh`; the formatting shows kWh from 1 kWh up.

### FR5: Bars and curves

- Bars take an axis of their own, per unit, on the right; the axes of the curves are those of spec 145. Without curves, the first bar axis is on the left.
- Curves keep their resolution (hours for a week, even the one of 169 hours). Their means are stamped at the end of the hour or day they cover: beside bars, they are drawn in the middle of it, so the mean of the 5th is on the bar of the 5th.
- Bars are lighter under a curve, for the curve to read over them.
- The tooltip always lists the bar under the pointer. When the bar covers more than the curve point, its value says what: "12 mm (Tue, Jul 21)".
- The y-axis fit and the min/max envelope apply to the curves only. Bars keep zero as their base.
- The metric picker greys out states next to a cumulative series, and the reverse.

## Edge cases

- **Clock change**: 23 or 25 hourly bars; days and months start at local midnight.
- **Hour or day to come, or without data**: no bar and no value, which is not the same as 0.
- **No data at all**: "no data" message, as before; the total reads as a dash.
- **Saved charts**: same configuration, nothing to convert. They open with the calendar bars.
- **Deleted equipment** in a saved chart: gives no axis and no total.
- **Viewer in another time zone than the house**: daily points go to the bar that holds their middle, so each day stays on its bar. The first and last day of the period can miss the hours of the time difference.
- **Changing period fast**: an answer to a period left meanwhile is dropped.

## Acceptance criteria

- [x] Each period shows the buckets of FR1, empty ones included.
- [x] No point before the start or after the end of the period, around local midnight and a clock change.
- [x] Bars never overlap the y axis.
- [x] The total of each cumulative series is above the chart.
- [x] Rain and temperature share a chart, aligned on one time axis, with a tooltip that gives both.
- [x] Cumulative series with states are still refused.
- [x] A saved chart opens as it is.
- [x] Energy over a month or a year reaches further back than the raw retention, and includes the day in progress.

## Docs delta

| Page (EN and FR)                         | Change                                                  |
| ---------------------------------------- | ------------------------------------------------------- |
| `docs/user/analyse.md`                   | New page: the Analyse page had none                     |
| `docs/user/index.md`, `mkdocs.yml`       | Link to it                                              |
| `docs/technical/architecture/storage.md` | How rain and energy are read, and where a period starts |
| `docs/technical/api-reference.md`        | What `/history/:equipmentId/:alias` returns for both    |

No screenshot.
