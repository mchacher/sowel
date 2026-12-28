# Spec 256 — A remote control for media players

- **Status**: accepted by the maintainer on #1589; the model shipped there, the panel and the tile in the second pull request
- **Issue**: #1552 (direction accepted by the maintainer on 2026-12-25; its three questions are answered here, for discussion)
- **Amends**: spec 149 (a tap on a TV toggles its power)
- **Related**: spec 044 (`media_player`), spec 196 (corner sign of a tap), spec 141 (order confirmation), specs 176 and 246 (on/off against watts, contract of a machine), spec 255 (a tile that opens a panel)

## Context

`media_player` exists since spec 044, but only its power and five fixed sources can be driven. Apps cannot be chosen, volume and mute are not shown, and there is no remote key. On the dashboard a tap switches the TV and nothing opens.

A TV created from the UI is not even bound in full: automatic binding keeps only its `generic` readings and the orders named `power` and `input_source`.

## Goals

1. Use a TV day to day from Sowel: source, volume, channel, playback, arrows and digits.
2. One generic model for any brand. Nothing in Sowel names a maker; each plugin translates its protocol to the model.
3. A device with fewer functions works too, and shows only what it has.

## Non-Goals

- Any plugin. The LG webOS plugin lives in its own repository; new orders for SmartThings are a change to that plugin.
- Controlling a set-top box through the TV: whether the keys reach it depends on the TV and the box.
- A touchpad, holding a key down, typing text.
- App logos, an icon that follows the source, the title of what is playing.
- New intents (spec 239): `turn_on`, `turn_off` and `toggle` stay as they are.

## The model

`src/shared/media-player-contract.ts` says what a media player is, as `cycle-machine-contract.ts` does for a machine. Every point is found by its **category**, never by a maker's key. All are optional.

| Alias          | Data category   | Order category | Values                                                          |
| -------------- | --------------- | -------------- | --------------------------------------------------------------- |
| `state`        | `on_off_state`  | `toggle_power` | on or off, a boolean, as on any equipment (FR11)                |
| `power`        | `power`         | none           | watts, from the player or from a plug (FR11)                    |
| `input_source` | `media_input`   | `set_input`    | names to show, inputs and apps in one list (`enumValues`)       |
| `volume`       | `media_volume`  | `set_volume`   | number, with the order's `min`, `max`, `step` and `unit`        |
| `mute`         | `media_mute`    | `toggle_mute`  | boolean                                                         |
| `channel`      | `media_channel` | none           | text ready to show (« 5 Channel 5 »), empty when not on live TV |
| `key`          | none            | `media_key`    | one of the keys below                                           |

New: the data categories `on_off_state` and `media_channel`, and the order categories `set_volume` and `media_key`. `on_off_state` is not a media player's: it says on or off on any equipment, and this type is the first to use it.

**Keys**, a closed list: `up`, `down`, `left`, `right`, `ok`, `back`, `home`, `play`, `pause`, `rewind`, `fast_forward`, `channel_up`, `channel_down`, `volume_up`, `volume_down`, `digit_0` to `digit_9`. The device declares in `enumValues` those it supports. A key outside the list is never shown. The list grows when a plugin needs one more.

**What a plugin must do**

- Publish sources by the name a person reads (« HDMI 1 », « Netflix »), each name once, and report the current source with the same name.
- Keep the device online while it is in standby and can still be turned on: off is not offline. Otherwise the tile says the TV is disconnected, and turning it on raises an alarm. A TV may stop answering a minute after it was turned off: that silence means off, not a fault.
- Follow the changes of source instead of reading it once after an order: a TV can still name the previous one several seconds later. Until the new one is confirmed, do not publish the old one again.
- When a source is ordered while the device is off, turn it on, wait for it, then open the source; fail the order if it does not answer in time.

## Functional Requirements

### FR1 — When the panel exists

A media player has a panel when it carries at least one order among `set_input`, `set_volume`, `toggle_mute` and `media_key`. With power alone, its tile keeps switching on a tap: a panel would hold a single button. _(Question 1 of the issue.)_

### FR2 — The tile

The tile has the same elements on a phone and on a computer: the name, the icon, one on/off button and the state.

- A click or a tap on the tile opens the panel. The on/off button switches at once and opens nothing.
- The state is the current source, and the channel after it when there is one (« TV – 5 Channel 5 »). Off, it is « Off », whatever the last source.
- On a phone the button sits beside the icon, with a 44 px touch area, and the corner keeps the **›** sign of spec 196. _(Question 3.)_
- The name stays a link on a computer only (spec 196).

