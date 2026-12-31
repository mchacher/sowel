# Architecture: spec 275

## Pieces

| Piece                                                                | Change                                                                                                                                                            |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/category-table.ts`, `types.ts`                           | New category `battery_cell_voltage` (number, V). Not `voltage`: that one is a mains or a device's, written with a 0.1 V deadband that would erase everything here |
| `src/shared/equipment-contracts.ts`                                  | `home_battery` gains the roles `cell_voltage_min` and `cell_voltage_max`, if published                                                                            |
| `src/shared/history-defaults.ts`, `history-writer.ts`                | The category is recorded, deadband 0.01 V                                                                                                                         |
| `src/energy/battery-recorder.ts` (new)                               | One point per report in the bucket kept a year (FR1)                                                                                                              |
| `src/core/influx-client.ts`                                          | `ensureBatteryBucket()`, on the model of the rain bucket (spec 186), created when a battery exists                                                                |
| `src/energy/battery-cells.ts` (new)                                  | Pure: cell readings, levels and power in, the most it may give out (FR2)                                                                                          |
| `src/energy/battery-full-charge.ts` (new)                            | Pure: last full date, tariff, house power in, charge power or nothing out (FR4)                                                                                   |
| `src/energy/battery-setpoint.ts`                                     | A lower limit when the cells are nearly empty; a charge asked from the grid                                                                                       |
| `src/energy/battery-control.ts`                                      | Feeds the two pure pieces, remembers the last full date, shows the reasons                                                                                        |
| UI: `BatteryControlSettings`, `lib/battery-control.ts`, battery page | Two settings, four reasons, date of the last full charge                                                                                                          |

## Why the threshold is in the core

The stop must exist once, whatever the maker, next to the minimum level it completes. The plugin only says what the cells show. A battery of another chemistry has another threshold: it is a setting, not a constant.

## Flow

```
battery report (10 s)
  → plugin: readings
    → device → equipment bindings
      ├→ battery-recorder → InfluxDB `<bucket>-battery` (1 year)
      ├→ history-writer   → ordinary history (cells, level, power)
      └→ battery-control (every 2 s)
           ├→ battery-cells: how much may it give?
           ├→ battery-full-charge: must it charge?
           └→ battery-setpoint → order
```

## Recording

Measurement `battery_report`, tag `equipmentId`, one field per numeric or boolean reading of the equipment, whatever its category, plus `asked_w` (Sowel's setpoint). A text state gives a string field. The plugins' `generic` readings are thus recorded without a list to maintain. Written when the battery's power reading is refreshed: a report updates all the readings in one go, so the point is built on the next turn of the event loop, once they are all there.

The bucket is not in the ordinary backup, like the raw measures: it is of use to understand, not to run.

## Settings and state

- `energy.batteryControl.minCellVoltage`, default 3.10, 2.90 to 3.30.
- `energy.batteryControl.fullChargeDays`, `7`, `14`, `30` or `never`, default 14.
- `energy.batteryControl.fullCharge`, JSON `{ lastAt, missedAt, tries, until, stuck }` (ISO dates), written by Sowel, neither read nor written through the settings route.
- No migration.

`GET /api/v1/energy/battery-control` gains `settings.minCellVoltage`, `settings.fullChargeDays`, `cells` (`{ minV, maxV }` or null) and `fullCharge` (`{ lastAt, dueAt, missed }`).

## The full charge and the rest of Sowel

- **Arbiter**: `balance = battery − grid` does not change when the battery buys 1 kW, since the grid gives it. No surplus appears, so nothing starts. AC6 checks it.
- **Peak hours only**: the full charge happens off-peak, when the battery does not discharge anyway.
- **Energy figures**: what the battery buys is already an import of the grid meter.
- **Power**: `min(maxChargeW, 0.8 × kVA × 1000 − (grid − battery))`, down at once and up slowly like any setpoint. The subscribed power is that of the tariff contract.

## Plugin (spec 004 of `sowel-plugin-zendure`, 0.3.0)

| Published          | From                                                    | Category               |
| ------------------ | ------------------------------------------------------- | ---------------------- |
| `cell_voltage_min` | lowest `packData[].minVol`, hundredths of V             | `battery_cell_voltage` |
| `cell_voltage_max` | highest `packData[].maxVol`                             | `battery_cell_voltage` |
| `pack_voltage`     | `BatVolt`, hundredths of V                              | `generic`              |
| `pack_current`     | sum of `packData[].batcur`, tenths of A, 16 bits signed | `generic`              |
| `cell_temperature` | highest `packData[].maxTemp`, tenths of K               | `generic`              |
| `level_limit`      | `socLimit`: `none`, `full`, `empty`, `other`            | `generic`              |
| `awake`            | `smartMode`                                             | `generic`              |
| `fault_level`      | `faultLevel`                                            | `generic`              |
| `pack_<n>_level`   | `packData[].socLevel`, with two packs or more           | `generic`              |

Unknown fields of the report (`derateFlag`, `chargeAvailPower`, `dischargeAvailPower`) are not published: owners do not know their meaning either. The sign of `batcur` is checked against the power of the same report on the real battery before release.

The plugin 0.3.0 works with Sowel 1.111.0, which ignores the new category; it declares the version that knows it.
