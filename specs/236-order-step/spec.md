# Spec 236 — An order declares its step

## Context

Every setpoint stepper in the UI moves by a fixed 0.5 (`SETPOINT_STEP`, spec 196 slice 8a). Some devices accept a finer resolution: the Comelit WTHE001 thermostat behind SUPLA takes any setpoint to 0.01 °C, and its owner sets it to the tenth of a degree from its own app and from Home Assistant. A `DeviceOrder` carries `min` and `max` but no resolution, so an integration cannot say so.

## Goals

1. An integration may declare `step` on a numeric order.
2. The setpoint steppers (thermostat and pool heat pump, every surface that uses `resolveSetpoint`) move by that step when it is declared, by 0.5 otherwise.

## Non-Goals

- Validating order values against the step on the backend (the plugin rounds what it sends).
- The other steppers (EV current, thermostat extras): they keep their own steps.
- A user-side override of the step.

## Functional Requirements

### FR1 — Declaration

- `DeviceOrder.step?: number` and the discovery payload's `orders[].step?: number`.
- Stored in `device_orders.step_value` (migration 050). Only a finite number > 0 is stored; anything else is stored as null, as if not declared.
- Carried by `OrderBindingWithDetails.step` and by the annex mirror (parsed from the box, part of the device fingerprint).

### FR2 — Use

- `resolveSetpoint` returns `step: order.step` when the bound setpoint order declares a positive one, else `SETPOINT_STEP` (0.5).

## Edge Cases

- A plugin that never declares `step`: behaviour unchanged (0.5).
- `step: 0`, negative, `NaN`: stored null, UI uses 0.5.
- A step that stops being declared at the next discovery: the column is reset to null.

## Acceptance Criteria

- [x] An order discovered with `step: 0.1` is returned by the devices API with `step: 0.1`, and by the equipment's order bindings.
- [x] An order discovered with `step: 0` or without `step` has no `step`.
- [x] A thermostat whose setpoint order declares `step: 0.1` steps by 0.1; without it, by 0.5.
- [ ] `sowel-plugin-supla-mqtt` 0.1.1 declares `step: 0.1` on its `temperature_setpoint` order; registry bumped.

## Docs delta

- `docs/technical/plugin-development.md` / `.fr.md`: `step?: number` in both `orders` shapes (PluginDeps type and discovery reference).
- `docs/technical/data-model.md` and `api-reference.md` do not list order fields: unchanged.
- No user page and no screenshot change (the stepper looks the same).
