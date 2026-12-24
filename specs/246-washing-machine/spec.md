# Spec 246: Washing machine

Issue: #1503 (Luca's Miele plugin). Follow-up in plugins and recipes: #1507.

## Context

The `appliance` type (spec 044) was made for one Samsung washer. A second maker shows its limits:

- It covers a washing machine, an oven and a fridge, which share almost nothing. Sowel cannot say which data to expect.
- Only the run state has a category. The phase, the progress and the remaining time are `generic`, so every surface finds them by name.
- The state is not bound automatically, the phase labels are in French whatever the language, and the tile ignores the chosen icon and opens nothing.

## Decision

A notion every maker shares has its own category. What is specific to one maker stays `generic`: it is shown, and nothing in Sowel relies on it.

## Functional Requirements

### FR1: The type

New equipment type `washing_machine`. `appliance` stays for everything else and for the equipments that exist: nothing is converted. `dryer` and `dishwasher` will come when a plugin brings one; the `cycle_*` categories are named for them too.

### FR2: The contract

In `src/shared/cycle-machine-contract.ts`, and nowhere else.

| Category               | Alias            | Type      | Unit | Meaning                                                                                                               |
| ---------------------- | ---------------- | --------- | ---- | --------------------------------------------------------------------------------------------------------------------- |
| `appliance_state`      | `state`          | enum/text |      | `off`, `ready`, `running`, `paused`, `finished`, `interrupted`, `failure`                                             |
| `cycle_phase`          | `phase`          | enum/text |      | `none`, `pre_wash`, `soak`, `wash`, `rinse`, `rinse_hold`, `drain`, `spin`, `anti_crease`, `steam`, `drying`, `other` |
| `cycle_progress`       | `progress`       | number    | %    | How far the cycle is                                                                                                  |
| `cycle_remaining_time` | `remaining_time` | number    | min  | Time left                                                                                                             |
| `cycle_energy`         | `cycle_energy`   | number    | kWh  | Used since the start of the cycle. Never `energy`, whose values are added up                                          |
| `cycle_water`          | `cycle_water`    | number    | L    | Used since the start of the cycle                                                                                     |
| `appliance_door`       | `door`           | enum/text |      | `open`, `closed`. Not `contact_door`, which a zone counts as an open door                                             |
| `power`, `energy`      | same             | number    |      | As everywhere, from the machine or from a metering plug                                                               |

The program, the spin speed and the detergent levels are `generic`.

### FR3: Binding

- Both types bind these points under their contract alias, whatever the plugin calls its keys, from the UI and from `POST /equipments`.
- For a `washing_machine`, the device list offers the devices that report a run state or a cycle, and those that measure power: a machine behind a metering plug gets its state from a recipe (spec 214).
- No order is ever bound: nobody should cut a machine from its tile or from a mode.
- Nor is a plug's relay reading: its alias would be `state`, and the recipe could not publish the machine's own.
- `power` is watts. A device that files its on/off under `power` (SmartThings) gets it bound as `on`, category `generic`, so that a plug's watts keep the alias `power`.
- A name already taken is numbered (`state_2`), never dropped.

### FR4: Older data

The surfaces read by category first, then by the names used until now (`job_phase`, `progress`, `remaining_time`, `remaining_time_str`). A SmartThings washer works before and after its plugin is updated, as an `appliance` or as a `washing_machine`.

### FR5: Panel

The equipment page and the panel a tile opens show the same content: state, phase, progress and remaining time during a cycle, door, power, energy and water of the cycle, then every `generic` reading under "Other data". The other data and what the last cycle used stay visible when the machine is off: that is when one refills it. `energy` is hidden when the cycle's own total is known.

### FR6: Tile

- A tap or a click on the tile opens the panel, on a phone and on a computer, for both types. Not in edit mode.
- The tile shows the icon chosen for it. The picker gains a washing machine.
- The states and phases read in English and in French. An unknown value is shown as sent.

## Non-Goals

- Orders (start, pause).
- The other meanings of `appliance_state`: a pool heat pump, a charger, a thermostat (#1506).
- The changes in the SmartThings plugin and the recipes (#1507), made in their repositories.
- Recording the cycle data in the history by default.

## Edge Cases

- **Machine and recipe both publish a state**: the reading aliased `state` wins.
- **Changing the type of a machine followed by the `appliance-cycle` recipe**: the recipe must be updated first, or it refuses the equipment. The user guide says so.
- **`remaining_time` of 0 during a cycle**: not shown.
- **A plug without a recipe**: the machine reads "On" from 1 W, and "Off" below.

## Acceptance Criteria

- [x] A device publishing the categories of FR2 under any key binds under the contract aliases, from the UI and the API.
- [x] A machine created from a metering plug has no order, and its `state` stays free for a recipe.
- [x] A zone does not count an open machine door.
- [x] A SmartThings washer bound today keeps its state, phase, progress and remaining time.
- [x] A detergent level published as `generic` shows on the panel, the machine being off.
- [x] The tile opens the panel on a phone and on a computer, and shows the chosen icon.
- [x] States and phases read in both languages.

## Docs Delta

EN and FR: `user/equipments`, `user/dashboard`, `technical/plugin-development`, `specs-index`. EN only (no French page): `technical/data-model/devices`, `technical/data-model/equipments`. No screenshot to retake.
