# Spec 273: Sowel commands the home battery

**Status**: draft, waiting for the maintainer's approval
**Amends**: spec 258 (home battery), whose non-goals were "commanding the battery"
**Follows**: specs 140 (surplus arbiter), 175 (freshness), 202 (dated prices), 270 (handover), 271 (equipment contracts)
**Companion**: spec 003 of `sowel-plugin-zendure`, the first plugin to take the order

## Why

A battery that does not know what the house uses gives a fixed power. With 200 W given and 700 W used, the house buys 500 W the battery could have supplied. Sowel already reads the grid meter, the battery, the sun and the tariff: it can give the battery the right power at each moment.

What it is worth, simulated hour by hour over twelve months of one real house (2.6 kWh usable, 900 W of discharge at most, 93 % each way, 0.214 € in peak hours, 0.159 € off-peak, injection paid nothing):

| Strategy                                                | Saved a year | Full cycles a year |
| ------------------------------------------------------- | ------------ | ------------------ |
| A fixed 200 W                                           | 55 €         |                    |
| Follow the house at all hours                           | 136 €        | 280                |
| Follow the house in peak hours only                     | 140 €        | 270                |
| Peak hours, and buy off-peak whatever the sun           | 152 €        | 745                |
| **Peak hours, and buy off-peak what the sun will miss** | **153 €**    | **490**            |

- From November to February the sun leaves little to store. Without an off-peak purchase the battery hardly works in winter.
- Buying without looking at the sun earns no more, and uses the battery half as much again.
- The last strategy is also the best on the same house scaled down: 132 € against 120 € at all hours with a third of the consumption, 130 € against 126 € with a fifth of the consumption and twice the sun left over.
- The gain grows with the price gap: with 0.25 € and 0.16 €, 192 € against 163 € in peak hours only.
- These figures expect the sun and the need of the mean of the last seven days. With the sun known in advance, the last strategy gives 156 €.

Following the house is most of the gain, and a maker's own regulation does as well when it has a meter. Sowel adds the tariff and the sun's forecast, one place for the settings, no cloud, and the same behaviour whatever the maker.

## In short

One option, **off by default**. Once on:

- the house uses 700 W: the battery gives nearly 700 W;
- the house uses 3 000 W: the battery gives its maximum, the grid the rest;
- the sun gives too much: the battery charges with what is left;
- off-peak, when little sun is expected: the battery buys what the next peak hours will need, and no more.

## Non-goals

- Lowering the peaks of the house to fit a smaller subscription, selling the battery's energy to the grid, several batteries.
- Tariffs whose price changes from one day to the next. Sowel has no such contract today.
- Leaving a load out (a car, a water heater). A kWh of the battery avoids the same purchase whatever it feeds. What matters is its price, hence the tariff strategy.
- Writing the battery's own settings: its country, its ceilings, its limits of charge. They stay in the maker's app.

## Vocabulary

Signs are those of spec 258: grid positive when importing, battery **positive when charging**. The **setpoint** is the power Sowel asks of the battery, with the same sign. **At rest** is a setpoint of 0 W.

## Functional requirements

### FR1: The option and its settings

| Setting                 | Default                                                                      | Bounds                           |
| ----------------------- | ---------------------------------------------------------------------------- | -------------------------------- |
| Sowel runs the battery  | off                                                                          |                                  |
| Strategy                | optimise the tariff if it has peak and off-peak hours, else follow the house | the same two                     |
| Maximum discharge power | what the battery accepts when first turned on                                | 50 W to what the battery accepts |
| Maximum charge power    | what the battery accepts when first turned on                                | 50 W to what the battery accepts |
| Minimum level           | 10 %                                                                         | 0 to 90 %                        |
| Battery capacity        | the battery's own figure if it gives one                                     | 0.5 to 100 kWh                   |

