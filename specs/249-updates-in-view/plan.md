# Plan: spec 249

- [x] Server: automatic checks, shared check, versions kept on failure
- [x] Store, line, banner, rows
- [x] Connections, Recipes, the two catalogues
- [x] Counts of the menu
- [x] Tests, docs, design system, specs index

## Test Plan

| Module            | Scenario                                            | Expected                                           |
| ----------------- | --------------------------------------------------- | -------------------------------------------------- |
| `package-manager` | Automatic check twice in ten minutes, then later    | One call, then another; always one on demand       |
| `package-manager` | Three at once                                       | One call                                           |
| `package-manager` | GitHub stops answering                              | Known versions kept, time of the last answer kept  |
| `package-manager` | First check without an answer                       | Not counted, tried again                           |
| `plugins` route   | With and without `auto`, wrong value, standard user | Passed on; 400; 403                                |
| `ConnectionsPage` | A version found by opening                          | Banner with name and version                       |
| `ConnectionsPage` | Check still under way                               | List shown                                         |
| `ConnectionsPage` | On demand; back a moment later                      | Asked again; not asked                             |
| `ConnectionsPage` | GitHub, then Sowel, do not answer                   | Said, « Retry », known update still shown          |
| `ConnectionsPage` | One update, two, one from a personal source         | Button in the banner; on the rows; on the row only |
| `RecipesPage`     | A version found by opening                          | Banner with name and version                       |
| `UpdateAllBanner` | One update                                          | Shown, « Update »                                  |
| `useUpdateWatch`  | Ten minutes, admin and standard                     | Counts read again; nothing read                    |
| By eye            | Desktop, phone, dark                                | As the mockup                                      |
| `UpdateAllBanner` | Docker cannot be used                               | No question, no button                             |
| `UpdateAllBanner` | Update done, page not read again yet                | Still busy                                         |
| `RecipesPage`     | Left open while the menu count changes              | Same updates as the menu                           |
| `services` route  | Catalogue asked again                               | 200, read once                                     |
| `package-manager` | Expired list, five readers                          | One background read                                |
