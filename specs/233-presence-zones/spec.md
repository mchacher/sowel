# Spec 233 — Presence zones for the presence thermostat

## Context

The presence-thermostat recipe watches one zone: the zone the instance lives in, which is also the zone of the thermostat. A heat pump that heats the whole house has its thermostat in the root zone (`Maison`), so the recipe watches the root zone, and the root zone's `motion` is the OR of every motion sensor in the house, basement, garage, cellar and outdoor included.

On production (2026-12-08), the PAC instance has not gone back to eco in daytime for three weeks: a motion anywhere, real or false, keeps the setpoint at 20 °C from the end of the night to 22:30. A basement PIR that fires on a regular pattern (Atelier `Tuya_PIR_01`) also switches the PAC to comfort at about 5:30 every morning, half an hour before preheat. The heat pump heats for rooms nobody is in.

Nothing in the product lets a recipe watch some zones and not others. Excluding an equipment from its zone's aggregation is not possible either (a disabled equipment still counts).

## Goals

1. The presence thermostat counts presence in the zones the user picks, not only in its own zone.
2. A recipe can declare a zone list slot, and the recipe forms render it as a zone picker. Other recipes can reuse it.

## Non-Goals

- Excluding single equipments from a zone's aggregation.
- A zone list on the other presence recipes (presence-heater, socket heating, motion lights). They can adopt the slot later, each in its own change.
- A single (non-list) zone slot other than the instance's own `zone`.
- Changing the night window, preheat or cocoon behaviour.

## Functional Requirements

### FR1 — Zone list slot (core)

A recipe slot with `type: "zone"` and `list: true` is a list of zone ids. Its value is stored as `string[]`, like an equipment list slot.

The add form (`AddRecipeForm`) and the settings dialog (`RecipeSettings`) render it as a checkbox list of every zone of the house, in tree order, each shown by its name indented by its depth (the tree reads on a phone too), the full path as a tooltip (`flattenZonesWithPath`). An id that no longer matches a zone is dropped from the value. The instance's own `zone` slot keeps its current handling (auto-filled, not shown).

`RecipeManager.getInstanceMeta` keeps reading the instance's zone from the first **non-list** zone slot.

### FR2 — Presence zones in the presence thermostat (recipe)

The recipe gains an optional slot `presenceZones` (`type: "zone"`, `list: true`, not required), ungrouped (main section, after `timeout`), labelled "Presence zones" / "Zones de présence", described as "Zones whose motion counts. Empty: the recipe's zone."

- Empty or missing: the recipe watches its own zone, exactly as today. Existing instances do not change.
- Set: presence is the OR of `motion` over the listed zones. The eco timer starts when all of them have no motion, and is cancelled as soon as one has motion again.
- The instance's own zone counts only if it is in the list.
- Validation (the core runs it at creation, update and every start): a listed zone that does not exist is skipped with a warning; the list is refused only when none of its zones exists. Listed zones with no motion sensor in total log a warning, as the single zone does today, so a PIR removed later never stops the instance at boot.
- The recipe log names the zone that brought presence back, e.g. "Motion detected (Séjour) — setpoint → 20 °C (comfort)".

### FR3 — Versions

The recipe ships as presence-thermostat 1.3.0 with `sowelVersion` set to the first core version that renders the zone list slot. A core without the picker never installs it.

## Acceptance Criteria

- [ ] A recipe declaring a `type: "zone", list: true` slot shows a zone checkbox list in the add form and in the settings dialog; the saved value is an array of zone ids.
- [ ] An instance created before 1.3.0, with no `presenceZones`, behaves as before (same log lines, same transitions).
- [ ] With `presenceZones = [RDC, Etage 1, Etage 2]` on an instance in `Maison`, a motion in `Sous-sol` does not switch to comfort, a motion in `RDC` does.
- [ ] With two zones listed, the eco timer starts only when both have no motion.
- [ ] A listed zone that is deleted afterwards is ignored at runtime and logged once at warn; the others keep working.
- [ ] A list where no zone exists is refused with a clear error; a deleted zone or a missing motion sensor only warns, and the instance still starts after a reboot.
- [ ] Presence-thermostat 1.2.1 (shipped first, on its own): the eco timer is armed once when motion ends and not re-armed by zone events that are not motion changes (temperature, power, lights).
- [ ] `getInstanceMeta` still returns the instance's own zone for a recipe that has both slots.

## Edge Cases

- A parent and its child both listed: redundant, harmless (OR).
- A listed zone with no motion sensor: allowed as long as the list has one in total; it simply never brings presence.
- Night window: unchanged, presence is still ignored during the night.
- A zone listed and later deleted: `getByZoneId` returns null, the zone counts as no motion.

## Docs Delta

| Page (EN and FR)                                  | Change                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `docs/technical/recipe-development.md` + `.fr.md` | Slot table: `zone` with `list: true` is a zone checkbox list, value `string[]` of zone ids |
| `docs/user/recipes.md` (no FR page exists)        | Presence Thermostat row: presence can come from chosen zones                               |

Screenshots to retake: none (no screenshot of the recipe settings dialog is in the docs).
