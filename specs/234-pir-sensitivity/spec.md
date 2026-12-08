# Spec 234 — Motion sensor sensitivity, delivered when the sensor wakes

## Context

On production (2026-12-08), Tuya motion sensors (IH012-RT01, ZMS-102) fire on their own: the Atelier PIR on a nightly drifting pattern, the Bureau PIR (`Tuya_PIR_07`) on isolated triggers at 12:23 and 04:22. Each false motion switches the heat pump to comfort (spec 233) and turns lights on.

These sensors have a sensitivity setting (`low` / `medium` / `high`), which Zigbee2MQTT exposes and Sowel already discovers as a device order `sensitivity`. Three things keep it out of reach:

1. **The sensor sleeps.** A battery Zigbee end device listens only for a moment after it sends a message. An order published while it sleeps is lost: Zigbee2MQTT times out and drops it. The user would have to walk in front of each sensor at the moment the order goes out.
2. **The order has no Sowel category.** It lands as an uncategorised order, so no equipment binds it: none of the 17 `sensor` equipments with a motion point on production carries an order binding.
3. **No screen sets it.** The only way is the raw device page, one device at a time, with the problem of point 1.

The z2m plugin already acts on the one moment it knows a sleepy device is awake, right after it published a message (battery read on wake, issue #23, `src/battery-refresh.ts`). This spec reuses that moment for orders.

## Goals

1. An order sent to a sleepy Zigbee device reaches it at its next wake-up, without anyone walking in front of it.
2. A motion sensor's sensitivity is a Sowel concept (data and order categories), bound to the `sensor` equipment like any other point.
3. The admin sets it from the equipment page, and sees whether the sensor has taken it.

## Non-Goals

- A default sensitivity forced on every sensor (by the core or by a plugin setting). Too low a setting misses real presence in a large room; it stays a per-equipment choice.
- The occupancy hold time (`keep_time`, 30 / 60 / 120 s). Same mechanism, later, in its own change if wanted.
- A sensitivity control on the dashboard card.
- Persisting pending orders across a plugin or Sowel restart.
- Plugins other than zigbee2mqtt.
- A presence confirmation in recipes (ignoring an isolated motion).

## Functional Requirements

### FR1 — Categories (core)

- New `DataCategory` `motion_sensitivity`: a motion sensor's detection sensitivity, `enum`.
- New `OrderCategory` `set_motion_sensitivity`: sets it.
- Values are the plugin's enum values. The UI labels `low`, `medium`, `high` (Basse, Moyenne, Haute) and shows any other value as is.
- Neither is historized by default, nor aggregated by zones, nor offered to recipes as a trigger.

### FR2 — Binding (core)

- A `sensor` equipment auto-binds a `motion_sensitivity` data point and a `set_motion_sensitivity` order, under the alias `sensitivity`.
- An existing `sensor` equipment gets them through the existing "new bindings available" flow (#707) once its device publishes the categories.

### FR3 — Sensitivity row on the equipment page (core UI)

- In the Configuration card of the equipment page (admin only, not for an annex equipment), a row **Sensibilité du détecteur** appears when the equipment has a `set_motion_sensitivity` order binding.
- Collapsed, the row summary reads the reported value (« Basse »), or « Inconnue » when the sensor never reported it, or « En attente du capteur » while a requested value is not reported yet.
- Open, it shows a segmented control with the order's values, the reported value selected, and one line of help: a battery sensor takes the setting at its next wake-up, that is, the next motion it detects.
- Picking a value sends the order through the equipment (`set_motion_sensitivity` binding). The picked segment shows as selected at once, with « En attente du capteur » under it, until the bound data point reports that value; then the waiting line goes away.
- An error from the order (plugin not connected, for instance) shows under the control, and the selection goes back to the reported value.
- The waiting state lives in the page: after a reload the row shows the reported value. Sending the same value again is harmless.

### FR4 — Orders delivered on wake (z2m plugin)

- The plugin learns from `bridge/devices` which devices run on battery (`power_source: "Battery"`); those are sleepy end devices.
- Only settings are kept, never actuator orders: resending a blind's STOP or a valve's setpoint on a later wake-up would undo what happened since. The allowlist is a motion sensor's (a device exposing `occupancy`) `sensitivity` and `keep_time`.
- Such a setting on a battery device is published at once, as today (the device may be awake), and kept as pending: one pending value per device and key, the newest replacing an older one. Composite (object) payloads are published at once and not kept.
- On each later state message from that device (it is awake):
  - when the message carries the pending key with the pending value, the order is delivered: the pending entry is dropped and logged at `info`;
  - otherwise, when the last send is older than the resend gap (30 s), the order is published again.
- A pending order is dropped with a `warn` after 10 sends or 7 days, whichever first.
- Mains-powered devices, and every other order, keep today's behaviour exactly.
- For a minute after the bridge comes back online, Zigbee2MQTT replays cached states: they confirm, but send nothing.
- A `bridge/devices` that no longer lists the device drops its pending orders.

### FR5 — Categories from the plugin (z2m plugin)

- On a device that exposes `occupancy`, the enum expose `sensitivity` is published with data category `motion_sensitivity` and, when settable, order category `set_motion_sensitivity`.
- The plugin keeps its minimum core version: an older core stores the categories without binding them, and the delivery on wake works there too.

### FR6 — Production rollout

- After the release of both, the user's Tuya PIRs get the new bindings and are set to `low`, with the user's go for each production write.

### FR7 — No order confirmation alarm (amendment, v1.96.1)

- The order confirmation tracker (spec 141) never follows a `set_motion_sensitivity` order. In v1.96.0 it did: 30 s after the order it raised one « order not confirmed » alarm per sleeping sensor, pushed to the phone, then a « recovered » one at each wake-up (12 alarms on production on 2026-12-08).

## Acceptance Criteria

- [ ] AC1 — On production, a sensitivity order sent to a sleeping Tuya PIR is delivered at its next motion, and the equipment page then shows the new value, without anyone standing in front of it at the moment of the click. This also checks that Zigbee2MQTT echoes the value after the set for these models (converter state, `optimistic` on).
- [x] AC2 — A `sensor` equipment created on a Tuya PIR binds `sensitivity` data and order; an existing one is offered them as new bindings.
- [x] AC3 — The Configuration row shows the reported value, the waiting state, and clears it when the value comes back.
- [ ] AC4 — A ZMS-102, which never reported its sensitivity, shows « Inconnue », then the new value once delivered.
- [x] AC5 — A pending order on a sensor that never wakes is dropped after 10 sends or 7 days, with a `warn`.
- [x] AC6 — Orders to mains-powered devices, and actuator orders to battery devices, are unchanged (published once, not kept).
- [ ] AC7 — The user's online Tuya PIRs are set to `low`.

## Edge Cases

- **Device data never reported (ZMS-102)**: Zigbee2MQTT publishes the value after a successful set, so delivery is still confirmed.
- **Zigbee2MQTT cached state**: every state message repeats the cached `sensitivity`. Until delivery it carries the old value, so it does not confirm by mistake.
- **A message that is not a wake-up** (Zigbee2MQTT clearing occupancy itself, cached replay after a bridge restart): the resend goes to a sleeping device and is lost; it counts as a send. The 30 s gap and the 10-send cap bound the waste.
- **Two orders before delivery**: the newest value replaces the pending one.
- **Device removed or renamed**: its pending orders go with the next `bridge/devices`.
- **Plugin restart**: pending orders are lost; the row then shows the reported (old) value, and the admin sends it again.
- **MQTT disconnected**: the order fails as today (« MQTT not connected »), nothing is kept.
- **Equipment with two motion devices**: the second device binds as `sensitivity_2`; the row drives the first `set_motion_sensitivity` order and data it finds. One motion device per equipment is the common case.

## Docs delta

- `docs/user/equipments.md` / `equipments.fr.md`: in the Sensor section, a paragraph on the motion sensitivity row and the wait for the sensor's wake-up.
- `docs/technical/data-model/equipments.md`: the `sensor` type's optional `sensitivity` binding (`motion_sensitivity` / `set_motion_sensitivity`). This page has no FR copy.
- `docs/technical/plugin-development.md` / `plugin-development.fr.md`: the two categories, and the expectation that a plugin delivers orders to sleepy devices when it can.
- No screenshot to retake (the Configuration card is not captured in the docs).
- z2m plugin `README.md`: orders to battery devices are delivered on wake.