- Off, Sowel sends nothing, ever. A house without a battery, or with a battery that takes no order, sees no change at all.
- This is the only switch. A plugin has none of its own.
- The limit applied is the lower of Sowel's and the battery's. Sowel keeps its own because the battery's can change without notice: on the real one, removing it from the maker's energy management raised its ceiling from 900 to 2 400 W and changed three other settings.
- **Follow the house**: FR2 at all hours. **Optimise the tariff**: FR2 in peak hours, FR4 off-peak. The second is offered only when the tariff has peak and off-peak hours with their prices.
- The capacity is asked only by the second strategy, which cannot plan without it.
- The option cannot be turned on without a grid meter, or with a battery that gives no level: the screen says what is missing.
- Turning it on asks for the maker's own regulation to be switched off, in one sentence. Turning it off puts the battery at rest, and says that it now waits for its maker's app.

### FR2: The power asked

```
balance  = battery − grid       what the sun gives beyond the house's use, negative when it is not enough
setpoint = balance + 15 W       a small import, so that nothing is given away
```

`balance` does not depend on what the battery is doing: when the battery gives 100 W more, the grid gives 100 W less. It is the figure the arbiter uses (spec 258, FR5), read without its 60 s smoothing.

- The setpoint stays between the two maximum powers.
- **Down at once, up slowly.** A smaller power, in either direction, is asked at once. A larger one is asked only up to the smallest one the last 20 s called for. Energy given to the grid is lost; energy left in the battery is not.
- A change of less than 25 W is not sent. From rest, the battery starts at 50 W or more: starting takes it 8 to 9 s, while a change in motion takes 2 to 3 s.
- Two setpoints are at least 2 s apart. A new one waits for a grid reading taken after the battery has followed the last one, so that the same watts are never asked twice.

### FR3: The minimum level

At the minimum level the battery no longer discharges. It may still charge. Discharge resumes 3 points above it, so that it does not start and stop around the limit. The battery's own minimum stays below, as a last resort.

### FR4: Optimise the tariff

In peak hours the battery follows the house (FR2). At the start of each off-peak period, then every 15 minutes until its end, Sowel works out:

| Figure   | What it is                                                                      | From                                                                                                         |
| -------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Need** | What the next peak period will take from the battery, before the sun refills it | Mean of the last 7 days at the same hours: grid and battery to the house, each hour within the maximum power |
| **Sun**  | What the sun will leave over in the next 24 hours                               | Sowel's solar forecast less the usual consumption; without a forecast, the mean of the last 7 days           |
| **Have** | What the battery holds above its minimum level                                  | Level and capacity                                                                                           |

It then decides:

1. **It has more than the need**: the excess may serve the house off-peak. The rest is kept.
2. **It has less, and the sun will bring 80 % of the usable capacity or more**: it buys nothing and waits for the sun.
3. **It has less, and little sun is expected**: it buys what is missing, within the usable capacity, and no more.

Rules of a purchase:

- **Only if it pays.** The peak price less the losses (14 %) must exceed the off-peak price by 1 cent at least. A missing price means no purchase.
- **Spread over what is left of the off-peak period**, at 300 W at least: the car and the water heater often run at the same time. At 500 W instead of 2 400 W the year loses 3 €.
- **Within the subscribed power**, when the contract gives it: the charge is lowered at once so that the house stays under 90 % of it.
- The sun comes first: its surplus is charged, and lowers what is left to buy.
- It ends with the off-peak period, even unfinished.
- Fewer than two days of history: nothing is bought and what the battery holds is kept for peak hours.

The bill already counts such a purchase (spec 258, FR4): paid when bought, saved when used.

### FR5: The surplus arbiter

Its rules do not change, and the option works with the arbiter off.

- A load ranked above the battery may take the sun that charges it: the balance drops, so the battery's charge drops.
- A load ranked below waits for a real export, that is a battery that is full or at its maximum charge.
- A discharge remains a deficit for every load: no load is ever started on the battery.
- A purchase is not a surplus: the grid gives as much as the battery takes, so the balance does not move and no load starts on it. A load ranked below the battery stops, as for any import.

### FR6: When something is wrong

| Case                                                              | What Sowel does                                                  |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| Grid meter or battery without a reading for 60 s                  | At rest, resumes by itself with fresh readings                   |
| Battery's reading contradicted by the other meters (spec 258)     | At rest until it is trusted again                                |
| The battery holds a power Sowel did not ask, twice in ten minutes | At rest, tries again every 5 minutes: something else commands it |
| The battery refuses or does not answer                            | Nothing more is asked until it answers                           |
| Sowel stops or restarts                                           | At rest first, before the other integrations are stopped         |
| The regulation alone stops                                        | The plugin puts the battery at rest after 60 s                   |

