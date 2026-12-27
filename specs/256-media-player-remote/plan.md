# Implementation Plan — Spec 256

## Before the implementation

- [ ] Try a first protocol (LG webOS) on a real TV: pairing, list of sources, keys, channel, turning on. It checks that the model fits a real device. What does not fit is changed in the spec, without adding anything of one brand.

## Slices

### Slice A — The model

- [ ] A.1 — Categories and `media-player-contract.ts`
- [ ] A.2 — Binding by category, API and UI
- [ ] A.3 — Keys: one attempt, no replay, no activity line

### Slice B — The controls

- [ ] B.1 — `MediaPlayerControls`, on the equipment page
- [ ] B.2 — Texts EN and FR

### Slice C — The dashboard

- [ ] C.1 — Tap, click, channel
- [ ] C.2 — The panel
- [ ] C.3 — On/off button on the phone tile

### Slice D — Docs

- [ ] D.1 — Docs delta EN and FR, design system

## Test Plan

| Module                       | Scenario                                                   | Expected                                      |
| ---------------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| `media-player-contract`      | Orders: all; power and volume; power alone; none           | Panel, panel, no panel, no panel              |
| `media-player-contract`      | Keys and aliases                                           | Keys unique; `key` is the alias of no data    |
| `equipment-manager`          | Create a TV whose points have a maker's names              | Bound under the contract aliases              |
| `equipment-manager`          | A key fails; a power order fails                           | One attempt; two, as before                   |
| `order-confirmation-tracker` | A key executed; a key failed, then the integration returns | No alarm; nothing sent again                  |
| `activity-buffer`            | A key; a source                                            | No line; one line                             |
| `bindingUtils`               | Plan for a new TV; for a TV already bound                  | Every point; only the missing ones            |
| `resolveWidgetPresentation`  | On with a channel; without; off with a last source         | Source and channel; source; « Off »           |
| `getMobileClickAction`       | TV with a panel; with power alone; disabled                | Sheet; toggle; sheet, no order                |
| `EquipmentWidget`            | Click on the tile, then on its button; edit mode           | Panel, no order; one order, no panel; nothing |
| `MobileWidgetCard`           | Tap on the tile, then on its button; another type          | Panel; one order, no panel; markup unchanged  |
| `MediaPlayerControls`        | Every order; volume only; arrows only; digits only         | All rows; one row; no switch in the last two  |
| `MediaPlayerControls`        | Source: a list; an empty list; current one missing         | The list; the five of today; shown            |
| `MediaPlayerControls`        | Five taps on + with `set_volume`; with keys only           | One order; five                               |
| `MediaPlayerControls`        | TV off                                                     | Power and source act, the rest is disabled    |
| `MediaPlayerControls`        | An unknown key in `enumValues`                             | Not shown                                     |
| `MediaPlayerControls`        | Samsung TV bound before this spec                          | Power, five sources, mute                     |
| By eye                       | 390 and 1280 px, light and dark, EN and FR                 | As the mockup, nothing cut                    |

## Validation Plan

- `npm run validate`
- Docs and spec checks (skill, Phase 4)
- [ ] Manual test on a real TV, through a plugin that follows the contract
