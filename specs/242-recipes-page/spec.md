# Spec 242: Recipes page

## Context

Recipes are installed from the Plugins page, behind a tab, next to integrations they have nothing to do with. They are then used one room at a time, from each zone page. Nothing shows where a recipe runs across the house, which ones are paused, or which ones were installed and never used. The user guide already sends the reader to "Administration > Recipes", a page that does not exist.

The maintainer validated the direction on a to-scale mockup on 2026-12-23 (canvas "B, parcours complet", journey 4, desktop and mobile). The rest of that proposal, one "Connexions" page for integrations, plugins and services, is parked and is not part of this spec.

## Goals

1. One page lists the installed recipes and the rooms where each one runs.
2. A recipe can be put to work from its own page, in a room chosen among those that can take it.
3. A recipe is found, installed, updated and uninstalled from the same place, without going through Plugins.

## Non-goals

- The "Connexions" page, and any change to Integrations or Services.
- The settings form of an instance (spec 198) and the "+" of the zone page: both stay.
- Showing the recipes of a Solite box (spec 230): they are not Sowel's.
- Telling that a room lacks something a recipe only checks by itself, such as a motion sensor: recipes do not declare it. The server's refusal is shown in the form.
- A "resume everywhere" action: nothing tells an instance paused on purpose from the others.

## Functional requirements

### FR1: Menu entry and route

`/recipes` and `/recipes/:recipeId`, admin only. A "Recipes" entry in the Administration menu, desktop sidebar and phone drawer, in the "Property" group after Calendar. The top bar names the page.

### FR2: Installed recipes

- Tabs "Installed" and "Catalogue" with their counts, and the search of spec 137 (name, description, keywords). The tab is kept in the URL (`?tab=catalogue`), so Back returns to it.
- One card per category of spec 137, two columns from `lg`, one below.
- A row: icon, name, rooms, state, chevron. The whole row opens the recipe page.
- Rooms: the first three in the order of the zone tree, then "3 others". Homonyms carry the shortest label that tells them apart (spec 139). A room with several instances is named once.
- State, first match: package disabled, "Disabled"; at least one enabled instance, "6 active" (instances, not rooms) and the rooms are those of the enabled instances; only disabled instances, "Paused" and the rooms are all of them; no instance, "Not used" and "No room yet".
- A newer version shows its number on the row. The bulk update banner of the Plugins page appears above the list, for recipes only.

### FR3: Catalogue

- The recipes that are not installed: icon, name, category, trust level, description, one button "Install and choose a room". An incompatible one shows the reason instead.
- Community and personal confirmations are unchanged (specs 089, 136).
- Once installed, the recipe page opens with the activation panel.
- When installed recipes have no instance, a line names them and leads back to the Installed tab.
- Personal sources are managed at the bottom, as on the Plugins page.

### FR4: Recipe page

- Back link, icon, name, description, and "Activate in a room" as the main action.
- "Active in 6 rooms": one line per instance, with the room (a link to its page), what the instance acts on and its status line (same text as the zone page, `instanceContextLine`), and its switch. The title counts the rooms with an enabled instance.
- "About": version, provenance, author, category. When a newer version exists, "Update to 1.3.0".
- "Disable everywhere": disables every enabled instance after a confirmation; settings are kept. Hidden when none is enabled. A failure on one instance does not stop the others and is reported.
- "Uninstall": the confirmation names how many rooms lose the automation and says their settings are kept for a reinstall.
- Package disabled or not started: nothing runs, so the title is "Its rooms", without a count, the switches are locked and "Disable everywhere" is hidden. A disabled one has a notice and "Enable".
- A recipe package can no longer be disabled from the interface, on purpose: "Disable everywhere" on its instances replaces it, and says where the recipe was running. "Enable" stays for a package disabled before this version or through the API.
- Unknown id: "This recipe is not installed", with a link to the catalogue.

### FR5: Activation panel

- Right-hand panel on a computer, full width on a phone.
- "Room" lists only the zones with the equipments the recipe requires, by the rule the zone page's "+" uses today (one shared function). Zones of a Solite box are left out. No zone fits: the panel says so. A single one is selected.
- Then the recipe's own fields, those of the zone page form. Optional fields outside a group are folded under "Advanced settings", closed, which names them; they are shown flat when the recipe asks for nothing else. The zone page form does not change.
- Changing the room resets the fields. A server refusal shows in the panel, which stays open.
- What is typed survives a refresh of the data. Back closes the panel, and once closed or used, no history entry opens it again.
- On success the room's page opens with the new instance marked "Just added" and a link "See this recipe across the house". The mark is shown on arrival only, not after a reload or Back.

### FR6: Plugins page

Recipes leave the Plugins page: no more Integrations / Recipes tabs, and its lists, counts and banner cover integrations only. Its search finding nothing points to the Recipes page. The menu badge splits the same way: Plugins counts integrations, Recipes counts recipes. The top bar's updates panel still lists everything.

A personal source is added from either page. The package appears on the one its type belongs to, guessed from the repository name until it is installed (existing rule, spec 136).

## Acceptance criteria

- [x] AC1: an admin reaches Recipes from the sidebar and the phone drawer; a standard user does not see it and is redirected.
- [x] AC2: each installed recipe shows its rooms and one of the four states of FR2.
- [x] AC3: a recipe installed from the catalogue opens its page with the activation panel.
- [x] AC4: the panel offers a zone if and only if the zone page's "+" offers the recipe there.
- [x] AC5: activating creates the instance and opens the room with the new row marked.
- [x] AC6: a switch on the recipe page changes that instance only; "Disable everywhere" changes all enabled ones and deletes nothing.
- [x] AC7: update and uninstall work from the recipe page, personal fingerprint included, and a refusal is shown.
- [x] AC8: the Plugins page shows integrations only, and each menu badge counts its own packages.
- [x] AC9: no horizontal scroll at 360 px; dark theme and French checked.

## Edge cases

- Instance whose zone was deleted: "Deleted room", no link, still counted and switchable.
- Instance without a `zone` parameter: "No room", no link.
- Instances whose recipe is not installed: not listed here; the zone page shows them as today.
- Package installed but failed to load: listed, name from its manifest; activation is off with a sentence saying it did not start.
- Recipe updated or uninstalled from another screen: the page reloads its data on focus of the tab and after each action.

## Dependency

On `main` today, uninstalling a recipe package leaves its running instances in memory until the next restart. PR #1470 stops them, keeps their settings and starts them again on reinstall, which is what the uninstall confirmation of FR4 says. The same goes for a disabled package: "Enable" and "it runs in no room" are only true once #1470 is in. It must merge before this one.

## Docs delta

| Page                                              | Change                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `docs/user/recipes.md` (no French copy exists)    | The Recipes page, activation from the recipe or from the room, the catalogue path     |
| `docs/user/plugins.md` + `.fr.md`                 | Integrations only; recipe categories move to the recipes page; where a source appears |
| `docs/technical/recipe-development.md` + `.fr.md` | A personal recipe source is added on the Recipes page                                 |
| `docs/technical/plugin-development.md` + `.fr.md` | Same, for `sowel-recipe-*` repositories                                               |
| `docs/specs-index.md` + `.fr.md`                  | Row 242                                                                               |

Screenshots: Recipes list and recipe page, English.
