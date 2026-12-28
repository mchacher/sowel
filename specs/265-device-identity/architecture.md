# Architecture: spec 265

## Database (migration 061, additive)

| Column                                             | Meaning                                                                                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `devices.missing_since`                            | ISO date since when the integration no longer announces the device, `NULL` otherwise                                                                      |
| `device_data.announced`, `device_orders.announced` | `1` in the last announcement, `0` dropped while bound, `NULL` not known: a row from before the migration, or a value that reports without being announced |

A row from before the migration that is bound and not announced is marked at the first announcement, except when its key is one that Sowel creates from a payload (`PROPERTY_TO_CATEGORY`): that one may well be alive.

## The Zigbee2MQTT sequence

On a rename, Zigbee2MQTT (`renameEntity`, read on 2026-12-28) clears the retained `<old>`, then clears `<old>/availability` and publishes `<new>/availability` and the whole `bridge/devices` list, in no guaranteed order, then `<new>` with the state. The plugin calls `upsertFromDiscovery` for each device of the list, then `removeStaleDevices` with the names of all its networks, once each has answered.

At `upsertFromDiscovery` the core sees one device and cannot know whether the former name is still in the list. So:

1. `upsertCore` creates the row as before, and remembers in `comebacks` which known device it may be.
2. `removeStaleDevices` knows what is gone. `settleComebacks` drops each pair that is two present devices, and `adoptSourceId` settles the others: it deletes the new row, gives its source id to the known one, applies the same announcement to it, and copies the values received in between.
3. `retire` handles what is left: deleted when unused, kept offline when used.

With one network, 1 to 3 run in one synchronous call: no message comes in between.

## A name taken by another device

`upsertCore` finds a row by name whose address differs. When the announced address belongs to a device that equipments use, the row is moved to `<name>#<address>` and the announcement creates a new row, settled as a rename at the clean-up. That is what makes a swap work, in any order and for any number of devices. Otherwise the row is taken over, which is the replacement people rely on.

## Events

| Moment     | Events                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rename     | `device.discovered` (new row), `device.removed` (new row), `device.discovered` (known device, new source id), `device.status_changed` if it changed |
| Gone, used | `device.status_changed` to `offline`                                                                                                                |
| Back       | `device.status_changed` to `unknown`                                                                                                                |

`device.discovered` is what the UI's store and the Solite mirror already use to read a device again. No event type is added.

## What else is keyed by a source id

| Piece                                                              | Effect                                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Bindings, recipes, history, InfluxDB tags, cadence, battery alerts | Keyed by the ids of equipments, devices and data: unchanged by a rename                                       |
| Plugin counters (`energy_total`, PJ-1203A)                         | Read back by `getDeviceDataValue` under the new name: the delta goes on                                       |
| Solite mirror                                                      | Does not use the address (its device ids come from the box) and deletes what the box no longer has, as before |
| "Add a device" panel                                               | A device paired again keeps its id: it is back in its equipment, and is not offered as new                    |
| Backup                                                             | Generic by column: old backups restore with `NULL`                                                            |

## Files

`src/devices/device-manager.ts` (identity section), `src/equipments/equipment-manager.ts` (binding rows, refusal, zone orders), `src/equipments/equipment-status.ts` (a remote that is gone is not a silent remote), `src/zones/zone-aggregator.ts`, `src/devices/battery-monitor.ts`, `src/shared/types.ts`, and in the UI `DeviceDetailPage`, `DeviceDataTable`, `EquipmentDetailPage`.
