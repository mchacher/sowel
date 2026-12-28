# Architecture — Spec 263

## Flow diagram

```
Device page: switch on
  → PUT /devices/:id { measuresOnly: true }
      ├─ no command bound ──────────────→ saved
      └─ commands bound → 409 { equipments } → dialog → confirmed
           → PUT { measuresOnly: true, removeOrderBindings: true }
               → one transaction: bindings removed + choice saved
                   → "equipment.updated" for each equipment
```

## Data model

`migrations/061_device_measures_only.sql`:

```sql
ALTER TABLE devices ADD COLUMN measures_only INTEGER NOT NULL DEFAULT 0;
```

`Device.measuresOnly?: boolean`, present only when true, like `annexId`. The discovery statements do not name the column, so they cannot reset it. A backup copies the columns it finds; a missing one takes the default.

## API

`PUT /api/v1/devices/:id` (administrator, as today) accepts two more fields, both strict booleans:

| Field                 | Meaning                                                       |
| --------------------- | ------------------------------------------------------------- |
| `measuresOnly`        | The choice                                                    |
| `removeOrderBindings` | Confirms the removal of the commands bound; ignored otherwise |

409 when commands are bound and the removal is not confirmed: `{ error, equipments: [{ id, name }] }`. Nothing of the request is written then, the name included.

`GET /devices/suggest` counts no command for such a device.

## Components

- `bindingCandidatesOf(type, device)` in `src/shared/binding-candidates.ts`, shared by the server and the UI. For a normal device it is `computeBindingCandidates`. In measures only it returns the candidates computed without commands, plus those computed with them that claim none: the filtration state of a pool heat pump is recognised by its relay, but binds only the reading.
- `usableOrders(device)`, beside it, is the list of commands that may be bound: none in measures only.
- `COMMAND_TYPES` in `device-types.ts`: the relay heater, the water valve and the thermostat are recognised by a reading, yet pointless without a command, so they are not offered in measures only.
- `MeasuresOnlySetting` in `ui/src/components/devices/`: the switch and its dialog.
- `EquipmentManager.setDeviceMeasuresOnly(deviceId, on, removeOrderBindings)` owns the check, the removal and the events, since the bindings are its own. The column is written through the `DeviceManager`.
- `EquipmentManager.addOrderBinding` refuses a command of such a device: the one gate that covers every caller. `createWithAutoBindings` skips the commands before it, so that no refusal is logged.
- `computeBindingPlan` drops the commands in `pushOrder`, after the device is recognised: `computeMissingBindings`, the placement of a new device and the creation follow without a rule of their own.

## Files changed

| Domain     | File                                                  | Change                                     |
| ---------- | ----------------------------------------------------- | ------------------------------------------ |
| DB         | `migrations/061_device_measures_only.sql`             | Column                                     |
| Types      | `src/shared/types.ts`, `ui/src/types.ts`              | `measuresOnly`                             |
| Shared     | `src/shared/binding-candidates.ts`                    | `bindingCandidatesOf`                      |
| Devices    | `src/devices/device-manager.ts`                       | Reads and writes the column                |
| Equipments | `src/equipments/equipment-manager.ts`                 | Gate, auto-binding, the choice             |
| API        | `src/api/routes/devices.ts`, `src/api/server.ts`      | Fields, 409, `suggest`                     |
| UI         | `ui/src/components/equipments/bindingUtils.ts`        | The plan drops the commands                |
| UI         | `ui/src/components/equipments/DeviceSelector.tsx`     | Compatible devices; still asks the channel |
| UI         | `ui/src/components/equipments/device-types.ts`        | Compatible and suggested types             |
| UI         | `ui/src/components/equipments/AddBindingModal.tsx`    | Device left out of the command list        |
| UI         | `ui/src/pages/DeviceDetailPage.tsx`                   | Switch, note and dialog                    |
| UI         | `ui/src/store/useDevices.ts`, API client, EN/FR texts | Saves the choice, reads the 409            |
