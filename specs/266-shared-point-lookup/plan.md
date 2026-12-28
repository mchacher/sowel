# Plan: spec 266

Starts once spec 263 (#1633) and the equipment safety net are on `main`. One commit per task, all tests green after each, riskiest last. The interface's weight is measured from task 2 on.

## Tasks

- [x] 0. The net: a bulb and a relay beside a metering plug, in both orders
- [x] 1. `ORDER BY` on the 8 queries, with the proof as a test. No answer changes
- [x] 2. `binding-lookup.ts`; the two resolvers re-export it; the readings written by hand call the named one. No answer changes, the net does not move
- [x] 3. Live power: the 6 places of the interface, and the catch-up of `power-submeter-integrator` (B2)
- [x] 4. Lights, water heaters and valves without a category (B4)
- [x] 5. Cover position without a category (B5)
- [x] 6. `light-modules.ts` with its tests, called by nobody yet
- [x] 7. The lights in the interface: control, tile, sheet, phone tap, row, zone tiles (B1, B3)
- [x] 8. The core: recipe helpers, `toggle` of the intents, `allLightsBrightness` (B1)
- [x] 9. The lint rule, in both configurations
- [x] 10. Docs, EN and FR: `docs/user/equipments.md`, `docs/user/getting-started.md`, `docs/technical/recipe-development.md`, `docs/technical/data-model/recipes.md`, `docs/technical/api-reference.md`.
- [x] 11. After the final review: the state of an equipment behind a device in measures only, `ownOnOffFirst` in `own-on-off.ts` (B6), and the gate whose contact is gone (B7)

For the release notes: "A light bound to several modules is now one light everywhere: it shows on when one of them is, and its button, its slider and the recipes drive them all (#1626). A light bound with a metering plug keeps its behaviour. The Minuterie recipe must be updated to turn such a light off whole."

Each of tasks 3 to 8 moves its own lines from `known-defects.ts` to `surfaces.ts` and `core.ts`, in the same commit. A task that moves another line of the net stops there. Tasks 7 and 8 can be left out without undoing the others; they go together, or a light would be shown one way and driven another.

## Test plan

Each test of a behaviour change is first run on the old code, where it must fail.

| Module                       | Scenario                                                                                                                                                     | Expected                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `equipment-manager` (SQL)    | The 8 queries, with and without their clause, on both schemas, random aliases, rows deleted                                                                  | Same rows, same order, same plan, no `TEMP B-TREE`                          |
| `binding-lookup`             | A copy of the former resolver, kept in the test, on every case of the net and on random lists                                                                | Same answer                                                                 |
| `binding-lookup`             | Several matches in one step; none in the first; none at all                                                                                                  | All of the step, in list order; the next step; an empty list                |
| `light-modules`              | One module; another type of equipment                                                                                                                        | Nothing                                                                     |
| `light-modules`              | Two modules, `on` / `off` words of their own; the same alias on two device orders                                                                            | Each its own word; one send                                                 |
| `light-modules`              | 0, 1, 64 and 254 of 254 to 0 to 100; a value out of range; an order without a range; a minimum of 1                                                          | 0, 1, 25 and 100; clamped; 0 to 254; never the minimum for a value above it |
| `light-modules`              | On: the second only; the only one on is offline; all offline; a metering plug that is on, first or second; metering modules only; two channels of one device | On; off; the last state; not counted; each read under its own key           |
| `sendAll` (UI)               | One send; two; the first refused; the second refused                                                                                                         | One plain call; both sent; the other still sent, and the error shown        |
| `light-helpers`              | On, off and brightness on two modules; the errors returned; an equipment without an order                                                                    | Every module; the same errors as today                                      |
| `intent-handlers`            | `toggle` with a dead module frozen on `ON`                                                                                                                   | `ON` to every module                                                        |
| `equipment-manager` (zones)  | The three light orders on two modules                                                                                                                        | Each alias once; brightness on each scale                                   |
| `order-confirmation-tracker` | Two modules, one silent; its return; a second press meanwhile                                                                                                | One alarm, for it alone; one replay; the first order dropped for both       |
| `power-submeter-integrator`  | `demand_30min` and `power`, no energy, no event                                                                                                              | The catch-up adds up `power`                                                |
| Safety net, core and UI      | All the equipments                                                                                                                                           | Only the lines named in the spec move                                       |
| `equipment-manager`          | A device in measures only, first, on six types; without another on/off; a command taken off by hand; a player and a machine on their plug                    | The other device first; else today's order                                  |
| `order-confirmation-tracker` | A bulb and a plug in measures only, both named `state`                                                                                                       | Confirmed by the bulb alone                                                 |
| Lint                         | A new `.find` on `toggle_power` in a component; the same in `src/shared`                                                                                     | Error; accepted                                                             |
| Bundle                       | `check-bundle-budget.mjs`                                                                                                                                    | Within the budget, which does not change                                    |

By hand, on a local Sowel with two simulated modules: page, row, tile, phone and sheet, one module unplugged. Then `npm run validate`.
