# Spec 236 — Architecture

## Data model

- Migration `050_device_orders_step.sql`: `ALTER TABLE device_orders ADD COLUMN step_value REAL;`
- `src/shared/types.ts`: `step?: number` on `DeviceOrder` and `OrderBindingWithDetails`.
- `ui/src/types.ts`: same two interfaces.

## Flow

```
plugin upsertFromDiscovery({ orders: [{ ..., step: 0.1 }] })
  → DeviceManager: positiveStep(o.step) → device_orders.step_value
  → rowToDeviceOrder → DeviceOrder.step                  (devices API)
  → EquipmentManager order-binding selects → .step         (equipment API)
  → UI resolveSetpoint → SetpointStepper step
```

No new event, endpoint or WebSocket message: `step` rides on the existing payloads.

## File changes

| File                                          | Change                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| `migrations/050_device_orders_step.sql`       | new column                                                                |
| `src/shared/types.ts`                         | `step?` on two interfaces                                                 |
| `src/devices/device-manager.ts`               | discovery type, insert/update, row type, row mapping, `positiveStep`      |
| `src/equipments/equipment-manager.ts`         | `step_value` in the two detailed order-binding selects, row type, mapping |
| `src/annexes/annex-mirror.ts`                 | parse `step` from the box, `step_value` in both fingerprints              |
| `ui/src/types.ts`                             | `step?` on two interfaces                                                 |
| `ui/src/components/equipments/setpoint.ts`    | `step: order?.step > 0 ? order.step : SETPOINT_STEP`                      |
| `sowel-plugin-supla-mqtt/src/supla-engine.ts` | `step: 0.1` on the setpoint order (separate repo, 0.1.1)                  |
