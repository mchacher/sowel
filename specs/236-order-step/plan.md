# Spec 236 — Plan

## Tasks

- [x] Migration 050 and types (backend, UI)
- [x] DeviceManager stores and returns `step`
- [x] EquipmentManager order bindings carry `step`
- [x] Annex mirror carries `step`
- [x] `resolveSetpoint` uses the order's step
- [x] Tests
- [x] Docs EN/FR
- [x] Plugin 0.1.1 (`step: 0.1`), release, registry bump PR

## Test Plan

### Modules to test

- `src/devices/device-manager.ts`
- `src/equipments/equipment-manager.ts`
- `src/annexes/annex-mirror.ts`
- `ui/src/components/equipments/setpoint.ts`

### Scenarios

| Module            | Scenario                                  | Expected                                   |
| ----------------- | ----------------------------------------- | ------------------------------------------ |
| device-manager    | Order discovered with `step: 0.1`         | `getDeviceOrders` returns `step: 0.1`      |
| device-manager    | Order discovered with `step: 0` / no step | no `step`                                  |
| device-manager    | Re-discovery drops `step`                 | `step` gone                                |
| equipment-manager | Bound order with `step: 0.1`              | order binding with details has `step: 0.1` |
| setpoint          | Setpoint order with `step: 0.1`           | `step: 0.1`                                |
| setpoint          | Setpoint order without step               | `step: 0.5` (existing test)                |
| setpoint          | Setpoint order with `step: 0`             | `step: 0.5`                                |
