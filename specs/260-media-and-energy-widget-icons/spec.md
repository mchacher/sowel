# Spec 260 — Widget icons for audio and home energy equipment

- **Status**: implemented, unreleased
- **Related**: #318 (custom widget icon), #876 (air compressor and 3D printer icons), #910 (custom icons follow their equipment), spec 149 (widget presentation), spec 246 (washing machine)

## Context

A dashboard widget can wear a hand-picked drawing instead of its type's default icon. The picker has drawings for lights, shutters, gates, sensors, the pool, plugs and a few machines, but none for the equipment of a home cinema or of a home energy system:

- A home cinema amplifier (an AV receiver, a `media_player`) wears a television on its tile: the type default, and there is nothing closer to pick.
- A second zone of that receiver, feeding outdoor speakers, wears the same television.
- A house battery (a `ups`, spec 156) wears Lucide's `BatteryCharging`, whatever its level and whatever is picked: the UPS tile on a computer does not read the widget's icon at all.
- The battery inverters (a `sensor` that reports their readings) wear the generic multi-sensor drawing.

## Goals

1. Four new drawings in the picker: an AV receiver, a loudspeaker, a house battery, an inverter/charger.
2. The house battery drawing shows how full the battery is and whether it is charging or discharging, from the equipment's live state.
3. A UPS widget honours the picked icon on a computer, as it already does on a phone.

## Non-Goals

- No change to a type's default icon: a `media_player` keeps its television, a `ups` its `BatteryCharging` until an icon is picked.
- No video projector drawing: no projector is an equipment yet.
- No new equipment type, binding, order or backend change. The `icon` field of a widget exists since #318.
- No change to the equipment pages, the UPS panel or the equipment lists.

## Functional Requirements

### FR1 — AV receiver drawing (`av_receiver`, « Ampli home cinéma »)

A wide receiver seen from the front: front display, large volume knob, a row of small buttons, feet. Offered first on `media_player`. Off: illustration ink, display dark. On: amber, the display lit, with the soft halo the other running drawings use.

### FR2 — Loudspeaker drawing (`speaker`, « Enceinte »)

A floor-standing cabinet with a tweeter and a woofer. Offered first on `media_player`. Off: illustration ink. On: amber, halo, sound arcs beside the cabinet.

### FR3 — House battery drawing (`house_battery`, « Batterie maison »)

A rack of three stacked battery modules, each with its status light, the shape of the usual 48 V home batteries. Offered first on `ups`.

- **Level**: the modules fill from the bottom in proportion to the charge (`battery` category, 0–100 %). The fill is clamped to 0–100. With no charge reading, the modules are drawn empty and no level is invented (`data-level` absent).
- **Level in figures**: the charge is also written beside the rack, rounded to the percent, the figure large and the « % » small so that it stays readable where the drawing is smallest (about 60 px on a phone card). The tile's own rows also give it: the user asked for the figure on the drawing itself. No figure without a charge reading.
- **Charging**: a lightning badge, amber tone.
- **Discharging**: a downward arrow badge, amber tone; the badge gives way to the flow arrow when there is one, so that two down arrows never stack.
- **Current**: when the UPS reports its battery current (FR6), an arrow beside the rack points up while charging and down while discharging; its stroke grows with the current, from 1.2 at rest to 4 at the battery's rated current. With no current reading, no arrow.
- **Neither**: illustration ink, no badge.
- **Severity**: the UPS tile's own rule (`upsSeverityOf`) wins over the amber: a `warning` status (on battery, bypass) draws the warning ink, an `error` status (low battery, overload, output off) the error ink. The badges stay, so the shape still says what the battery does; the tile words the status beside it.

### FR4 — Inverter/charger drawing (`inverter_charger`, « Onduleur / chargeur »)

A wall-mounted box with a small display, an AC sine on one side and a DC sign on the other. Offered first on `sensor` and `ups`. It takes the usual `on` flag: amber and halo when on, illustration ink otherwise. On a sensor tile, which carries no on/off state, it rests in the illustration ink.

### FR5 — The UPS tile honours the picked icon

