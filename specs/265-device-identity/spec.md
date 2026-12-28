# Spec 265: a device keeps its identity

Issue #1622. Amends spec 109 (bound rows kept) and spec 116 (equipment status).

## Why

Sowel found a device by its integration and its source id, and for Zigbee2MQTT the source id is the friendly name. A device renamed there was a new device: the old one was deleted at the end of the same announcement, and its bindings with it. The equipment stayed, empty. Disabling a device in Zigbee2MQTT, or pairing it again, did the same. So did one incomplete answer of a cloud.

A value or an order that a device stops announcing was kept when an equipment used it (spec 109), but nothing said so: the binding looked alive for ever.

## What

1. A device announced under a new source id with the same Zigbee address is the same device.
2. A device an equipment uses is never deleted because its integration dropped it. It is shown offline.
3. A binding with nothing behind it says so.

No plugin has to change. The published Zigbee2MQTT plugin (2.13.1) was run against this version.

## What each integration puts in `ieeeAddress`

Read in the sources of the 47 published packages on 2026-12-28.

| Integration                        | Value                                               | Used as identity                              |
| ---------------------------------- | --------------------------------------------------- | --------------------------------------------- |
| `zigbee2mqtt`                      | The EUI-64, `0x` + 16 digits                        | Yes                                           |
| `zigbee2mqtt`, PJ-1203A meter      | The EUI-64 of the meter, on both of its channels    | Yes, with the model, which names the channel  |
| `lora2mqtt`                        | The node number (`"12"`)                            | No                                            |
| `tasmota`, `displays`, `somfy_rts` | The topic or the remote's name: the source id again | No, it changes with the name                  |
| `solite` (an annex)                | What the box says                                   | No, the mirror decides from the box's own ids |
| All the others                     | Nothing                                             | No                                            |

## Requirements

- **FR1. Identity.** An address identifies a device when it is written `0x` + 16 hexadecimal digits, not all `0` nor all `f`, and the device has a model. It is compared with the model, inside one integration.
- **FR2. Rename.** A device announced for the first time, when exactly one known device has its address and model, takes that device's place once the integration no longer lists the former source id. When that source id already went to another device, or the known device was missing, nothing is left to wait for and it does so at once. What waits is written in the database (`renamed_from`), so a restart loses nothing. Of two names of one device, the last one announced counts, and a device that goes back to the name its integration last settled does so at once. The known row keeps its id, name, zone, data, orders, bindings and history, and takes the new source id. A name nobody chose (it is the source id) follows the new source id. A value that arrived under the new name in the meantime is copied, and `device.data.updated` is sent when it differs, except for a button (`action`): an old press must start nothing.
- **FR3. Never merge two present devices.** While the former source id is still held by the known device, the decision is taken in `removeStaleDevices`, the only call that says what is gone. If both source ids are listed there, they are two devices, then and later. If the new row was bound to an equipment in the meantime, it stays separate.
- **FR4. Replacement.** A device that takes the source id of another one inherits its equipments, as before. Two exceptions. When equipments already use the newcomer, it keeps them. When the former holder is in the same list under another name, before or after, it was renamed and not replaced: it keeps its equipments. In both cases the former holder leaves the name. If the list does not name it, it waits under the source id `<name>#<address>`, missing: its orders are refused and nothing is sent to that id. When the name is free again, the next unused device that takes it replaces the one that waits.
- **FR5. Gone but used.** `removeStaleDevices` and `markRemoved` keep a device that a data or order binding uses: status `offline`, `missingSince` set, one `device.status_changed`, no `device.removed`. An unused device is deleted, as before. A kept device that is used no more is deleted at the next clean-up. It can be deleted by hand at any time.
- **FR6. Nothing alive behind it.** While it is missing, values and statuses received for the device are ignored (they are retained messages) and orders to it are refused, with an error that names it and without the integration's alarm. For the rest an order meets what it meets on an offline device: the same alarm. But it is never sent again when the device is back: another module may have taken the name, and nothing must move by itself. It counts neither in its zone, nor in the zone's orders, nor for low batteries, as when it was deleted.
- **FR7. Back.** Announced again, the device is as it was, with the status of a new device (`unknown`).
- **FR8. Dead key.** A data or an order a device stops announcing while an equipment uses it is marked after a day, with one warning in the log per start of Sowel. The day leaves time to a plugin that announces a device in two steps: `smart_life` declares the cloud's keys at each start, and those of the local network when its session opens. The API gives `missing: "device" | "key"` on the binding, and the equipment page shows it, folded or not. Nothing else changes: the last value stays, an order is sent, the equipment's status is not affected.
- **FR9. A value never announced is not dead.** Some batteries report without being announced. A value that arrives while its key is not announced is alive: it is neither marked nor logged, then or later, unless the key is announced then dropped.
- **FR10. Back from an older version.** See "Way back".

