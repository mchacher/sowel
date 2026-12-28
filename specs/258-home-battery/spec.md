# Spec 258: Home battery

**Status**: approved 2026-12-27, implementation in progress
**Issue**: [#1593](https://github.com/mchacher/sowel/issues/1593)
**Follows**: specs 140 (surplus arbiter), 165 (load states), 185 (modulating loads), 191 (EV sessions), 195 (local production), 197 (energy pages), 200 (Bilan), 202 (dated prices)

## Context

Sowel's energy model knows the grid, the local production and the loads. A home battery is none of them, and it breaks two things.

**The figures.** The charge is counted as house consumption. The discharge makes the house look like it uses less than it does. `SelfConsumptionWriter` computes `household = max(0, grid) + autoconso`, with `autoconso = solar − injection`.

**The surplus arbiter.** It reads the grid meter only. A battery in self-consumption mode charges and discharges to hold that meter near 0, so the arbiter sees neither the surplus nor the deficit. The real `CapacityArbiter` was run over a simulated day: 14.4 kWh battery at 20 %, 5 kW solar peak, one 2 kW load always asking. The battery was ideal (no loss, immediate reaction).

| Rule                               | Load running   | Taken from the battery | Battery at midnight |
| ---------------------------------- | -------------- | ---------------------- | ------------------- |
| Today                              | 12:10 to 23:22 | 10.8 kWh               | 10 %                |
| Discharge is a deficit, load last  | 12:10 to 17:11 | 0                      | 82 %                |
| Discharge is a deficit, load first | 09:08 to 17:11 | 0                      | 82 %                |

A load granted at noon outlives the sun and empties the battery.

## Goals

1. Declare a home battery as an equipment, whatever its maker.
2. The arbiter never runs a load on the battery, and the user chooses which loads go before the battery.
3. Consumption, self-consumption, cost and Bilan are right with a battery, from the first version.
4. Live, Consumption, Production and Bilan show the battery the same way: same word, same colour, same order.
5. A house without a battery sees no change: same figures, same arbiter decisions, same screens.

## Non-goals

- **Commanding the battery** (forcing a charge, a power limit, a mode). The battery regulates itself. Read-only type, no orders.
- **The origin of discharged energy** (sun or grid). Shown as "from the battery" only.
- **Cumulative charged / discharged counters** of the device. Sowel integrates the power.
- **Several batteries.** One enabled `home_battery` per house; a second one is refused.
- **Backfill.** The model applies from the moment the battery is declared.
- **The economics of the battery** (payback, wear, charging on a schedule).
- **The plugins** (Victron, Zendure). Separate repositories; they publish the categories below.

## Vocabulary

Signs, everywhere in Sowel: grid power is positive when importing, battery power is **positive when charging**. A plugin converts its maker's sign.

## Functional requirements

### FR1: The `home_battery` type

Contract module `src/shared/home-battery-contract.ts`, on the model of `electric-vehicle-contract.ts`. A point is identified by its category, never by its key.

| Alias           | Category (new)       | Type   | Unit | Required |
| --------------- | -------------------- | ------ | ---- | -------- |
| `battery_power` | `battery_power`      | number | W    | yes      |
| `battery_level` | `home_battery_level` | number | %    | no       |

- Neither reuses an existing category. `power` would enrol the battery as a submeter and add it to the zone's power. `battery` means a cell someone replaces: it drives the low battery alarm and its badge (spec 143), and a home battery at 15 % is a normal evening. Same reasoning as `ev_battery_level` (spec 183).
- The type is in `NON_SUBMETER_TYPES`: never a slice of the by-usage chart, never part of "Other".
- Family `energy`. It never carries an energy profile: it is not a flexible load.
- Anything else a plugin binds (temperature, cycles, mode) is an extra: visible, with no effect.
- Creating or enabling a second one fails with a clear message (409).

### FR2: The flows of a minute

One pure function, `splitHomeFlows`, is the only place that shares energy between sources and uses. The history, the EV sessions and the Live page all call it, with energy or with power. It lives in `src/shared/`, so the UI bundles the same code.

Inputs: `grid` (signed), `solar` (clamped at 0: an inverter on standby draws a few watts), `battery` (signed, positive charging).

```
import     = max(0, grid)
injection  = max(0, −grid)
charge     = max(0, battery)
discharge  = max(0, −battery)

house         = max(0, grid + solar − battery)
solarUsable   = max(0, solar − injection)

solarToHouse    = min(solarUsable, house)
solarToBattery  = min(charge, solarUsable − solarToHouse)
batteryToHouse  = min(discharge, house − solarToHouse)
gridToHouse     = house − solarToHouse − batteryToHouse
gridToBattery   = min(charge − solarToBattery, max(0, import − gridToHouse))
```

The house takes the sun first, then the battery, then the grid. The battery takes the sun left over, then the grid.

When the three readings agree (no clamp):

- `solarToHouse + batteryToHouse + gridToHouse = house`
- `gridToHouse + gridToBattery = import`
- `solarToHouse + solarToBattery + injection = solar`, while nothing is discharged to the grid

`gridToBattery` is capped by the import. Two meters never agree to the watt: at night, 2 300 W read on the grid and 2 400 W on the battery would otherwise bill 100 W that nobody bought. On a million random cases, the uncapped form billed too much in 174 820 of them, this one in none.

With `battery = 0` the result is today's: `house = max(0, grid) + autoconso`, `solarToHouse = autoconso`.

### FR3: Stored series

`SelfConsumptionWriter` stays the sole author of the household series. With an enabled `home_battery` it takes the battery as a third input and writes, per minute, `category = energy` so that the hourly and daily downsampling picks them up unchanged:

| Equipment  | Alias                                                           | Meaning                                                              |
| ---------- | --------------------------------------------------------------- | -------------------------------------------------------------------- |
| Grid meter | `energy`, `energy_hp`/`_hc`                                     | `house`: what the house really used (corrected)                      |
| Grid meter | `grid_hp`, `grid_hc` (new)                                      | `import`, split by the tariff of the minute                          |
| Production | `autoconso`                                                     | `solarToHouse`: the sun used directly by the house                   |
| Production | `injection`                                                     | unchanged                                                            |
| Battery    | `charged`, `discharged` (new)                                   | energy in and out                                                    |
| Grid meter | `battery_to_house_hp`/`_hc`, `battery_from_grid_hp`/`_hc` (new) | `batteryToHouse`, `gridToBattery`, split by the tariff of the minute |

- `autoconso` stays a part of the consumption. `pricing.ts` and `bilan.ts` both rely on it. The sun stored in the battery is `charged − from_grid`, shown apart.
- The two shares that the bill needs are stored on the **grid meter**, not on the battery: deleting or replacing the battery must not change past bills. They are stored by tariff, like the import: a day or a month then prices each kWh at the price it had, instead of an average. _Changed in the slice D review._
- The six series of the grid meter are stored together, zeros included, and read only as a full set. Without a battery, a meter's own counter under one of these names is stored as before and changes no figure. _Added after the no-battery review._
- `HomeBatteryIntegrator` is the only author of `charged` and `discharged`; `SelfConsumptionWriter` of everything else.
- **A silent battery**: its last reading is carried on while it is within its freshness budget (spec 175), then integration stops. 0 W is no exception (`isHomeBatteryReadingFresh`, one rule for the figures, the arbiter and the screens): the final review showed that a plugin that dies while the battery rests would otherwise leave a load on all night, on the battery. A battery plugin therefore repeats its power at rest too. The missing minutes count no charge and no discharge.
- The battery's power is integrated by Sowel, trapezoid by trapezoid, split at the zero crossing (`splitTrapezoidWh`, spec 195).
- A battery delta can land after its minute has closed. With a battery, a minute closes 60 s after its end, so each delta counts in its own minute. Without a battery the closing rule does not change.
- A live grid delta that covers several minutes (a cloud meter polled every 5 or 10 minutes) takes the sun and the battery of the minutes it skipped, up to 30 minutes back. Otherwise a whole poll of grid would be compared with one minute of battery. _Added in slice C._
- With a battery, `autoconso` and `injection` that a production meter reports itself are not stored: it counts the sun put in the battery as used by the house. _Added in slice C._
- Without a production meter, the sun a submeter reports (`localProduction`) is ignored, as it is without a battery: it has no series to be stored in, and the bill would count it as bought.
- The writer runs with a grid meter and **a production meter or a battery**. Today it needs a production meter; a battery charged at off-peak hours without panels is a valid home. `HistoryWriter` gives up the grid series under the same condition, from one shared predicate.

### FR4: Costs

**The bill is the real grid import.** Energy from the battery costs nothing when it is used; energy bought to charge it is paid when it is bought, at the price of that minute.

`gridSide()` derives the import as consumption minus self-consumption, shared between HP and HC in proportion. With a battery both halves are wrong: the evening discharge would be billed, and a night charge at off-peak price would be free or spread over peak hours. With a battery, a point carries its measured import:

```
total     = consumption − autoconso − battery_to_house + battery_from_grid
measured  = grid_hp + grid_hc
rest      = max(0, total − measured)     shared as today, in proportion
```

`rest` covers a point that spans the day the battery was declared: its total stays right whatever the period. Without the new series, `gridSide()` returns exactly what it returns today.

**Bilan**: consumed value = paid + avoided by the sun + **saved by the battery**, where saved = value of what it gave the house, at the price of that minute, minus what was paid to charge it from the grid. It can be negative over a day: energy bought tonight for tomorrow. Counting the gross value would be wrong: 10 kWh bought at 0.16 € and 9 kWh used at 0.25 € would read 3.85 € for a consumption worth 2.25 €.

In kWh, "consumed" is what the house used. The parts under that total add up to it: peak and off-peak are the import of each tariff less what it put in the battery. What was bought in all, and how much of it for the battery, is a sentence ("39.4 kWh bought from the grid, including 7 kWh to charge the battery"). The bill keeps every purchase. _Changed in the slice E review: the charge was counted when bought and again when given back._

The battery's saving and its charge are priced from the two shares by tariff, and the sun avoided what remains of the consumed value. The three are the same whether the period is read by hour, by day or by month.

**By usage**: a usage pays its share of the import that went straight to the house, and avoids its share of the rest, sun and battery together. The charge bought from the grid belongs to no usage: the rows' paid adds up to the bill less that charge. A day with 10 kWh bought at 0.16 € for the battery, and for the house 3 kWh at 0.25 € and 1 kWh at 0.16 €, gives its usages 0.91 €.

Two approximations, known and left as they are:

- On a daily point, what was bought before the battery was declared is shared between peak and off-peak in proportion to the consumption. The declaration day is exact in the day view, and can be off by about ten cents in the week and month views.
- The grid is counted by the minute, with or without a battery. A battery that holds it between -50 and +50 W buys and sells a little within the same minute, and only the difference is stored: about 0.1 kWh a day in the simulated house.

### FR5: The arbiter

**Balance.** `balance = battery − grid`, both smoothed the same way. It is what the sun gives beyond the house's use, wherever it goes. Without a battery it equals today's `exportW`.

**The battery has a rank.** Its equipment id goes in `energy.arbiter.priority`, among the loads. Each claim is judged on what is available at its own rank:

| Claim             | Available power           |
| ----------------- | ------------------------- |
| Above the battery | `−grid + battery`         |
| Below the battery | `−grid + min(0, battery)` |

- Above: the load may take the sun that charges the battery. The battery then lowers its own charge; Sowel sends it nothing.
- Below: the load waits for what the battery leaves, that is a real export.
- **A discharge counts against every claim, whatever its rank.** It is a deficit, like an import.
- The rule applies to every decision that reads the grid today: grant, release, preemption, modulation budgets (spec 185), and the revoke watchdog. After a revoke the battery absorbs the freed watts and the grid does not move: judged on the grid, every load would be reported as not honouring its revoke.
- **A tolerated import covers the grid only, never the battery.** While the battery can discharge, the watts a load tolerates would come from it, all evening long. So with a battery the tolerance does not lower the surplus a claim waits for, and a discharge is never excused by it. _Maintainer's decision, slice G._
- **No preemption and no yield between two loads below the battery**, in this version: the watts freed go to the battery first, and the claim that asked for them may still not start.
- A grant takes its watts from what is available on both sides of the battery's rank.
- Holds, minimum durations and suspensions do not change.

**Default rank.** A battery the user has not placed sits just before the first `ev_charger`, after the other devices, or last when there is none. A water heater needs a few kWh, then stops. A car can absorb the whole day. A load the list does not hold follows the same rule: a charger comes last, below the battery, any other load goes just above it. With a battery the user has placed, a load the list does not hold comes last, below it. One function gives this order to the engine, the roster, the metrics and the settings card (`arbiterOrder` in `src/shared/home-battery-rank.ts`): what is displayed is what is decided, and saving the displayed order moves nobody. Opening the settings card saves the loads, never the place of a battery nobody has moved: written down, it would become the user's choice, and a load declared later would land below it. Once the user moves any row, the whole order shown is theirs. Without a battery the order is today's.

**A silent battery.** With a battery declared, the balance needs both readings. When the battery's reading is past its freshness budget (spec 175), the arbiter does what it does for a silent grid meter: it withdraws the grants and waits. The journal reads `battery-stale`; the recipes receive the existing `meter-stale`. A battery declared without a reading yet, or without a bound power, is in the same case: the balance is unknown, so nothing is granted. When a battery appears, is removed or disabled at runtime, the running holds restart, since they were counted on another balance. A battery that says nothing is silent at 0 W too. Its smoothed power advances at every evaluation with its last fresh reading, not only when a reading arrives: from 1 900 W to 0 W, an average that waits for the next reading would stay at 1 869 W, a charge that does not exist.

**An offline battery** gets a short grace: its last power counts until it is older than its budget, two minutes at most (`HOME_BATTERY_OFFLINE_GRACE_MS`). Found by the functional review: ten seconds offline every hour gave a pump ten starts a day instead of one. During the grace nothing starts, no budget is raised and the engage holds start over; releases and lower budgets go on. The stored energy follows the same rule, so the figures and the arbiter agree. The screens say the battery is offline at once. The device that gives the power decides: a separate meter offline alone counts as an offline battery, and the battery's own device offline beside a meter that reports loses the level only (#1629).

**A false battery reading.** A plugin can go on repeating an old power while its maker's cloud is down: the reading is recent, and false. In the harness a charge frozen at noon took 18 kWh from the battery for one pump, and a rest frozen at 0 W took 22 kWh. The battery is therefore checked against the other meters (`src/energy/battery-plausibility.ts`), only in a house with a battery. The verdict is one for the arbiter, the stored energy, the API and the screens, and does not need the arbiter (#1629):

- The charge cannot exceed the sun plus the import. At night (less than 50 W of sun), neither can the largest draw measured on one load, once the discharge is added. The margin is 200 W plus 5 % of the watts compared.
- A reading that breaks this for two minutes, with a new report of every meter after those two minutes, is refused: the battery is then treated as silent. The journal reads `battery-contradicted`, and the screens say to compare with the battery's own app before reversing its direction: another wrong or missing meter gives the same symptom. It is trusted again when it is plausible for as long and its value has changed since. In full sun a frozen charge becomes plausible again, and would otherwise start then stop the same load all day.
- **The stored energy, the API and the screens refuse a power only when it is proved false**: every production meter is read, or the house has none. Without a production meter, a power other than 0 W must also not have changed for an hour, and the grid and the battery must not explain what the battery and the loads take without any sun: an off-peak charge, or a discharge at its limit, repeats one value for hours.
- When a production meter exists and cannot be read (silent, or stuck for an hour on a value of 50 W or more, as when panels and battery share a cloud; a few constant watts are an inverter's standby at night), a battery power that has not changed for an hour is only suspect (`suspect` on the binding). The arbiter alone ignores it: a load started by mistake empties the battery, while a true energy left out is lost for good. A proof given while a production meter was already stuck is dropped once that is known; one given before a meter went silent stands until the power moves.
- The verdict is about one power and the meters that judge it. It starts over when the battery, its direction or the source of its power changes, when the grid meter is another one, is read on another device or is gone, and when a production meter is added, removed or read on another device: repairing the meter at fault clears it. A grid meter that is only silent judges nothing: the verdict stands until it is heard again.
- A plugin that reads the sign backwards is caught by the same check in the evening, when its discharge reads as a charge from nowhere. In the harness a pump then takes 1 kWh from the battery instead of 11. By day the reversed charge reads as a discharge: nothing starts, except on a real export.
- A frozen discharge has no check: the meters cannot tell it from a true one. It lowers the balance, so loads are held back or stopped, and the battery gives nothing for them. Some sun is lost until the plugin recovers, and the stored consumption of the house reads too high. The bill does not move.

_Known limits_: a frozen 0 W is seen only at night, so a load running at dusk may take 2 to 4 kWh before that, and not at all without a production meter. Panels that no meter reads make a true charge look false: every panel must have its meter. When both the production meter and the battery repeat one value for more than an hour in full sun, the arbiter ignores the battery until it moves; the stored energy keeps it. A production meter stuck on a low value can have a true charge refused until the hour that reveals it. With the panels unread, a false charge is stored as a true one. A battery read backwards moves all the time, so its proof falls about two minutes after the panels' meter goes silent. A production meter stuck under 50 W since the night reads as no sun, and has a true charge refused by day. At night, a wrong reading of a load (a plug that repeats 2 kW once it is off) also has a true battery refused: nothing seems to supply it.

**Known limit.** A load below the battery, granted on a real export, keeps running while the sun drops as long as the battery is still charging, even slowly. The battery then fills later than its rank suggests. It never discharges for the load. The harness measures the loss (scenario S7); a rule is added only if it is worth it. The same holds for a load that is running when the user moves the battery above it: the new place decides the next starts, it stops nothing.

Measured in slice G, clear day of 6 kW, 60 kWh battery at 10 % charging at 3 kW at most, so that it cannot fill:

| Load below the battery | Level at sunset | Without the load | Loss    |
| ---------------------- | --------------- | ---------------- | ------- |
| 2 kW pump              | 55.3 %          | 61.7 %           | 3.8 kWh |
| Car, 1.4 to 3.7 kW     | 52.6 %          | 61.7 %           | 5.5 kWh |

A slower sunset gives 4.3 and 6.1 kWh, an 8 kW sun 2.9 and 6.7 kWh. A battery that fills that day (14.4 or 30 kWh) loses nothing.

### FR6: What reads the arbiter

- `availableSurplusW` publishes `balance`. The surplus stays true, "surplus 2 kW", and a line under the title says how much of it the battery takes. A deficit is not called one: under "Self-powered, the battery covers 100 %" it would contradict the page. With a battery, the sticker reads "No surplus" without a figure, and so does the gap column.
- The public state gains `battery: { equipmentId, name, rank, powerW, level, fresh } | null`. `rank` is its line among the loads, from 1; `powerW` and `level` are `null` when unknown. The battery is **not** in `loads`: it claims nothing and is never granted.
- The arbiter's gain (spec 200) then counts no battery energy as sun, since a discharge is a deficit. Tested, not rewritten.
- The daily metrics (spec 158) must not call "missed" a surplus that a higher-ranked battery took. Each surplus sample also stores the battery's power. The samples are the balance, so with a battery `exportWh` is what the sun gave beyond the house's use, stored or exported, and `importWh` what came from the grid or the battery: `waitingExportWh` then never exceeds `exportWh`. When the battery no longer exists, its past samples count every load as ranked below it.

### FR7: EV charge sessions

A session splits its energy between grid and sun, the sun being what the grid did not import. A car charged from the battery would read as charged by the sun. A session gains a battery share, priced 0 like the sun, and shown apart. The import that charges the battery is not charged to the car.

- The car stays served last. The order of FR2 (sun, battery, grid) is read backwards: it takes from `gridToHouse` first, then from `batteryToHouse`, and the rest is the sun.
- The battery's minutes are those of `HomeBatteryIntegrator`, so its freshness rule applies. Each minute goes through `splitHomeFlows`; the shares are summed over the session's 5-minute window, which waits 60 s after its end.
- **A silent battery during a session**: the car's draw is still measured. What neither the grid nor the production meter explains is counted as the battery's. A minute the battery reported only in part (it goes silent, comes back, or Sowel restarts) follows the same rule, and so do the last minutes before a silent battery is removed. Counted as sun, it would show sun at night; counted as grid, it would bill energy nobody bought. The stored series of FR3 still invent nothing: there, a missing minute has no discharge.
- The sun known here is that of the production meter and of the panels behind a submeter (spec 195), the latter even without a production meter.
- _Known limit_: sun that no meter reports, or a production meter that reports less than every 10 minutes, is not known minute by minute. While the battery is silent, that sun reads as battery. With a battery that reports, the split does not depend on it.
- Both shares are free, so a wrong split between the battery and the sun never changes a cost.
- A battery declared during a session counts from that minute. One removed keeps what it gave.
- `batteryWh` is in the session and in the monthly summary only when it reaches 1 Wh. Without a battery the payloads and the screens are the ones of today.

### FR8: The screens

One word, « Batterie » / "Battery", one colour token `--energy-battery`, one order everywhere: grid, battery, sun.

- **Colour**: not the solar green, which the UPS battery takes today, since Live shows both side by side. Not amber or red, which are states. It passes the rules of `energy-palette.test.ts` against its neighbours, in light and dark. Chosen: a muted violet, `#8E78BF` light and `#B7A6DE` dark (a brighter one was refused as garish, 2026-12-27). The two violet entries of the series palette (4 and 8) are then skipped for submeters, on Live and in By usage alike, in a home with a battery: a violet water heater beside a violet battery reads as one thing.
- **Live**: a fourth node with power, level and the word « en charge » / « en décharge », and the routes sun → battery, grid → battery, battery → house. **No two routes cross**, which one node in the middle allows. The battery sits in the middle, below the house: house, grid and production keep today's places (maintainer's choice, 2026-12-27; the house in the middle was the alternative). A house with a battery and no panels uses the same diagram, production greyed out. The headline's consumption and the solar share use `splitHomeFlows`. "Self-powered" also covers a house running on its battery at night, and its sentence says so. With a battery the grid counts as zero under 50 W instead of 5 W: a battery holds the grid around zero, and the headline would flip every few seconds.
- **Two cases, with and without a battery: without one, every screen is pixel for pixel today's**, the diagram included. Checked by taking the same captures with the code before and after. `FlowDiagram` is shared with the UPS panel, which does not change either.
- **Dashboard tile and equipment page**: power, level, charging or discharging, on the model of the UPS.
- **Settings, Solar**: the battery is a line of the priority list, moved like the others. Its line says that it runs on its own, and that the loads below it wait for what it leaves.
- **Arbiter roster**: the battery at its rank, with its power and level, without a grant pill. The words that would be wrong with a battery change: a deficit is not called an import, the tolerated import leaves the table, and a load below the battery "comes after the battery, and starts once it leaves 1,100 W". The battery "takes what is left" only while it charges on a surplus.
- **Bilan, by usage**: the "avoided" column covers the sun and the battery; its title and the method text say so.
- **Outside Sowel**: the `sowel-energy-display` firmware computes the grid as consumption minus self-consumption, so an evening on the battery would read as grid import. It is updated before the type opens.
- **Consumption**: the share that came from the battery. **Production**: the share that went into it. Headline and tooltips follow. What is written under a total adds up to it, in the order grid, battery, sun; the charge from the grid has a line of its own, from 1 % of the total. Live keeps the sun first. On the Production page the injection is `max(0, production − self-consumption − stored)`, so the total is what the panels made. The self-consumption rate counts the sun stored.
- **Staleness banner**: the battery is a third source.
- **A silent battery** has one word on every surface, "No reading"; one that never reported has "No reading yet". On Live the consumption then shows « – » like the battery: the grid plus the sun would read 0 W for a house that runs on it. "Disconnected" stays the word of an equipment whose device is gone. At rest from 99.5 % reads "Full".
- **Bilan** has a tile of its own for the battery's saving, apart from the sun's.
- The mockup made from the real pages was approved on 2026-12-27.

### FR9: The type opens last

The work is merged slice by slice, and each slice is inert without a battery. The type is accepted by the API from slice A, for the tests and for trial installations, but **the form offers it only in the last slice**. No release announces a battery that the arbiter or the costs handle badly.

_Amended on 2026-12-27 by the maintainer:_ the form offers the type as a **beta**, before the trial on a real battery, once the final reviews are fixed. The release notes and the user guide say so. The trials of the first installations then lift the beta.

The measurements come first and are checked on a real battery; the arbiter, which decides on them, comes last.

### FR10: A separate meter for the power

_Added on 2026-12-27, before the beta._ The contract asked for a `battery_power`, which only a battery plugin publishes. A battery without a plugin, or whose plugin reads the level alone, could not be declared: the form created an equipment with no reading, and a clamp declared as an energy meter counted the charge as consumption.

- The battery takes its power from its own device, or from a meter on its cable. A meter's `power` is bound as `battery_power` with that category (`category_override`), so that nothing after the binding knows the difference. Its other readings are left out.
- One battery may bind both devices. One power is read: the meter's, since the user added it. The page names the device.
- A device that has a `battery_power` never offers the `power` of the grid or of the panels (hybrid inverter).
- The sign of a meter depends on how it was mounted. The form shows what it reads and asks what the battery does; under 5 W, or without a reading, it asks nothing and sends the user to the page. The page of every battery has **Reverse the direction**, plugin or meter.
- The direction is `invertDirection`, the column the shutters have. The equipment manager turns the sign once, where it gives a value out (`homeBatteryValue`). What is stored is what was given: turning the direction does not rewrite the past.
- No battery without a power: refused in the form, in Connections and by `POST /equipments` with `deviceIds` (400).
- The meter feeds the battery alone (409), or its charge would count as consumption too. Its energy counter is refused with it when the device has a single power; on a clamp with several, nothing tells which channel a counter belongs to, and the first free power is taken.
- Changing the battery's devices keeps the direction as long as the power is read from the same place, unless the user answers otherwise.

Not covered: a meter that gives two counters or an unsigned power, finding the direction from the other meters, one device feeding three equipments.

## Acceptance criteria

- [ ] AC1: without a battery, the arbiter's journal, the stored points, `/energy/history`, `/energy/bilan` and the captures of the Live, Consumption, Production, Bilan, dashboard and Solar settings pages are identical before and after, on the same inputs
- [ ] AC2: no load is granted, kept or raised on a discharging battery beyond the release hold and its own minimum run time, whatever its rank
- [ ] AC3: moving the battery below a load lets that load start on the sun that was charging the battery; moving it above makes it wait for an export
- [ ] AC4: over a simulated day, the stored house consumption is within 2 % of the model's true value, charge and discharge included
- [ ] AC5: the bill equals the measured import, minute by minute priced, with a discharge in peak hours and a grid charge in off-peak hours
- [ ] AC6: a month that contains the day the battery was declared keeps a right bill
- [ ] AC7: a silent battery leaves no grant running
- [ ] AC8: a battery level of 10 % raises no low battery alarm and no badge
- [ ] AC9: the battery is in no submeter, no "Other", no zone power
- [ ] AC10: Live, Consumption, Production, Bilan and the tile show the battery with the same word, colour and order, in light, dark, French, English, phone and desktop
- [ ] AC11: a car charged from the battery is not reported as charged by the sun
- [ ] AC12: one real installation has run it for several days before the beta is lifted
- [x] AC13: a clamp mounted backwards and a device that gives the level alone make one battery, and Live, the chart and the stored energy read the right direction

## Edge cases

| Case                                         | Behaviour                                                                                                                                                                                                |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Battery charging from the grid at night      | In the import and the bill at its price; not house consumption; no grant                                                                                                                                 |
| Battery discharging to the grid              | Counted as injection; the house still reads its own use. The Production page leaves it out: that sun was counted when it was stored                                                                      |
| Charge and discharge in the same minute      | Netted for the flows; both kept in `charged` and `discharged`                                                                                                                                            |
| Readings that disagree (skew, meter lag)     | Clamped at 0, never negative; `gridToBattery` capped by the import, so the bill still equals it                                                                                                          |
| Day the clock changes                        | 23 or 25 hourly points, each with its own hour, priced by the clock on the wall. Fixed for every home, with or without a battery: the hour repeated in October was read as one double hour and one empty |
| Battery deleted or replaced                  | Past consumption and bills unchanged: the shares are on the grid meter                                                                                                                                   |
| Battery added, removed or disabled           | Taken into account at runtime, no restart                                                                                                                                                                |
| No production meter                          | Consumption, bill and battery series still written                                                                                                                                                       |
| Aligned historical windows (30 min, Netatmo) | The battery's minutes are summed over the window; they are kept 48 h in memory, so a restart loses those of the windows not received yet                                                                 |
| Battery with a wrong sign                    | The house reads far off or 0; the equipment page says charging or discharging, to check it, and reverses it (FR10)                                                                                       |
| Battery's meter turned at runtime            | The integrator turns the reading it holds, the arbiter starts its averages and holds again                                                                                                               |
| Reversed battery of an annex                 | Mirrored as a `sensor`: its reading keeps the device's own sign                                                                                                                                          |
| Battery without a level                      | Power only; no level shown, nothing else changes                                                                                                                                                         |
| Annex (spec 230)                             | An annex's battery is mirrored as a `sensor`: its readings show, its `power` and `energy` points, if any, are left out, so it never enters the main house's model                                        |

## Docs delta

| Page (EN and FR)                          | Change                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `docs/user/energy.md`                     | The battery in Live, Consumption, Production, Bilan                          |
| `docs/user/equipments.md`                 | The `home_battery` type                                                      |
| `docs/deep-dives/surplus-arbiter.md`      | The balance, the battery's rank, the known limit                             |
| `docs/deep-dives/energy-tour.md`          | The fourth node                                                              |
| `docs/technical/data-model/equipments.md` | Type, categories, contract                                                   |
| `docs/technical/api-reference.md`         | New fields of `/energy/history`, Bilan, arbiter state, creation with a meter |
| `docs/technical/architecture.md`          | Series written per minute, `splitHomeFlows`                                  |
| `docs/technical/plugin-development.md`    | What a battery plugin publishes, and the sign                                |
| `design-system/tokens.md`                 | `--energy-battery`                                                           |

Screenshots to retake: none for a house without a battery. New ones of Live and Consumption with a battery.
