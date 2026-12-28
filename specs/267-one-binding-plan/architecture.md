# Architecture: spec 267

No migration, no new event, no new dependency. Written on top of spec 266, once merged: it turns the two resolvers of `bindingUtils.ts` into re-exports, and this spec moves what is left beside them.

## What moves

`src/shared/binding-plan.ts`, from `ui/src/components/equipments/bindingUtils.ts`, word for word:

- the tables `RELEVANT_DATA`, `RELEVANT_ORDERS`, `RELEVANT_ORDER_CATEGORIES`, `BIND_ALL_ORDER_TYPES`, `STANDARD_ALIASES`, `ORDER_CATEGORY_ALIASES`, `DATA_CATEGORY_ALIASES`, `TYPE_CATEGORY_ALIASES`, `CONTRACT_FIRST_TYPES`;
- `resolveAlias`, `isRelevantData`, `isRelevantOrder`, `uniqueAlias`, `PlannedBinding`, `computeBindingPlan`, `computeMissingBindings`.

All of it is pure, and all it imports is already in `src/shared`. `freeCandidates` goes from `ui/src/lib/binding-utils.ts` to `src/shared/binding-candidates.ts`. The two interface files re-export, so no component changes its imports.

`applyBindingPlan` and `fetchDevices` stay in the interface, for "New bindings available". `autoCreateBindings` and `removeAllBindings` go with their last caller.

## Server

`EquipmentManager`:

```ts
interface DeviceChoice {
  deviceIds: string[];
  /** Device id to channel. Given, even empty: the form's plan and nothing more. */
  channels?: Record<string, string>;
}

createWithAutoBindings(input: CreateEquipmentInput & DeviceChoice): EquipmentWithDetails;
replaceDevices(id: string, choice: DeviceChoice & { invertDirection?: boolean }): EquipmentWithDetails;
```

Both go through three private steps:

1. **`planFor(type, choice, exceptId?)`**, reads only. Refuses an annex's device. Fixes the channel of each device: named, else first free (`freeCandidates`, own bindings aside), else first. A pool heat pump takes no relay for itself: named, else the one a `pool_pump` switches, else first. Refuses a channel for a type without channels. For a home battery, `homeBatteryData` keeps its checks and gives its channel. Calls `computeBindingPlan`, then adds the leftovers when `channels` is absent. Leaves out, with a `warn`, the points that `refuseSharedBatteryMeter` refuses.
2. **`writePlan(id, type, plan)`**, inside `db.transaction`. Uses `insertData` and `insertOrder`, the bodies of `addDataBinding` and `addOrderBinding` without their log and event. Nothing is caught: any error rolls everything back.
3. **Events after the commit**, as the annex mirror does: `equipment.created` then one `equipment.updated`; for a change of device, one `equipment.updated`. The listeners read the equipment again and count nothing, so one event replaces the series.

`create` is split the same way (`insertEquipment`, then its event). Its behaviour does not change.

**Leftovers** (`src/equipments/leftover-bindings.ts`, in the core only): every point of a device absent from the plan; for `heater`, `water_valve` and `ev_charger`, the orders of a device that has none in the plan, and what the plug that switches it measures (`power`, `energy`, `voltage`, `current`), which the form does not take for a heater or a valve. Each under its own key, numbered if taken. It runs after the plan, so it never takes a name from it. It respects measures only, `bindsOnOffOf`, and the types that bind no order (cycle machines, home battery). On a gate, the one `shutter_move` order of a device that has no trigger, else its only order, is named `command`, if the name is free: a gate on an unknown module keeps working. Several unknown orders: own keys, never `command`.

The contracts (charger, vehicle, machines, media player, ventilation) need no code of their own in the core any more: the 28 creations that agree today show that the plan carries them.

### Routes

| Route                                | Change                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/equipments`            | Optional `channels` (object of strings). Unknown device: ignored and logged, as today. Unknown channel: 400                                             |
| `PUT /api/v1/equipments/:id/devices` | New. `{ deviceIds, channels?, invertDirection? }`, 200 with the equipment. 404 for an unknown device, 400 when nothing would be bound, 409 for an annex |

Admin only, as every write that is not in the list of `auth-middleware.ts`. Why a route rather than a field of `PUT /equipments/:id`: that one is a partial update, sent by six panels, and replacing the bindings must not depend on a field somebody echoes back.

`invertDirection` is there for the home battery: another meter, another direction, in the same write.

### Change of type

In `update()`, before the write and only when the type really changes, so that a client that sends the present type back is never refused:

- `main_energy_meter`, `energy_production_meter`: the uniqueness check of `create`, extracted;
- `home_battery`: at least one reading that becomes `battery_power`, and `refuseSharedBatteryMeter` on each binding, the equipment itself aside. The type has never been released: no client can depend on it.

The bindings stay. `PUT .../devices` is the way to get the names of the new type.

## The corrections in the plan

|     | Where                                                          | Rule                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B5  | `computeMissingBindings`                                       | The channel owned is the one with the most bound keys among those **no other channel has**. A device with one channel: any key, as today. None: the device is left out                                                                                                                             |
| B6  | `computeBindingCandidates`, `light_dimmable` and `light_color` | With two on/off orders or more, a brightness belongs to the channel of the same name (`state_l2` and `brightness_l2`; `luce_a` and `luce_a_brightness`, the longest name wins) and is taken from the others. A brightness that belongs to nobody stays with all, as today. Planned as `brightness` |
| B7  | `computeBindingPlan`, `heater` and `water_valve`               | An order `toggle_power` is taken when it is the only one of the device. Pilot-wire heaters are not concerned                                                                                                                                                                                       |
| B8  | `computeBindingPlan`, types by channel with an on/off order    | A `generic` reading of type boolean, or an ON/OFF enum, whose key is that of the chosen order, takes the alias `state`. Never on a gate, whose `state` is computed                                                                                                                                 |

B6 was tried on the 66 devices of the net: only the two-channel dimmer changes.

## The gate notice

`gateCommandIsSetting(orders)` in `binding-candidates.ts`, beside `isGateTriggerOrder`. `EquipmentDetailPage` shows it above the controls, in the attention role, with the existing "Change device" button for an admin. Two texts, EN and FR. Nothing on the tiles, nothing at startup, nothing in the database.

## Interface

- `createEquipment` takes `deviceIds` and `channels`. The two creation pages make one call; the detection notices of a camera stay a second call that may fail without harm.
- `PlaceDevice` sends one call and loses `connect`, `left` and the retry, with their two texts. It still computes the plan, to say that a device gives nothing.
- `ChangeDeviceModal` calls the new route. Its error is the server's.
- An older interface still open in a browser keeps working: the routes it calls do not change.

**Weight.** The move is neutral: same code, same chunk. Three functions and the retry go, one notice comes. Expected: no more than today. Measured at each commit that touches the interface; the budget is not raised.

## Rejected

- **A flag that keeps the former API names**: a second plan to maintain, for a client nobody knows.
- **Orders that also answer to the device's key**: `state` is both a key and an alias; an order could reach another module.
- **A generic batch route for bindings**: more to secure, and the plan would remain in the browser.
- **Refusing an order that writes a setting**: the core would judge a gate it does not know.

## Seen on the way, not in this spec

- By reading, not by a test: the form of a pool heat pump hides the relay channel already read by the pool pump, which is the one it needs.
- "Change device" loses the history choice and the measure category (spec 245) of each binding, as today.
