# Spec 249: Updates in view

- **Status**: implemented, shipped in v1.103.0
- **Related**: spec 243 (Connections page, amended), spec 242 (Recipes page), spec 238 (services), issues #749 and #353

## Context

On 2026-12-24 the maintainer could not find a plugin version released minutes before. Sowel reads the published versions once an hour, opening Connections does not read them again, and the only « Refresh » button is on the « Add » page. Once known, a single update shows only on its row, in a small blue line: the banner waits for two. The number in the menu is read when the app loads, and never again.

The maintainer chose this design on 2026-12-24, on a clickable mockup.

## Goals

1. Opening Connections or Recipes is enough to see what can be updated.
2. An update is seen at first glance, even a single one.

## Non-goals

- Installing anything without being asked.
- The updates of Sowel itself (`VersionChecker`) and of an attached Solite box.
- The badges of the menu and the top bar: their look does not change.

## Functional rules

- **FR1** Opening Connections, or the installed tab of Recipes, looks for new versions of the integrations, the recipes and the services. So does coming back to the browser tab. The page shows what it knows meanwhile.
- **FR2** These automatic checks ask GitHub at most once in ten minutes for the whole instance. A check that got no answer does not count.
- **FR3** A line under the title says a check is under way, or when the last one was, with « Refresh » to do it now, whenever the last one was. When GitHub does not answer it says so, with « Retry » and the time of the last answer.
- **FR4** The banner shows from the first update on. For a single one it names it with its version, and its button reads « Update ».
- **FR5** The button of a single update is in the banner, not on its row too. When the update has to ask something (a personal source, a service with a new required value), the row keeps its button and the banner has none.
- **FR6** The title of the banner and « Version X available » on a row are red. The state beside it keeps its own colour, green when connected.
- **FR7** The counts of the menu and the top bar follow without reloading the app: read again every ten minutes, and when the browser tab comes back.
- **FR8** A failed check never replaces the versions already known by the older list shipped with Sowel.

The « Refresh » buttons of the two catalogues stay: with nothing installed yet, there is no other.

Found on the way: `GET /services/catalog?refresh=true` was refused with a 400, since query values are not coerced (#452). The catalogue of the services was never read on demand. Both routes now take the word `true`.

## Edge cases

| Case                                      | Behaviour                                                           |
| ----------------------------------------- | ------------------------------------------------------------------- |
| Several screens open the page together    | One check, its answer shared                                        |
| GitHub refuses the API (60 calls an hour) | The raw file is read instead, a few minutes late                    |
| No answer since Sowel started             | « Could not look for updates. » without a time                      |
| The only update starts                    | The banner and the row both say so, without a button to press again |
| The only update fails                     | The row says so, the banner offers it again                         |
| Update on an integration in fault         | The row keeps the button that repairs it                            |

## Acceptance criteria

- [x] **AC1** A version published while the app is open shows by opening Connections, without another action
- [x] **AC2** Reopening the page within ten minutes makes no call to GitHub; « Refresh » does
- [x] **AC3** A single update shows in the banner, in red, and updates from there
- [x] **AC4** With GitHub unreachable, the known updates stay and the page says since when
- [x] **AC5** The menu count changes without reloading
- [x] **AC6** Same on Recipes, on a phone, and in the dark theme

## Docs delta

- `docs/user/connections.md`, `docs/user/recipes.md` (the French page of the first; the second has none)
- `docs/technical/api-reference.md`, `docs/technical/architecture.md`, and their French pages
- `design-system/tokens.md`: the use of red
- Screenshots: unchanged pages but for one line, retaken with the next set
