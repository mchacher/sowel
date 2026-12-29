# Architecture: Spec 272

The interface, plus the contract of the three meters and the order of names in the binding plan. No migration, no API change, no new event.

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

`METER` gains `extras: "readings"`, so `contractData` adds `generic` for the three meters. `computeBindingPlan` and `computeMissingBindings` read the contract and follow; only the order in which names are given changes (below).

Why no figure moves: the energy modules select readings by category (`power`, `energy`), and a `generic` reading has neither. Some also ask for the alias `energy` (`energy-aggregator.ts`), so an extra must not take it: the plan names the readings of the contract first, on all the devices, then the extras. Today's `first` does not do it here: it works device by device, and only for the roles named `always`. An extra is historized only when the owner asks (`resolveHistorize`).

### New: `ui/src/components/equipments/ExtraReadings.tsx`

The list of extra readings, taken out of `HomeBatteryPanel`: name by `extraLabel`, text by `extraTextValue`, number by `formatValue`, a dash when the equipment is offline. It takes the bindings, the i18n namespace (`homeBattery` or `meter`) and `offline`. It draws nothing without a reading.

### New: `meterExtras` in `ui/src/lib/metering.ts`

The bound readings of a meter whose category is not in its contract, without the power factor (`power_factor`, `pf`), sorted by alias. It mirrors `homeBatteryExtras`.

### Changed: `ui/src/components/equipments/HomeBatteryPanel.tsx`

Uses `ExtraReadings`. A `bare` option drops the card around it, as `CameraPanel` does.

### Changed: the dashboard

- `needsDetailSheet` lists `home_battery` and the three meters. It is a rule on the type alone, so the phone, the offline tile and the corner sign follow.
- `EquipmentWidget` gives `onOpenDetail` to `HomeBatteryWidget` and `EnergyMeterEquipmentWidget`, which pass it to `WidgetCard`. The grid already passes none in edit mode.
- `EquipmentDetailSheet` gains two branches. Their panels are fetched when the sheet opens, so that the first load keeps its budget (#1187).

## Files changed

| Domain    | File                                                | Change                                        |
| --------- | --------------------------------------------------- | --------------------------------------------- |
| Contracts | `src/shared/equipment-contracts.ts`                 | `extras` on the three meters                  |
| Contracts | `src/shared/binding-plan.ts`                        | On a meter, names of the contract given first |
| Metering  | `ui/src/lib/metering.ts`                            | `meterExtras`                                 |
| Equipment | `ui/src/components/equipments/ExtraReadings.tsx`    | New: the shared list                          |
| Equipment | `ui/src/components/equipments/HomeBatteryPanel.tsx` | Shared list, `bare`                           |
| Equipment | `ui/src/pages/EquipmentDetailPage.tsx`              | Extra readings in the Energy card of a meter  |
| Dashboard | `ui/src/components/dashboard/widget-utils.ts`       | Four types open a sheet                       |
| Dashboard | `ui/src/components/dashboard/EquipmentWidget.tsx`   | Click on the two tiles                        |
| Dashboard | `ui/src/components/dashboard/WidgetDetailSheet.tsx` | The two sheets                                |
| Texts     | `ui/src/i18n/locales/{en,fr}.json`                  | Names of the common extra readings            |

## Alternatives rejected

- **Bind the extras on the grid and production meters only.** It would spare a sub-meter the settings of a plug, but three meters would follow two rules. The settings are few, not recorded, and can be removed.
- **Read the extras from the device, without binding them.** The page of an equipment shows its bindings, everywhere in Sowel.
- **A new category for each reading** (frequency, reactive power). Nothing computes with them: spec 271 reduced the categories for that reason.
