# Spec 272: A sheet on the tile of a home battery and of the meters

- **Status**: draft
- **Issue**: #1684 (scope settled by the maintainer on 2026-12-29)
- **Amends**: spec 258 (the home battery's tile opens nothing)
- **Related**: spec 255 (the panel of a metering plug), spec 271 (contracts), #376 (live measures of a meter)

## Context

A hybrid inverter or a grid meter reports much more than a power and an energy. A battery gives its voltage, health, cell temperatures and counters; a grid meter gives its frequency, its three phases, its apparent and reactive power.

Sowel stores all of it on the device, but one cannot see it where one looks:

| Equipment    | Click or tap on its tile | Its page                                                        |
| ------------ | ------------------------ | --------------------------------------------------------------- |
| Home battery | Nothing                  | Shows the maker's extra readings                                |
| Three meters | Nothing                  | Power, voltage, current, power factor, totals; no other reading |

Since spec 271 a new meter binds `voltage` and `current`. The maker's other readings are still neither bound nor shown.

The tiles of a sensor, a thermostat, a car and a metering plug already open a panel.

## Goals

1. See everything a battery or a meter reports, from its tile.
2. The page of a meter shows its extra readings, as the page of a battery does.
3. No energy figure changes.

## Non-Goals

- **Solar panel and UPS**: they stay as they are.
- **The inverter's own readings**: they stay in a sensor, bound by hand (#1684).
- **`voltage` and `current` as roles of a home battery.** With a clamp on its cable, a battery has two voltages, the mains' and the cells'. A plugin publishes the battery's own as `generic`, and both the page and the sheet show it.
- A chart in the sheet: it is on the page, one click away.
- Any order: the sheet only reads. Reversing the battery's direction stays in the Configuration card.
- A choice of the readings to show, on the tile or in the sheet.

## Vocabulary

- **Meter**: `main_energy_meter`, `energy_production_meter` or `energy_meter`.
- **Extra reading**: a bound reading whose category is not a role of the type's contract. On a meter, the power factor is not one: the live measures already show it.

## Functional Requirements

### FR1: The tile opens a sheet

On the tile of a home battery or a meter, a click on a computer and a tap on a phone open the same sheet. On a phone the corner sign is **›**. On a computer the title still leads to the equipment's page.

### FR2: What the sheet of a battery shows

The content of its page's panel: state, power, level, extra readings, the device the power is read from, the warning when the other meters contradict it.

### FR3: What the sheet of a meter shows

The content of the page's Energy card, live measures first, as for a metering plug (spec 255):

1. power, voltage, current, power factor;
2. the energy totals;
3. the extra readings.

Only what is bound or computed shows. When there is nothing at all, one line says that there is no reading yet.

### FR4: Extra readings on a meter's page

The Energy card of a meter ends with its extra readings, one per line, sorted by name. The battery's page and this one share the same list.

### FR5: A meter binds its extra readings

The contract of the three meters takes the maker's readings published as `generic`, as the home battery's does. A new meter binds them. An existing one is offered them on its page, among the missing readings, and nothing is added by itself.

By default a meter therefore shows what its own device can give. For anything else, a reading of another device for instance, the owner adds it by hand as today and chooses its name. A reading without a role in the contract then shows with the others.

An extra reading that Sowel binds by itself never takes one of these names on a meter, **even when the name is free**:

- `power`, `energy`, `voltage`, `current`: the names of the four roles;
- `energy_hour`, `energy_day`, `energy_month`, `energy_year`, `production`: the names of what Sowel works out.

It gets a number instead, `energy_2`. This holds for a new meter and for the missing readings offered to an existing one. A name the owner chooses by hand stays theirs.

Extra readings are not recorded in the history unless the owner asks, as any `generic` reading.

### FR6: Names

The common extra readings have a name in English and in French: cell temperatures, battery voltage and current, capacities, energy charged and discharged for a battery; frequency, voltage of phases 2 and 3, apparent and reactive power for a meter. Any other keeps the name Sowel makes from its key.

### FR7: Old readings

When the equipment is offline, an extra reading shows a dash, in the sheet and on the page, for a battery as for a meter. The rest keeps today's rules: a dash and an age for the live measures, the last level for a battery.

### FR8: Edit mode

In edit mode a click or a tap on the tile opens nothing.

## Acceptance Criteria

- [x] AC1. Computer and phone: the tile of a battery and of each of the three meters opens its sheet; the phone's sign is ›.
- [x] AC2. The sheet sends no order.
- [x] AC3. The sheet and the page show the same readings.
- [x] AC4. A new meter binds the `generic` readings of its device; an existing one is offered them and keeps its bindings.
- [x] AC5. With extra readings bound, the house's consumption, the costs and the breakdown by usage are the same as without.
- [x] AC6. Offline: the sheet opens, its extra readings show a dash.
- [x] AC7. The tiles of a solar panel and a UPS still open nothing.
- [x] AC8. Checked on a real hybrid inverter with its battery and its grid meter.
- [x] AC9. On a meter, an extra reading never takes one of the reserved names (FR5), new or existing meter; one that only reports power keeps counting its energy.

## Edge Cases

- **Disabled equipment**: the sheet opens, since it only reads.
- **A device that publishes its settings as `generic`** (a plug's `power_on_behavior`): a new meter binds them too. The owner removes what is of no use on the page.
- **A meter that only reports power, with an extra reading named `energy`**: the extra is `energy_2`. Otherwise Sowel would take it for a real counter, stop working out the energy from the power, and no longer count the meter's consumption.
- **An extra reading named `power`**: it is `power_2`. The Live page reads the power by that name, and the history records it by default.
- **An extra reading named like a figure Sowel works out** (`energy_day`, `production`): it is `energy_day_2`. These figures are sent by name: a binding of the same name would receive the value, and the total on screen would stop moving.
- **Two devices on a meter, the first with an extra reading named `energy`**: the real energy keeps its name, whatever the order of the devices.
- **Two devices on one equipment** with the same key: the second one is named `frequency_2`, as today.
- **A second reading of a category that is a role** (a half-hour average in `power`, an imported total in `energy`): not listed, as today. Its category already gives it a meaning, and it would look like a second live value.
- **A metering relay** (plug, water heater, charger): nothing changes, on its tile or on its page.
- **The battery of an annex** (spec 230): the sheet opens without the link to the Costs page, as on its page.
- **Many readings**: the content scrolls, the link to the page stays in view.

## Docs Delta

| Page (EN and FR)                                    | Change                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `docs/user/dashboard.md` + `.fr.md`                 | The sheet of a battery and of a meter; the › sign; meters leave the list of tiles that do nothing |
| `docs/user/equipments.md` + `.fr.md`                | Extra readings on a meter's page, how to add them to an existing one                              |
| `docs/technical/data-model/contracts.md` + `.fr.md` | The three meters keep the maker's `generic` readings                                              |
| `design-system/components/dashboard-widget.md`      | Home battery: new row. Energy meter: the tile opens a panel                                       |
| `docs/specs-index.md` + `.fr.md`                    | Row 272                                                                                           |

Screenshots to retake: none.
