# Architecture: spec 273

## Pieces

| Piece                                      | Role                                                                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `src/energy/battery-setpoint.ts` (new)     | Pure: readings, limits and recent needs in, setpoint and reason out. FR2 and FR3.                                                       |
| `src/energy/battery-control.ts` (new)      | The service: listens to the grid meter and the battery, ticks every 2 s, sends, renews, checks the reading back, raises the alarm. FR5. |
| `src/shared/home-battery-contract.ts`      | Alias and categories of the order and of its reading.                                                                                   |
| `src/shared/equipment-contracts.ts`        | `home_battery` gains the role `battery_setpoint` (`battery_setpoint`, `set_battery_power`), if published.                               |
| `src/shared/category-table.ts`             | The two categories, W, signed.                                                                                                          |
| `src/equipments/equipment-manager.ts`      | A dedicated sender, one attempt, handed out once at startup; `executeOrder` refuses the category, so nothing repeats it.                |
| `ui/src/lib/binding-utils.ts`              | `pickableOrders`: modes and buttons do not offer the order.                                                                             |
| `src/integrations/integration-registry.ts` | At shutdown, the integration of the commanded battery stops first. The 4 s are shared by all of them.                                   |

## Why in the core

It must run without anyone watching, and reads four things only the core has together: the grid meter, the battery's verdict, the tariff and the ranks. A recipe is triggered by events and sends ordinary orders. A plugin sees only its own devices (spec 111), and each maker would do it again.

## Flow

```
grid meter, battery power, level, setpoint read back
  → battery-control (every 2 s, and on each grid reading)
    → battery-setpoint (pure)
      → setpoint sender → integration.executeOrder → battery
```

- The grid and battery readings are paired by their time: a need computed from a grid reading older than the battery's last change would count that change twice.
- Freshness: 60 s for both here, stricter than the budgets of spec 175, which suit loads that run for minutes. The contradicted verdict is that of `HomeBatteryWatch`.
- The sender (`takeBatterySetpointSender`, taken by `src/index.ts` before any recipe runs) resolves the binding and calls the integration. It emits none of `equipment.order.*`: the activity buffer, the confirmation tracker and the arbiter listen to them, and a setpoint every few seconds would flood the first two and suspend loads in the third.
- One call at a time. The newest value replaces one that waits.

## Settings

`energy.batteryControl.enabled`, `.maxDischargeW`, `.maxChargeW`, `.minLevel`, `.discharge` (`always` or `peak`). No migration. Validated by the settings route: a value out of bounds is refused, not brought back silently.

A restored backup brings the option with it. Two Sowels on one battery are seen by the plugin as another controller, and step aside.

## State given to the interface

`GET /api/v1/energy/battery-control`, and the event `energy.battery_control.changed` when the state or the reason changes, not at each setpoint:

`{ enabled, available, missing, state, reason, setpointW, limits }`

`missing`: `battery`, `order`, `level`, `meter`, `reversed`.

`reason`: `following`, `peak-only`, `min-level`, `meter-silent`, `battery-silent`, `contradicted`, `other-controller`, `refused`. Words are the interface's, in English and French.

## The plugin

Spec 003 of `sowel-plugin-zendure` follows FR6, with one change to make: its own `command` switch goes away, since the option is Sowel's. The order is then always declared, and nothing is written until Sowel sends one.

An older Sowel binds no order of a home battery (`extras: "readings"`), so it can never send one by mistake.