- The reason is always shown (FR8). After ten minutes in one of the first four cases, an alarm is raised, as for an integration that fails. It clears by itself.
- **Known limit.** If Sowel freezes as a whole, or its machine dies, nothing tells the battery: it keeps its last power, charge or discharge, until Sowel is back or it reaches its own limits. The ceiling set in the maker's app bounds that power. The user documentation says so.

### FR7: The order, for any maker

- Order `battery_setpoint`, category `set_battery_power`, in watts, a whole number, **positive to charge, negative to discharge, 0 for rest**. The plugin gives the `min` and `max` the battery accepts and updates them when they change.
- **An order is worth 60 s.** Sowel repeats it every 20 s, even unchanged. Without news, the plugin puts the battery at rest.
- Reading `battery_setpoint`, same name and sign: the power the battery says it was asked. Sowel sees with it that something else commands the battery.
- The plugin decides nothing by itself, and never writes without an order.
- **Only the regulation sends this order.** A user, a recipe, a mode, a button, the assistant or the API gets a clear refusal: whatever they asked would be replaced two seconds later.
- It is never repeated after a failure nor held for later: a setpoint is only true now. It is not in the activity feed and is not confirmed like an order given by someone. Its history is not stored: the battery's power already is.
- A battery already declared gets the order and the reading the way spec 271 offers new bindings. Turning the option on does it.

### FR8: Screens

- **Administration > Solar installation**: a card "Home battery" with the settings of FR1. It is there only with a battery that takes the order.
- **The battery's page**: one line under its state, for instance "Run by Sowel, follows the house", "Kept for peak hours", "Buying off-peak, 1.2 kWh to go", "Off-peak, waiting for the sun", "At its minimum level", "Stopped: the grid meter gives no reading".
- A to-scale mockup of both is approved before any interface code.

## Acceptance criteria

On the simulated house of spec 258 (`home-energy-sim`), with the delays measured on a real battery:

- [ ] AC1. Option off, or no battery: no order is sent, and the arbiter's journal is the one of today, line for line.
- [ ] AC2. A changing house, meter every 1, 5 and 10 s: at least 85 % of what the battery could supply is supplied, and at most 2 % of what it gives goes to the grid.
- [ ] AC3. A 2 kW load that stops: the battery is back under the need within 5 s of the meter's reading.
- [ ] AC4. The setpoint never exceeds either maximum, Sowel's or the battery's, including when the battery's changes.
- [ ] AC5. Optimise the tariff: a day with sun ahead buys nothing, a winter day buys what is missing and stops there, an excess serves the house off-peak. Checked at both changes of tariff and on both clock change days.
- [ ] AC5b. A purchase stays under 90 % of the subscribed power while a 7 kW car starts, does not happen when the price gap does not pay, and ends with the off-peak period.
- [ ] AC5c. A made-up year replayed hour by hour through the planner saves more than the other strategies, and at least 95 % of what the same rules save with the sun known. The real year of the table is replayed too, outside this repository.
- [ ] AC6. The minimum level stops the discharge, once.
- [ ] AC7. Each line of FR6 has its test: the setpoint, the reason, the return.
- [ ] AC8. Loads above and below the battery start and stop as spec 258 says, with a battery run by Sowel.
- [ ] AC9. The order is refused from the API, a recipe, a mode and the assistant. A day of regulation adds nothing to the activity feed.
- [ ] AC10. A shadow instance never sends it.

On the real battery, with the maintainer:

- [x] AC11. It follows its setpoints without the maker's energy management. 2026-12-30: 100, 600 and 900 W of discharge, rest and 300 W of charge reached to the watt, in 2 to 3 s in motion and 8 to 9 s from rest.
- [ ] AC12. A supervised hour, then a day: the grid stays near 0 W while the need is under the maximum.
- [ ] AC13. Sowel stopped, then killed, during a 100 W discharge: at rest at once in the first case, at the restart in the second.
