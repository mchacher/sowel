# Architecture — Spec 233

## Flow

```
zone.data.changed (zoneId, aggregatedData.motion)
  → presence-thermostat instance
      watched = presenceZones.length ? presenceZones : [zone]
      if event.zoneId ∉ watched → ignore
      motion = OR over watched of zoneAggregator.getByZoneId(z)?.motion
      → onZoneChanged(motion)   (unchanged: comfort / eco timer / night)
```

## Core (this repository)

### `src/shared/types.ts`

No type change: `RecipeSlotDef` already has `type: "zone"` and `list?: boolean`. A doc comment on `list` states it applies to `equipment`, `select` and `zone`.

### `src/recipes/engine/recipe-manager.ts`

`getInstanceMeta`: the zone slot lookup adds `!s.list`, so a recipe declaring `presenceZones` before or after `zone` still reports the instance's own zone.

### `ui/src/components/recipes/recipe-form-fields.tsx`

New `ZoneCheckboxList({ zones, value, onChange })`: same look and behaviour as `EquipmentCheckboxList` (comma-joined value, `border border-border` rows, `text-small`), options from `useZoneOptions(zoneTree).allZones`, label = zone path.

### `ui/src/components/recipes/AddRecipeForm.tsx`, `RecipeSettings.tsx`

Render `ZoneCheckboxList` when `slot.type === "zone" && slot.list`. Serialization already handles `slot.list` (split on `,` into an array) in both forms. The `slot.id === "zone"` special case stays as is.

`DuplicateRecipeModal` copies params as they are; zone ids stay valid in the same house, nothing to change.

## Recipe (`mchacher/sowel-recipe-presence-thermostat`)

### `src/index.ts`

- Slot `presenceZones` after `timeout`, ungrouped, i18n EN/FR.
- `validate`: if the list is non-empty, every id resolves through `ctx.zoneManager.getById`; the sum of `motionSensors` over the list is > 0. Otherwise the existing single-zone checks.
- `createInstance`: `watchedZones: string[]`; `hasMotion()` and `syncOnStart()` compute the OR; the `zone.data.changed` handler filters on `watchedZones.includes(event.zoneId)` and recomputes the OR (not the event's own value) before calling `onZoneChanged`. A missing zone at runtime logs once at warn and counts as no motion.
- `manifest.json`: version 1.3.0, `sowelVersion` = the core release that ships FR1.

## Order of delivery

1. Core PR (FR1), released.
2. Recipe PR (FR2, FR3), released, registry bump (`chore(registry): bump presence-thermostat to 1.3.0`).
3. Production: set `presenceZones` on the PAC instance, with the maintainer's go.
