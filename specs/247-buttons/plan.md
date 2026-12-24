# Implementation plan: Spec 247

- [x] 1. Inventory of every button and its look
- [x] 2. The kit, the two colours, `PageAddButton`
- [x] 3. Conversion of the pages, forms and dialogs
- [x] 4. Chosen values in light blue
- [x] 5. Guard test and contrast pairs
- [x] 6. Design system, CLAUDE.md, specs index, screenshots

## Test plan

| Module                | Scenario                                             | Expected                                   |
| --------------------- | ---------------------------------------------------- | ------------------------------------------ |
| `buttons.test.ts`     | a file outside the list uses `bg-primary-fill`       | fails, names the file                      |
| `buttons.test.ts`     | a hand-made filled red button                        | fails                                      |
| `buttons.test.ts`     | heights of each constant                             | 40 px on a phone, 36 or 32 above           |
| `color-roles.test.ts` | `choice-ink` on `choice`, `primary` on `surface`     | 4.5:1 in light and dark                    |
| `PageAddButton`       | phone, link, click                                   | name kept, right address, one call         |
| `SegmentedControl`    | chosen segment                                       | light blue                                 |
| Every page test       | unchanged scenarios                                  | pass, only the look changed                |
| By eye                | 17 pages, desktop, phone and dark; forms and dialogs | no filled blue at rest, « + » at the right |
