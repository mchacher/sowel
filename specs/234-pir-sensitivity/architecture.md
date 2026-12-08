# Spec 234 — Architecture

## Core

### Types

`src/shared/types.ts` and `ui/src/types.ts`:

```ts
export type DataCategory = ... | "motion_sensitivity";
export type OrderCategory = ... | "set_motion_sensitivity";
```

No migration: categories are free strings in `device_data.category` / `device_orders.category`, and the device manager already rewrites a point's category when a plugin republishes it (`device-manager.ts`, `UPDATE device_orders SET type = ?, category = ? ...`).

### Binding

`ui/src/components/equipments/bindingUtils.ts`:

- `RELEVANT_DATA.sensor` gains `motion_sensitivity`.
- `RELEVANT_ORDER_CATEGORIES.sensor = ["set_motion_sensitivity"]`.
- Alias: the device key (`sensitivity`), as for other points.
- History: not in `CATEGORY_DEFAULTS_ON`, so off.

`computeMissingBindings` already offers a relevant point that is not bound, so existing equipments see « 2 nouvelles liaisons » after the plugin update.

Zones: `zone-aggregator.ts` aggregates by known categories only; `motion_sensitivity` is not one. Checked by a test.

### UI

New `ui/src/components/equipments/MotionSensitivityPanel.tsx`, a `ConfigRow` (icon `ScanEye` or `Gauge`), mounted in `EquipmentDetailPage` Configuration card when `findOrderByCategory(equipment.orderBindings, ["set_motion_sensitivity"])` is found.

- Reported value: `findDataByCategory(equipment.dataBindings, ["motion_sensitivity"])?.value`.
- Options: the order binding's `enumValues`, labelled through `equipments.motionSensitivity.value.<v>` with the raw value as fallback.
- Send: the existing equipment order call (`executeOrder(equipmentId, alias, value)` in `ui/src/api`).
- Pure helper `sensitivityRowState(requested, reported)` in `ui/src/lib/motion-sensitivity.ts` returns `{ selected, waiting, summaryKey }`; tested.

i18n keys (EN/FR): `title`, `summary.unknown`, `summary.waiting`, `hint`, `waiting`, `value.low|medium|high`.

## z2m plugin (`sowel-plugin-zigbee2mqtt`)

### New module `src/sleepy-orders.ts`

```ts
export const RESEND_GAP_MS = 30_000;
export const MAX_SENDS = 10;
export const MAX_AGE_MS = 7 * 24 * 3_600_000;

export class SleepyOrders {
  constructor(
    publish: (name: string, payload: Record<string, unknown>) => boolean,
    logger,
    now = Date.now,
  );
  learn(devices: { friendly_name: string; power_source?: string }[]): void; // battery set, prune
  isSleepy(name: string): boolean;
  /** After the immediate publish of a scalar order on a sleepy device. */
  keep(name: string, key: string, value: unknown): void;
  /** A state message from the device: confirm or resend. */
  onState(name: string, payload: Record<string, unknown>): void;
}
```

Pending entry: `{ value, firstAt, lastSentAt, sends }`, keyed `name` → `key`. Value comparison is strict equality on the JSON value (enum strings, numbers, booleans).

### Wiring

- `Zigbee2MqttParser` owns one `SleepyOrders` per network, next to its `BatteryRefresher`: `learn` on `bridge/devices`, `onState` on each device state message (before `onWake` of the battery refresher; independent).
- The parser exposes `sendOrder(deviceName, payload, scalar?: { key, value })`: publishes, and keeps when scalar and sleepy.
- `index.ts` keeps `baseTopic → parser`; `executeOrder` resolves the network as today and calls the parser's `sendOrder` instead of publishing directly. Pilot-wire mapping (`pilotPayloadToZ2m`) stays before the call, so the kept value is the z2m value Zigbee2MQTT echoes back.

### Categories

`z2m-parser.ts`, where exposes are mapped: when the device's exposes include `occupancy` and the expose property is `sensitivity` of type `enum`, data category `motion_sensitivity`, order category `set_motion_sensitivity`.

### Manifest

`sowelVersion` unchanged (`>=1.59.0`): the core does not validate categories, an older one stores them unbound. Version 2.11.0.

## Event flow (delivery)

```
Admin picks « Basse »
  → POST /equipments/:id/orders/sensitivity
    → z2m executeOrder → parser.sendOrder → publish zigbee2mqtt/Tuya_PIR_07/set {"sensitivity":"low"}  (lost, sensor asleep)
                                          → SleepyOrders.keep(Tuya_PIR_07, sensitivity, low)
... someone walks by ...
zigbee2mqtt/Tuya_PIR_07 {"occupancy":true,"sensitivity":"medium",...}
  → SleepyOrders.onState → medium ≠ low, last send > 30 s → publish again (sensor awake, delivered)
zigbee2mqtt/Tuya_PIR_07 {"sensitivity":"low",...}   (Z2M echoes the set)
  → SleepyOrders.onState → delivered, dropped
  → device.data.updated sensitivity=low → equipment data → UI row clears « En attente »
```
