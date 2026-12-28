# Spec 231 — Room history sheet

**Status**: Implemented 2026-12-07. Amended 2026-12-28 (#1381, below).

## Amendment 2026-12-28: Climate, with the air conditioners (#1381)

- The group « Heating » becomes « Climate » (`climate`), and takes the thermostats: one band each,
  from the run state (`on_off_state`, spec 176) and the mode (`operation_mode`, spec 177).
- Filled while the unit runs, whatever its mode, and counted with the heaters in « 2 of 3 ». Colour:
  the warm tint of comfort for heat, a new blue tint (`--room-cool-*`) for cool, the grey of eco for
  auto, dry, fan and an unknown mode, which do not say whether the room is warmed or cooled.
- A thermostat without a mode is a stove and reads « Heat ». A mode without a run state (a radiator
  valve) runs unless it is `off`.
- The mode is historized by default, by its category or by the core alias `operationMode` alone:
  some plugins still publish it as `generic`. It is encoded with `OPERATION_MODE_VALUES`, so that its
  index does not move when a unit's list changes; a mode with words of its own keeps its list.
- A state is recorded on change only, and the raw bucket keeps seven days: a unit left heating all
  winter has nothing left to read. A state series that comes back empty (any band, not only the
  climate) is drawn from the current value, held since the binding's `lastChanged`.
- The room's band shows the warmest mode, then a running thermostat, then eco, frost-free and off.

## Context

A zone's pill strip shows the live temperature, humidity, luminosity and presence, with a 24 h
sparkline next to the first three (desktop only). The sparkline is a trend, nothing more: no axis,
no time, no way to read a value at a given hour or to look at yesterday. To understand a room
(« did the heater follow the presence? », « why was it 18 °C at 7 am? ») the user has to open
each equipment's page or build a chart in Analyse, one series at a time.

A check of a production installation (2026-12-07) found that what would explain a room is not
even recorded: temperature, humidity, luminosity and shutter position are historized by default,
but motion, light and heater on/off state, pilot-wire mode and door or window contacts are not
(`CATEGORY_DEFAULTS_ON`, `src/shared/history-defaults.ts`). The activity feed cannot stand in for
them: it keeps 200 items, seven to eight hours in a busy room.

## Goals

1. A click or tap on a zone pill opens a **room history sheet**: every recorded series of the
   room on one shared time axis, curves on top, state bands below, one cursor reading them all at
   the same time.
2. The states that explain a room (motion, lights, heaters, doors and windows) are **historized by
   default**, so the bands have data.
3. Two periods, the last **24 h** and the last **7 days**, and arrows to step back inside the seven
   days the raw data is kept.

## Non-Goals

- Periods past seven days (30 days, a year): past the raw retention, bands would turn into hourly
  rates. A later spec if wanted.
- Sub-zones: the sheet shows the zone's own equipments, as the sparklines do. A parent zone with no
  equipment of its own gets the empty state (see Edge cases). **Amended by spec 235**: the history
  includes the sub-zones.
- Recipe attribution on the bands (« by Presence heating »). The activity feed has it; bands do not.
- Backfilling history for the newly historized categories: recording starts at the update.
- Saving the sheet as an Analyse chart, exporting data.
- Changing the sparklines themselves.

## Behaviour

### Opening

- Every pill of the strip that has a matching series opens the sheet: temperature, humidity,
  luminosity, motion, lights, shutters, doors, windows, power. Desktop and phone alike, the whole
  pill is the target (keyboard: a `button`, Enter or Space).
- The pill clicked decides the **highlighted series**: its group comes first and its value is the
  one shown largest in the label column.
- A pill marked offline (spec 116, #1134) no longer toggles the names line under the strip: it opens
  the sheet like the others, and the sheet names the offline equipments in its header
  (« Offline: PIR 2 »). The names line under the strip is removed.
- A pill of a category with no series in the zone (a power pill fed only by sub-zones, for
  instance) is not a button, as today.

### Layout (validated mockup, 2026-12-07)

- Desktop: a centred sheet over a dimmed page, up to 960 px wide. Phone (< 640 px): a bottom sheet,
  full width, up to 90 % of the height, scrolling.
- Header: room name, period control `24 h | 7 d`, back and forward arrows, the window
  (« Yesterday 15:30 → today 15:30 »), close button. Escape and a click on the backdrop close it.
- Group chips under the header, one per group present (`T°`, `RH`, `Lux`, `CO₂`, `Power`,
  `Presence`, `Heating`, `Lights`, `Openings`, `Shutters`): a click hides or shows the group.
  Not remembered between openings.
- One shared time axis for all lanes, ticks every 3 h (24 h) or every day (7 d); every 6 h on a
  phone. Night (sunset to sunrise of the zone's location) is a light background across all lanes.
- Label column on the left (150 px desktop, 118 px phone): the lane label and, for a curve, its
  value at the cursor (or the latest value when there is no cursor), in `text-title`.

### Lanes

Each group shows **one aggregated lane for the room** by default, computed with the zone's own
rules (spec 007). A « Detail » toggle on the group's label expands it into one lane per equipment
under the aggregate; collapsed again on the next opening. A group with one equipment shows no toggle.

| Group    | Source categories                                                  | Aggregate lane (default)                                                                                  | Detail lanes                 |
| -------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ---------------------------- |
| T°       | `temperature` (+ `setpoint` of the zone's thermostats and heaters) | Mean of the sensors, light fill; setpoint dashed; min and max labelled                                    | One line per sensor          |
| RH       | `humidity`                                                         | Mean; comfort band 40 to 60 % in green, faint                                                             | One line per sensor          |
| Lux      | `luminosity`                                                       | Mean, **log scale** (1, 10, 100, 1 000 gridlines)                                                         | One line per sensor          |
| CO₂      | `co2`                                                              | Max (the worst reading is the one that matters)                                                           | One line per sensor          |
| Power    | `power` of the zone's meters                                       | Sum                                                                                                       | One line per meter           |
| Presence | `motion`                                                           | One band, filled while any sensor detects motion (OR)                                                     | One band per sensor          |
| Heating  | `pilot_wire_mode`; `light_state` of `heater` equipments            | One band, the warmest mode among the heaters (comfort > eco > frost-free > off); « 2 of 3 » at the cursor | One band per heater          |
| Lights   | `light_state` of `light_*` equipments                              | One band, amber while any light is on; « 2 on » at the cursor                                             | One band per light           |
| Openings | `contact_door`, `contact_window`                                   | One band, filled while any contact is open; « 1 open » at the cursor                                      | One band per contact         |
| Shutters | `shutter_position`                                                 | Mean position, stepped                                                                                    | One stepped line per shutter |

- Aggregates are computed in the UI from the per-equipment series the API already returns, so the
  detail costs no second request. Curves are aligned on a common grid (raw: 5 min buckets; 7 d: the
  hourly points) before the mean, sum or max; a sensor with no point in a bucket is left out of it.
- Heater states follow spec 217: a relay on the pilot wire reads ON as eco and OFF as comfort; a
  pilot-wire module reads its `pilot_wire_mode`, and its on/off `state`, if any, is left out.
- Curves come first, bands after, in the order of the table; the highlighted group moves to the top
  of its kind.
- A band row's label sits inside the row, its group name above the rows.
- Amber is for « on / running » only (design system); motion uses the primary ink.

### Cursor

- Hover (desktop) or touch and drag (phone) moves a vertical cursor across all lanes. The header
  shows its time (« Today 04:33 »), each curve label its interpolated value, each band row its state
  (« motion », « calm », « on », « off », « eco »…).
- Leaving the plot clears the cursor; the labels go back to the latest values.

### Periods and navigation

- 24 h: the last 24 hours, raw points for every series.
- 7 d: the last 7 days, hourly mean for curves, raw states for bands and shutters.
- Back arrow: moves the window one period earlier, disabled when the window would start more than
  7 days ago (raw retention). Forward arrow: disabled on the current window. Switching period
  returns to the current window.

### Historized by default

`motion`, `light_state`, `pilot_wire_mode`, `contact_door` and `contact_window` join
`CATEGORY_DEFAULTS_ON`. A binding forced off by its owner stays off; forced on stays on. These
series are written on change only (the writer already forces a write on boolean and enum
transitions), so the added volume is small. The equipment page's history settings show the new
default with no other change, since they read the same function.

## Edge cases

- **No InfluxDB connected**: pills keep their current behaviour (not buttons); the sheet is never
  offered.
- **A series with no point in the window**: its lane is drawn with « No data » in the plot area.
- **A band series that started recording after the window start** (the first days after the
  update): the part before the first known state is hatched, labelled « no history » once.
- **Zone with no historized series of its own** (a parent zone): no pill opens the sheet.
- **A sensor offline for part of the window**: the curve breaks over gaps longer than 3× the
  series' median interval rather than drawing a straight line across.
- **Equipment moved to another zone during the window**: its points before the move carry the old
  `zoneId` tag and are not shown; the sheet shows the zone's current equipments over their whole
  history in it. Accepted.
- **Disabled equipment**: not listed.
- **Many lanes** (a living room with 8 lights): one aggregated lane by default; the detail is not
  capped and the sheet scrolls.
- **Enum states other than on/off** (pilot-wire): label at cursor is the mode's own label.
- **DST change in the window**: ticks follow local time, the axis stays linear in real time.

## Acceptance criteria

- [x] AC1 — Clicking the temperature pill of a zone opens the sheet with the temperature group
      first and the last 24 h shown.
- [x] AC2 — On a phone, tapping any pill with a series opens the bottom sheet.
- [x] AC3 — The cursor shows, at one time, every curve's value and every band row's state.
- [x] AC3b — A room with two motion sensors shows one Presence band (OR) by default; « Detail »
      adds one band per sensor; a group with a single equipment has no toggle.
- [x] AC4 — `7 d` shows hourly-mean curves and raw state bands over 7 days.
- [x] AC5 — The back arrow steps one period earlier and is disabled past 7 days; forward is
      disabled on the current window.
- [x] AC6 — A newly created motion, light, heater or contact binding is historized without any
      setting; one forced off is not.
- [x] AC7 — A band started after the window start is hatched before its first state.
- [x] AC8 — An offline pill opens the sheet and the sheet names the offline equipments.
- [x] AC9 — Luminosity is drawn on a log scale; humidity shows the 40–60 % comfort band.
- [x] AC10 — `GET /api/v1/history/zone/:zoneId` refuses a window longer than 7 days or starting
      before the raw retention with 400.

## Docs delta

| Page                                         | Change                                                                                                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/user/zones.md` + `.fr.md`              | Status header section: a click on a pill opens the room history sheet; what it shows, periods, cursor; offline names now in the sheet. One new screenshot (Bureau-like room, desktop) in both languages. |
| `docs/user/equipments.md` + `.fr.md`         | Historization paragraph (« historized by default based on its category »): add motion, lights, heater state, pilot-wire mode, door and window contacts to the examples.                                  |
| `docs/technical/api-reference.md` + `.fr.md` | New row `GET /api/v1/history/zone/:zoneId`.                                                                                                                                                              |
| `docs/release-notes.md` + `.fr.md`           | Written at release (sowel-release), not here.                                                                                                                                                            |
