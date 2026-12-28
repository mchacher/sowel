# Architecture: spec 265

## Database (migration 062, additive)

| Column                                                   | Meaning                                                                                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `devices.missing_since`                                  | ISO date since when the integration no longer announces the device, `NULL` otherwise                                                                |
| `devices.renamed_from`                                   | The id of the known device this new row may be, until `removeStaleDevices` settles it                                                               |
| `devices.settled_source_id`                              | The source id before a move that no `removeStaleDevices` has confirmed yet, `NULL` otherwise                                                        |
| `devices.announced_at`                                   | When it was last announced, in ms, always growing. Tells the last of two names                                                                      |
| `device_data.announcement`, `device_orders.announcement` | `announced`; the ISO date since when a bound key is not; `reports`: the value arrives without being announced; `NULL`: not known, a row from before |

`isKeyGone` (`src/devices/key-announcement.ts`) says when a date is old enough, for the API and for the log.

A row from before the migration that is bound and not announced gets its date at the first announcement, except when its key is one that Sowel creates from a payload (`PROPERTY_TO_CATEGORY`): that one may well be alive, and becomes `reports`.

## The Zigbee2MQTT sequence

On a rename, Zigbee2MQTT (`renameEntity`, read on 2026-12-28) clears the retained `<old>`, then clears `<old>/availability` and publishes `<new>/availability` and the whole `bridge/devices` list, in no guaranteed order, then `<new>` with the state. The plugin calls `upsertFromDiscovery` for each device of the list, then `removeStaleDevices` with the names of all its networks, once each has answered.

At `upsertFromDiscovery` the core sees one device and cannot know whether the former name is still in the list. `announce` decides:

| The name is                                                 | The address is                      | Result                                                                                                                                                                                 |
| ----------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| free, or held by the same address                           | anything                            | The row of that name, created if needed. When a present device has the address, the new row remembers it in `renamed_from`                                                             |
| free                                                        | that of a missing device            | That device takes the name at once                                                                                                                                                     |
| free, and the one the device had at the last clean-up       | that of a present device            | That device takes the name back at once                                                                                                                                                |
| free, but a used device left it and is missing              | anything, the newcomer being unused | Replacement, as below                                                                                                                                                                  |
| held by another address                                     | that of a used device               | The holder leaves the name, the used device takes it at once                                                                                                                           |
| held by another address, already announced under a new name | anything                            | The holder goes to its new name, the newcomer takes this one                                                                                                                           |
| held by another address                                     | anything else                       | Replacement: the newcomer takes the row and its equipments. If the replaced address comes later in the same list, it gets the row back, and the newcomer is announced again on its own |

"Announced under a new name" means after its last announcement under this one: a device that went back to its name no longer has the other. When the holder is itself a row waiting for a used device, that device is settled there first, then the rules apply.

A name held by the same address may be an unused row that a used device left behind or waits under. The used device takes it at once when another device took its place earlier in the list, or when it had that name at the last clean-up. A newcomer that replaces a device leaves its own unused rows waiting the same way.

A holder that leaves without a new name is parked under `<name>#<address>`, missing at once: `dispatchToBinding` refuses its orders. The order confirmation tracker reads this refusal as an order executed on an offline device, which gives the alarm, and marks it as already sent again, so there is no replay.

Then `removeStaleDevices` knows what is gone. `settleRenames` reads `renamed_from`, drops each pair that is two present devices, and `adoptSourceId` settles the others: it deletes the new row, gives its source id to the known one, applies the same announcement to it (read back from the rows), and copies the values received in between. `retire` handles what is left: deleted when unused, kept offline when used.

The only state in memory (`displaced`) lasts one synchronous list: which used rows were replaced, and the status of the parked ones, so that a swap does not tell anyone that a device went offline. A microtask, or `removeStaleDevices`, ends it.

Each announcement is one transaction. Events leave after its commit.

## Events

| Moment                       | Events                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rename                       | `device.discovered` (new row), `device.removed` (new row), `device.discovered` (known device, new source id), `device.status_changed` if it changed |
| Rename settled at once       | `device.discovered` (known device, new source id)                                                                                                   |
| Value received while waiting | `device.data.updated` on the known device, if it differs and is not an `action`                                                                     |
| Gone, used                   | `device.status_changed` to `offline`                                                                                                                |
| Parked                       | `device.discovered` (source id `<name>#<address>`), `device.status_changed` to `offline`                                                            |
| Back                         | `device.status_changed` to `unknown`                                                                                                                |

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

`src/devices/device-manager.ts` (identity section), `src/devices/key-announcement.ts`, `src/equipments/equipment-manager.ts` (binding rows, refusal, zone orders), `src/equipments/order-confirmation-tracker.ts` (an order to a missing device), `src/equipments/equipment-status.ts` (a remote that is gone is not a silent remote), `src/zones/zone-aggregator.ts`, `src/devices/battery-monitor.ts`, `src/shared/types.ts`, and in the UI `DeviceDetailPage`, `DeviceDataTable`, `EquipmentDetailPage`.
