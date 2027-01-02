# Plan: Spec 277

## Tasks

- [x] 1. Query bounds of the downsampled rain, hour windows
- [x] 2. Energy periods from the energy buckets, completed from the raw one
- [x] 3. `calendar-buckets.ts`
- [x] 4. Bars, totals and axes in `AnalyseView`
- [x] 5. Family rule, picker, tooltip, toggles
- [x] 6. Docs EN and FR, specs index

## Test plan

| Module             | Scenario                                                         | Expected                                      |
| ------------------ | ---------------------------------------------------------------- | --------------------------------------------- |
| `history-query`    | Downsampled rain, with and without the rain-hourly bucket        | Range one hour later than the period          |
| `history-query`    | Raw rain, energy buckets                                         | Range of the period itself                    |
| `history-query`    | Energy, current month                                            | Buckets, plus the day in progress from raw    |
| `history-query`    | Energy, day held by both; period over; empty bucket; zone change | Counted once; no raw read; raw; added up      |
| `history-query`    | Energy read by a recipe (`rawOnly`)                              | Unchanged                                     |
| `calendar-buckets` | Day, week, month, leap February, year                            | 24, 7, 30, 29, 12 buckets, edge to edge       |
| `calendar-buckets` | Clock forward, clock back                                        | 23 and 25 hours; days start at midnight       |
| `calendar-buckets` | Points outside the period, empty buckets, house in another zone  | Left out; null; on their own day              |
| `calendar-buckets` | Daily mean stamped at the end of its day                         | On the bar of that day                        |
| `history-utils`    | Cumulative with measurements, states, unclassified               | Yes, no, yes                                  |
| `history-utils`    | Units of bars and curves                                         | One axis per bar unit, curve axes unchanged   |
| `ChartTooltip`     | Hour over a daily bar; same span; bar alone                      | Bar labelled with its day; said once; listed  |
| `AnalyseView`      | Week of hourly rain                                              | Bars in place, inside the plot; total         |
| `AnalyseView`      | Year; rain and temperature; energy; picker; period changed fast  | 12 months; two axes; kWh; states off; dropped |

## Validation

- `npm run validate`, docs and spec checks.
- The Flux queries run against a throwaway InfluxDB 2.7.11 with made-up points: a normal day gives 24 hours and 24 mm, the days of clock change 25 and 23, and energy includes the hour and the day in progress.
- The page drawn with made-up data, in light and dark, desktop and phone widths.
