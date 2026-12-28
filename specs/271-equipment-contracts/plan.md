# Plan: spec 271

Four pull requests in Sowel, in this order, each one releasable alone. The other repositories follow the release.

## Lot 1: the table, no change of behaviour

- [x] Freeze today's bindings, roles, suggestions and orders for the 34 types and every published device (`plugin-declarations.json`)
- [x] `equipment-contracts.ts` with today's content, exhaustive
- [x] Derive the lists, aliases and recognition from it; delete the originals
- [x] The frozen results are identical

## Lot 2: categories and former names

- [x] `former-names.ts` generalises `legacy-on-off.ts`: in, by type, out, with one step per version
- [x] Types, category table and checker (FR3), startup repair
- [x] #1506 (FR4), recognition (FR5), every reader of the architecture's table
- [x] Guard test: no former name outside the translation file

## Lot 3: complete contracts (new bindings only)

- [x] FR2, with the rule for a relay shared by two equipments
- [x] Update the frozen results, reviewing each difference by hand

## Lot 4: reference

- [x] Generated page of the 34 contracts, with a check that it is up to date
- [x] Docs delta, EN and FR

## Trials before asking for a release

- [x] Real 1.109.0, database filled, update to the branch, comparison before and after (AC3), then back to 1.109.0 (AC11)
- [x] The same on a local copy of a real database, never sent anywhere
- [x] The published packages of the registry, unchanged (AC4), and a published Solite box (AC9)

## After the release

- [x] Plugins and recipes of the architecture's table, one pull request each, merged and not released (Miele: offered to its owner)
- [ ] Release them, then the registry
- [ ] Cleanup of the former names, prepared as a draft (#1680), once its conditions are met
- [ ] Solite: snapshot and former names first, new names in the release after, since a box can go back one version

## Test Plan

### Modules to test

`equipment-contracts`, `former-names`, `binding-plan`, `device-types`, `equipment-manager` (repair, computed states), `recipe-manager` (view), `annex-mirror`, `zone-history`, `zone-aggregator`, `capacity-arbiter`, `pool-water-temp-tracker`, `intent-handlers`.

### Scenarios

| Module              | Scenario                                                   | Expected                                                 |
| ------------------- | ---------------------------------------------------------- | -------------------------------------------------------- |
| equipment-contracts | Each role's categories                                     | Exist in the category table; the order's reading matches |
| equipment-contracts | Role names compared with the released list                 | None removed or renamed                                  |
| binding-plan        | 34 types by every published device, lot 1                  | Same as before                                           |
| binding-plan        | Pool pump, light, ventilation on a metering relay          | Four measures bound                                      |
| binding-plan        | Relay already bound with its measures to another equipment | Measures not bound a second time                         |
| former-names        | Each former name, in                                       | The current name                                         |
| former-names        | Each current name, out, by type and recipe version         | What that version gave                                   |
| former-names        | Repair run twice                                           | The second changes nothing                               |
| equipment-manager   | Database of 1.109.0 after repair                           | Same bindings and roles; categories of FR3 and FR4       |
| equipment-manager   | Mode, button, chart, notification and publisher on a role  | Still work after the update                              |
| equipment-manager   | "Close the shutters" with a pool cover in the zone         | The cover receives nothing                               |
| equipment-manager   | On/off on a water heater with only a solar channel         | The solar relay receives nothing                         |
| device-types        | Published and new heat pump plugin                         | `pool_heat_pump` first                                   |
| device-types        | Thermostat with water and room temperatures                | `thermostat` first                                       |
| recipe-manager      | Published `presence-display` and `state-watch`             | Find `display_wake`, `gate_state` and their labels       |
| annex-mirror        | Published Solite box: gate, pool cover, setpoint           | Equipments, values and orders kept                       |
| zone-history        | Pool setpoint in the zone                                  | Not in the climate sheet                                 |
| zone-aggregator     | Valve with `water_flow`, and with `generic` named `flow`   | Same total                                               |
| capacity-arbiter    | Heat pump mode, washer state, charger on/off               | Same state as before                                     |
| intent-handlers     | Gate with the relay's reading first                        | The computed state decides                               |
| history-query       | Role recorded under two categories                         | One series, sorted                                       |
