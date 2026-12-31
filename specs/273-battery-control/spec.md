# Spec 273: Sowel commands the home battery

**Status**: approved 2026-12-30, implementation in progress
**Amends**: spec 258 (home battery), whose non-goals were "commanding the battery"
**Follows**: specs 140 (surplus arbiter), 175 (freshness), 202 (dated prices), 270 (handover), 271 (equipment contracts)
**Companion**: spec 003 of `sowel-plugin-zendure`, the first plugin to take the order

## Why

A battery that does not know what the house uses gives a fixed power. With 200 W given and 700 W used, the house buys 500 W the battery could have supplied. Sowel already reads the grid meter, the battery, the sun and the tariff: it can give the battery the right power at each moment.

What it is worth, simulated hour by hour over twelve months of one real house (900 W of discharge at most, 0.214 € in peak hours, 0.159 € off-peak, injection paid nothing):

| Strategy                                      | Saved a year | Full cycles a year |
| --------------------------------------------- | ------------ | ------------------ |
| A fixed 200 W                                 | 24 to 47 €   | 240                |
| Follow the house at all hours                 | 112 to 124 € | 290                |
| **Follow the house in peak hours only**       | 115 to 127 € | 280                |
| The same, and buy off-peak what the sun lacks | 118 to 134 € | 470                |

Losses counted: 15.5 % between charge and discharge, 2.2 kWh given back by a full battery (both from a published test of the model this was tried on, which agrees with the readings of the real one), and 5 to 25 W for the electronics while it works.

The gain comes from following the house. A maker's own regulation does as well when it has a meter. Sowel adds the tariff, a single place for the settings, no cloud, and the same behaviour whatever the maker.

## In short

One option, **off by default**. Once on:

- the house uses 700 W: the battery gives nearly 700 W;
- the house uses 3 000 W: the battery gives its maximum, the grid the rest;
- the sun gives too much: the battery charges with what is left.

## Non-goals

- **Buying off-peak to use in peak hours.** With these prices it earns 3 to 7 € a year for two thirds more cycles, and loses money as soon as the losses pass 26 %. Worth another look with a price gap of 10 cents or more. _Maintainer's decision, 2026-12-30._
- **Following a forecast** to decide what to keep. It brings less than 2 € a year in the simulation, for three sizes of house.
- Limiting the subscribed power, selling the battery's energy to the grid, several batteries.
- Leaving a load out (a car, a water heater). A kWh of the battery avoids the same purchase whatever it feeds. What matters is its price, hence the peak hours setting.
- Writing the battery's own settings: its country, its ceilings, its limits of charge. They stay in the maker's app.

## Vocabulary

Signs are those of spec 258: grid positive when importing, battery **positive when charging**. The **setpoint** is the power Sowel asks of the battery, with the same sign. **At rest** is a setpoint of 0 W.

## Functional requirements

### FR1: The option and its settings

| Setting                 | Default                                       | Bounds                           |
| ----------------------- | --------------------------------------------- | -------------------------------- |
| Sowel runs the battery  | off                                           |                                  |
| Maximum discharge power | what the battery accepts when first turned on | 50 W to what the battery accepts |
| Maximum charge power    | what the battery accepts when first turned on | 50 W to what the battery accepts |
| Minimum level           | 10 %                                          | 0 to 90 %                        |
| Discharge               | at all hours                                  | at all hours, or peak hours only |

- Off, Sowel sends nothing, ever. A house without a battery, or with a battery that takes no order, sees no change at all.
- This is the only switch. A plugin has none of its own.
- The limit applied is the lower of Sowel's and the battery's. Sowel keeps its own because the battery's can change without notice: on the real one, removing it from the maker's energy management raised its ceiling from 900 to 2 400 W and changed three other settings.
- "Peak hours only" is offered when the tariff has peak and off-peak hours. Otherwise the battery discharges at all hours. It is not the default because it suits a house that uses a lot: with a third of the consumption, "at all hours" saves 3 to 4 € more, and with a fifth of it and twice the sun left over, 9 to 11 € more.
- The option cannot be turned on without a grid meter, or with a battery that gives no level, or whose direction was reversed by hand: the screen says what is missing.
- Turning it on asks for the maker's own regulation to be switched off, in one sentence. Turning it off puts the battery at rest, and says that it now waits for its maker's app.

### FR2: The power asked

```
balance  = battery − grid       what the sun gives beyond the house's use, negative when it is not enough
setpoint = balance + 15 W       a small import, so that nothing is given away
```

`balance` does not depend on what the battery is doing: when the battery gives 100 W more, the grid gives 100 W less. It is the figure the arbiter uses (spec 258, FR5), read without its 60 s smoothing.

- The setpoint stays between the two maximum powers.
- **Down at once, up slowly.** A smaller power, in either direction, is asked at once. A larger one is asked only up to the smallest one the last 20 s called for. Energy given to the grid is lost; energy left in the battery is not.
- **Once it charges with the sun, it follows the last reading both ways** (amended 2026-12-31). A charge is the opposite case: a surplus missed is lost, while what it takes in excess comes back but for the losses. On a real afternoon of clouds, with a load that beats, the 20 s stored about 70 % of the surplus. A start still waits 20 s, or a hob that beats would start the battery each time. So does a full charge (spec 275): it buys, and the house must stay within its supply. A hob that beats every 20 s while the battery already charges makes it buy at each beat: in a simulated hour with 1,720 Wh of surplus, read every 5 s, it stores 1,035 Wh instead of 707 and buys 306 instead of 6. With the losses that is still a gain.
- **A grid reading counts 15 s after the battery has followed** (amended 2026-12-31), in both directions. A reading is dated when it arrives, and some meters send theirs seconds late: the same watts would be asked twice, and the power would swing for ever under a steady sun or a steady use. Tried with meters every 1 to 10 s, up to 15 s late, and a battery read every 1 to 10 s: no swing, where the first version could swing from 8 s late. An excess is still corrected at once.
- A change of less than 25 W is not sent. From rest, the battery starts at 50 W or more: starting takes it 8 to 9 s, while a change in motion takes 2 to 3 s.
- Two setpoints are at least 2 s apart. A new one waits for a grid reading taken after the battery has followed the last one, so that the same watts are never asked twice.

