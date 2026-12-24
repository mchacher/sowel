# Architecture: Spec 247

UI only: no type, event, table or route changes.

## The kit

`ui/src/components/ui/buttons.ts` exports class strings, not a component. The buttons of Sowel are `<button>`, `<Link>`, `<a>` and `<label>`, with their own handlers and test names; a string fits all four and keeps the change to the look.

Each constant sets its shape (`inline-flex`, height, padding, radius), so a caller only adds a width or a margin. `shared-access/ui.tsx`, which held the first version of these constants, uses it.

`PageAddButton` (`components/layout/PageHeader.tsx`) replaces `PageHeaderButton`. It takes `onClick` or `to`.

## Colours

| Token                | Light               | Dark                |
| -------------------- | ------------------- | ------------------- |
| `--color-choice`     | `--p-100` `#D9E7EF` | `--p-100` `#243B4E` |
| `--color-choice-ink` | `--p-600` `#144159` | `--p-600` `#82BCDD` |

`SegmentedControl` draws every « one of a few » row with them; the few rows that are not a segmented control use the `chosen` constant.

## Guard

`ui/src/lib/buttons.test.ts` reads the sources:

- `bg-primary-fill` appears only in the kit and in a list of what is not a button (switch, avatar, progress bars, checkbox, chart tag, the power of a thermostat);
- text on a red fill appears only in the kit, the alarm banner and the calendar;
- `btnAdd` appears only in the listed places, a page header takes `PageAddButton`;
- each constant has its height on a phone and on a screen.
