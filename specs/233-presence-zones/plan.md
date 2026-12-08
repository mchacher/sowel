# Plan — Spec 233

## Tasks

### Core

- [ ] `recipe-manager.ts`: `getInstanceMeta` ignores list zone slots
- [ ] `recipe-form-fields.tsx`: `ZoneCheckboxList`
- [ ] `AddRecipeForm.tsx`, `RecipeSettings.tsx`: render it for `type: "zone"` + `list`
- [ ] Docs: `recipe-development.md` + `.fr.md`
- [ ] Tests, validate, review, PR
- [ ] Release (core version that `sowelVersion` will name)

### Recipe

- [ ] `presenceZones` slot + i18n
- [ ] `validate` for the list
- [ ] `watchedZones`, OR in `hasMotion`, `syncOnStart`, event handler; warn once on a missing zone
- [ ] Log line names the zone that brought presence
- [ ] Manifest 1.3.0 + `sowelVersion` (the repo has no README)
- [ ] Tests, release, registry bump (sha256 backfill + check)
- [ ] `docs/user/recipes.md` row

### Production

- [ ] With the maintainer's go: PAC instance `presenceZones = [RDC, Etage 1, Etage 2]`, then read the recipe log the next day

## Test Plan

### Modules to test

- `src/recipes/engine/recipe-manager.ts` (`getInstanceMeta`)
- `sowel-recipe-presence-thermostat/src/index.ts` (validate, instance)

UI components are not unit-tested in this project; the picker is checked by hand on a local instance.

### Scenarios

| Module                       | Scenario                                                     | Expected                                        |
| ---------------------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| recipe-manager               | Recipe with `zone` then `presenceZones`                      | `getInstanceMeta` returns the `zone` param      |
| recipe-manager               | Recipe with `presenceZones` declared before `zone`           | Still the `zone` param                          |
| presence-thermostat validate | `presenceZones` with one unknown zone id                     | Accepted, warning                               |
| presence-thermostat validate | No listed zone exists                                        | Throws                                          |
| presence-thermostat validate | Listed zones with 0 motion sensors in total                  | Accepted, warning                               |
| presence-thermostat 1.2.1    | No-motion zone events every 5 min after motion ends          | Eco 30 min after the end of motion              |
| presence-thermostat 1.2.1    | New motion while the timer runs                              | Timer cancelled, re-armed on the next no-motion |
| presence-thermostat validate | One listed zone with sensors, one without                    | Accepted                                        |
| presence-thermostat validate | `presenceZones` empty or missing                             | Existing single-zone checks run                 |
| presence-thermostat instance | No `presenceZones`, motion on own zone                       | Comfort, as before (retro-compat)               |
| presence-thermostat instance | List [A, B], motion on a zone not listed (own zone included) | No change                                       |
| presence-thermostat instance | List [A, B], motion on A                                     | Comfort; log names A                            |
| presence-thermostat instance | A and B active, A clears                                     | No eco timer                                    |
| presence-thermostat instance | A and B active, both clear                                   | Eco after timeout                               |
| presence-thermostat instance | Start with B active                                          | `syncOnStart` → comfort                         |
| presence-thermostat instance | Listed zone removed (getByZoneId null)                       | Counts as no motion, one warn log               |
| presence-thermostat instance | Night window, motion on A                                    | Night setpoint kept                             |

Core check on broken code: make the handler use `event.aggregatedData.motion` instead of the OR, and see "A and B active, A clears" fail.

## Manual verification

Local instance with the built recipe: create a presence thermostat in the root zone, tick two zones in settings, save, reopen, the ticks are kept; trigger motion by publishing device data in each zone and read the recipe log.