### FR3: When it does not discharge

It may still charge with the sun in both cases:

- **Off-peak hours**, when the setting is "peak hours only".
- **At the minimum level.** Discharge resumes 3 points above it, so that it does not start and stop around the limit. The battery's own minimum stays below, as a last resort.

### FR4: The surplus arbiter

Its rules do not change, and the option works with the arbiter off.

- A load ranked above the battery may take the sun that charges it: the balance drops, so the battery's charge drops.
- A load ranked below waits for a real export, that is a battery that is full or at its maximum charge.
- A discharge remains a deficit for every load: no load is ever started on the battery.

### FR5: When something is wrong

| Case                                                              | What Sowel does                                                  |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| Grid meter or battery without a reading for 60 s                  | At rest, resumes by itself with fresh readings                   |
| One of them speaks, but less than once in 60 s                    | At rest, and stays there: it would stop and start for ever       |
| The battery's level alone is lost                                 | No discharge once 100 Wh were given since the last one           |
| Battery's reading contradicted by the other meters (spec 258)     | At rest until it is trusted again                                |
| The battery holds a power Sowel did not ask, twice in ten minutes | At rest, tries again every 5 minutes: something else commands it |
| The battery refuses or does not answer                            | Nothing more is asked until it answers                           |
| Sowel stops or restarts                                           | At rest first, before the other integrations are stopped         |
| The regulation alone stops                                        | The plugin puts the battery at rest after 60 s                   |

- The reason is always shown (FR7). After ten minutes in one of these cases but the last two, an alarm is raised, as for an integration that fails. It clears by itself.
- **Known limit.** If Sowel freezes as a whole, or its machine dies, nothing tells the battery: it keeps its last power, charge or discharge, until Sowel is back or it reaches its own limits. The ceiling set in the maker's app bounds that power. The user documentation says so.

### FR6: The order, for any maker

- Order `battery_setpoint`, category `set_battery_power`, in watts, a whole number, **positive to charge, negative to discharge, 0 for rest**. The plugin gives the `min` and `max` the battery accepts and updates them when they change.
- **An order is worth 60 s.** Sowel repeats it every 20 s, even unchanged. Without news, the plugin puts the battery at rest.
- Reading `battery_setpoint`, same name and sign: the power the battery says it was asked. Sowel sees with it that something else commands the battery.
- The plugin decides nothing by itself, and never writes without an order.
- **Only the regulation sends this order.** A user, a recipe, a mode, a button, the assistant or the API gets a clear refusal: whatever they asked would be replaced two seconds later.
- It is never repeated after a failure nor held for later: a setpoint is only true now. It is not in the activity feed and is not confirmed like an order given by someone. Its history is not stored: the battery's power already is.
- A battery already declared gets the order and the reading the way spec 271 offers new bindings. Turning the option on does it.

### FR7: Screens

- **Administration > Solar installation**: a card "Home battery" with the settings of FR1. It is there only with a battery that takes the order.
- **The battery's page**: one line under its state, for instance "Run by Sowel, follows the house", "Kept for peak hours", "At its minimum level", "Stopped: the grid meter gives no reading".
- Both are shown to the maintainer as captures of a real Sowel before the option is turned on in a house.

## Acceptance criteria

On the simulated house of spec 258 (`home-energy-sim`), with the delays measured on a real battery:

- [x] AC1. Option off, or no battery: no order is sent, and the arbiter's journal is the one of today, line for line.
- [x] AC2. A changing house, meter every 1, 5 and 10 s: at least 85 % of what the battery could supply is supplied, and at most 2 % of what it gives goes to the grid.
- [x] AC3. A 2 kW load that stops: the battery is back under the need within 5 s of the meter's reading.
- [x] AC4. The setpoint never exceeds either maximum, Sowel's or the battery's, including when the battery's changes.
- [x] AC5. "Peak hours only": no discharge during off-peak hours, the sun still charges the battery. Checked at both changes of tariff and on both clock change days.
- [x] AC6. The minimum level stops the discharge, once.
- [x] AC7. Each line of FR5 has its test: the setpoint, the reason, the return.
- [x] AC8. Loads above and below the battery start and stop as spec 258 says, with a battery run by Sowel.
- [ ] AC9. The order is refused from the API, a recipe, a mode and the assistant. A day of regulation adds nothing to the activity feed.
- [x] AC10. A shadow instance never sends it.
- [x] AC14 (2026-12-31). Under clouds and a load that beats, the battery stores more than 83 % of the surplus it could take, with a meter every 1, 5 or 10 s (78 % before), and a hob that beats never starts a charge.
- [x] AC15 (2026-12-31). Under a steady sun or a steady use, the power asked does not move, with a meter up to 15 s late.

On the real battery, with the maintainer:

- [x] AC11. It follows its setpoints without the maker's energy management. 2026-12-30: 100, 600 and 900 W of discharge, rest and 300 W of charge reached to the watt, in 2 to 3 s in motion and 8 to 9 s from rest.
- [ ] AC12. A supervised hour, then a day: the grid stays near 0 W while the need is under the maximum.
- [ ] AC13. Sowel stopped, then killed, during a 100 W discharge: at rest at once in the first case, at the restart in the second.
