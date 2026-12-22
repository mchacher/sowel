# Spec 239 — Architecture

- `src/equipments/order-values.ts` (+ test): pure resolution of orders and readings (on/off, cover, gate), ported from the Matter bridge proposal (#1409) without the Matter-specific parts.
- `src/equipments/intents.ts`: `supportedIntents()` and `decideIntent()` are pure; `IntentService` adds the 60 s lock (a map of last impulse per gate, fed by `equipment.order.executed` events from any source) and the send through `EquipmentManager.executeOrder`.
- `src/api/routes/equipments.ts`: `POST /equipments/:id/intent`, and `intents` added to the two read routes. `src/api/server.ts` builds the service; `auth-middleware.ts` puts the route in the standard-user allowlist beside orders.
- Types in `src/shared/types.ts`: `EquipmentIntent`, `IntentResult`, `IntentRefusalReason`, `EquipmentWithDetails.intents`.

Order of checks: valid intent and position, supported by this equipment, then per family (gate: confirmation, state, noop, lock).
