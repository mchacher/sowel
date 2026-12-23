# Architecture: Spec 242

UI only. No endpoint, type, event or migration changes.

## Data

| Need                   | Source                                                     |
| ---------------------- | ---------------------------------------------------------- |
| Installed packages     | `GET /plugins`, `manifest.type === "recipe"`               |
| Catalogue              | `GET /plugins/store`, same filter, minus installed         |
| Loaded recipes (slots) | `useRecipes.recipes`                                       |
| Instances, live        | `useRecipes.instances`, refreshed by the WebSocket already |
| Zones, equipments      | `useZones.tree`, `useEquipments.equipments`                |

The install route answers without a manifest for a registry recipe: its store id is the recipe id. A personal one answers with the manifest, whose id is used.

A package's manifest id is its recipe id; the zone of an instance is `params.zone`.

## Flow

```
/recipes ── row ──────────────► /recipes/:id ── Activate ──► panel ── create ──► /home/:zoneId
   └─ Catalogue ── install ───► /recipes/:id?activate=1 ──────┘        (router state: added instance id)
```

## Files

### New

| File                                                                                         | Role                                                                                                  |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ui/src/lib/recipe-house.ts`                                                                 | Pure: `recipeUsage(instances, zones)` gives active count, rooms in tree order and state; `shortRooms` |
| `ui/src/lib/recipe-fit.ts`                                                                   | Pure: `recipeFitsZone`, `zonesForRecipe`, taken out of `RecipePickerPopover` unchanged                |
| `ui/src/lib/package-updates.ts`                                                              | Pure: outdated packages counted per menu entry                                                        |
| `ui/src/components/recipes/{useRecipePackages.ts,RecipeStateLabel.tsx}`                      | Data of both pages; the state shown on a row                                                          |
| `ui/src/pages/RecipesPage.tsx`                                                               | Installed and catalogue tabs                                                                          |
| `ui/src/pages/RecipePage.tsx`                                                                | One recipe                                                                                            |
| `ui/src/components/recipes/ActivateRecipePanel.tsx`                                          | Room choice, then `AddRecipeForm` in a `SidePanel`                                                    |
| `ui/src/components/plugins/usePackageInstall.tsx`                                            | Install with the community and personal confirmations, taken out of `StoreRow`                        |
| `ui/src/components/plugins/usePackageUpdate.tsx`                                             | Update with the personal confirmation, taken out of `PluginRow`                                       |
| `ui/src/components/plugins/CommunityConfirm.tsx`, `PersonalSources.tsx`, `PackageSearch.tsx` | Taken out of `PluginsPage`                                                                            |

### Changed

| File                                                                        | Change                                                            |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `ui/src/pages/PluginsPage.tsx`                                              | Integrations only; uses the pieces above                          |
| `ui/src/components/recipes/AddRecipeForm.tsx`                               | `variant="panel"`: no header, optional fields folded, `onCreated` |
| `ui/src/components/recipes/RecipePickerPopover.tsx`                         | Uses `recipe-fit`                                                 |
| `ui/src/components/recipes/ZoneRecipesSection.tsx`, `RecipeInstanceRow.tsx` | "Just added" mark and link                                        |
| `ui/src/components/layout/usePluginUpdates.ts`                              | Counts integrations and recipes apart, and their total            |
| `ui/src/components/layout/{admin-nav-items,Sidebar,AppLayout}`              | Entry, badges, page name                                          |
| `ui/src/App.tsx`, `ui/src/i18n/locales/{en,fr}.json`                        | Routes, texts                                                     |
| `ui/src/i18n/recipes.ts`, `locales/recipes.{en,fr}.json`                    | Texts of the two pages, out of the first load (#1187)             |

## Choices

- "Disable everywhere" loops over `POST /recipe-instances/:id/disable` instead of disabling the package: the state stays readable on every zone page, and each room can be switched back on alone.
- The status line of an instance is the one of the zone page. The mockup's "off after 1 min" would need every recipe to describe its settings.
- The bulk update keeps `UpdateAllBanner` instead of the mockup's header button: it already handles failures and personal packages.
