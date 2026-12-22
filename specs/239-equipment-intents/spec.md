# Spec 239 — Equipment intents

Issue: mchacher/sowel#1430. Reserved number note: 237 belongs to another piece of work.

## Context

To act on an equipment a caller must know how it is wired: which order alias, which value (`ON`, `on`, `true`, `OPEN`, a `null` impulse for a gate), and when to send nothing. That knowledge lives in the UI (several places) and in the Matter bridge proposal (#1409, closed), and recipes apply none of the gate safety rules. Every new caller (voice assistant, the `sowel-matter` managed service, bridges, AI-written recipes) would copy it again.

## Goals

1. A core service that takes an **intent** for an equipment and decides the order, on top of `executeOrder`.
2. The rules of #1409 (no `TOGGLE`, gate by known state, 60 s impulse lock, confirmation) protect every caller of intents.
3. The read API tells a caller which intents an equipment supports, so nobody copies eligibility rules.

## Non-Goals

- Replacing or changing the order APIs (`POST /equipments/:id/orders/:alias`, zone orders, recipes).
- Moving the UI to intents (later, one control at a time).
- The restricted "assistant" token, anything Matter-specific, the services catalog.

## Functional Requirements

### FR1 — The intent service

`src/equipments/intents.ts`. Intents: `turn_on`, `turn_off`, `toggle`, `open`, `close`, `stop`, `set_position` (`position` 0..100, 100 = open). Result:

- `{ result: "sent", alias, value }` — the order that went out;
- `{ result: "noop" }` — nothing to do (a gate already where it was asked to go);
- `{ result: "refused", reason }` — `unsupported`, `state_unknown`, `impulse_lock`, `confirmation_required`, `unreachable` (transport failure: the send failed or threw), `invalid_order` (the core rejected the order itself: an `EquipmentError` 400/404, i.e. wiring or value, not transport), `disabled`, `invalid`. Every refusal is logged at info (`equipmentId`, `intent`, `reason`).

Supported equipment types and what they resolve to (same resolution as the UI, ported from #1409 `order-values.ts`): `light_onoff` / `light_dimmable` / `light_color` / `switch` (on, off, toggle; the dimmable and colour types need an on/off order, resolved as for `light_onoff`), `shutter` / `awning` (open, close, stop when the order has it, set_position when a position order exists), `gate`. Any other type supports nothing (`unsupported`).

### FR2 — Never TOGGLE

`turn_on` / `turn_off` send the explicit on or off value the UI would send. `toggle` reads the on/off state and sends the explicit opposite; an unknown state counts as off, so it sends on. Two `turn_on` in a row leave it on. An intent never sends the `TOGGLE` value.

### FR3 — Gate

- A gate whose trigger has several values (OPEN / CLOSE / STOP) is driven by them like a shutter.
- A gate driven by a single impulse supports `open` and `close` only when a physical state sensor feeds `gate_state`. The impulse is sent only when the known state says it moves the gate the requested way; already there is `noop`; state unknown (moving, no recent reading) is `refused: state_unknown`, and so is a gate whose state sensor cannot be trusted: equipment offline, or a sensor binding (contact / reed) whose device is offline or whose reading is stale. Equipment status alone is not enough: it is `offline` only when ALL devices are, and a contact reading is never stale. The gate trigger is the `gate_trigger` order, else an order aliased `command` (as the UI does). `stop` and `set_position` are `unsupported`.
- Annex equipment (spec 230) supports no intent (`intents: []`, `unsupported`): the mirror does not copy `require_confirmation`.
- `open` is `refused: confirmation_required` while the equipment has `requireConfirmation` (spec 146), even when the gate is closed and even for an explicit-values gate; `close` is allowed.

### FR4 — 60 s impulse lock

After an impulse to a gate from ANY source (tile, recipe, order API, intent: any order on the gate's trigger alias), an impulse through an intent is refused (`impulse_lock`) for 60 s. The lock arms on `equipment.order.started`, emitted by the order path after validation and BEFORE any send, so an impulse still in flight blocks an intent and a failed one still locks. An intent's own impulse also arms it before the send. The timestamp is persisted per equipment in the `settings` table (`gate.impulse_lock.<id>`) and expires 60 s after it is read, so it survives a restart. A `noop` is still answered during the lock.

### FR5 — Shutter direction and scales

Direction inversion (spec 154) and the Sowel scale (100 = open) stay in `executeOrder`: an intent sends the semantic value (`OPEN`, position) and the existing inversion applies, so there is one place.

### FR6 — Route

`POST /api/v1/equipments/:id/intent`, body `{ intent, position? }`, validated. 200 for sent, noop and refused (the result says which); 400 invalid body (unknown intent, position outside 0..100); 404 unknown equipment. Same permission model as the orders route (standard users allowed); the order goes out with the same source as a UI press (`manual`, user id), so the Activity feed treats it like an order.

### FR7 — Supported intents on the read API

`GET /api/v1/equipments` and `GET /api/v1/equipments/:id` carry `intents: EquipmentIntent[]`, computed by the same service: what the POST accepts now. `[]` means none (also for a disabled or annex equipment); `open` is absent from a gate that requires confirmation.

## Edge cases

- `set_position` without `position`: schema allows it, the service answers `refused: invalid` (200).
- A disabled equipment: `refused: disabled`. A send that fails or throws: `refused: unreachable`.
- `requireConfirmation` applies to gates only (spec 146 is a gate feature).

## Not covered

- Recipes (`ctx.helpers`): helpers are synchronous and the recipe context has no async equipment call, so an intent helper needs its own design. Left out.
- Annex equipment (spec 230): orders go to the box untouched, and no intent is offered until the box exposes intents.
- UI migration, the assistant token.

## Known limits

- Gate "moving" tracking (`pendingToggles` in `equipment-manager.ts`) only arms on the alias `command` and is cleared by any equipment update. A gate stopped half-way therefore reads `open`, and a gate on another trigger alias is never read as moving. Pre-existing, unchanged here; the 60 s lock is the backstop.
