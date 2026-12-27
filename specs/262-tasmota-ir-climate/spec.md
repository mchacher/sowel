# Spec 262 — Air conditioners through Tasmota IR bridges

- **Status**: draft
- **Issue**: #1606 (proposal accepted by the maintainer on 2026-12-27)
- **Related**: spec 080 (Tasmota plugin, unchanged), spec 109 (re-discovery), spec 111 (plugin isolation), spec 177 (thermostat contract), spec 236 (order step), spec 256 and #1613 (on/off category)

## Context

A Tasmota bridge with the `ir` firmware sends infrared commands to an air conditioner (`IRHVAC`) and decodes its original remote. Tasmota translates the same fields for every brand it supports. The Tasmota plugin (1.2.0) only knows relays and shutters, so the bridge cannot be used as a thermostat.

Every infrared frame carries the whole state of the unit. A command built from wrong defaults therefore changes what nobody asked for: in another integration, a new setpoint also turned the display off and started the swing.

## Goals

1. An air conditioner behind a Tasmota IR bridge is an ordinary Sowel thermostat.
2. It follows the original remote.
3. A command changes only what was asked.
4. No code and no setting for a given brand.

## Non-Goals

- Any change in the core, the API or the UI.
- More than one air conditioner per bridge.
- Learning or replaying raw infrared codes.
- Turbo, econo, filter, clean, beep, sleep and timers as controls. Their values are kept in what is sent.
- Fixed positions of the vanes: the order is on (`auto`) or off.
- The room temperature: the bridge does not measure it. The owner binds another sensor.

## Functional Requirements

### FR1 — Recognition

The first `IRHVAC` object received from a bridge, from the remote or from the answer to a command, adds the thermostat to its device. The vendor and the model are read from it and sent back unchanged. The owner only presses a button on the remote.

### FR2 — What the device exposes

| Key               | Data (type, category)        | Order (type, category)                                 | `IRHVAC` field |
| ----------------- | ---------------------------- | ------------------------------------------------------ | -------------- |
| `power`           | boolean, `power` (see below) | boolean, `toggle_power`                                | `Power`        |
| `setpoint`        | number °C, `setpoint`        | number °C, `set_setpoint`, 16 to 30, step 1            | `Temp`         |
| `operationMode`   | enum, `operation_mode`       | enum, `set_operation_mode`: auto, heat, cool, dry, fan | `Mode`         |
| `fanSpeed`        | enum, `generic`              | enum: auto, min, low, medium, high, max                | `FanSpeed`     |
| `swingVertical`   | enum, `generic`              | enum: off, auto                                        | `SwingV`       |
| `swingHorizontal` | enum, `generic`              | enum: off, auto                                        | `SwingH`       |
| `quiet`           | boolean, `generic`           | boolean                                                | `Quiet`        |
| `displayLight`    | boolean, `generic`           | boolean                                                | `Light`        |

The first three rows are the core of spec 177, the others are extras. `IRHVAC` does not say what a unit supports, so these lists are the same for every brand.

**On/off.** The category meant for it is `on_off_state` (spec 256), but a thermostat does not bind it by itself yet. The plugin therefore files its on/off as a boolean `power`, as `panasonic_cc` and `mcz_maestro` do: Sowel binds it as `state` (spec 176), and #1613 plans to translate it for every plugin. The reading and the order share the key `power`, so that the order can be confirmed (spec 141).

### FR3 — State

The state comes from two messages: the remote (`tele/<topic>/RESULT`, `IrReceived.IRHVAC`) and the bridge's answer to a command (`stat/<topic>/RESULT`, `IRHVAC`). Sending an order publishes nothing by itself: an order lost on the way to the bridge stays unconfirmed.

### FR4 — Commands

A command starts from the last known state, changes the requested field, and sends the complete object to `cmnd/<topic>/IRHVAC` with `StateMode: SendStore`. Tasmota then keeps the state it needs for the brands whose remote sends some functions as toggles.

- If an earlier command is not answered yet, the next one starts from what was sent, so that a mode and a setpoint sent together are both applied.
- Setting the mode does not turn the unit on: `power` does.
- Turning on a unit whose last mode is `Off` uses its last other mode, or `Auto`.
- An order given before any state is known fails with a message that asks for a press on the remote.

### FR5 — After a restart

The last state of each bridge is kept in the plugin's own settings (`integration.tasmota.ir_state.<topic>`). At the next discovery the plugin announces the thermostat keys again, so none of them is deleted (spec 109), and the first command starts from the right state.

### FR6 — Another remote

The first vendor recognised by a bridge is kept. A message from another vendor is ignored, with one line in the log per vendor. To start again, the owner writes the Topic of the bridge in the setting `ir_forget`: at the next start the plugin forgets that air conditioner and empties the setting.

### FR7 — No phantom relay

Tasmota lists at least one `FriendlyName` even without a relay, and the plugin counts relays from that list. When the device's `StatusSTS` holds no `POWER` key, the device has no relay and gets no `power1`. If `StatusSTS` did not arrive, the count stays as today.

Seen on a real bridge (13.3.0): one `FriendlyName`, no `POWER` key.

## Acceptance Criteria

- [ ] One press on the remote makes the bridge available as a thermostat, with no `power1`.
- [ ] A change made on the remote shows in Sowel.
- [ ] A new setpoint leaves the display, the swing, the fan and the mode as they were.
- [ ] A mode and a setpoint sent together are both applied.
- [ ] With the bridge off, an order does not change the state shown.
- [ ] After a restart of Sowel, no key is lost and the first command keeps the last state.
- [ ] A message from another vendor changes nothing; `ir_forget` allows a new recognition.
- [ ] Relays and shutters behave as before.
- [ ] Tested on a real unit; a second vendor covered by tests.

## Edge Cases

- The bridge answers with an error (`IRHVAC` is a text): logged, the state does not change.
- The remote's protocol is `UNKNOWN`: there is no `IRHVAC`, the message is ignored. `SetOption44` raises the receive tolerance (README).
- A bridge without a receiver: it is recognised from the answer to a command sent by another client, and cannot follow the remote.
- `Command` other than `Control` (timer, sensor report): ignored.
- `Celsius: Off`: the reading is converted to °C, and a new setpoint is sent in °C.
- The message arrives before the device is discovered: the state is kept and used at discovery.
- The saved state cannot be read: logged and treated as absent.
- The bridge has restarted: Tasmota has lost its previous state, so for a brand with toggles the first command may invert one of them. Known limit.
- The unit did not receive the infrared frame: the state shown is wrong until the next command. Infrared has no acknowledgement.

## Docs Delta

`Docs-Impact: none — the feature lives in the Tasmota plugin; the user sees an ordinary thermostat, already documented.`

- `docs/specs-index.md` + `.fr.md`: row 262.
- README of `sowel-plugin-tasmota`: IR bridges, `SetOption44`, `ir_forget`, and the Full Topic, which must be `tasmota/%prefix%/%topic%/` while the README calls it the default.
