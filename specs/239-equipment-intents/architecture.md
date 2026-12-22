# Spec 239: Architecture

- `src/equipments/intent-handlers.ts`: pure. One table, equipment type to resolvers. A resolver reads the bindings and returns handlers: a capability (what the read API announces) and a `decide(value)` (the orders it becomes). `supportedIntents()` lists the capabilities, `parseIntentValue()` checks a value against one.
- `src/equipments/intents.ts`: `IntentService` finds the handler, checks the value, applies the gate lock and sends through `EquipmentManager.executeOrder`.
- `src/equipments/equipment-manager.ts`: emits `equipment.order.started` after validation, before any send.
- `src/shared/brightness.ts`, `src/shared/setpoint.ts`: the brightness scale and the setpoint range, moved out of the UI, which now imports them. Heater, thermostat and VMC rules come from their existing contracts.
- `src/api/routes/equipments.ts`: `POST /equipments/:id/intent`, and `intents` on the two read routes. `auth-middleware.ts` puts the route in the standard-user allowlist beside orders.
- `src/shared/types.ts`: `EquipmentIntent`, `IntentCapability`, `IntentResult`, `IntentOrder` and the two reason types.

Order of checks: enabled, supported, value, confirmation, then per family (gate: state, noop, lock).

To add an intent: name it in `EQUIPMENT_INTENTS`, write its resolver, add it to the rows of the types that have it.
