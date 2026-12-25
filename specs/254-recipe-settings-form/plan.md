# Plan: spec 254

- [x] Rules as plain functions
- [x] Form, field, page of a list
- [x] Both hosts, and the recipe's page
- [x] `unit` and `advanced`
- [x] Tests, docs, design system, specs index
- [ ] sunbath-shutters: units and advanced settings, released after this version of Sowel

## Test Plan

| Module                | Scenario                                                   | Expected                                             |
| --------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| `recipe-slot-helpers` | With and without `advanced`, nothing else to show          | Recipe decides; loose optional slots; nothing folded |
| `recipe-slot-helpers` | Group with defaults, without, required                     | Shown; behind « + »; shown                           |
| `recipe-slot-helpers` | Limits, payload                                            | Message key; arrays and booleans                     |
| `RecipeSlotField`     | Duration and box in a group and outside, in both hosts     | Same control                                         |
| `RecipeSlotField`     | Name, unit, help                                           | Tied to the field                                    |
| `RecipeSlotField`     | Value away from its default                                | « Restore », with its unit                           |
| `RecipeSlotPicker`    | Homonyms, check all, deleted equipment, Escape             | Rooms in full; all sent; removable; one step back    |
| `useRecipeForm`       | One meter in the house                                     | Picked                                               |
| `useRecipeForm`       | Missing list, number out of its limits in a folded section | Message on the line, focus, section open             |
| `useRecipeForm`       | Extra group opened, filled, removed                        | Defaults sent                                        |
| `RecipeSettings`      | Nothing touched, box put back, new required slot           | « No change », saving possible                       |
| `RecipePage`          | Settings of an instance                                    | Window opens, focus comes back                       |
| By eye                | Three real recipes, 390 and 1280 px, light and dark        | As the mockup                                        |
