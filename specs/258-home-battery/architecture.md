# Architecture: Spec 258

## Flow

```
battery plugin ── battery_power, home_battery_level
      │
      ▼
home_battery equipment ── equipment.data.changed
      │
      ├─► HomeBatteryIntegrator   W → Wh per minute (charged, discharged)
      │         │
      │         ▼
      │   SelfConsumptionWriter   grid + solar + battery ─► splitHomeFlows ─► InfluxDB
      │         │                                                   │
      │         │                              /energy/history, /energy/bilan ─► charts
      │         ▼
      │   BatteryLedger (EV sessions), fed by the same three inputs, calls splitHomeFlows
      │
      ├─► CapacityArbiter         balance = battery − grid, one threshold per rank
      │         └─► public state, surplus samples ─► gain meter, daily metrics, roster
      │
      └─► Live page (WebSocket)   splitHomeFlows on power
```

## New modules

### `src/shared/home-battery-contract.ts`

Aliases, categories, category to alias map. Pure, bundled by the UI. Same shape as `electric-vehicle-contract.ts`.

### `src/shared/home-flows.ts`

`splitHomeFlows({ grid, solar, battery })`, the formulas of FR2. Pure, unit-free (W or Wh), bundled by the UI. No other file shares energy between sources.

### `src/shared/grid-side.ts`

`gridSide` and `hasBatteryFigures`, moved out of `pricing.ts` in slice E: the Consumption chart shares its bars with the same code as the bill.

### `src/energy/home-battery-integrator.ts`

Integrates `battery_power` for the enabled battery. Reuses `splitTrapezoidWh` and the stale threshold of `PowerSubmeterIntegrator`; not merged into it, since that class is about consumption submeters and its filter excludes this type. Emits minute-stamped `charged` and `discharged` deltas on the bus and writes them. State kept in memory only: a restart loses under a minute.

### `src/energy/household-inputs.ts`

`ownsGridSeries(equipments)`: a grid meter with a production meter or a battery. The one predicate read by `SelfConsumptionWriter` and `HistoryWriter`, which must always agree on who writes the grid series.

### `src/energy/ev-sessions/battery-ledger.ts`

The grid, the sun and the battery by minute, for the EV sessions (FR7). Fed by the live deltas of the two meters and by the integrator's minutes; calls `splitHomeFlows`. Used only for a window in which the home had a battery: any other window keeps the code of spec 191.

### `src/energy/arbiter-balance.ts`

Pure: the balance and its two sides (`balanceOf`), what is available on a side (`availableAt`), a grant's watts taken from both headrooms (`takeFrom`), the import a tolerance excuses (`excusedImportW`). The arbiter calls it; the class keeps its state machine.

### `src/energy/battery-plausibility.ts`

Whether the battery's power can be true next to the other meters: `isImpossibleBatteryPower` and `isFrozenBatteryPower` (pure), and `BatteryPlausibility`, the verdict over time (two minutes to refuse, a changed value to trust again). `HomeBatteryWatch` feeds it.

### `src/energy/home-battery-watch.ts`

The one verdict on the battery's power (#1629). It listens to the battery, the grid meter and the settings, checks at each report of the battery and of the grid meter with what the bindings of the panels and the loads hold then, and has no timer. It keeps two `BatteryPlausibility`: `proof`, which every reader follows, and `doubt`, which also moves when the panels cannot be read and which the arbiter alone follows. It starts before the arbiter and the integrator, which then read the verdict at the same report, and does nothing in a house without a battery. It hands the verdict to the equipment manager (`setHomeBatteryVerdict`), which puts `contradicted` (proved) and `suspect` (doubted) on the power binding, next to `deviceOffline`, read from the join that already gives the bindings. `readHomeBattery` turns them into `fresh`, `offline` and `level` for the arbiter (which passes `cautious` to leave a suspect power out), the integrator, `powerReadingCurrent` and the screens. `equipment.home_battery.changed` tells the integrator and the open pages when `contradicted` or `deviceOffline` changes: the equipment's status does not move when it was `degraded` already.

### `src/shared/home-battery-rank.ts`

Pure: `findHomeBattery`, `rankedLoads` and `parseArbiterPriority`, which every reader of the order shares, `arbiterOrder`, the effective order of the loads and the battery, and whether a load is below the battery in it. In `src/shared/` because the settings card reads it too, and the Docker build of the UI copies only that folder.

## The arbiter

`accounting()` returns `{ balanceW, aboveW, belowW }` in place of the single `exportW`. Without a battery the three are equal, which is what keeps today's behaviour.

- **Release pass**: loads below the battery first, on the deficit seen from below, then loads above on what remains of theirs. One hold timer per side. With a single side, today's loop.
- **Grant pass**: two running headrooms. Every grant takes `w` from both. (`min(belowW, aboveW)` after a grant above allowed a double grant: 3 000 W of surplus, battery at its 2 000 W maximum, 1 500 W granted above; the export is gone, but the side below still read 1 000 W.)
- **After a revoke**: both hold timers restart. The deficit seen from above is lowered by what the loads below have just freed, so that one deficit is never paid twice.
- **Budgets** (spec 185): each modulating claim reads the headroom of its side.
- **Watchdogs**: `exportAtRevoke` and `exportAtDecrease` hold `balanceW`.
- **Priority list**: `rosterIds()`, the roster and the timeline lanes skip the battery id; the rank lookup keeps it. An id that is no longer a battery is ignored, as an unknown id is today.
- **Stale battery**: `runState()` returns `degraded`, grants are withdrawn. The recipes receive the existing reason `meter-stale` (external packages type on that union); the journal says which reading is missing (`battery-stale`), or that the meters contradict it (`battery-contradicted`).

