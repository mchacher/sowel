# Spec 254: One settings form for recipes

- **Status**: shipped in v1.107.0
- **Related**: issues #1564 and #1565, #1563 (repairs), spec 198 (settings window), spec 242 (Recipes page), spec 126 (`hiddenWhen`)

## Context

The settings of a recipe were drawn by two forms, one to activate it and one to change it. Each had its own gaps, repaired in #1563. What was left is the comfort: on a phone, a recipe such as sunbath-shutters shows ten ticked boxes before its first number, fields of 34 px, and text small enough for Safari to zoom.

The maintainer saw a clickable mockup on 2026-12-25 and asked to go on with it.

## Goals

1. The same form activates a recipe and changes its settings.
2. On a phone, one setting is one line, easy to touch.
3. What a user can ignore is folded, what they chose never is.

## Non-goals

- Releasing the existing recipes again: they get the form as they are.
- Duplicating or deleting an instance from the recipe's page: the room does it.
- Asking for a confirmation when closing with unsaved changes.

## Functional rules

- **FR1** A setting is one line: its name and help on the left, its value on the right. Same thing on a computer.
- **FR2** A list of equipments or zones is one line (« 10 of 10 », or the name when there is one). It opens its own page, in place of the form, with « Check all » and each room in full. Escape goes back to the form, not out of it.
- **FR3** « Advanced settings » are folded, last, and named under their title. They start open when one of them is neither empty nor at its default.
- **FR4** A recipe says what is advanced with `advanced: true` on its slots. As soon as one has it, the recipe decides for all. Otherwise it is the optional slots out of any group. Nothing is folded when nothing else would show.
- **FR5** Under a value that differs from the recipe's default, « Restore 10 °C » puts it back. An optional time without default gets « Clear ».
- **FR6** A group that waits for something only the user has (a second time range) stays behind its « + ». « Remove » puts it back to its defaults. A group whose slots all have a default always shows.
- **FR7** `unit` is written in the field and read by a screen reader. A duration is in minutes, as before.
- **FR8** When activating, a required equipment with a single candidate is picked.
- **FR9** A missing or out of range value is said under its field, which takes the focus.
- **FR10** The settings of an instance open from the recipe's page too.
- **FR11** On a phone, fields are 44 px high with 16 px text.

## Edge cases

| Case                                             | Behaviour                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| An equipment set in the recipe was deleted       | « Deleted equipment », ticked, so it can be removed               |
| It moved to a room the slot does not cover       | Still named, still ticked                                         |
| A required slot cannot be shown (no button here) | The message is at the bottom of the form                          |
| A wrong value in a folded section                | The section opens                                                 |
| A required setting added by a newer version      | Shows its default, « Save » is available without any other change |
| An older Sowel reads a recipe with `unit`        | Ignores it                                                        |

## Acceptance criteria

- [x] **AC1** Every slot type is drawn by one component, in both places
- [x] **AC2** 390 px and 1280 px, light and dark, with the real recipes of a house, without overflow
- [x] **AC3** No recipe has to be released again
- [x] **AC4** Every field has an accessible name
- [ ] **AC5** On a real iPhone, touching a field does not zoom the page
- [x] **AC6** sunbath-shutters 0.1.4 uses `unit` and `advanced`, as the first example

## Docs delta

- `docs/user/recipes.md` (no French page)
- `docs/technical/recipe-development.md` and its French page: `unit`, `advanced`, what the form does by itself
- `design-system/components/modal.md`: rewritten, it described a window that was never built
- Screenshots: `recipe-page-en.png` gains a settings button per room, retaken with the next set
