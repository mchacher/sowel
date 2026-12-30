# Spec 275: The home battery's cells

**Status**: approved 2026-12-30, implementation in progress
**Amends**: spec 273 (Sowel commands the home battery): its minimum level is no longer the only stop, its setpoint is now recorded, and one purchase from the grid is allowed, for a full charge
**Companion**: spec 004 of `sowel-plugin-zendure`, the first plugin to publish these readings

## Why

First evening on a real battery (SolarFlow 2400 AC+, 2.4 kWh, 2026-12-30), minimum level 10 %:

| Time           | Level     | Power              | What happened                                           |
| -------------- | --------- | ------------------ | ------------------------------------------------------- |
| 20:58 to 21:20 | 26 → 11 % | 570 to 900 W given | It follows the house                                    |
| 21:20:53       | 10 %      | 0 W                | Sowel stops it: the minimum level is reached            |
| 21:21 to 21:24 | 10 → 0 %  | 0 W                | The level falls while nothing is given                  |
| 21:23 to 21:41 | 0 → 7 %   | about 730 W taken  | The battery charges itself from the grid, asked for 0 W |

10 % of this battery is 240 Wh. It cannot leave in three minutes at 0 W: the level was wrong before the stop. Three things were missing: Sowel did not see that the cells were nearly empty, it did not say that the battery was buying from the grid, and it recorded nothing that explains it.

## What owners of these batteries know

Read on 2026-12-30. These are owners' measurements, not the maker's documentation, unless said otherwise.