## Data

| What                      | Change                                      |
| ------------------------- | ------------------------------------------- |
| `EquipmentType`           | `home_battery`                              |
| `DataCategory`            | `battery_power`, `home_battery_level`       |
| `arbiter_surplus_log`     | `battery_w REAL` nullable                   |
| EV session table          | `battery_wh REAL NOT NULL DEFAULT 0`        |
| InfluxDB `equipment_data` | the new aliases of FR3, `category = energy` |

Migration numbers are taken when each slice is written: 058 is used, and 057 is held by #1589. No setting is added: the rank is in the existing priority list.

`battery_power` is historised by default like `power` (mean when downsampled), `home_battery_level` like `ev_battery_level`.

## API

`GET /energy/history` and `/energy/bilan`, new **optional** fields, absent without a battery so that external readers see no change:

| Object               | Fields                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EnergyPoint`        | `battery_to_house`, `battery_charged`, `battery_from_grid`, `grid_hp`, `grid_hc`, `battery_to_house_hp`/`_hc`, `battery_from_grid_hp`/`_hc` (Wh), `cost_grid_hp`, `cost_grid_hc`, `cost_battery_to_house`, `cost_battery_from_grid` (€) |
| `EnergyTotals`       | `total_battery_to_house`, `total_battery_from_grid`, `total_battery_from_grid_hp`/`_hc`                                                                                                                                                 |
| EV session, month    | `batteryWh`                                                                                                                                                                                                                             |
| Bilan                | `batteryAvoided` (€), for the period and per point; in `energy`, `batteryWh` and `batteryFromGridWh`                                                                                                                                    |
| `ArbiterPublicState` | `battery: { equipmentId, name, rank, powerW, level, fresh } \| null`                                                                                                                                                                    |

`battery_to_house` and `battery_from_grid` are the sums of what is stored by tariff. `cost_battery_*` prices the two. `cost_grid_*` is the price of the import. It cannot be derived from `cost_hp` and `cost_hc`, which price what the house used: a night charge can fall on an hour when the house reads 0, and a month can be crossed by a price change.

`battery_charged` is read by alias, not by equipment id, so that a battery deleted or replaced keeps its past.

`POST` and `PUT /equipments` answer 409 for a second enabled battery.

`GET /equipments` gives each `home_battery` a `powerReadingCurrent` (`true`, `false`, or `null` without a numeric power), like the submeter feed (#832), so that a wall display stops counting a battery that went silent. It is `readHomeBattery().fresh`, the rule of the Live page, without the engine's offline grace. `GET /equipments/:id` does not have it, as for a submeter. No other equipment changes. _Added after slice J._

## Every reader of the grid meter

Checked one by one, so that none is forgotten.

| Reader                                                                    | With a battery                                                                                   | Slice |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----- |
| `capacity-arbiter.ts`                                                     | FR5                                                                                              | G     |
| `arbiter-gain-meter.ts`                                                   | Right through `availableSurplusW`; test added                                                    | G     |
| `arbiter-metrics.ts`, rollup                                              | Surplus taken by a higher-ranked battery is not missed                                           | H     |
| `arbiter-timeline.ts`                                                     | Curve on the balance; no lane for the battery                                                    | H     |
| `self-consumption-writer.ts`                                              | FR3                                                                                              | C     |
| `history-writer.ts`                                                       | Shared predicate                                                                                 | C     |
| `pricing.ts`, `energy-history.ts`                                         | FR4                                                                                              | D     |
| `bilan.ts`: `splitPoint`, `gridWhOf`, `billOf`, `usageRows`, `consumedWh` | Each assumes grid = consumption − sun                                                            | D     |
| `ArbiterSettings.tsx`                                                     | Drops ids without a profile when it saves: it would erase the battery's rank                     | G     |
| `sowel-energy-display` (firmware, own repository)                         | Grid = consumption − self-consumption, wrong with a discharge                                    | I     |
| `ev-session-tracker.ts`, `house-grid.ts`                                  | FR7                                                                                              | F     |
| `power-submeter-integrator.ts`                                            | Battery excluded by type                                                                         | A     |
| `battery-monitor.ts`, zone aggregator                                     | Not concerned, by category; tests added                                                          | A     |
| `annex-mirror.ts`                                                         | A mirrored battery becomes a `sensor`, not an `energy_meter`: that type is a submeter on its own | A     |
| `LiveEnergyPage`, `live-headline`, `live-staleness`                       | FR8                                                                                              | B     |
| `LiveSubmeterBreakdown`                                                   | House total from `splitHomeFlows`                                                                | B     |
| `EnergyPage`, `ProductionPage`, `BilanPage`                               | FR8                                                                                              | E     |
| `scripts/energy/recompute-household-energy.ts` and siblings               | Refuse to run when a battery exists                                                              | C     |

## Risks

| Risk                                                                       | Answer                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Regression in the arbiter of a house without a battery                     | Existing tests unchanged, plus a differential run (plan, level 3)         |
| The battery's reaction time: the grid jumps for a few seconds at each step | Smoothing and holds absorb it; simulated with a delay of 0 to 10 s        |
| Grid and battery read at different moments                                 | Both smoothed with the same constant; simulated with offset cadences      |
| A minute split between two writers                                         | One predicate, one integration test on both writers                       |
| Fork of `FlowDiagram` for the fourth node                                  | One component, an optional slot; UPS and three-node renders held by tests |
