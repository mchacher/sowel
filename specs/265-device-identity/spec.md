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
- **FR2. Rename.** A device announced for the first time, when exactly one known device has its address and model, takes that device's place once the integration no longer lists the former source id. The known row keeps its id, name, zone, data, orders, bindings and history, and takes the new source id. A name nobody chose (it is the source id) follows the new source id.
- **FR3. Never merge two present devices.** The decision is taken in `removeStaleDevices`, the only call that says what is gone. If both source ids are listed there, they are two devices, then and later. If the new row was bound to an equipment in the meantime, it stays separate.
- **FR4. Replacement.** A device that takes the source id of another one inherits its equipments, as before. Except when equipments already use the newcomer: it keeps them, and the former holder of the name leaves it (source id `<name>#<address>`).
- **FR5. Gone but used.** `removeStaleDevices` and `markRemoved` keep a device that a data or order binding uses: status `offline`, `missingSince` set, one `device.status_changed`, no `device.removed`. An unused device is deleted, as before. A kept device that is used no more is deleted at the next clean-up. It can be deleted by hand at any time.
- **FR6. Nothing alive behind it.** While it is missing, values and statuses received for the device are ignored (they are retained messages) and orders to it are refused, with an error that names it and without the integration's alarm. It counts neither in its zone, nor in the zone's orders, nor for low batteries, as when it was deleted.
- **FR7. Back.** Announced again, the device is as it was, with the status of a new device (`unknown`).
- **FR8. Dead key.** A data or an order a device stops announcing while an equipment uses it is marked, with one warning in the log. The API gives `missing: "device" | "key"` on the binding, and the equipment page shows it, folded or not. Nothing else changes: the last value stays, an order is sent, the equipment's status is not affected.
- **FR9. A value never announced is not dead.** Some batteries report without being announced. A value that arrives clears the mark for good, and is not marked again unless it is announced then dropped.

## Acceptance criteria

- [x] **AC1.** Renaming a bound device in Zigbee2MQTT keeps its id, bindings, values and energy counter, and orders go to the new name.
- [x] **AC2.** The same when the rename happened while Sowel was stopped, and when the device is paired again.
- [x] **AC3.** Two devices that swap their names keep their equipments, Sowel running or not.
- [x] **AC4.** Disabling a bound device shows it and its equipment offline. Enabling it again restores both.
- [x] **AC5.** A replacement that takes the name of the device it replaces inherits its equipments.
- [x] **AC6.** The two channels of a PJ-1203A stay two devices, through a rename too.
- [x] **AC7.** With two networks, nothing is decided before both have answered, and nothing received in between is lost.
- [x] **AC8.** An existing database keeps every device and binding, and marks no healthy binding.

## Edge cases

| Case                                                                                         | What happens                                                                                      |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| The rename comes with a new model (Zigbee2MQTT updated at the same time)                     | Not recognised: the old device stays offline, the new one appears                                 |
| Two networks, one down, and Sowel restarts between the rename and the other network's answer | Not recognised: as above. Without the restart, it is                                              |
| A device moved to the other network while both still listed it                               | Two devices (FR3)                                                                                 |
| Two devices swap their names while Sowel is stopped, and only one of them is used            | The equipment follows the name, as before: from the core it looks like a replacement              |
| The only device of the integration is disabled                                               | Nothing: an empty list is read as a failed discovery, as before                                   |
| Solite: the box keeps a device offline, then it comes back quiet                             | Offline on Sowel until its next report                                                            |
| Draft #1476 (devices offline when their integration stays down)                              | Compatible: it puts back online through `updateDeviceStatus`, which leaves a missing device alone |

## Out of scope

- Recognising a renamed `lora2mqtt` node. Its equipments now stay, offline, instead of being emptied.
- Changing the status of an equipment because one of its keys is dead.
- Offering to move the bindings of a dead key to the key that replaced it.

## Docs delta

Data model (devices), API reference, plugin guide, architecture events, user pages Equipments, Devices and Host setup, in English and French where the page exists in both.
