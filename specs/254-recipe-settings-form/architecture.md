# Architecture: spec 254

No table, no event, no route. Two optional fields on `RecipeSlotDef`, which the core passes through as it does the others: `unit?: string` and `advanced?: boolean`.

## UI (`ui/src/components/recipes/`)

| File                     | Role                                                                             |
| ------------------------ | -------------------------------------------------------------------------------- |
| `useRecipeForm.ts`       | State of the form: values, sections, what changed, what is wrong, params to send |
| `RecipeForm.tsx`         | Sections, « + » of the extra groups, advanced settings                           |
| `RecipeSlotField.tsx`    | One setting on its line, every slot type                                         |
| `RecipeSlotPicker.tsx`   | The page of a list                                                               |
| `recipe-slot-helpers.ts` | The rules as plain functions: sections, defaults, limits, payload                |
| `AddRecipeForm.tsx`      | Host: activation, in the room or in the panel of the recipe's page               |
| `RecipeSettings.tsx`     | Host: settings window, with its section list and footer                          |
| `lib/recipe-fit.ts`      | `slotCandidates`: the equipments a slot accepts, next to the rule of the rooms   |

`pages/RecipePage.tsx` opens `RecipeSettings` without « Duplicate » nor « Delete ».

## Decisions

- **The list takes the place of the form** instead of opening a second window: one window at a time, and it works the same in the three hosts.
- **Native dropdowns** for a single equipment, with one group per room. The phone draws them at a comfortable size.
- **« Remove » restores the defaults** of a group instead of emptying it, which is what an instance holds when nobody ever opened that group.
