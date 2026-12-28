# Spec 263 — Measures only: a device whose commands are never bound

## Context

Some devices both measure and switch, and the owner only wants the measures: a metering plug behind a TV, whose button must not cut the mains, or behind a freezer (#1607).

Today each command is unbound by hand, on each equipment. The equipment page then keeps saying « 1 new binding available from its devices », and accepting the suggestion binds the command again.

## Goals

1. One choice on the device, off by default: its readings are used, its commands never are.
2. The choice holds everywhere a binding is made, in the UI and in the API.
3. No rule on the equipment type or on the brand.

## Non-Goals

- Blocking the device itself: its physical button, its own app and its maker's schedules still work.
- Hiding a single command of a device. It is all of them or none.
- An automatic choice for media players (declined in spec 256, #1589).
- Changing readings, history or energy totals.

## Functional Requirements

### FR1 — The choice

The device page shows a switch « Measures only », with « Sowel reads this device but never uses its commands ». It is shown to an administrator, on a device that has both readings and commands. It stays visible while it is on, so that it can always be turned off.

The page still lists the commands of the device, with a note that they are not used.

### FR2 — What it does to bindings

While it is on, no command of the device can be bound:

- `POST /equipments` with `deviceIds` binds the readings as today and no command, without an error;
- `POST /equipments/:id/order-bindings` answers 409 and says why;
- the UI plans no command, when an equipment is created, when a device is placed and when its devices are changed;
- the « add a command » dialog does not list the device;
- the missing bindings no longer count its commands, so the notice goes away.

### FR3 — Commands already bound

Turning it on while commands are bound asks first. The dialog names the equipments that use them and says that they, and the automations acting on them, will no longer command this device. On confirmation, the bindings are removed and the choice is saved, both or neither. On cancel, nothing changes.

The check is made by the server: without the confirmation, the request is refused with the list of equipments, and nothing is written.

### FR4 — What the device can still become

For bindings, the device counts as one without commands. The types that need a command (plug, light, shutter, valve relay, thermostat…) no longer offer it as compatible. The types that only read (energy meter, sensor, charger with a meter, filtration state of a pool heat pump) still do. A TV gets the plug as it does today, through « Show all devices ».

An equipment that already exists keeps its type and its readings: a « Plug » still shows its state and its power, without a button.

### FR5 — Turning it off

The commands are offered again: in the pickers and, on an equipment that still reads the device, as missing bindings. A device that was bound by its command alone (the relay of a gate) is no longer linked to the equipment: its command is added by hand. Nothing is bound again by itself: while the switch is on, the device page says that the commands will have to be bound again on the equipment page.

### FR6 — What keeps the choice

A restart, a new discovery and a backup restored keep it. A backup from an older version restores with the choice off.

### FR7 — Devices of a Solite annex

No switch, and the API refuses with the 409 every edit of such a device gets (spec 230): the box binds them.

## Acceptance Criteria

- [x] Off by default; an existing installation does not change.
- [x] A TV created with a plug in measures only gets the plug's measures and none of its commands, from the UI and from the API, whatever the order in which the devices are chosen.
- [x] The equipment page no longer suggests the plug's commands.
- [x] A TV in measures only beside a normal plug never takes the plug's relay for its own on/off, even when its readings are `generic`: its unbound commands still tell it from the plug.
- [x] Turning it on with commands bound names the equipments, and removes these bindings only once confirmed.
- [x] A plug in measures only is offered as an energy meter, not as a plug to switch.
- [x] The choice survives a restart and a new discovery.
- [x] Turning it off offers the commands again.
- [x] No rule depends on the equipment type or on the brand of the device.

## Edge Cases

- A command is bound by someone else while the dialog is open: the confirmation covers the device, so it is removed too.
- The device is deleted, then found again: it is a new device, with the choice off, and its old bindings are gone with it.
- The device gains a command after an update: it is not offered either.
- A device that only has commands: no switch, there would be nothing left to use.
- A metering plug is still not offered as a solar panel, although a panel is told from a plug by having no command.
- A plug equipment whose device is chosen again (« Change device ») gets its readings back, without the command. A relay with several channels still asks which one.
- A pilot-wire module or a two-relay ventilation: recognised with its commands, so its readings keep their usual names.

## To confirm with the maintainer

The three points left open by #1607 are settled above: FR3 (ask, then remove), FR4 (as a device without commands), FR7 (no switch on an annex's devices).

## Docs Delta

| Page                                                | Change                                                   |
| --------------------------------------------------- | -------------------------------------------------------- |
| `docs/user/devices.md` (no FR page)                 | The « Measures only » switch, and what it does not block |
| `docs/user/equipments.md` + `.fr.md`                | Why a command is not offered; link to the switch         |
| `docs/technical/data-model/devices.md` (no FR page) | `measuresOnly`                                           |
| `docs/technical/api-reference.md` + `.fr.md`        | The field of `PUT /devices/:id` and its 409              |
| `docs/specs-index.md` + `.fr.md`                    | Row 263                                                  |

Screenshots to retake: none.
