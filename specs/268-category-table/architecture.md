# Architecture: spec 268

## Pieces

| Piece                      | Where                                              | What                                                                                                     |
| -------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `DATA_CATEGORIES`          | `src/shared/category-table.ts`                     | `Record<DataCategory, …>`: types, unit, units accepted, what `true` says, counting, closed list, meaning |
| `ORDER_CATEGORIES`         | the same file                                      | `Record<OrderCategory, …>`: types, matching reading, closed list, meaning. Its unit is the reading's     |
| `checkDeclaration(device)` | `src/shared/category-check.ts`                     | Pure: a declaration in, `DeclarationFinding[]` out                                                       |
| `logDeclarationFindings()` | `src/devices/declaration-log.ts`                   | Logs the findings once, called by `DeviceManager.upsertCore` before its transaction                      |
| Recorded declarations      | `src/shared/__fixtures__/plugin-declarations.json` | What each published integration declares, one device per line                                            |

The closed lists stay in their contracts (`cycle-machine-contract.ts`, `ev-charger-contract.ts`…): the table points to them.

```
plugin ─▶ upsertCore ─┬─▶ logDeclarationFindings ─▶ checkDeclaration ─▶ log
                      └─▶ the same writes as before
```

## Decisions

- **Two levels, because a false warning teaches people to ignore the log.** A `kPa` pressure or a machine's own program still shows rightly or nearly so: `tolerant: true` in the table makes its findings notices. A `kW` power is wrong everywhere it is added up.
- **A `current` in mA is a warning, a `voltage` in mV a notice.** The metering screens and the charts write A and V whatever the declaration says. One Zigbee device of 4824 declares mA, a metering plug (AVATTO ZBS16), whose 450 mA shows as 450 A. 353 declare mV: all but one (LiXee ZiPulses) are not electricity meters, and most are battery devices whose cell reads wrong on its chart only. A warning on each of them would teach people to ignore the log.
- **`power` and `energy` keep the sign of the meter**: `arbiter-balance.ts` and the self-consumption writer read the grid as positive when importing, and the plugins that measure both ways publish the import minus the export.
- **A brightness in % is checked on the order's scale**, with the function the interface uses (`brightnessScale`): without a range, 100 % reads as 39 %.
- **Words and positions are opposed on an awning** (spec 115): `OPEN` retracts it toward 0, 100 is extended. The table states it, and nothing changes. One place does not follow it: `order-confirmation-tracker.ts` waits for 100 after an `OPEN`, for an awning too. Its tracking is off by default.
- **`energy_forward` and `energy_reverse` are running totals under `energy`, and raise nothing**: Sowel knows these keys and keeps them out of the history (`ALIAS_DEFAULTS_OFF`).
- **A number under the key of a `toggle_power` is a measure**, not its state: a plug may name its order and its wattage `power`.
- **A relay without any reading is a notice.** A radio relay is blind and has nothing to declare. The error is a state that exists and is not declared `on_off_state`.
- **A machine's `appliance_state` counts as an on/off reading**, as the EV charger's contract does.
- **Logged once by integration and device name**, not by device id: a discovery that fails gives a new id at each try.
- **No API or interface change.** The findings are in the log.

## Maps left as they are

`CATEGORY_EXPECTED_TYPE` said the same thing as the table and is gone. The others say something else, and a merge would hide a decision or change a behaviour:

| Map                                                                                                 | Why it stays                                                                                                             |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `CATEGORY_UNITS`, `CUMULATIVE_CATEGORIES` (UI, `history-utils.ts`)                                  | Deriving them would load the sentences in the interface, and energy is drawn in kWh. A test compares them with the table |
| `BOOLEAN_CATEGORIES`, `MEASUREMENT_CATEGORIES`, `ENVELOPE_CATEGORIES` (UI)                          | How a chart draws, not what a value is: a lock is left out on purpose                                                    |
| `CATEGORY_DEFAULTS_ON`, dead bands of `history-writer.ts`                                           | What is worth recording                                                                                                  |
| `STREAMING_CATEGORIES`, `STREAMING_TIMEOUT_MS`, `ELECTRICAL_STREAMING_CATEGORIES`                   | How often a value is expected                                                                                            |
| `METERING_CATEGORIES`, `MAINS_DATA_CATEGORIES`, `ZONE_HISTORY_CATEGORIES`, `TIMED_STATE_CATEGORIES` | A role in one feature                                                                                                    |
| `PROPERTY_TO_CATEGORY`                                                                              | From a property's name to a category                                                                                     |
| `TEMPERATURE_CATEGORIES`, `HUMIDITY_CATEGORIES`                                                     | An ordered choice offered to the owner (spec 245)                                                                        |
| Icons, colors and labels of the UI                                                                  | Presentation                                                                                                             |

## Files changed

`src/shared/constants.ts` (map removed), `src/devices/device-manager.ts` (one call in place of the type check of spec 150), the docs `data-model/devices.md` and `plugin-development` in both languages. No migration, no new event, no new endpoint.