On a computer, the UPS tile draws the picked drawing in place of `BatteryCharging`, 80 px wide (smaller than the 120 px of the other drawn tiles, so that the status line and its three rows still fit in the card), and keeps its status line and rows. A key no longer in the registry keeps today's icon and size. On a phone it already does (`renderWidgetStateIcon`), but the drawing receives no level: both surfaces now hand the drawing the same state, read by one function from the equipment:

| Prop | Source |
| --- | --- |
| `chargePct` | `battery` category, number or `null`; named apart from the `level` of covers and thermostats, so that no other drawing reads it as its position |
| `charging` | the battery current when reported (FR6), else the `charging` alias / `CHRG` flag (`readUpsBindings`) |
| `discharging` | the battery current when reported (FR6), else `isOnBattery(status)` |
| `currentA` | battery current (FR6), number or `null` |
| `ratedCurrentA` | the rated current in the direction of the flow (FR6) |
| `severity` | `upsSeverityOf(status)` |
| `on` | `charging` or `discharging`, so that any other drawing picked for a UPS lights up while the battery works |

With no icon picked, both surfaces draw exactly what they draw today.

### FR6 — Battery current

The battery current is the UPS binding with alias `battery_current`, in A, positive while charging, negative while discharging: the same reading as spec 259, read by alias for the same reason (the `current` category alone does not say which current it is). Missing, `null` or not a number: no current.

- When it is reported, its sign decides: at least +0.1 A is charging, at most −0.1 A discharging, in between neither (the « 0 A » of spec 259). The current wins over the status, as in spec 259: on battery, solar behind the inverter can still charge the battery. Without a current reading, on battery (`isOnBattery`) counts as discharging.
- The arrow's stroke follows |current| ÷ rated current, clamped to 0–1. The rated current is the binding with alias `max_charge_current` while charging and `max_discharge_current` while discharging (a battery BMS reports both), else 100 A.

## Acceptance Criteria

- [x] The picker of a `media_player` widget offers « Ampli home cinéma » and « Enceinte » before the other icons.
- [x] The picker of a `ups` widget offers « Batterie maison » and « Onduleur / chargeur » first; a `sensor` widget offers « Onduleur / chargeur » first.
- [x] A media player tile with the receiver or the speaker picked lights up when the player is on, and rests when it is off, on a computer and on a phone.
- [x] A UPS tile with « Batterie maison » picked shows the live charge level, a lightning badge while charging, a down arrow while on battery, on a computer and on a phone.
- [x] A UPS tile with no icon picked is unchanged.
- [x] The house battery writes its charge in figures and, when the UPS reports `battery_current`, draws a flow arrow up or down whose stroke grows with the current; a battery that discharges on mains (negative current) reads as discharging.
- [x] The dashboard user page (EN and FR) names the new drawings.

## Edge Cases

- Charge reading missing, `null`, a string that is not a number: empty modules, no `data-level`.
- Charge out of range (−5, 130): clamped to 0 and 100.
- Charging and on battery at once (a contradictory integration): the discharge wins, since the load is on the battery.
- Positive current while on battery (solar charging during a grid outage): charging, arrow width from the charge rating; the status keeps its own colour.
- Current above the rated current: stroke clamped at 4. Rated current 0, negative or missing: 100 A.
- Current between −0.1 and +0.1 A: neither charging nor discharging, no arrow, whatever the `charging` flag says.
- Offline UPS: the offline tile (#1588) is drawn instead, as today.
- « Batterie maison » picked for another type (it is offered under « Other icons »): it receives no charge, whatever level or position that type has, and draws empty modules; it charges (badge, amber) while the type's `on` flag is true.
- Another drawing picked for a UPS (a cover, a shutter): it receives no position from the charge.
- « Ampli home cinéma » picked for a sensor: no state, rests in illustration ink.

## Docs Delta

| Page (EN and FR) | Change |
| --- | --- |
| `docs/user/dashboard.md` + `.fr.md`, « Custom labels and icons » | Name the new drawings (receiver, speaker for a media player; house battery with its level in figures and its current arrow, inverter for a UPS or a sensor); a UPS tile follows the picked icon too; the `battery_current` reading the arrow needs. |

Screenshots to retake: none (the page has no screenshot of the picker).