| Fact                                                                                                                                                                                              | Source                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The level is an estimate, set right at the two ends only. The maker answers the same about a fall from 13 to 0 %: a drift, to calibrate                                                           | [Wiki](https://github.com/surfer1264/ZendureWiki/wiki/Der-AB2000), [maker's answer](https://flarum-eu.zendure.tech/d/23528)                                 |
| It is exact on the day of a full charge only. Small currents are not counted: the electronics' own 5 to 25 W empty the battery without the level moving                                           | [Wiki](https://github.com/surfer1264/ZendureWiki/wiki/Warum-man-mit-dem-SoC-nicht-rechnen-darf), [#992](https://github.com/Zendure/Zendure-HA/issues/992)   |
| Newer firmware corrects the level down once at rest, when the lowest cell is under 3.15 V: 30 → 10 %, then 10 → 4 %                                                                               | [Forum 31659](https://flarum-eu.zendure.tech/d/31659)                                                                                                       |
| Same model, same evening: 20 → 0 % in ten minutes with a minimum of 15 %, then a charge from the grid. Advice given: 20 %, and a full charge every week                                           | [#1655](https://github.com/Zendure/Zendure-HA/issues/1655)                                                                                                  |
| Below about 2.7 to 2.8 V the battery charges itself from the grid, up to its own minimum level                                                                                                    | [Wiki, winter](https://github.com/surfer1264/ZendureWiki/wiki/Winterbetrieb-Reloaded), [#992](https://github.com/Zendure/Zendure-HA/issues/992)             |
| Voltage cannot replace the level: from 100 to 35 % it moves by 0.1 V, and it moves as much with the load. It is a good **stop**: under 3.1 V the battery is nearly empty, whatever the level says | [Wiki, measured day](https://github.com/surfer1264/ZendureWiki/wiki/Erfahrungsbericht-30.11.2024), [#941](https://github.com/Zendure/Zendure-HA/issues/941) |
| Under a load the voltage sinks: at 3.05 V, 800 W more bring it to 2.8 V at once                                                                                                                   | [Forum 31659](https://flarum-eu.zendure.tech/d/31659)                                                                                                       |
| Stopping at 3.0 V is too late: the charge from the grid came all the same 13 minutes later. Owners stop at 3.05 to 3.1 V                                                                          | [#1476](https://github.com/Zendure/Zendure-HA/issues/1476), [#941](https://github.com/Zendure/Zendure-HA/issues/941)                                        |
| Full is 3.5 to 3.6 V per cell. 99 % is not full: 300 Wh were still missing in one case                                                                                                            | [Wiki, charge to 100 %](https://github.com/surfer1264/ZendureWiki/wiki/Laden-auf-100%25-‐-Details)                                                          |
| After 30 days without a full charge the battery starts one by itself, and obeys nobody meanwhile. Owners who avoid it charge fully every 14 days                                                  | [Forum 34533](https://flarum-eu.zendure.tech/d/34533)                                                                                                       |
| A gap of 0.1 to 0.2 V between the cells of a pack, at rest, is the sign of a weak cell: a unit was replaced for it                                                                                | [Forum 24659](https://flarum-eu.zendure.tech/d/24659)                                                                                                       |

The maker's own calibration (empty to 0 %, then charge to 100 %) is refused here: owners all advise against emptying a battery on purpose, and the charge to 100 % is the part that sets the level right.

Two real reports of the model agree with the 3.1 V mark: 3.12 V for the lowest cell at 15 % while giving 800 W, 3.21 V at 63 % while giving 200 W.

## In short

1. **Record** what the cells and the maker's electronics do, long enough to understand them.
2. **Stop on the first of the two**: the minimum level, or the lowest cell.
3. **Charge fully now and then**, because the voltage protects the battery but does not repair its level.
4. **Say it** when the battery charges itself.

## Functional requirements

### FR1: Recording

For every report of a battery that publishes them:

| Reading                                                                      | Why                                                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Lowest and highest cell (V)                                                  | The empty and full ends, and the gap that betrays a weak cell                     |
| Pack voltage and current                                                     | The sag under load, hence the resistance; the energy counted apart from the maker |
| Power at the plug and in the pack                                            | The losses                                                                        |
| Level, and level of each pack                                                | What the maker believes, to compare with the energy counted                       |
| Setpoint asked by Sowel, setpoint held by the battery                        | Who decided                                                                       |
| Cell and electronics temperature                                             | Both the voltage and the accepted power depend on it                              |
| Maker's states: at its lower or upper limit, calibrating, awake, fault level | When the electronics take over                                                    |

- **One point per report**, all readings together: a voltage only means something next to the current of the same instant. Every report, 5 s apart at least, while a power flows or a value moves, every 5 minutes at rest.
- **Kept one year**, unlike other measures, kept in detail for 7 days: a full charge every two weeks and a winter against a summer cannot be read in 7 days. Expected size: 100 to 200 MB a year.
- Only a home battery is concerned. A house without one gets nothing new, not even an empty bucket.
- The lowest and highest cell also join the ordinary history, and are drawn on the battery's page like its level.
- Nothing identifies the owner: no serial number.

### FR2: Stopping on the lowest cell

- New setting **Minimum cell voltage**, 3.10 V by default, 2.90 to 3.30 V. It is there only with a battery that publishes the reading.
- **Never a hard cut.** A cell sags as soon as an appliance starts, and rises again when less is asked of it: a dip says nothing. When the lowest cell stays at or under the threshold on every reading for **60 s**, the most the battery may give becomes **half** of what it gives. Another 60 s under it, half again. It stops only when the next step would be under **150 W**: from 900 W, 450 then 225 W, then rest. An oven that beats, 30 s on and 40 s off, never counts. _Maintainer's request, 2026-12-30._
- Four readings at least make those 60 s, and the step is counted from the most the battery gave meanwhile. There is no shorter way for a deeper voltage: the first draft had one, and the first beat of an oven at 2,400 W triggered it.
- Cost of the steps: about 20 Wh from 900 W. The battery's own protection acts far lower, around 2.5 V.
- **At rest the voltage rises again, which proves nothing.** The reduced power, or the rest, is lifted only by a real charge: 10 points above the lowest level seen since, and 3 points above the minimum level as today.
- The minimum level still applies. The first of the two stops the discharge.
- Without the reading, or if it is lost, the minimum level alone applies, as today. A limit already set stands until a real charge.

The default is to be confirmed on the recorded data (AC10).

### FR3: Minimum level

It stays at 10 % by default. Owners advise 20 %, which would cost 240 Wh an evening on this battery: the stop on the lowest cell is tried first, and the recorded evenings decide. _Maintainer's decision, 2026-12-30._

The help says to raise it in winter, and to leave the minimum of the maker's app **lower** than Sowel's: the battery buys from the grid up to that one.

### FR4: The full charge

- New setting **Full charge**: every 7, 14 or 30 days, or never. **14 days by default**, under the 30 days at which the battery starts one by itself.
- It is counted from the last time the battery said 100 %. The sun does it for free most of the year: the count then starts again and nothing is bought. 99 % does not count.
- When it is due, Sowel charges from the grid at the start of the longest off-peak period of the day, the night's when two are as long; without off-peak hours, from 02:00 to 06:00.
- **Power**: the lowest of the maximum charge power and of what keeps the house under 80 % of its subscribed power, computed again at each reading. 1 000 W at most when the subscribed power is not known.
- It ends when the battery has said 100 % for 2 minutes. Until the end of the period it is not discharged. If the period is too short, it goes on in the next one, for 3 at most: after that it is given up until the next date, and the page says so. In between, the battery serves the house: kept at rest until the next period, as first written, it could be of no use for days (weekend tariff, setting changed, a house with no room at night). _Amended on review, 2026-12-30._
- A battery that has never been seen full is due on the first night. The card says it before the option is turned on.
- A battery that takes nothing for 15 minutes before 100 % (a maximum set in the maker's app, a cold battery) is left for that period and serves the house. Given up after three, the card says to check that maximum. _Amended 2026-12-30: the first text refused to buy at all, but the maximum is no category of the contract, and a plugin may not give it._
- Cost with a 2.4 kWh battery: at most 2.8 kWh, about 0.36 € at 0.128 € per kWh, most of which is given back in peak hours.

### FR5: Saying it

New reasons on the battery's page and on the card:

| Reason         | Words (EN)                                                         |
| -------------- | ------------------------------------------------------------------ |
| `nearly-empty` | Its cells are nearly empty: Sowel asks less and less of it         |
| `low-voltage`  | Stopped: its cells are empty, whatever its level says              |
| `full-charge`  | Full charge from the grid, to set its level right                  |
| `self-charge`  | The battery charges itself from the grid: Sowel did not ask for it |

- `self-charge`: Sowel asks 0 W and more than 50 W enter the battery for 60 s. It is information, not a fault: it protects the battery. The same when Sowel was asking it to give and its cells had already been seen low: it is empty, and Sowel asks for rest until it has gained 10 points. Without low cells, nothing tells it from the maker's app charging it: that stays `other-controller`, as in spec 273.
- The page also gives the date of the last full charge.

## Non-goals

- **Computing the level from the voltage.** Owners tried and gave up: see above.
- Writing the battery's own settings, its calibration time included.
- Deciding the full charge from the weather forecast.
- An alarm on the gap between cells. Recorded first, a threshold later.

## Acceptance criteria

- [x] AC1. A replay of the evening above, with cell voltages sinking as measured: the discharge stops before 3.0 V, and does not resume at 0 W when the voltage rises again.
- [x] AC2. An oven that beats, or a start that takes the cells far under the threshold for 10 s, changes nothing, whatever the maximum power. Cells that stay low bring 900 W down to 450, 225, then 0, never from 900 to 0.
- [x] AC3. After a stop, no discharge until the battery has gained 10 points, whether the level fell to 0 % or stayed at 40 %.
- [x] AC4. A battery without the reading, or that loses it, behaves exactly as with spec 273.
- [x] AC5. The full charge starts when due, off-peak, never takes the house above 80 % of its subscribed power, survives a restart of Sowel, and stops at 100 %. A sunny day that reaches 100 % cancels it.
- [x] AC6. No load is started by the arbiter on a full charge, above or below the battery.
- [x] AC7. `self-charge` shows within 90 s of the battery's own charge, and never during a charge Sowel asked for.
- [x] AC8. One point per report, 5 s apart at least, with all the readings of FR1 in the bucket kept a year. None in a house without a battery.
- [x] AC9. The minimum level, saved or not, is the same after the update.

On the real battery, with the maintainer:

- [ ] AC10. Two or three evenings recorded, then the threshold confirmed or corrected from the curve.
- [ ] AC11. A first full charge, then an evening down to the stop: no fall of the level at rest, no charge the battery starts by itself.

## Edge cases

| Case                                                    | Behaviour                                                                                                   |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Several packs                                           | The lowest cell of all of them. Levels recorded pack by pack                                                |
| Very cold battery                                       | The voltage sinks sooner, so does the stop. The battery refuses the charge by itself: the full charge waits |
| The battery calibrates by itself                        | It obeys nobody. The count starts again at 100 %                                                            |
| Sowel restarts while stopped on the voltage             | The stop is forgotten, and comes back step by step if the cells are low                                     |
| The car or the water heater runs during the full charge | The battery's power goes down first, to 0 if needed                                                         |
| Option turned off during a full charge                  | At rest, as spec 273. Still due                                                                             |
| InfluxDB away                                           | The points wait like the others. Nothing here reads them to decide                                          |

## Docs delta

| Page (EN and FR)                         | Change                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/user/energy.md`                    | The two settings, why a level can be wrong, the full charge and its cost, a charge nobody asked for, the maker's minimum below Sowel's |
| `docs/technical/architecture/energy.md`  | The stop, the full charge                                                                                                              |
| `docs/technical/architecture/storage.md` | The `sowel-battery` bucket                                                                                                             |
| `docs/technical/data-model/contracts.md` | The new roles and categories                                                                                                           |
| `docs/technical/plugin-development.md`   | What a battery plugin publishes for its cells                                                                                          |
| `docs/technical/api-reference.md`        | The new fields of `GET /energy/battery-control`                                                                                        |

Screenshots: the card and the battery's page, on a real local Sowel.
