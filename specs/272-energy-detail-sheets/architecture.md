# Architecture: Spec 272

The interface, plus the contract of the three meters and the names the binding plan gives their extras. No migration, no API change, no new event.

## Flow diagram

```
click or tap on the tile of a battery or a meter
  ├─ phone     getMobileClickAction → sheet ─┐
  └─ computer  EquipmentWidget → onOpenDetail ┴→ EquipmentDetailSheet
                                                  ├─ battery  HomeBatteryPanel (bare)
                                                  └─ meter    ElectricalMeteringPanel
                                                              EnergyDataPanel
                                                              ExtraReadings
```

## Components

### Changed: `src/shared/equipment-contracts.ts`

`METER` gains `extras: "readings"`, so `contractData` adds `generic` for the three meters. `computeBindingPlan` and `computeMissingBindings` read the contract and follow; only the naming of extras changes (below).

Why no figure moves: the energy modules select readings by category (`power`, `energy`), and a `generic` reading has neither. Some also ask for the alias `energy` (`energy-aggregator.ts`), so an extra must not take it. The contract of the meters has a `reserved` list, the names of what Sowel works out: `energy_hour`, `energy_day`, `energy_month`, `energy_year` and `production`. When Sowel binds by itself, a `generic` reading named like one of them or like a role gets a number, even if the name is free. The other types keep their behaviour, since some of them read a `generic` point by the name of a role (a thermostat's mode). An extra is historized only when the owner asks (`resolveHistorize`).

### New: `ui/src/components/equipments/ExtraReadings.tsx`

The list of extra readings, taken out of `HomeBatteryPanel`: name by `extraLabel`, text by `extraTextValue`, number by `formatValue`, a dash when the equipment is offline. It takes the equipment, the readings and the i18n namespace (`homeBattery` or `meter`). `MeterExtraReadings`, beside it, is the last section of a meter's Energy card and of its sheet; it draws nothing without a reading.

### New: `meterExtras` in `ui/src/lib/metering.ts`

The bound readings of a meter whose category is not in its contract, without the power factor (`power_factor`, `pf`), sorted by alias. It mirrors `homeBatteryExtras`.

### Changed: `ui/src/components/equipments/HomeBatteryPanel.tsx`

Uses `ExtraReadings`. A `bare` option drops the card around it, as `CameraPanel` does.

### Changed: the dashboard

- `needsDetailSheet` lists `home_battery` and the three meters. It is a rule on the type alone, so the phone, the offline tile and the corner sign follow.
- `EquipmentWidget` gives `onOpenDetail` to `HomeBatteryWidget` and `EnergyMeterEquipmentWidget`, which pass it to `WidgetCard`. The grid already passes none in edit mode.
- `EquipmentDetailSheet` gains two branches. Their panels are fetched when the sheet opens, so that the first load keeps its budget (#1187).

## Files changed

| Domain    | File                                                  | Change                                                                   |
| --------- | ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Contracts | `src/shared/equipment-contracts.ts`                   | `extras` on the three meters                                             |
| Contracts | `src/shared/binding-plan.ts`                          | On a meter, an extra never takes a role's name                           |
| Metering  | `ui/src/lib/metering.ts`                              | `meterExtras`                                                            |
| Equipment | `ui/src/components/equipments/ExtraReadings.tsx`      | New: the shared list                                                     |
| Equipment | `ui/src/components/equipments/HomeBatteryPanel.tsx`   | Shared list, `bare`                                                      |
| Equipment | `ui/src/pages/EquipmentDetailPage.tsx`                | Extra readings in the Energy card of a meter                             |
| Dashboard | `ui/src/components/dashboard/widget-utils.ts`         | Four types open a sheet                                                  |
| Dashboard | `ui/src/components/dashboard/EquipmentWidget.tsx`     | Click on the two tiles                                                   |
| Dashboard | `ui/src/components/dashboard/WidgetDetailSheet.tsx`   | The two sheets                                                           |
| Dashboard | `ui/src/components/dashboard/EnergyDetailContent.tsx` | New: what these sheets and a plug's read, in one file fetched on opening |
| Texts     | `ui/src/i18n/locales/equipment.{en,fr}.json`          | Names of the common extra readings                                       |

## Alternatives rejected

- **Bind the extras on the grid and production meters only.** It would spare a sub-meter the settings of a plug, but three meters would follow two rules. The settings are few, not recorded, and can be removed.
- **Read the extras from the device, without binding them.** The page of an equipment shows its bindings, everywhere in Sowel.
- **A new category for each reading** (frequency, reactive power). Nothing computes with them: spec 271 reduced the categories for that reason.
