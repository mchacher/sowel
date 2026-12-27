# Architecture: spec 264

## Principle

Sowel knows one name. The former ones are translated at its doors, by one file, `src/shared/legacy-on-off.ts`:

```
old plugin  ──▶ DeviceManager.upsertCore ──┐
old box     ──▶ AnnexMirror.parseDevice  ──┼─ currentCategory() ─▶ SQLite, readers, UI, API: on_off_state
old backup  ──▶ repairOnOffCategories()  ──┘                                  │
                                                                              └─ legacyEquipmentView() ─▶ old recipe
```

Nothing between the doors has a special case left. Removing the translation later is deleting the file, its calls and their tests: the compiler finds them.

## Pieces

| Piece                                 | Where                                                                        | What                                                                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `currentCategory(declared, type)`     | `src/devices/device-manager.ts`, `src/annexes/annex-mirror.ts`               | `light_state`, or `power` with a boolean value, becomes `on_off_state`                                                                         |
| `repairOnOffCategories()`             | `EquipmentManager`, called by `src/index.ts` after spec 245's repair         | Renames `device_data.category`; clears `category_override` when it is `appliance_state` or `generic` on an on/off reading. No migration needed |
| `legacyEquipmentView(manager)`        | `RecipeManager.buildContext`                                                 | A `Proxy` that renames the category in the three readers that return bindings, and passes everything else through                              |
| `predatesOnOffState(sowelVersion)`    | `RecipeManager.registerExternal`, fed by `RecipeLoader` from the manifest    | Whether a recipe gets the view                                                                                                                 |
| `withCurrentNames(manager)`           | `light-helpers.ts`                                                           | Sowel's own helpers get a recipe's context: they read through the view to the real manager                                                     |
| `bindsOnOffOf(type, device, devices)` | `src/shared/own-on-off.ts`, used by `createWithAutoBindings` and the UI plan | Whose on/off an equipment reads (FR5). Not part of the translation: it stays                                                                   |

## Whose on/off (FR5)

`light_state` used to tell a plug's relay from a TV's own on/off, by accident. With one category, the device tells: a washer's on/off comes from a device that reports a cycle category, a thermostat's from one that has a setpoint, a player's from one with a `media_*` point. A machine or a player that has nothing but its on/off is accepted when no other device is one: the machine if nothing switches it (a plug takes an order), the player if it takes `toggle_power`.

An equipment bound before may carry both readings. A player reads the one of the device that has a `media_*` point; the arbiter reads a charger's or a machine's `state` before a relay.

## Special cases removed

- `inferDataBindingCategory`: the thermostat, washer and media player branches.
- `resolveAlias`, `cycleMachineAlias`, `mediaPlayerAlias`: their `valueType` parameter.
- `mediaPlayerOnBinding`: the fallback on a boolean `power`.

## History (FR6)

The category is a tag of the InfluxDB points, so a renamed reading starts a second series. The raw query sorted and cut each series apart, and "the last value before the window" gave one row per series. Both now group before sorting. Nothing is rewritten in InfluxDB.

## API

No route changes. `dataBindings[].category` and `data[].category` say `on_off_state` where they said `light_state`. An external client that reads that name has to follow: in the release notes.
