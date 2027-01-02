# Storage { #database-architecture }

What Sowel keeps, where, for how long, and which part writes it.
{ .sowel-lead }

| Store        | Holds                                                                     | Without it                                                |
| ------------ | ------------------------------------------------------------------------- | --------------------------------------------------------- |
| **SQLite**   | Configuration, current values, users, sessions, journals: `data/sowel.db` | Sowel does not start                                      |
| **InfluxDB** | History of the measures, and energy                                       | Sowel runs, without curves and with partial energy totals |

## SQLite { #sqlite }

- The library is `better-sqlite3`, whose API is synchronous on purpose, without callbacks or a queue.
- `PRAGMA journal_mode=WAL` lets reads and writes run together.
- The files of `migrations/` run at startup, in the order of their numbers.
- Batches are written in a transaction.
- Ids are UUID v4 (`crypto.randomUUID()`), dates are ISO 8601.

??? note "Why `synchronous=NORMAL` is written out (issue #694)"

    `PRAGMA synchronous=NORMAL` was already the effective value, but only because better-sqlite3 compiles `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1` and SQLite applies it to a database already in WAL mode when it is opened. A new file is created in `delete` mode and takes FULL. Switching it to WAL afterwards does not apply the WAL default, so a fresh install ran its first process lifetime at FULL. Setting it makes the choice Sowel's own, and `database.test.ts` checks it.

    NORMAL accepts one risk. A power loss or a system crash can lose the transactions committed since the last checkpoint: up to about 4 MB of WAL at the default `wal_autocheckpoint`, so possibly minutes of writes, though Linux writes back much sooner in practice. It cannot corrupt the database, and what is recovered is consistent. A process crash or a container restart loses nothing. Stopping a virtual machine by force counts as a power loss.

    The setting decides when SQLite calls fsync, never how many pages it writes. It does not reduce write wear.

## InfluxDB { #influxdb }

