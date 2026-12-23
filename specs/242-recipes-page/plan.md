# Implementation plan: Spec 242

One pull request, one commit per step.

- [ ] 1. `recipe-fit.ts` and `recipe-house.ts` with their tests; `RecipePickerPopover` uses the first
- [ ] 2. Package pieces taken out of `PluginsPage`, whose tests pass unchanged
- [ ] 3. `RecipesPage`: installed tab, catalogue tab
- [ ] 4. `RecipePage`: instances, about, update, disable everywhere, uninstall
- [ ] 5. `ActivateRecipePanel`, `AddRecipeForm` panel variant, "Just added" on the zone page
- [ ] 6. Routes, menu entry, split badges; recipes leave `PluginsPage`
- [ ] 7. EN and FR texts, docs delta, specs index, screenshots

## Test plan

| Module                      | Scenario                                           | Expected                                                     |
| --------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| recipe-fit                  | required equipment in the zone, elsewhere, nowhere | fits, does not, does not                                     |
| recipe-fit                  | `crossZone`, `includeDescendants`, type list       | any zone, parent zone fits, any listed type                  |
| recipe-fit                  | single light slot, light already used in the zone  | does not fit; a list slot still fits                         |
| recipe-fit                  | recipe without a required equipment                | every zone fits                                              |
| recipe-fit `zonesForRecipe` | tree with a Solite zone                            | tree order, Solite zone left out                             |
| recipe-house                | enabled and disabled instances mixed               | active, count of enabled, rooms of the enabled ones          |
| recipe-house                | all disabled; none; package disabled               | paused with all rooms; unused; disabled                      |
| recipe-house                | two instances in one room, deleted zone, no zone   | room once; flagged; flagged                                  |
| recipe-house `shortRooms`   | 0, 3, 4, 6 rooms                                   | none; 3 names; 3 and 1 other; 3 and 3 others                 |
| usePluginUpdates            | two integrations and one recipe outdated           | 2, 1, total 3                                                |
| RecipesPage                 | installed recipes in each state                    | the right state on each row, link to `/recipes/:id`          |
| RecipesPage                 | search, no result                                  | filtered, message                                            |
| RecipesPage                 | install official; community; refused               | opens the page with `activate`; asks first; shows the reason |
| RecipePage                  | switch one instance                                | only that id is sent                                         |
| RecipePage                  | disable everywhere, one of three fails             | three calls, failure reported, no delete call                |
| RecipePage                  | uninstall: cancel, confirm                         | no call; call then back to the list                          |
| RecipePage                  | personal update                                    | fingerprint asked, second call with the hash                 |
| RecipePage                  | unknown id; package disabled; not loaded           | message and link; Enable; activation off                     |
| ActivateRecipePanel         | several rooms, one, none                           | choice; preselected; message                                 |
| ActivateRecipePanel         | create; server refusal                             | goes to the room with the instance id; error, stays open     |
| AddRecipeForm               | panel variant; default variant                     | optional fields folded and named; unchanged                  |
| ZoneRecipesSection          | arrival with an added instance id                  | that row alone is marked, with the link                      |
| PluginsPage                 | recipe packages in the data                        | not listed, not counted                                      |
| admin-nav-items             | order and gating                                   | `/recipes` after `/calendar`, admin only                     |

The core scenario to see failing on broken code: AC4, one shared rule for the "+" and the panel.

## Validation

- `npm run validate` and the four docs and specs scripts
- Playwright at 1440, 390 and 360 px, light and dark, EN and FR, on mocked API data
