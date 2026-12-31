# Energy { #energy }

How Sowel shares energy between its sources, decides which load runs on the sun, prices everything and counts each car charge.
{ .sowel-lead }

How the same subjects look on screen is in the [user guide](../../user/energy.md). Two pages go into the detail of the algorithms: [Surplus arbiter](surplus-arbiter.md) and [Panel health](pv-health.md). The buckets and the writers are in [Storage](storage.md#influxdb).

| Part            | Code                                                     | Role                                                      |
| --------------- | -------------------------------------------------------- | --------------------------------------------------------- |
| Home battery    | `home-battery-integrator.ts`, `src/shared/home-flows.ts` | Turns the battery's power into energy and shares it       |
| Battery control | `battery-control.ts`, `battery-setpoint.ts`              | Gives the battery its power, if its owner asks for it     |
| Surplus arbiter | `capacity-arbiter.ts`                                    | Gives the solar surplus to flexible loads                 |
| Daily metrics   | `arbiter-metrics-rollup.ts`                              | Keeps 400 days of figures on the arbiter                  |
| Gain meter      | `arbiter-gain-meter.ts`                                  | Measures what the arbiter earns                           |
| Pricing         | `pricing.ts`, `tariff-version-store.ts`                  | Prices energy when it is read, with the prices of its day |
| Price file      | `price-file/`                                            | Follows the published prices of the contract              |
| Charge sessions | `ev-sessions/`                                           | Makes one session of each plug-in of a car                |

The files are in `src/energy/` unless a path says otherwise.

## With a home battery { #with-a-home-battery-spec-258 }

Spec 258. `HomeBatteryIntegrator` turns the battery's power, positive while it charges, into `charged` and `discharged`, one point of each a minute. Between two readings the power is taken as linear, cut at each minute and at each change of sign.

### When the reading can be trusted { #battery-reading-trust }

- The last reading is held while it is fresh enough. Past that, or two minutes after the device that gives it went offline, the minutes have no point.
- A power that the other meters contradict is refused too. `HomeBatteryWatch` (`home-battery-watch.ts`) checks it at each report of the battery and of the grid meter, whether the arbiter is on or off. The equipment manager puts the verdict on the binding, where every reader finds it through `readHomeBattery`.
- When the production meter is silent or stuck, nothing can be proved. A frozen battery power is then only `suspect`, and only the arbiter ignores it.
- A reading of 0 W follows the same rules. A power above 100 kW is no reading (`isHomeBatteryReadingFresh`): it is ignored with one warning, and the last good reading stands.
- When the clock jumps by more than 30 minutes, the integration starts again from the next reading.

### When Sowel runs the battery { #battery-control }

Spec 273, off by default. The owner turns it on in **Administration > Solar installation**; its settings are under `energy.batteryControl.`, and `GET /api/v1/energy/battery-control` gives them with the state. A shadow instance never starts it.

`SetpointPlanner` (`battery-setpoint.ts`) decides, `BatteryControl` (`battery-control.ts`) reads and sends. The power asked is what the sun leaves beyond the house's use, plus 15 W of import. It goes down at once, and up only to the smallest power the last 20 s called for. Once the battery charges with the sun, it follows the last reading both ways: a surplus missed is lost, while a little too much charge is given back later, less the losses. A start, a discharge and a full charge keep the 20 s. A meter may send its reading a few seconds late, so a charge also waits 5 s after the battery has followed before it counts a new balance.

- **The first time it runs**, a battery declared before its plugin took orders gets the order and its reading, and the ceilings the battery gives that day become the owner's maximums: raised later in the maker's app, they change nothing here.
- **Each watt is counted once.** The battery follows an order after 2 to 9 s, and the meters report at different times. A balance therefore counts only when the grid was read after the battery holds what it was asked. Meanwhile only an excess is corrected, when even the full order would be too much.
- **Silence is safe.** An order is worth 60 s for the plugin, and is sent again every 20 s. In doubt (a meter silent for 60 s, a contradicted power, another controller) Sowel asks for rest once and says nothing more.
- **A slow meter is a silent one.** After a silence, a meter is believed again at its second reading, less than 60 s after the first. One that speaks every 65 s would otherwise stop and start the battery for ever.
- **A lost level** stops the discharge once the battery gave 100 Wh since the last one: its minimum could no longer be kept. The sun may still charge it.
- **Its cells speak when its level lies** (spec 275). `CellGuard` (`battery-cells.ts`) follows the lowest reading of category `battery_cell_voltage`. At or under `minCellVoltage` on every reading for 60 s while it discharges, the most it may give becomes half of what it gives, then half again, and 0 under 150 W. A cell sags at each start and rises at rest, so a dip counts for nothing and only 10 points of level gained lift the limit, which stands while the cells cannot be read. The minimum level applies beside it.
- **A battery that charges by itself** is told, not fought: asked to rest, more than 50 W entering for 60 s give the reason `self-charge`, which is no fault. The same when it was asked to give and its cells had already been seen low: it is empty, and is left at rest until it gains 10 points. Without low cells, it is taken for another controller.
- **A full charge sets the level right** (spec 275). `FullCharge` (`battery-full-charge.ts`) counts `fullChargeDays` from the last 100 %, then charges from the grid in the longest off-peak period of the day, or from 02:00 to 06:00 without off-peak hours. The power is the lowest of the maximum charge power and of what keeps the grid under 80 % of the subscribed power, 1 000 W at most when that power is not known. It ends when the battery has said 100 % for 2 minutes. A period that ends before that goes on in the next one, and the battery serves the house in between; after three it is given up until the next date. A battery that takes nothing for 15 minutes is left for that period. Its dates are in the setting `energy.batteryControl.fullCharge`, which only Sowel writes. The arbiter sees no surplus in it: its balance is what the battery takes minus what the grid gives.
- **What was asked, not what is read.** When the battery's reading is within 10 % of the order, or stronger (a load on its backup socket), the order counts in the balance: the reading would leave the same error on the grid for ever. A weaker reading is a battery that is full, empty or limited, and it counts.
- **Another controller** is seen on the setpoint the battery reads back. Sowel takes the battery back once, then leaves it for 5 minutes at a time.
- **A clock set back** by more than a second makes it start afresh: every time it kept would be in the future.
- After 10 minutes of trouble the alarm `battery-control` is raised. It ends after one minute without trouble, or ten after another controller was last seen.

`BatteryRecorder` (`battery-recorder.ts`) writes each report of the battery with the power asked in one point, kept a year in [its own bucket](storage.md#battery), whether Sowel runs it or not. It is there to understand the battery: nothing reads it to decide.

### Sharing a minute { #sharing-a-minute }

`SelfConsumptionWriter` reads the grid, the production and the battery, and `splitHomeFlows` (`src/shared/home-flows.ts`) shares the minute. No other code shares measured energy between sources: the charge sessions and the Live page call the same function.

```mermaid
flowchart LR
  accTitle: Who is served first in a minute
  accDescr: The house takes the sun first, then the battery, then the grid. The battery takes the sun left over, then the grid. What remains of the sun is exported.
  sun["Sun"]:::key
  battery["Battery"]
  grid["Grid"]:::outside
  house["House"]
  charge["Battery charge"]
  export["Export"]:::quiet
  sun -- "1st" --> house
  battery -- "2nd" --> house
  grid -- "3rd" --> house
  sun -- "what is left, 1st" --> charge
  grid -- "2nd" --> charge
  sun -- "the rest" --> export
```

| Equipment  | Alias                     | Meaning with a battery                                          |
| ---------- | ------------------------- | --------------------------------------------------------------- |
| Grid meter | `energy`, `energy_hp/hc`  | What the house used, without the battery's charge and discharge |
| Grid meter | `grid_hp`, `grid_hc`      | What was bought, by tariff                                      |
| Grid meter | `battery_to_house_hp/hc`  | What the battery gave the house, by tariff                      |
| Grid meter | `battery_from_grid_hp/hc` | What was bought to charge the battery, by tariff                |
| Production | `autoconso`, `injection`  | The sun used directly by the house, and the export              |
| Battery    | `charged`, `discharged`   | Energy in and out                                               |

- The shares are on the grid meter, so deleting the battery changes no past figure.
- The six grid, battery-to-house and battery-from-grid series are always stored together, zeros included, and read only as a full set. In a home without a battery, a counter that a meter names `grid_hp` is stored like any other and never touches the bill.
- In every minute, what the house used, less the sun it used and what the battery gave, plus what was bought for the battery, equals `grid_hp + grid_hc`.
- The shares are split by tariff like the import. A day or a month read as one point therefore prices the battery's saving exactly, and what neither the grid nor the battery explains is the sun.

### Timing { #battery-timing }

- A minute closes 60 s after its end, so that the battery's delta counts in its own minute. Without a battery it closes at the first report of the next minute.
- A grid delta that covers several minutes, from a cloud meter polled every 5 minutes for example, takes the sun and the battery of the minutes it skipped, up to 30 minutes back.
- A 30-minute window takes the battery's minutes of that window, kept in memory for 48 hours. A restart loses them: the earlier windows are then counted without the battery.
- The repair scripts of `scripts/energy/` that rewrite the household series refuse to run in a home with a battery.

### Reading the figures { #reading-the-figures }

The stored shares are priced as they are: nothing is shared a second time.

- `gridSide` (`src/shared/grid-side.ts`) gives what a point bought: `grid_hp` and `grid_hc` when it has them, the consumption less the sun otherwise. A day or a month can hold minutes from before the battery was declared. Their import is what the energy balance leaves over the measured one, shared by tariff in proportion of the consumption.
- `pricePoints` (`pricing.ts`) keeps `cost_hp` and `cost_hc` as the price of what the house used. It adds the price of the import (`cost_grid_*`), of what the battery gave (`cost_battery_to_house`) and of its charge from the grid (`cost_battery_from_grid`).
- `splitBatteryPoint` (`bilan.ts`) splits a point in three: **paid** is the price of the import, **the battery** saved what it gave less its charge from the grid, and **the sun** is the remainder of what the house used.

??? example "Two hours, in euros"

    **By day, at 0.25 €/kWh.** The house uses 3 kWh: 1 from the sun, 1.5 from the battery, 0.5 bought. That is worth €0.75: €0.125 is paid, the battery saves €0.375, and the sun the remainder, €0.25.

    **The night before, at 0.16 €/kWh.** The house used 0.3 kWh and the battery took 2 kWh from the grid. €0.048 is used and €0.368 is paid, so the battery saved −€0.32 and the sun nothing.

    The battery's saving is therefore read over a day or more.

## Surplus arbiter { #energy-capacity-arbiter-spec-140 }

Spec 140. `CapacityArbiter` is the only reader of the grid meter for arbitration, and shares the solar surplus between the loads declared flexible. It is off by default (`energy.arbiter.enabled = false`), and then changes nothing.

**It sends no order.** A recipe claims power with `ctx.helpers.energy.claimCapacity()` and acts when it is called back ([how to](../recipe-development.md#energy-surplus-capacity-claims-spec-140)). Grants live in memory and are rebuilt after a restart.

### Counting the surplus { #arbiter-surplus }

- **What is available** is `exportW + Σ effectiveWatts(grants)`, on the signed reading of the meter. An export that collapses because of the arbiter's own grants is never a deficit. An import is.
- **The effective watts of a load** are its live draw when its own power binding is fresh. Otherwise they are a learned value: the trimmed median of its past runs, without the samples under the threshold. Failing that, the declared profile.
- **With a home battery** (spec 258), the meter alone hides both surplus and deficit. Every decision then reads `balance = battery − grid` in place of the export (`arbiter-balance.ts`). The battery's id is in the priority list for its rank only: a load above it counts the whole balance, a load below it only what the battery leaves, and a discharge is a deficit for both. A silent battery degrades the arbiter like a silent meter.

### Who is served { #arbiter-priority }

- **The owner orders the loads** in one list, read from the top to grant and from the bottom to revoke. A claim may lower its own rank (`slack`), never raise it.
- **Handover** (spec 270). A claim short of surplus may have loads ranked below it stopped, once what they would free has covered the shortfall for `engageHoldS`. The fewest needed are stopped, once. The watts freed are then kept for it: until it starts, or until the stopped loads' `releaseDelayS` plus `releaseHoldS`, no claim served after it is granted and no budget is raised. A handover that ends without a start blocks the next one for that load for 30 minutes. There is one handover at a time, in memory only, and a claim ranked above the one served takes it over.
- **Claims with a range** (spec 185). A claim may declare `minW`, `maxW` and `stepW`. It starts and stops at `minW`. Once it is granted, a second pass gives it a budget that follows the surplus:
  - the budget is raised once the target has stayed 1.5 steps above for `modulationRaiseHoldS`, counted after the previous change has settled (`modulationSettleS`);
  - it is lowered at the next evaluation once half a step below. A second decrease before the first has settled needs the export to have worsened by a step, since the smoothed reading of the meter still shows the first;
  - in a deficit, these budgets are lowered, lowest priority first, before any load is stopped;
  - a waiting claim counts what the grants below it hold above their minimum.

### A person has the last word { #arbiter-manual }

An order by hand, or a load switched on at the wall, suspends arbitration for that equipment for a set time. The interface offers "resume control now".

- **A suspension answers an event** (#958). A load left running outside arbitration earns one, and the same unchanged state never earns another. Otherwise the suspension would renew itself for ever and the arbiter could never take the load back.
- **A waiting claim does not remove that protection**, it only delays it by one suspension. Otherwise, with a recipe that claims all day, a load that somebody switched on could be stopped.
- Past its one suspension, the load is recorded as `unclaimed-run`, so that the timeline and the daily metrics do not read it as idle.

Every decision is recorded, in a list of bounded size (`GET /api/v1/energy/arbiter`), and shown on **Energy > Live**: allocation bar, timeline of the day, journal. The algorithm and every setting are in [Surplus arbiter](surplus-arbiter.md), the original design in [spec 140](https://github.com/mchacher/sowel/tree/main/specs/140-energy-capacity-arbiter).

## Daily metrics of the arbiter { #daily-metrics-spec-158 }

Spec 158. The journal and the surplus series are purged after 7 days. An hourly job (`arbiter-metrics-rollup.ts`) works out **today and yesterday** into `arbiter_daily_load_metrics` and `arbiter_daily_home_metrics`, kept 400 days. Today's row is partial, and the first run after midnight completes it. Working out yesterday every time makes a restart around midnight harmless.

- **It never touches the arbiter.** It reads the two stored series, the energy profiles of the equipments and a few settings.
- **It uses the timeline's own definition of a state**, `sustainedAfter()`, so a figure never disagrees with the ribbon on screen.
- **The figure to watch is the short cycle**: a grant revoked within `minOnS + releaseHoldS`, so a load that started on a surplus that did not last.
- **Missed export is two figures.** `waitingExportWh` is what was exported while a load was claiming it: the arbiter's own miss. `idleClaimableExportWh` is what was exported while a **deferrable** load that it would have covered was not running and nobody asked: a planner could use it. Comfort loads are left out of the second one, since an idle heat pump means the house is comfortable. On the reference installation they are 3 % and 46 %; as one figure they read 75 % "missed" and made a healthy arbiter look broken. Both are estimates (samples every 5 minutes, profiles read when the job runs), flagged in the API's `estimates`.
- **With a home battery** (spec 258), each sample also stores the battery's power (`arbiter_surplus_log.battery_w`, NULL without one). What was charging the battery is not counted as missed by a load ranked below it, and `exportWh` holds what was stored as well as what was exported.
- **Reads stop at 20,000 decisions a day**, and a truncation is logged. A run writes everything in one transaction, so one commit an hour and little wear on a flash disk.

Read them with `GET /api/v1/energy/arbiter/metrics`, or with `scripts/energy/arbiter-metrics.ts`, which opens the SQLite file and works on a restored backup.

## Gain meter of the arbiter { #arbiter-gain-meter-spec-200 }

Spec 200. `ArbiterGainMeter` measures what the arbiter earns, for the Energy costs page. Every 60 s it reads the arbiter's public state, as the interface does, and never writes to it.

1. When the arbiter is on and its meter fresh, it takes the loads in state `granted` and the sum `D` of their effective watts. A load without its own meter counts at its learned or declared watts for as long as it is granted, which overstates one that stops by itself.
2. The import is `I = max(0, −availableSurplusW)`. The solar power used by these loads is `max(0, D − I)`, shared in proportion of their watts. They are **served last by the sun**, like the charge sessions, so the figure never claims solar energy that the house itself used. With a home battery, `availableSurplusW` is the balance: a discharge counts in `I` like an import, and no battery energy is counted as sun.
3. The energy is that power over the elapsed time, 120 s at most, so that a stalled process never invents energy. It is stored in Wh, peak and off-peak, by the schedule of that minute (`TariffClassifier`).
4. It is priced when it is read, with the prices of its day (spec 202). What was stored in euros before migration 044 stays in `avoided_eur` and is added as it is.

The figures build up in memory per local day and load, and go to `arbiter_daily_gain` every 15 minutes and at shutdown. A read adds what is not written yet, and a crash loses 15 minutes at most. The first day measured is the setting `energy.arbiterGain.since`; before it, a period reads "not measured yet".

`GET /api/v1/energy/bilan` builds the rest of the page with the same loaders as `/energy/history` and `/energy/by-usage` (`loadEnergyPoints` and `loadUsagePartition` in `energy-history.ts`), so its bill is the total of the Consumption page. A point of the history prices all it consumed, solar included, and the totals price the grid side only. Without a battery, a point splits exactly into what was paid (its cost times the grid share) and what the sun avoided (its cost times the share used directly). With one, the import and the battery are measured and the sun is the remainder: see [Reading the figures](#reading-the-figures). The arithmetic is in `bilan.ts`, without any input or output.

## Pricing by tariff version { #pricing-by-tariff-version-spec-202 }

Spec 202. Every euro Sowel shows is computed when it is read, from dated prices (table `tariff_versions`, `TariffVersionStore`), and never stored. A version is valid from its start date, a local day, until the next one. The first has no start date and is open backwards, so every past point has a price. `pricing.ts` is the only place that says which price applies to which energy.

| Figure                                      | Priced with                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Points (`/energy/history`, `/energy/bilan`) | The version in force on the local date of the point's start                                                                 |
| Totals                                      | The Wh from the grid are summed per version, each version is priced once, and the results are added                         |
| Year view                                   | A month crossed by a price change is priced from its daily points. A change on the 1st crosses none and costs no daily read |
| By usage                                    | Each series point by point, at the main meter's average price of the same period                                            |
| Arbiter gain and charge sessions            | Stored in Wh, peak and off-peak, and priced with the row's day or the session's first day                                   |

**Peak and off-peak are decided when the energy is written** (`TariffClassifier`), because months and years are read from daily points, which have no time of day. The schedule can have a summer version (spec 204). `schedulesOn(config, date)` gives the summer one on a local day between `summer.from` and `summer.to`, both included, and `schedules` otherwise. A window takes the schedule of the day it starts. The classifier, the recipes' `getTariff()` and the default contract all go through it. A change of schedule does not rewrite the past.

Two approximations are accepted. Daily points are UTC days, so in the month and year views the first hour or two of the night of a price change keep the previous price. A charge session that crosses a change is priced whole with the version of its start.

At startup, when the table is empty and the older setting `energy.tariff` holds a price, the first version is created from it (`origin: "migration"`). The `prices` of that setting are not read after that. The current contract (supplier, type, subscribed power) is the setting `energy.contract`. It prices nothing: the price file matches its rows on it. `origin` is free text that pricing never reads.

## Electricity price file { #electricity-price-file-spec-203 }

Spec 203. `tariffs/electricity-prices.json`, in the repository, holds the prices suppliers publish, by contract type, subscribed power and period. It starts with EDF Tarif Bleu, rebuilt every night from the CRE open data by the `Tariffs` workflow, as a pull request that a maintainer merges ([Contributing](../contributing.md#electricity-price-file)). `parsePriceFile` (`price-file/price-file.ts`) is the one definition of a valid file, for the CI and for every instance.

`PriceFileSync` (`price-file/price-file-sync.ts`) does the reading. One minute after startup, then once a day, and on "Check now", it downloads the file from `main`, with a 10 s timeout, when the contract follows it: a supplier of the file, `autoUpdate` on, a power set. It then looks at the rows of the contract whose start date no version uses.

**A row is added by itself** when all of this is true:

- it was published since the file was last read for this contract (`energy.priceFile.seen` keeps the latest start date seen);
- it starts after every existing version, on an instance that already has a dated version;
- it moves the peak price by less than 30 % against the price before it. Two new periods in one read are compared one after the other.

The version gets `origin: "file:<supplier>"` and is announced by a `system.alarm.resolved` event: a line in the activity feed and a push, without a standing alarm.

**Every other row waits** for the owner to add it or set it aside: the prices the file already held at the first read for the contract, a row published late that starts before a version entered meanwhile, a jump of 30 % or more. One notification is sent when prices start to wait (`price-file.pending`), and `energy.priceFile.pendingNotified` prevents a restart from sending it again.

A read never changes or deletes a version. A read that fails (no network, an invalid file, a newer `format`) changes nothing: it is logged as a warning, shown in the status and tried again the next day.

| Setting                      | Holds                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `energy.priceFile.status`    | The dates of the last read, and its error                                                                                                         |
| `energy.priceFile.dismissed` | The prices set aside, as `<supplier>\|<type>\|<kva>\|<startDate>`. A version from the file that the owner deletes joins them, under its own power |

In shadow mode the timers do not run, like every other outbound poll. "Check now" still reads the file, to try the catch-up on a copy of a real database.

## Charge sessions of electric vehicles { #ev-charge-sessions-spec-191 }

Spec 191, extended by specs 192 to 194. `EvSessionTracker` turns every plug-in on an `ev_charger` into a stored session, from the moment the charger's `vehicle` leaves `disconnected` until it returns to it.

A **metered charger** (spec 193) is an `ev_charger` without a `vehicle` point, bound to an energy meter. Its session follows its `power`: it opens at the first reading of 500 W or more, and closes after 30 minutes under 500 W, dated at the last active reading. What the cars report during those 30 minutes is held, then counted against that end, or in the session if it goes on.

The tracker listens to live `equipment.data.changed` events only. A session therefore works without InfluxDB, and outlives the 7 days of the raw bucket.

### What a session costs { #ev-session-cost }

The session is cut into windows of 5 minutes.

1. **The car's draw** is the charger's `power`, held between readings for 15 minutes at most after its last report, or its `energy` deltas when it has no power.
2. **The grid side** is the main meter's live signed delta, the same input as `SelfConsumptionWriter`. A delta measures the time since the previous one and arrives about a minute later, so `HouseGridLedger` (`house-grid.ts`) spreads it over that time, minute by minute.
3. **A closed window waits** for a delta that covers its end, 3 minutes at most. The car is then charged `min(draw, import during its own part of the window)`: it is served last by the sun.
4. **Sessions that share a window** share its import in proportion of their draw (`poolImport`). A car that cannot take its share hands it to the others.
5. **When the meter did not cover the window**, or the home has no main meter, everything counts as grid. Sowel never invents solar energy.

The grid part is split into peak and off-peak by the `TariffClassifier` at that moment, stored in Wh, and priced when it is read (spec 202). The energy of the session is what the charger's meter says; the windows only give the shares, scaled when read. A session whose meter moved without any measured window counts as all grid over its duration.

**With a home battery** (spec 258), `BatteryLedger` (`battery-ledger.ts`) puts each minute through `splitHomeFlows`. The car takes from what the grid gave the **house** (the import that charges the battery is left out), then from what the battery gave it, then from the sun.

- The battery's minutes come from `HomeBatteryIntegrator`, and a window waits 60 s after its end for them.
- When the battery reported only part of a minute (`coveredS`), it counts for what the car drew and neither the grid nor the production explains.
- A window without the battery at any moment follows the five steps above.

### Which car it was { #ev-session-car }

Every report of a vehicle (`plugged`, `charging_state`, `battery_level`, `at_home`) goes into one record per vehicle, at the time the car made it (`reported_at`). `at_home` comes from its own poll and has no such time. A report counts when it was made during the session, and also:

- **up to 15 minutes before the start**, for `plugged`, `charging` or a battery level (#1105): the car dates its report from the real start, and the session may open later. This margin is fixed per car when the session opens. Any session that held that car just before shortens it: always this charger's previous one, and another charger's when it was given that car by hand or saw it charging. The latest level before the start is the session's starting level;
- **up to 15 minutes after the end**, for a battery level, which can only raise the highest level.

A car first seen on another charger within the margin may be the one that has just been plugged in here, since a metered charger opens on its first 500 W, minutes after the plug-in. Its report then counts for both sessions, and both stay to attribute.

When a session opens or is restored, the current state of each car is read the same way. A car whose last known place is away must be seen at home during the session to match, so a car that charges elsewhere never takes a session at home.

Two hours after the end, the session goes to the one vehicle seen charging, or whose battery rose by 2 points or more, and not seen away. With several or none, it stays "to attribute". A car's own unplug report does not count against it, because the car stamps it before the charger reports. A choice made by a person (`PUT /api/v1/ev-sessions/:id/attribution`, any role) is final; a session given by hand while it is open still follows its car's battery to the end.

### With two chargers { #ev-two-chargers }

A car charges in one place at a time (spec 193). Before deciding, Sowel drops the cars that an overlapping session on another charger claims, by hand or by its own evidence. "The only vehicle" is never a claim. Two sessions that claim the same car both drop it.

Several cars that still match are told apart in this order:

1. **By power** (spec 194, `power-match`). A car whose own `charge_power` keeps disagreeing with the charger's readings within 2 minutes of its report is charging elsewhere. The one car whose power agrees gets the session, when every other car has samples that do not. Readings are kept 3 hours to compare late reports, and no sample is taken while the charger is under 500 W.
2. **By energy** (`energy-match`). The one car whose battery rise times its learned energy per point fits the energy of the session, when every other car is clearly off. The energy per point is learned only from sessions attributed by hand, as a single match, by power or as the only vehicle.
3. **By habit** (`usual-vehicle`). The charger's usual vehicle (`equipments.usual_vehicle_id`) breaks the tie. It never takes a session that no car matches.

Two sessions that claim the same car with the same strength both stay to attribute. A choice by hand or a sure claim takes the car from a guess. A single match that only stands because a guess took the other car elsewhere reads `usual-vehicle` too. `currentForVehicle` (spec 192) uses the same rule.

### Cost per 100 km { #ev-cost-per-100-km }

It is the price of a kWh at home times the measured consumption: the energy at the wall per battery point, learned from the sessions at home, times the battery used per km on the trips during which the car did not charge. Charging elsewhere therefore never distorts it.

### Saving and restarting { #ev-session-restart }

Every change is saved whole. Every 30 s, Sowel closes the windows that are due, counts those whose grid readings are in, and decides the sessions whose two hours are over.

- A shutdown counts the windows still waiting, all grid where the meter has not covered them, and loses the open sessions' current window. A crash also loses the waiting ones, a few minutes at most.
- A restored session holds its charger's last reading again, within its limit.
- A closed session is followed until its two hours are over, one attributed by hand included, for its final battery level.

The full design is in [spec 191](https://github.com/mchacher/sowel/tree/main/specs/191-ev-charge-sessions), amended by specs 192 and 193 and issues #1105 and #1107.
