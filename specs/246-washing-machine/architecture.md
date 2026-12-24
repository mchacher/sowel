# Spec 246: Architecture

No migration, no API change, no new event. The categories travel with the device data as they do today.

## Data flow

1. A plugin declares its points with the categories of the contract.
2. Automatic binding turns the category into the contract alias: `CONTRACT_CATEGORY_ALIASES` in `equipment-manager.ts` for the API, `CONTRACT_FIRST_TYPES` in `bindingUtils.ts` for the UI. Both import the one map, and the one list of categories that get bound (`CYCLE_MACHINE_DATA_CATEGORIES`).
3. The surfaces read through `ui/src/lib/appliance.ts`, by category first and by the former names second.

## Files

| File                                                                 | Change                                                           |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `src/shared/cycle-machine-contract.ts`                               | new: types, values, category to alias map                        |
| `src/shared/types.ts`, `constants.ts`                                | type, categories, expected types                                 |
| `src/shared/binding-candidates.ts`                                   | `washing_machine` groups its device's data, like `appliance`     |
| `src/equipments/equipment-manager.ts`, `intent-handlers.ts`          | valid type, contract aliases, no intent                          |
| `ui/src/lib/appliance.ts`                                            | every reading of the contract, with its fallback                 |
| `ui/src/components/equipments/AppliancePanel.tsx`                    | content shared by the page and the dashboard panel               |
| `ui/src/components/dashboard/*`                                      | tile opens the panel, chosen icon, washing machine in the picker |
| `ui/src/components/equipments/bindingUtils.ts`, `DeviceSelector.tsx` | relevant data, aliases, compatible devices                       |
| `ui/src/i18n/locales/equipment.{en,fr}.json`                         | texts of the panel, loaded with it (#1187)                       |

## Why one contract for two types

A SmartThings washer is an `appliance` today and its owner may never change that. Giving `appliance` the same aliases and the same panel means the plugin can move to the new categories without anyone losing a reading.
