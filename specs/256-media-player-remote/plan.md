# Implementation Plan — Spec 256

## Before the implementation

- [x] Try a first protocol (LG webOS) on a real TV: pairing, list of sources, keys, channel, turning on. It checks that the model fits a real device. What does not fit is changed in the spec, without adding anything of one brand.
  - Tried on 2026-12-27 on a 2020 LG TV. Worked: pairing, list of inputs and apps, change of source, exact volume and mute, arrows, OK, back, home, playback, volume and channel keys, two of the ten digits, channel read back, turning on over the network, shortly after turning off and again after 30 minutes (it answered within about a second).
  - The model did not change. Two findings went into « What a plugin must do »: the source is reported late, and a TV that is off stops answering within a minute.
  - To confirm later: turning on after a whole night off. Not tried: a set-top box through HDMI (a non-goal).

## Slices

### Slice A — The model

- [x] A.1 — Categories and `media-player-contract.ts`
- [x] A.2 — Binding by category, API and UI
- [x] A.3 — Keys: one attempt, no replay, no activity line; volume: no replay
- [x] A.4 — On/off as `state`, category `on_off_state`, one helper to read it

### Slice B — The controls

- [x] B.1 — `MediaPlayerControls`, on the equipment page
- [x] B.2 — Texts EN and FR

### Slice C — The dashboard

- [x] C.1 — Tap, click, channel
- [x] C.2 — The panel
- [x] C.3 — On/off button on the phone tile

### Slice D — Docs

- [x] D.1 — Docs delta EN and FR, design system

## Test Plan

| Module                       | Scenario                                                           | Expected                                                         |
| ---------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `media-player-contract`      | Orders: all; power and volume; power alone; none                   | Panel, panel, no panel, no panel                                 |
| `media-player-contract`      | Keys and aliases                                                   | Keys unique; `key` is the alias of no data                       |
| `equipment-manager`          | Create a TV with a maker's names and points outside the model      | The model alone, under its aliases                               |
| `equipment-manager`          | A key fails; a power order fails                                   | One attempt; two, as before                                      |
| `order-confirmation-tracker` | A key executed; a key failed, then the integration returns         | No alarm; nothing sent again                                     |
| `order-confirmation-tracker` | A volume failed, then the integration returns within 5 min         | Nothing sent again                                               |
| `order-confirmation-tracker` | A key, a volume, a power order to an offline TV that returns       | Only the power order is sent again                               |
| `order-confirmation-tracker` | A volume the TV reports; one it never reports                      | Confirmed; alarm                                                 |
| `order-confirmation-tracker` | Power order on a TV with a metering plug                           | Confirmed by the TV, not by the watts                            |
| `order-confirmation-tracker` | On and off on a TV that measures its own power; one never reported | Confirmed by its on/off state; alarm                             |
| `binding-candidates`         | Boolean `power` of a TV; its wattage                               | `state`, `on_off_state`; `power`                                 |
| `order-confirmation-tracker` | The same with an order key other than the reading's                | Same results; sent again when the TV comes back                  |
| `order-confirmation-tracker` | Power held while the integration is away, then replayed            | Confirmed by the TV; alarm if it stays away                      |
| `equipment-manager`          | Create a TV with a metering plug                                   | `state` of the TV and the watts; both commands, first is `state` |
| `media-player-contract`      | A plug whose relay is `toggle_power`; a device with a volume       | Not a media player; a media player                               |
| `metering`                   | That TV; a TV with the boolean alone                               | Submeter reading the watts; not a submeter                       |
| `media-player-contract`      | On/off: `on_off_state`; an older boolean `power`; watts alone      | `state`; `power`; none                                           |
| `intent-handlers`            | `toggle` on that TV, on and drawing 80 W                           | Turns it off                                                     |
| `activity-buffer`            | A key; a source                                                    | No line; one line                                                |
| `bindingUtils`               | Plan for a new TV; for a TV already bound                          | Every point; only the missing ones                               |
| `resolveWidgetPresentation`  | On with a channel; without; off with a last source                 | Source and channel; source; « Off »                              |
| `getMobileClickAction`       | TV with a panel; with power alone; disabled                        | Sheet; toggle; sheet, no order                                   |
| `EquipmentWidget`            | Click on the tile, then on its button; edit mode                   | Panel, no order; one order, no panel; nothing                    |
| `MobileWidgetCard`           | Tap on the tile, then on its button; another type                  | Panel; one order, no panel; markup unchanged                     |
| `MediaPlayerControls`        | Every order; volume only; arrows only; digits only                 | All rows; one row; no switch in the last two                     |
| `MediaPlayerControls`        | Source: a list; an empty list; current one missing                 | The list; the five of today; shown                               |
| `MediaPlayerControls`        | Five taps on + with `set_volume`; with keys only                   | One order; five                                                  |
| `MediaPlayerControls`        | Volume from −80 to −15 dB by 0.5; without a unit                   | « −30.5 dB », stops at −15; bare number                          |
| `MediaPlayerControls`        | TV off                                                             | Power and source act, the rest is disabled                       |
| `MediaPlayerControls`        | A level set while muted; the same when the level fails             | Level, then unmute; no unmute                                    |
| `MediaPlayerControls`        | Mute pressed after a tap on +; the unmute itself fails             | Mute kept; level kept, reason shown                              |
| `MediaPlayerControls`        | Offline with a source, a level and a mute                          | None shown as current                                            |
| `MediaPlayerControls`        | On/off still unknown; step of 0.25 without a unit                  | Controls usable, channel shown; « 18.25 »                        |
| `MediaPlayerControls`        | A metering plug beside the TV                                      | The state and the order of the TV                                |
| `BottomSheet`                | Drag down with the content scrolled; at its top                    | Stays open; closes                                               |
| `MediaPlayerControls`        | Two digits in a row; a key waiting behind one that fails           | One after the other; dropped                                     |
| `MediaPlayerControls`        | An unknown key in `enumValues`                                     | Not shown                                                        |
| `MediaPlayerControls`        | Samsung TV bound before this spec                                  | Power, five sources, mute                                        |
| By eye                       | 390 and 1280 px, light and dark, EN and FR                         | As the mockup, nothing cut                                       |

## Validation Plan

- `npm run validate`
- Docs and spec checks (skill, Phase 4)
- [ ] Manual test on a real TV, through a plugin that follows the contract
