# Plan: spec 268

## Tasks

- [x] 1. The table, both records exhaustive
- [x] 2. The check
- [x] 3. Record what the published plugins declare, and settle the levels on it
- [x] 4. One call at discovery, in place of the type check of spec 150
- [x] 5. The reference in the docs, written from the table; the three rules and the units in the plugin guide, EN and FR
- [ ] 6. Fix the plugins named in the spec (their own repositories)
- [ ] 7. Offer the check to the plugins' CI and to the registry check

## Test plan

| Module                | Scenario                                                            | Expected                                          |
| --------------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| `category-table`      | Each entry of the former type map                                   | The same type                                     |
| `category-table`      | Members of the types, in the core and in the interface's copy       | The keys of the table                             |
| `category-table`      | Booleans, numbers, orders whose reading has a closed list           | A direction, a unit, the same list                |
| `category-table`      | Tables of `devices.md`                                              | Those written from the table                      |
| `category-check`      | Healthy device; each kind of finding, with its level                | None; the one expected                            |
| `category-check`      | Names from before 1.109.0; a frozen declaration                     | None; left as it is                               |
| `category-check`      | Recorded declarations of the published plugins                      | The findings named in the spec, no other          |
| `device-manager`      | Two discoveries of a device with an unknown category and a kW power | Three warnings in all, everything stored as given |
| `device-manager`      | Plugin with the former names; declaration on which the check throws | No warning; device stored                         |
| `category-units` (UI) | Units and bars of the charts                                        | Those of the table                                |
| `category-units` (UI) | Imports of the interface                                            | The table is not among them                       |

## Updating

- Table changed: `UPDATE_DOCS=1 npx vitest run src/shared/category-table.test.ts` writes the reference again.
- Plugin fixed: change its entry in `src/shared/__fixtures__/plugin-declarations.json` and remove its line from the test.
