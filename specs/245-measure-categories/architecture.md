# Spec 245: Architecture

## Where a category comes from

`COALESCE(data_bindings.user_category, data_bindings.category_override, device_data.category)`

| Level               | Written by                                   | Example                                    |
| ------------------- | -------------------------------------------- | ------------------------------------------ |
| `device_data`       | the plugin, corrected at discovery (FR3)     | `soil_temperature` is `temperature_soil`   |
| `category_override` | Sowel, from the equipment type and the alias | a water heater's tank, `temperature_water` |
| `user_category`     | the owner                                    | a probe in a freezer, `temperature_other`  |

When `user_category` is set, the binding carries `defaultCategory`, the category without it.

## Data model

Migration `055_measure_categories.sql` adds the column `data_bindings.user_category`. The corrections of FR3 to stored rows are `EquipmentManager.repairMeasureCategories()`, called at startup before anything reads a binding.

## Files

| File                                                                                                             | Change                                                             |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/shared/measure-categories.ts`                                                                               | the two families, `measureChoices`, `correctMeasureCategory`       |
| `src/shared/types.ts`, `constants.ts`, `history-defaults.ts`                                                     | the five categories: type, freshness window, historized by default |
| `src/shared/binding-candidates.ts`                                                                               | `inferDataBindingCategory` reads the declared category             |
| `src/devices/device-manager.ts`, `src/annexes/annex-mirror.ts`                                                   | correction at discovery                                            |
| `src/equipments/equipment-manager.ts`, `src/api/routes/equipments.ts`                                            | `setDataBindingCategory`, the PATCH route                          |
| `src/zones/zone-aggregator.ts`, `src/history/zone-history.ts`, `src/equipments/weather-temp-extremes-tracker.ts` | category alone                                                     |
| `ui/src/components/equipments/MeasurePanel.tsx`, `measure.ts`                                                    | the Configuration row                                              |
| `ui/src/i18n/equipment.ts`, `locales/equipment.{en,fr}.json`                                                     | texts only the equipment page shows, out of the first load (#1187) |
| `ui/src/components/history/zone-history-groups.ts`                                                               | same rule as the server                                            |

## Events

No new event. The choice emits `equipment.updated`, which the zone aggregator, the history writer and the extremes tracker already listen to.

## Plugins

| Plugin                                                                                 | Change                                                                             |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| zigbee2mqtt 2.12.2, lora2mqtt 2.4.2                                                    | chip and soil readings under their own category; require Sowel 1.102.0             |
| netatmo, panasonic, mcz, polytropic, apsystems, nut, tuya, weather-forecast, simulator | none: already right                                                                |
| esphome, supla (community)                                                             | none needed; a device class says nothing of where a probe is, so the owner chooses |

No recipe reads a zone's mean temperature or humidity. Recipes that read a sensor go through its alias or its `temperature` category; Pool Pump Schedule already looks for `temperature_water` first.
