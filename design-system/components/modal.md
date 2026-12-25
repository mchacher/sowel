# Settings of a recipe

> The form that activates a recipe and changes its settings (spec 254). One form, three places: the settings window, the activation panel, the room.

---

## Anatomy

```
┌───────────────────────────────────────────────┐
│ ‹              Settings                       │  phone: a page; computer: a 720 px window
│          Sunbath shutters, House              │
├───────────────────────────────────────────────┤
│ Shutters *                       10 of 10  ›  │  a list: one line, opens its own page
│ To open in the sun                            │
│                                               │
│ Temperatures                                  │  a group: title, then its lines
│ Outdoor sensor *            [ Weather    ⌄ ]  │
│ ───────────────────────────────────────────── │
│ Outdoor maximum                  [   8  °C ]  │  the unit is in the field
│ No opening from there on                      │
│ Restore 10 °C                                 │  only when it differs from the default
│                                               │
│ + Second range                                │  a group that waits for something
│                                               │
│ Advanced settings                          ⌄  │  folded, last
│ Opening threshold, Closing threshold…         │
├───────────────────────────────────────────────┤
│ [ Cancel ]                         [ Save ]   │
└───────────────────────────────────────────────┘
```

On a computer, a list of the sections stands on the left when there are more than two.

---

## A line

| Part        | Style                                                           |
| ----------- | --------------------------------------------------------------- |
| Name        | `text-body` medium; blue once changed; red `*` when required    |
| Help        | `text-caption`, tertiary                                        |
| Error       | `text-caption`, red, under the help; the field has a red border |
| « Restore » | `text-caption` medium, blue                                     |
| Field       | 44 px high and 16 px text on a phone, 36 px and 14 px beyond    |
| Separator   | `divide-border-light`, inside a section only                    |

| Slot                              | Control                                            |
| --------------------------------- | -------------------------------------------------- |
| Number, duration                  | Field of 112 px, value on the right, unit inside   |
| Time                              | Native time field                                  |
| Yes / no                          | `Switch`                                           |
| One equipment, one choice, a key  | Native dropdown, half the line, one group per room |
| Several equipments, several zones | « 3 of 10 », opens a page of boxes                 |
| Several choices (weekdays)        | Chips under the name, `choiceOn` / `choiceOff`     |

---

## Behaviour

| Trigger                       | Action                                                          |
| ----------------------------- | --------------------------------------------------------------- |
| Press a list                  | Its boxes take the place of the form; focus on the back button  |
| Escape in a list              | Back to the form, on the line that opened it                    |
| Escape in the form            | Closes the window                                               |
| Save with a wrong value       | Nothing is sent; message under the field, which takes the focus |
| A choice in advanced settings | They start open                                                 |

---

## Accessibility

| Concern     | Implementation                                                         |
| ----------- | ---------------------------------------------------------------------- |
| Window      | `role="dialog" aria-modal="true"`, focus kept inside, given back after |
| Name        | `<label for>` on every field                                           |
| Description | `aria-describedby`: unit, help, error (not on a switch or a list line) |
| Required    | `aria-required`; the `*` is hidden from screen readers                 |
| Error       | `aria-invalid`, message in `role="alert"`                              |

---

## Do / Don't

✅ **Do** give a default to every setting that can have one: it is then folded or restored for free.
✅ **Do** put the unit in the slot's `unit`, not in its name.

❌ **Don't** draw a slot type outside `RecipeSlotField`.
❌ **Don't** open a second window over this one.

---

## See also

- [recipe-row.md](recipe-row.md): the row whose log opens the settings.
- [button.md](button.md): « Save » is the only filled button.