Spec 255 put no button on a plug's phone tile, because a stray tap could cut a freezer. A TV switched by mistake harms nothing, and on/off is a frequent, quick action.

### FR3 — The panel

The same panel on a phone and on a computer, and the same controls on the equipment page. From top to bottom:

```
Living room TV
------------------------------------
TV – 5 Channel 5                 [⏻]
Source    [ Netflix              v ]
Volume    [ − ]  18  [ + ]   [mute]
Channel   [ − ]      [ + ]
        [ Arrows | Digits ]
              [ ↑ ]
         [ ← ][ OK ][ → ]
              [ ↓ ]
         [Back]   [Home]
      [ ⏪ ] [ ▶ ] [ ⏸ ] [ ⏩ ]
```

- Each control shows only if the device declares it. A row with nothing to show is absent.
- The link at the foot, common to every panel, leads to the equipment page. The first row, state and on/off button, is part of the controls, since the equipment page has no such header. The name in the header is plain text, unlike in the issue: two links to one page would be one too many.
- The mode of a recipe that drives the equipment sits beside the title (spec 201).

### FR4 — Source

One dropdown lists the `enumValues` of the `set_input` order, in the plugin's order. When it is empty, the five sources offered today (`TV`, `HDMI1` to `HDMI4`) are kept. A current source missing from the list is shown, but cannot be chosen again. The source chosen stays shown until the player reports another one, 30 s at most. While the player is off none is selected, so that its last source can be chosen too.

### FR5 — Volume

− and + around the current level, then mute. No slider: a stray touch must not make the volume jump. _(Question 2, with FR8.)_

A level set while the sound is muted ends the mute: the level goes first, then the mute order. A mute pressed after the tap is kept.

- With `set_volume`, the level moves at once and **one** order leaves after the last tap, as for a setpoint (spec 196).
- Without it, `volume_up` and `volume_down` are sent, one per tap.
- The level is shown with the `unit` of the order, or else of the reading (« −30.5 dB »), and as a bare number when neither has one. It is never rounded more than its `step`: elsewhere Sowel writes whole decibels. Negative values and half steps work: an AV receiver goes from −80 dB up by 0.5.
- A maximum chosen by the user belongs to the plugin, which declares it as `max`.
- The level shows only when it is reported. If it is not, the keys are used when the device has them.

### FR6 — Arrows and digits

A two-way switch shows one set at a time and opens on the arrows. The person chooses: the source does not say whether digits are useful. With only one of the two sets declared, there is no switch.

### FR7 — While the TV is off

Only power and source act. The others are shown disabled, so that the panel does not change height when the TV turns on.

### FR8 — A key is a press, not a state

- Keys leave one after the other, in the order pressed: « 1 » then « 2 » must not arrive as « 21 ». When one fails, or when a key has waited more than 3 seconds behind a slow one, those waiting are dropped.
- A key is sent once. It is never sent again: not after a failure, not when the integration connects, not when the device comes back online. A late digit changes the channel.
- Nothing is awaited from it, so it raises no confirmation alarm.
- The volume must not move by itself either. A `set_volume` order is still confirmed by the reported level, and an unconfirmed one still raises its alarm, but it is never sent again late: neither within 5 minutes when the integration connects, nor within an hour when the device comes back.
- Power, source and mute keep the rules of spec 141.
- It adds no line to the activity feed, where a few presses would push out the useful lines. Power, source, volume and mute are still written.

### FR9 — Binding

A new `media_player` binds every point of the model by category, from the UI and from `POST /equipments` alike, under the aliases above, and the `generic` readings. Nothing else of its devices is bound, by either path: not the relay reading or the voltage of a plug, nor an order the model does not name. Existing equipments are left as they are: their owner adds what is missing from the equipment's page.

### FR10 — Disabled, edit mode, rights

A disabled media player opens its panel without controls. In edit mode the tile opens nothing. Rights do not change: whoever can switch the TV can use the panel.

### FR11 — On/off is the one of any equipment, and is not a wattage

A TV is on or off as a plug or a water heater is: one alias, `state`, for the reading and for the order. Its category is `on_off_state`, a boolean. `light_state`, which relays use for it today, is named after lamps and is not extended to one more type; moving the other types to `on_off_state` is a separate issue. `power` means watts, here as everywhere else:

