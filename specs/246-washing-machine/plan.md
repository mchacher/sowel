# Spec 246: Plan

## Tasks

- [x] Contract module, type, categories
- [x] Binding, API and UI
- [x] Panel, tile, icon, compact card
- [x] Labels EN/FR
- [x] Tests, docs EN/FR
- [x] SmartThings plugin, `appliance-cycle` and `state-watch` recipes (#1507): pull requests opened in their repositories

## Test Plan

### Modules to test

`cycle-machine-contract`, `equipment-manager`, `zone-aggregator`, `bindingUtils`, `appliance` (UI), `AppliancePanel`, the tile and its tap.

### Scenarios

| Module            | Scenario                                                        | Expected                                            |
| ----------------- | --------------------------------------------------------------- | --------------------------------------------------- |
| equipment-manager | create a `washing_machine` from a device with maker keys        | contract aliases, generic points under their key    |
| equipment-manager | a generic key equal to a contract alias (`state`)               | the contract point keeps the alias                  |
| equipment-manager | create a machine from a plug with a relay and its order         | power and energy only, no order, `state` free       |
| equipment-manager | a boolean `power` and a plug's watts                            | `on` and `power`                                    |
| zone-aggregator   | `appliance_door` open                                           | no open door in the zone                            |
| bindingUtils      | plan for a Miele-like device, for a SmartThings one, for a plug | aliases; as today; power and energy, no order       |
| lib/appliance     | each reading by category, by former name, both present          | category first; two states: the alias `state` wins  |
| lib/appliance     | remaining time in minutes, as text only, 0                      | duration; text; nothing                             |
| AppliancePanel    | running, off with a detergent level, unknown state, both energy | rows shown; other data shown; raw value; cycle only |
| tile and tap      | phone and computer, edit mode, chosen icon                      | opens the panel; does nothing; the icon is drawn    |
| locales           | every state and phase of the contract                           | a label in both languages                           |
