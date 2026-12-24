# Button

> How much a button asks for shows in how it is drawn. The filled blue is rare, so it is seen when it matters.

Code: `ui/src/components/ui/buttons.ts`, and `PageAddButton` in `ui/src/components/layout/PageHeader.tsx`. A button is never drawn by hand: `ui/src/lib/buttons.test.ts` fails on a filled blue outside this file.

---

## Levels

| Level    | Constant                         | Look                                       | Use                                                                                         |
| -------- | -------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Main     | `btnPrimary`, `btnPrimarySm`     | filled blue, white text                    | Sends a form (Create, Save, Install) or repairs a fault (Start). One per screen, often none |
| Add      | `btnAdd` through `PageAddButton` | blue outline, blue text, weight 600, « + » | Adds to what the page lists. One per page, at the right of its header                       |
| Ordinary | `btnSecondary`, `btnSecondarySm` | grey outline                               | Everything else: Cancel, Update, Restart, Export, Try again                                 |
| Text     | `btnText`                        | blue text                                  | A small change beside what it changes: Edit, Change, What's new, Add a row to a list        |
| Icon     | `iconBtn`                        | icon alone, with an `aria-label`           | « ⋯ » at the end of a row, close, remove one entry                                          |
| Danger   | `btnDanger`, `btnDangerSm`       | red outline                                | Opens what removes, cuts off or overwrites                                                  |
| Confirm  | `btnDangerFill`                  | filled red                                 | Confirms it, in its dialog only: remove, stop a service, restore a backup                   |

## Sizes

- 36 px in a page, a form or a dialog
- 32 px in a row (`Sm`)
- 40 px on a phone (below 640 px), whatever the level

On a phone, `PageAddButton` shows its « + » alone in a 40 × 40 button. Its label stays as its accessible name.

## A choice is not a button

The chosen value among a few (language, period, speed, days of the week) is light blue: `chosen`, that is `bg-choice text-choice-ink`. Use `SegmentedControl` for one value among two to five. Options apart from each other (days, sources) take `choiceOn` and `choiceOff`, whose border tells them on any ground, with `aria-pressed`.

## What stays outside

The commands of an equipment (power, thermostat, shutters, siren) act on the house. They follow [power-button.md](power-button.md) and the colour roles of [tokens.md](../tokens.md#12-colour-roles).

---

## Do / Don't

- **Do** put the main button last, at the right of a dialog, with Cancel before it.
- **Do** leave a page without a filled button when nothing has to be done.
- **Don't** fill the button that repeats in every row or card of a list.
- **Don't** fill the button of a one-field form that stays open in a page (a token name, a source): the page would always show a filled button.
- **Don't** fill an update: it can wait. A stopped service cannot.
- **Don't** add `inline-flex` or `hidden` to one of these constants, they already set `display`. To hide one at a width use `max-sm:hidden` or `sm:hidden`.
