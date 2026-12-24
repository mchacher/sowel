# Spec 247: One set of buttons

## Summary

Sowel draws its buttons from one file, on a rule that says how much each one asks for. Filled blue is kept for the button that sends a form or repairs a fault. The add button of a page is outlined in blue. A chosen value is light blue, no longer the colour of a button.

UI only. Decided with the maintainer on 2026-12-24, on drawings.

## Why

- Filled blue was everywhere (65 files), also on actions that can wait: Add, Update, Install on each card of a catalogue. Nothing stood out any more.
- The same blue meant two things: « press here » and « this is the current value » (Français, Clair, Jour).
- The filled buttons had about ten different heights, and the design system had no page about buttons.
- In grey, the add button had the weight of Update and was not found. In blue outline it is.

## Requirements

- **FR1** `ui/src/components/ui/buttons.ts` holds every button look: main, add, ordinary, text, icon, danger, danger confirmed. `design-system/components/button.md` gives the use of each.
- **FR2** Filled blue only sends a form, validates a dialog or repairs a fault. At most one per screen.
- **FR3** A page that lists things adds to them from `PageAddButton`: blue outline, at the right of the header, after the filter and the counter. On a phone, « + » alone, 40 × 40, at the right.
- **FR4** Everything else is outlined in grey or blue text.
- **FR5** A button of the kit that removes, cuts off or overwrites is outlined in red. In a dialog, the button that confirms it is filled red. Nothing else is filled red.
- **FR6** The chosen value of a few is light blue (`choice`, `choice-ink`), in light and dark, with the contrast checked.
- **FR7** Three heights: 36 px in a page, 32 px in a row, 40 px on a phone.
- **FR8** A test fails when a filled blue or red button is drawn outside the file.

## What changed, page by page

| Page                                                  | Before                                                 | After                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Connections, equipments, topology, modes              | filled « Add »                                         | blue outline, after the counter; « + » alone on a phone                                          |
| MQTT publications, notifications                      | filled « New publisher », header of its own            | shared page header, blue outline                                                                 |
| Home (dashboard)                                      | filled « Add a widget »                                | blue outline; the button that ends editing stays filled                                          |
| Solite, shared access                                 | filled « Attach », « New access »                      | blue outline                                                                                     |
| Connections: page of an integration                   | filled « Add a device », « Update », « Sign in again » | blue outline for the device, grey for the others                                                 |
| Page of a service                                     | filled « Update »                                      | grey; « Start » stays filled when the service is stopped                                         |
| Recipes                                               | filled « Install » on each card                        | grey on each card; « Activate » outlined in blue on the page of a recipe                         |
| My account                                            | language and theme as filled buttons                   | segmented controls, light blue                                                                   |
| Energy, analysis, calendar, ventilation, media source | chosen value filled                                    | light blue; options apart from each other also have a border                                     |
| Users, arbiter, tariff                                | small filled buttons of several heights                | filled only for the button that saves; the rest grey                                             |
| Backup, version, logs                                 | a mix of grey buttons                                  | the one grey button                                                                              |
| Zone, equipment and mode pages                        | « Edit » and « Delete » as bare icons or small buttons | « Edit » in grey, « Delete » of a zone and a mode in red outline, with their word from 640 px up |
| Every form and dialog                                 | « Create », « Save » filled, several heights           | same colour, one height                                                                          |
| Removals confirmed in a dialog of Sowel               | red in several shades                                  | red outline, then filled red in the dialog                                                       |

## Acceptance criteria

- [x] **AC1** No page shows a filled blue button at rest, except a form open in the page or a fault to repair.
- [x] **AC2** The add button is at the right end of the header on every page that lists things, and 40 × 40 on a 390 px phone.
- [x] **AC3** A chosen value is light blue everywhere, and its contrast passes 4.5:1 in light and dark.
- [x] **AC4** The three heights are the only ones, for the buttons of the file.
- [x] **AC5** A filled blue or red button drawn by hand, or a blue outline outside the listed places, fails the tests.
- [x] **AC6** No action changed: same labels, same confirmations.

## Out of scope

- The removals confirmed by the browser's own window (zones, modes, equipments, users, publishers) keep it, and the red text links that open some of them stay.
- The commands of an equipment (power, thermostat, shutters, siren, media player): they act on the house.
- The public pages of the sites, and the page a visitor opens for a shared access.

## Edge cases

- An empty page that repeats the add button of its header shows it in grey, so that one is seen first.
- A disabled button keeps its look at half opacity.

## Docs delta

- `design-system/components/button.md` (new), `design-system/components.md`, `design-system/tokens.md`, `CLAUDE.md`.
- `docs/user/connections.md` and `.fr.md`: screenshots `connections-*`.
- The other screenshots of `docs/user/` still show the previous button colour. The labels and the places they describe are the same, except the counter, now before the add button. They are retaken when their page is next edited.