- a plugin that files its on/off as a boolean `power` (SmartThings) keeps working: that reading is bound as `state`, category `on_off_state`; a numeric one keeps `power`. The type decides;
- the order and the reading have the same alias, so the order is confirmed as on any equipment, whatever their keys, also when it was held while the integration was away. A number never confirms a boolean order, even when the watts come from that same device;
- a metering plug bound beside the player follows the rule of every equipment: its command is bound too. The player's own takes the alias `state`, the plug's is `state_2` and is not taken for the player's on/off (amended by spec 264); the user docs say how to remove the plug's command and keep its measures. An automatic exception for one type was ruled out by the maintainer; a generic option on a plug would be a separate issue;
- every reader of a TV's on/off state (tile, panel, equipment page, zone page, intents) goes through one helper: the category `on_off_state` first, then a boolean `power` for a TV bound before this spec, never a number.

## Acceptance Criteria

- [x] A TV with every order shows the whole panel; one with power and volume shows those two; one with power alone keeps its tap.
- [x] Computer and phone: the tile opens the panel and sends no order; its button sends one order and opens nothing.
- [x] Every source declared by the plugin can be chosen, also while the TV is off.
- [x] Five quick taps on + send one `set_volume` order; with keys only, five `volume_up`.
- [x] A failed key is sent once, raises no confirmation alarm and leaves no line in the activity feed.
- [x] A key or a volume ordered while the integration or the device is away is not sent when it comes back; a power order still is.
- [x] A TV bound with a metering plug: `state` is the TV's on/off, `power` the watts; the tile follows the first, metering reads the second, and an on/off order is confirmed, also when the TV itself reports the watts.
- [x] A new TV binds the points of the model and only those, the same from the UI and from the API.
- [x] A Samsung TV bound before this spec keeps its power, its five sources and its mute.
- [x] No brand in the contract, the categories, the keys or the panel.
- [x] Keyboard and screen reader: every key has a spoken name; the tile's two actions are two separate buttons, on a phone and on a computer.

## Edge Cases

- **TV offline**: the tile and the panel say it, as for any equipment. The panel shows no source, level or mute: the last ones known are not the current ones (#1578). A level is then not set from − and +.
- **On/off not reported, or not yet**: the controls stay usable, and the panel shows the source and the channel.
- **Integration disconnected**: the order fails and the panel says why.
- **No source reported while on**: the state is « On », as today.
- **An app opens on its own error**: the TV reports it as the current source, and Sowel shows it as such.
- **A new app is installed**: it appears once the plugin has announced its list again and the page has reloaded the equipment.
- **An app removed since**: the plugin refuses the order; Sowel does not check a value against `enumValues`.
- **`set_volume` without bounds**: 0 to 100, by steps of 1.
- **Volume changed with the real remote while tapping**: the last value ordered wins, then the reported one is shown.
- **A metering plug added to a TV bound before this spec**: its boolean already holds the alias `power`, and nothing is renamed, as in spec 176, because recipes may use it. The TV keeps working; for its consumption to be read, the owner removes that reading and adds it again, which binds it as `state`.
- **Annex equipment** (spec 230): orders go to its box; the panel gives the reason of a failure.
- **Panel taller than the screen**: it scrolls, the header and the foot stay in view.

## Docs Delta

| Page (EN and FR)                                    | Change                                                                            |
| --------------------------------------------------- | --------------------------------------------------------------------------------- |
| `docs/user/dashboard.md` + `.fr.md`                 | Media players leave the « click anywhere » list; the panel; the tile's own button |
| `docs/user/equipments.md` + `.fr.md`                | The controls on the page of a media player                                        |
| `docs/technical/data-model/devices.md` (EN only)    | The four new categories                                                           |
| `docs/technical/data-model/equipments.md` (EN only) | The media player contract                                                         |
| `docs/technical/architecture.md` + `.fr.md`         | Orders never sent again                                                           |
| `docs/technical/api-reference.md` + `.fr.md`        | The same, for an intent                                                           |
| `docs/technical/plugin-development.md` + `.fr.md`   | What a media player plugin publishes                                              |
| `design-system/components/dashboard-widget.md`      | Row for the media player                                                          |
| `docs/specs-index.md` + `.fr.md`                    | Row 256                                                                           |

Screenshots to retake: to be checked when the pages are written.

## Points settled with the maintainer (#1589)

1. **Phone tile**: its on/off button departs from spec 255, for the reason given in FR2. Agreed.
2. **`media_channel`** was not in the issue. Without it the channel would travel as `generic`, which nothing may rely on. Agreed.
3. **Activity feed**: keys leave no line at all (FR8). Agreed.
4. **Late orders**: keys and volume are never sent again late (FR8). Asked by the maintainer.
5. **On/off**: one generic category for any equipment, `on_off_state`, under the alias `state` (FR11). Decided by the maintainer, who first asked for the answer of spec 246.
6. **A metering plug's command**: no automatic rule, a sentence in the user docs (FR11). Asked by the maintainer.
