# Architecture: spec 271

## The table

```ts
// src/shared/equipment-contracts.ts
interface ContractRole {
  role: string; // the binding's alias; never renamed once released
  data?: readonly DataCategory[];
  order?: readonly OrderCategory[];
  presence: "required" | "if-published" | "computed" | "by-hand";
  values?: readonly string[]; // the vocabulary, when the type closes it
}
interface EquipmentContract {
  roles: readonly ContractRole[];
  identity: readonly IdentityRule[]; // what tells a device is of this type; empty: chosen by the owner
  extras: boolean; // whether `generic` points are bound
}
export const EQUIPMENT_CONTRACTS: Readonly<Record<EquipmentType, EquipmentContract>>;
```

Shared groups (`METERING`, `BATTERY`) are constants spread into the types that have them, so the rule is written once.

| Today                                                                  | After                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------- |
| `RELEVANT_DATA`, `RELEVANT_ORDERS`, `RELEVANT_ORDER_CATEGORIES`        | Derived from the table                                        |
| Category to alias maps in `binding-plan.ts`                            | Derived from the table                                        |
| `GUESSES` in `ui/.../device-types.ts`                                  | Order kept there, rules from `identity`                       |
| `thermostat-contract.ts`, `ev-charger-contract.ts` and the five others | Keep values and logic; the category lists come from the table |

The table holds no sentence. Explanations for people live in the generator of the reference page, away from the first load of the UI.

## Former names

```
old plugin  ─▶ DeviceManager ─┐
old box     ─▶ AnnexMirror   ─┼─▶ currentCategory() ─▶ SQLite, readers, UI, API: one name
old backup  ─▶ startup repair ┘                              │
                                                             └─▶ former view ─▶ old recipe
```

The mechanism of spec 264 is generalised. `legacy-on-off.ts` becomes `former-names.ts`, a list of steps, one per Sowel version that renamed something:

- **in**: `(category, value type) → category`, for names that translate alone;
- **by type**: `(equipment type, category) → category` through `inferDataBindingCategory`, for the pool heat pump's mode and a door's end state. A washing machine and a heat pump both say `appliance_state`, and only the type tells them apart;
- **out**: `(equipment type, category) → former name`, for the recipes. Steps apply from the newest to the oldest, so a recipe for 1.100 gets the names of before 1.109, and one for 1.109 those of before this version.

`repairOnOffCategories()` becomes `repairFormerNames()`, run at each startup. **No migration**: no table changes, which is what lets the previous version start again.

## Readers to move

| Reader                                             | Change                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `pool-water-temp-tracker.ts`                       | Mode by `operation_mode`                                                   |
| `capacity-arbiter.ts` (`isStateAlias`)             | Mode or machine state first, then `state` with `on_off_state`, then others |
| `zone-history.ts`, `ui/.../zone-history-groups.ts` | `setpoint` counts for a thermostat only                                    |
| `intent-handlers.ts`, `ui/.../gate-confirm.ts`     | The computed `opening_state` of the gate, not the first found              |
| `zone-aggregator.ts`, `WaterValveControl.tsx`      | `water_flow`, or the role `flow` when a plugin still says `generic`        |
| `history-defaults.ts`                              | `battery_level` is recorded by default: a car's level is too, from now on  |
| `category-check.ts`, `category-table.ts`           | New entries, former names accepted with a note                             |

## History

The category is a tag of the points, so a renamed reading starts a second series. Queries filter on equipment and role and group before sorting (spec 264). Filters by category exist for `energy` and `rain`, untouched, and for the zone sparkline, which excludes `setpoint`.

## Other repositories

| Repository                                                                 | Change                                                                 |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `polytropic-master`, `tuya`, `renault`, `displays`, `zendure`, `simulator` | Declare the new names, `sowelVersion` raised                           |
| `zigbee2mqtt`                                                              | `water_flow`                                                           |
| `lora2mqtt`                                                                | The relay of a gate says `on_off_state`; `color_temp` its own category |
| `miele` (luca95b)                                                          | Pull request offered to its owner                                      |
| `presence-display`, `state-watch`                                          | Read both names                                                        |
| Solite (`mini-sowel`)                                                      | Contract snapshot, table of former names, then `opening_state`         |
| `sowel-energy-display`, `sowel-house-3d`, the other plugins and recipes    | Nothing: they read none of these names                                 |