InfluxDB comes with the official `docker-compose.yml`. Without it Sowel keeps running, but raises the alarm [below](#influxdb-outage) at each start and stores no history. Once it answers, Sowel creates the buckets and the tasks below by itself.

```mermaid
flowchart LR
  accTitle: InfluxDB buckets
  accDescr: The history writer and the self-consumption writer write to the raw bucket sowel, kept 7 days. Energy is summed per hour into sowel-energy-hourly, kept 2 years, then per day into sowel-energy-daily, kept 10 years. All measures are averaged per hour into sowel-hourly, kept 90 days, then per day into sowel-daily, kept 5 years. Hourly rain is copied into sowel-rain-hourly, kept 1 year. The reports of a home battery go straight to sowel-battery, kept 1 year.
  writers["Writers<br/>history, energy"]:::outside
  raw["sowel<br/>raw points, 7 days"]:::key
  eh["sowel-energy-hourly<br/>sums, 2 years"]
  ed["sowel-energy-daily<br/>sums, 10 years"]
  h["sowel-hourly<br/>mean, min, max,<br/>90 days"]
  d["sowel-daily<br/>mean, min, max,<br/>5 years"]
  r["sowel-rain-hourly<br/>rain, 1 year"]
  b["sowel-battery<br/>home battery, 1 year"]
  writers --> raw
  raw -- "energy" --> eh --> ed
  raw -- "every measure" --> h --> d
  h -- "rain" ---> r
  writers -- "battery" --> b
```

| Task                      | From, to                                      | Runs                    | Reads back                     |
| ------------------------- | --------------------------------------------- | ----------------------- | ------------------------------ |
| `sowel-energy-sum-hourly` | `sowel` to `sowel-energy-hourly`              | every hour              | the last 7 hours               |
| `sowel-energy-sum-daily`  | `sowel-energy-hourly` to `sowel-energy-daily` | every hour, 10 min late | the last 2 complete local days |
| `sowel-downsample-hourly` | `sowel` to `sowel-hourly`                     | every hour              | the last hour                  |
| `sowel-downsample-daily`  | `sowel-hourly` to `sowel-daily`               | every day               | the last day                   |
| `sowel-rain-copy-hourly`  | `sowel-hourly` to `sowel-rain-hourly`         | every hour, 5 min late  | the last 24 hours              |

!!! warning "In a Flux query on energy"

    `aggregateWindow` needs `timeSrc: "_start"`. By default a sum is stamped at the end of its window, one hour or one day late.

    A daily window also needs `location`, and a range that starts and ends at a local midnight. Without `location` the day is cut at 00:00 UTC; a window cut by the range holds a partial day.

A daily energy point is one local day, stamped at its midnight. The zone is written in the text of `sowel-energy-sum-daily`, so Sowel updates that task at startup when the zone changes. The other tasks are only created.

The energy buckets hold finished hours and days only. The history of an energy series reads them, then sums what they do not have yet, from yesterday's midnight, from the raw bucket, with the same stamps (spec 277). When they hold nothing for the period, all of it is read from the raw bucket.

Daily points can still sit on other days: written before v1.114.0, which cut them in UTC, restored from an old backup, or summed before the home moved to another zone. At startup Sowel looks for daily points that are not at a local midnight, and for days the hourly bucket has and the daily one lacks. It computes those months again from `sowel-energy-hourly` (`src/energy/energy-daily-rebuild.ts`, #1750). A day whose hourly points have holes is left as it is, and listed in the log; it can then overlap the next day by an hour or two. When InfluxDB fails on the way, Sowel tries again five minutes later, then less and less often, up to every hour. Days older than the hourly retention are not touched.

### Home battery { #battery }

`sowel-battery` keeps the reports of a home battery for a year (spec 275). It is made on the first report, so a home without a battery does not have it. Each point of `battery_report`, tagged `equipmentId`, holds every reading of the battery's device under its key, and `asked_w`, the power Sowel asks: a cell's voltage means something only next to the power of the same instant. One point per report while a power flows or a reading moves, 5 s apart at least, and one every 5 minutes at rest. A reading missing from the report is missing from the point. Free texts are left out, since one could be a serial number. It is not in the backup.

### Rain { #rain }

The daily bucket only stores means, so rain is summed from the hourly points, which `sowel-hourly` keeps for 90 days. `sowel-rain-hourly` keeps the same points for a year (spec 186). It is filled from everything `sowel-hourly` holds at every start; copying a point twice changes nothing.

A query reads both buckets, keeps one point per hour, then sums per hour or per local day. Days are cut at that moment, so nothing stored depends on the time zone: a new `TZ` or a new home location moves the days at the next read. If `sowel-rain-hourly` cannot be read, the query uses `sowel-hourly` alone.

An hour is stamped at its end in both buckets, and the query gives it back stamped at its start. It therefore reads one hour later than the period asked: the hours that start in the period, neither the last one before it nor one less at the end (#1769).

An hour of rain can arrive once it is over, from a late poll or a plugin that catches up (`sourceTimestamp` before the current hour). The history writer then writes it straight to `sowel-hourly` and `sowel-rain-hourly`, each within its retention, stamped at the end of the hour like the task does (#1036). Past the retention of the raw bucket, it skips that one.

### When InfluxDB does not answer { #influxdb-outage }

Points are buffered in memory, one buffer per bucket, sent every 5 s in requests of 500 points at most, and stamped when they are buffered (`src/core/influx-writer.ts`, #1701). What happens next depends on the answer:

| Answer                                | Points of the request                          | Alarm                          |
| ------------------------------------- | ---------------------------------------------- | ------------------------------ |
| No answer, 429, 5xx                   | Kept, sent again until they pass, up to 7 days | After 5 minutes without a pass |
| 401, 403, 404: token, org or bucket   | Lost, not sent again                           | After 5 minutes without a pass |
| 400, 413, 422: this batch is at fault | Lost, except the points InfluxDB says it kept  | None, a line in the log        |

- **Memory**: at most 200,000 points wait for the raw bucket, and 20,000 for each of the three others written directly (`sowel-energy-hourly`, `sowel-hourly`, `sowel-rain-hourly`). A point takes about 280 bytes, so about 55 MB for the raw bucket and 75 MB in all. At 3 points a second, the raw buffer holds 18 hours. When it is full, the oldest 30 % are dropped, and the log says how many.
- **Return**: what waited arrives within about two minutes, one request at a time.
- **Restart**: the buffers are in memory only. Sowel tries a last send for 2 s when it stops; what InfluxDB does not take then is lost, and the log says how many points.
- **Alarm** (source `history`): one for the outage, one for the refusals, whatever the number of buckets. An InfluxDB restart stays silent. The outage alarm ends once InfluxDB takes writes again. The refusal alarm names the bucket and ends at the next write that passes there, or when the same refusal ends in another bucket; a bucket written once in a while can therefore keep it for some time after the repair.
- **Sums and means**: the hourly energy sum reads the last 7 hours, so an outage of up to about 6 hours is caught up at the next full hour. Beyond, the points are in the raw bucket but the hours older than that are missing from `sowel-energy-hourly`. The hourly mean of the other measures reads one hour only: it stays missing for the hours of the outage.

`GET /api/v1/history/status` counts the points InfluxDB accepted (`pointsWritten24h`) and the write requests that failed, retries included (`errors24h`).

## What is written, and when { #what-is-written }

### A held-back value is written later { #a-held-back-value-is-written-later }

The history writer drops samples that add nothing: a value within the deadband of its category, or one that arrives less than 30 s after the last write (`history.minWriteInterval`).

A value turned down by the interval is kept. It is written when the 30 s are up, stamped with the time it arrived, unless a newer value is written first or it is within the deadband by then. Without this rule, a shutter that reported 97 % and then 0 % within 25 s showed as open for hours (#1382). Values held at shutdown are written too.

### Energy deltas are accumulated, never sampled { #energy-deltas-are-accumulated-never-sampled }

An `energy` binding carries what was added since the previous report, in Wh. Dropping one loses it for good. Meters report at very different rates: a Shelly EM sends one report a minute, a Tuya PJ-1203A about thirty, of which one carries the whole 10 Wh step of its counter.

- `HistoryWriter` adds up the live reports of each minute and writes one point, stamped at the start of the minute, with its peak and off-peak parts.
- `SelfConsumptionWriter` does the same with the grid and the production of that minute, and derives `autoconso`, `injection` and what the house used.
- Production includes the `production` deltas that `PowerSubmeterIntegrator` writes for a submeter flagged `localProduction` (spec 195): a panel wired behind it, which the grid meter sees and the production meter does not. A minute that holds such a delta and no grid report hands it to the next minute written.

### One writer per series { #one-authority-per-series }

The two writers close their minutes at different times: `HistoryWriter` for each binding, `SelfConsumptionWriter` at the first report of the next minute from either meter. If both wrote a series, the last one would win by chance. So the grid meter's `energy`, `energy_hp` and `energy_hc` have a single writer:

| Home                           | Writer of the three series | What `HistoryWriter` still writes                                                                                      |
| ------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Grid meter alone               | `HistoryWriter`            | Everything                                                                                                             |
| With a production meter        | `SelfConsumptionWriter`    | Everything else: power, voltage, `energy_forward`, `energy_reverse`, every submeter, the production meter's own energy |
| With a home battery (spec 258) | `SelfConsumptionWriter`    | The same, except the production meter's `autoconso` and `injection`, which move too when the meter reports them itself |

Both read the same rule, `ownsGridSeries` (`src/energy/household-inputs.ts`), from the equipments known at that moment. Adding or removing the production meter or the battery hands the series over without a restart.

- Every minute with a grid report is written. A minute without production is a pure import (`autoconso = 0`). Only a minute with production and no grid report is dropped, since the export is then unknown.
- Reports with an explicit `sourceTimestamp`, such as the 30-minute windows of Netatmo and Legrand, are already sums. `HistoryWriter` writes them unchanged, and their peak and off-peak parts are worked out over the 30 minutes.

What the figures mean and how they are priced is in [Energy](energy.md).