## Acceptance criteria

- [x] **AC1.** Renaming a bound device in Zigbee2MQTT keeps its id, bindings, values and energy counter, and orders go to the new name.
- [x] **AC2.** The same when the rename happened while Sowel was stopped, and when the device is paired again.
- [x] **AC3.** Two devices that swap their names keep their equipments, Sowel running or not.
- [x] **AC4.** Disabling a bound device shows it and its equipment offline. Enabling it again restores both.
- [x] **AC5.** A replacement that takes the name of the device it replaces inherits its equipments.
- [x] **AC6.** The two channels of a PJ-1203A stay two devices, through a rename too.
- [x] **AC7.** With two networks, nothing is decided before both have answered, and nothing received in between is lost.
- [x] **AC8.** An existing database keeps every device and binding, and marks no healthy binding.
- [x] **AC9.** With a second network silent, before or after a restart, two bound devices that swap their names keep their equipments. No order ever goes to a `#` id.
- [x] **AC10.** A used device renamed while another takes its name keeps its equipments, in any order of the list.
- [x] **AC11.** An order to a missing device raises the alarm of an offline one, and is never sent again on its return.
- [x] **AC13.** An impulse to a gate is never sent again, whatever its word (`ON`, `true`, none), after a missing device, an offline one or a disconnected integration. Extends spec 188 O9, which knew `PULSE` only. `OPEN` and `CLOSE` are treated as before.
- [x] **AC12.** With a network that never answers, no sequence of changes ends worse than before this spec, but for the case below.

## Edge cases

| Case                                                                                    | What happens                                                                                                                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The rename comes with a new model (Zigbee2MQTT updated at the same time)                | Not recognised: the old device stays offline, the new one appears                                                                                               |
| Two networks, one that never answers, and a plain rename                                | Orders still go to the former name, as before, until the other network answers                                                                                  |
| Two dead devices left the same name in turn, and a network never answers                | The new device that takes the name serves the equipments of the last one. Before, it served those of the first one, after they had driven the lamp of the other |
| The device that was replaced is still listed, under another name                        | It keeps its equipments. The replacement inherits only from a device that is gone                                                                               |
| A device that uses the name of another one, in a list the plugin reads in several steps | The newcomer inherits, as before: the core cannot see the end of such a list. No published plugin with an identity does this                                    |
| A device moved to the other network while both still listed it                          | Two devices (FR3)                                                                                                                                               |
| The only device of the integration is disabled                                          | Nothing: an empty list is read as a failed discovery, as before                                                                                                 |
| Solite: the box keeps a device offline, then it comes back quiet                        | Offline on Sowel until its next report                                                                                                                          |
| Draft #1476 (devices offline when their integration stays down)                         | Compatible: it puts back online through `updateDeviceStatus`, which leaves a missing device alone                                                               |

## Way back

Going back to an older version is possible: the columns are ignored by it. But it does what it always did: at its next clean-up it deletes the devices that are missing, and their bindings. Restore the backup, or bind the equipments again.

After a new update, `missing_since` may be stale:

- A missing device is always `offline` in this version. One that is not was brought back by the older version, and is freed at start.
- One that the older version announced again but that never reported since stays refused until its integration announces it, which every plugin does when it starts.

A value that arrives does not clear `missing_since`: Zigbee2MQTT keeps the last value of a disabled device on the broker, and it arrives at each start.

## Out of scope

- Recognising a renamed `lora2mqtt` node. Its equipments now stay, offline, instead of being emptied.
- Changing the status of an equipment because one of its keys is dead.
- Offering to move the bindings of a dead key to the key that replaced it.

## Docs delta

Data model (devices), API reference, plugin guide, architecture events, user pages Equipments, Devices and Host setup, in English and French where the page exists in both.
