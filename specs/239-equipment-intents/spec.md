# Spec 239: Equipment intents

Issue: mchacher/sowel#1430. Reserved number note: 237 belongs to another piece of work.

## Context

To act on an equipment a caller must know how it is wired: which order alias, which value (`ON`, `on`, `true`, `OPEN`, a `null` impulse for a gate), and when to send nothing. That knowledge lives in the UI (several places) and in the Matter bridge proposal (#1409, closed), and recipes apply none of the gate safety rules. Every new caller (voice assistant, the `sowel-matter` managed service, bridges, AI-written recipes) would copy it again.

## Goals

1. A core service that takes an **intent** for an equipment and decides the orders, on top of `executeOrder`.
2. The gate rules of #1409 (known state, 60 s impulse lock, confirmation) and « never `TOGGLE` » protect every caller of intents.
3. The read API tells a caller which intents an equipment accepts and which values each one takes, so nobody copies wiring rules.
4. An intent means the same thing on every device, and the same thing as the matching zone order. One exception: `allLightsBrightness` passes the raw value of the lamp's scale, an intent takes a percentage.

## Non-Goals

- Replacing or changing the order APIs (`POST /equipments/:id/orders/:alias`, zone orders, recipes).
- Moving the UI to intents (later, one control at a time).
- The restricted "assistant" token, anything Matter-specific, the services catalog.

## Functional Requirements

### FR1: The intents

| Intent                          | `value`          | Meaning                                                                     |
| ------------------------------- | ---------------- | --------------------------------------------------------------------------- |
| `turn_on`, `turn_off`, `toggle` | none             | The main on/off. Never the solar channel (spec 152), which is the arbiter's |
| `open`, `close`, `stop`         | none             | `open` goes toward position 100                                             |
| `set_position`                  | 0..100, %        | 100 = open; for an awning, extended                                         |
| `set_brightness`                | 0..100, %        | Converted to the order's own scale                                          |
| `set_setpoint`                  | `min`..`max`, °C | Range and step from the order, else the defaults the UI steppers use        |
| `set_mode`                      | one of `values`  | Thermostat (spec 177), heater (spec 217) or VMC (spec 153) vocabulary       |

### FR2: What each type supports

| Type                                                                                              | Intents                                 |
| ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `light_onoff`, `switch`, `water_heater`, `water_valve`, `pool_pump`, `ev_charger`, `media_player` | on/off                                  |
| `light_dimmable`, `light_color`                                                                   | on/off, `set_brightness`                |
| `thermostat`                                                                                      | on/off, `set_setpoint`, `set_mode`      |
| `pool_heat_pump`                                                                                  | `set_setpoint`                          |
| `heater`, `vmc`                                                                                   | `set_mode`                              |
| `shutter`, `awning`, `door`, `pool_cover`                                                         | `open`, `close`, `stop`, `set_position` |
| `gate`                                                                                            | `open`, `close`, `stop` (FR4)           |

An intent exists only when the equipment has an order that can do it (no `stop` when the move order declares its values without it). The table lists every `EquipmentType`: a new type does not compile until it has a row.

- An **awning**'s motor speaks the other way round (zone orders `allAwningsExtend` = `CLOSE`, `allAwningsRetract` = `OPEN`), so `open` sends `CLOSE`.
- A **light with several channels** is one light, on when any channel is on (#1140): every channel gets the order, every dimmer the brightness.
- A **relay heater** is eco when ON (spec 217), so it has `set_mode` and no `turn_on`.
- A **VMC** goes through the logical `speed` order only, which never powers both windings.
- **Thermostat and EV charger** points resolve by contract alias before category: a vendor extra may carry the same category (spec 177).

### FR3: Never TOGGLE

On and off send the explicit value. A thermostat or a TV gets a boolean under any alias: its plugin would read the string `OFF` as true. `toggle` reads the state and sends the explicit opposite; an unknown state counts as off. Two `turn_on` in a row leave it on.

### FR4: Gate

- A trigger with several values is driven by its OPEN / CLOSE / STOP entries. One that has neither OPEN nor CLOSE (an ON / OFF relay declared as an enum) has no intent.
- A gate driven by a single impulse supports `open` and `close` only when a physical sensor (contact or reed) feeds `gate_state`. The impulse goes out only when the known state says it moves the gate the requested way. Already there: `noop`. `state_unknown` when the state is unknown, or when nothing backs it: a sensor whose device or integration is down, that is stale or never reported, or two contacts that disagree. `gate_state` alone is not enough: it reads `closed` from a reed switch with no value.
- `open` is refused with `confirmation_required`, and not announced, while the gate has `requireConfirmation` (spec 146). `close` is allowed.

### FR5: 60 s impulse lock

After an impulse to a gate from ANY source and through ANY of its triggers, an impulse through an intent is refused (`impulse_lock`) for 60 s. The lock arms on `equipment.order.started`, which the order path emits after validation and BEFORE any send, so an impulse in flight blocks an intent and a failed one still locks. It is kept in memory and in the `settings` table (`gate.impulse_lock.<id>`), so it survives a restart, and goes with the equipment. A `noop` is still answered during the lock.

### FR6: Route

`POST /api/v1/equipments/:id/intent`, body `{ intent, value? }`. Same permissions as an order (standard users allowed), same source as a UI press (`manual`, user id). 400 for a malformed body, 404 for an unknown equipment, else 200 with:

- `{ result: "sent", orders: [{ alias, value }] }`
- `{ result: "noop" }`
- `{ result: "refused", reason }`: Sowel sent nothing. `unsupported`, `disabled`, `invalid_value`, `confirmation_required`, `state_unknown`, `impulse_lock`.
- `{ result: "failed", reason, orders }`: an order was tried and did not go through, so the device may have acted. `unreachable` (transport), `invalid_order` (the core rejected it: wiring or value). Every order is tried, a dead channel does not stop the others.

`value` is checked against what the equipment declares, never clamped: `invalid_value` when it is missing, not expected, of the wrong type or out of range. A number is rounded to the nearest step.

### FR7: Read API

`GET /api/v1/equipments` and `GET /api/v1/equipments/:id` carry `intents`: what the POST accepts now. Each entry has its `intent`, plus `min`, `max`, `step`, `unit` for a number or `values` for a mode. `[]` for a disabled or annex equipment.

### FR8: Direction and scales

Direction inversion (spec 154) and wire values stay in `executeOrder`: an intent sends the semantic value and the existing rules apply once.

## Acceptance Criteria

- [x] AC1: every intent of FR2 reaches the device with the right wire value, on the real `EquipmentManager`.
- [x] AC2: each zone order and its intent send the same thing (brightness aside, see goal 4).
- [x] AC3: an inverted shutter is inverted once, move and position.
- [x] AC4: two simultaneous `open` on an impulse gate send one impulse.
- [x] AC5: the lock holds after a failed send, a restart and a database write error.
- [x] AC6: what `intents` announces and what the POST accepts come from the same table.

## Not covered

- Recipes (`ctx.helpers`): helpers are synchronous and the recipe context has no async equipment call, so an intent helper needs its own design.
- Annex equipment (spec 230): the mirror does not copy `requireConfirmation`, so no intent until the box exposes its own.
- Actions with no intent yet: light colour and colour temperature, the EV charging current and limit, waking a car, TV input, display and camera.
- UI migration, the assistant token.

## Known limits

- Gate "moving" tracking (`pendingToggles` in `equipment-manager.ts`) only arms on the alias `command` and is cleared by any equipment update. A gate stopped half-way therefore reads `open`, and a gate on another trigger alias is never read as moving. Pre-existing, unchanged here; the 60 s lock is the backstop. Closing a half-open gate driven by one impulse may therefore open it further, `close` being allowed without confirmation.
