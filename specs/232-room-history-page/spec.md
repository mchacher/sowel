# Spec 232 — Room history page

**Status**: Implemented 2026-12-07, shipped in v1.94.0. Amends spec 231 before its release: the sheet becomes a page.

**Amended 2026-12-07 (after v1.94.0, tested on production):**

- Pills lose their outline: the strip reads as one line of readings again, as before v1.94.0, and a
  tap still opens the page. The History button leaves the title and the pill row and sits at the far
  right of the zone commands row (icon alone below 640 px, icon and label above), so it takes no width
  from the pills (mockup B, artifact « Pastilles et bouton Historique »).
- #1385: a curve is scaled on its own values; the humidity comfort band is drawn only where it falls
  inside that scale.

**Amended 2026-12-08 (maintainer's choice between two mockups, variant B):**

- Min and max are back, without labels on the plot. Each main curve marks its lowest and highest
  points of the window with a small ring; the values sit by the lane's name (« ↓ 20,1° ↑ 22,5° »),
  under it on a computer and at the right of the name line on a phone. A tap on a value moves the
  cursor to that point. The tiles carry the same two values under the cursor value. A flat curve,
  a detail lane and a band have none. Variant A (labels above the peak and under the trough, in a
  kept margin) was turned down: 30 px more per curve.
- The setpoint's dashed line is named at its right end (« consigne 20,0° »), so it is not read as a
  min line.
- « Détail » is no longer a blue link beside the name: the name itself is the toggle, with a chevron
  and the number of equipments (« › Température 2 »). Names are HTML over the plot, not SVG text.

**Amended 2026-12-22 (one row per measure, no tiles; mockup A, then captures of the real page):**

The page was hard to read, on a phone first: eight tiles repeated the names of the lanes and pushed
the first curve to mid-screen, values were cut (« mouveme… », « 21,… » on a tablet), scale and
setpoint labels sat on the curves, and the cursor time left the screen on scroll. At every width:

- **No tiles.** The name line above each lane carries the name (with a chevron when it opens a
  detail; the count moves to the accessible name), the value at the cursor, and ↓ and ↑ for a curve.
  The value is the live one while the cursor is on now. It is never cut.
- **The time axis is on top** of the plot card, with the cursor time as a chip, and stays under the
  top bar while the lanes scroll. The chip and hint row above the tiles is gone.
- **A lane holds its curve, the night, the setpoint and the two rings.** No area fill, comfort band
  or lane background; the cursor line stays inside the lanes, off the names. The green humidity
  band of #1385 goes with them: nothing on the page said what it was.
- **The setpoint's name** goes where the curve leaves room, on the current setpoint's own stretch
  (under the line, else above, sliding left); with no room it is left out.
- **Detail lanes carry their value** at the cursor, and share one scale: on scales of their own,
  sensors at 19° and 23° drew the same curve.
- **Header**: back, title and period, and the window between its two arrows. The zone name is not
  repeated: the top bar has it.
- The group of the tapped pill is the first lane, a band included.

From 1024 px (`lg`, where the sidebar appears): the scale has a gutter on the right with light
gridlines, the values line up after the names, two text sizes only (14 px for the name and the
value, 12 px for the rest), and the rule is written (« moyenne de 3 »). Below: no scale, the value at
the right end in `text-lead`, the window on a line of its own; under a 290 px plot, ↓ and ↑ give way.
Under a 520 px plot, a tick every 6 h rather than 3, and weekdays without their number.

Turned down: mockup B (one large curve, the other measures as a list), which loses the comparison
between lanes; a name column on the left on a computer, a quarter of the width and mostly empty.

- [x] AC11: no tile at any width; every lane shows its whole value at the cursor.
- [x] AC12: scrolling the lanes keeps the axis and the cursor time on screen.
- [x] AC13: no text but the setpoint's name is written on a lane, and it does not cover the curve,
      over 24 h and 7 d.
- [x] AC14: at 320 px there is no horizontal scroll; in English every line fits.
- [x] AC15: with several sensors of a kind, each detail lane shows its value, all on one scale.

The body below is the spec as shipped; where it describes pill outlines, the button by the title, the
tiles or the label column, the amendments above supersede it.

## Context

Spec 231 opens the room history in a centred modal (bottom sheet on a phone). Tested on a shadow of
production on 2026-12-07, the maintainer found the modal « weird »: it reads as one more card pasted
on the page, the group chips repeat the lane names, hatched bands for groups never recorded take
more room than the data, the luminosity curve breaks into fragments, and the number under a lane
name (last recorded value) differs from the pill (live value). A polished modal (mockup v3) did not
convince either.

Three directions were then drawn (UX artifact « Historique de pièce, trois pistes », 2026-12-07):
a right-hand panel, a page with a fixed readout, a story of the day. The maintainer picked
**direction B, the page**, with the cursor opening on « now », the entry points of the artifact, and
asked that its visual charter be followed closely.

## Goals

1. The room history is a **page of its own** (`/home/:zoneId/history`), reached from the room page
   and left with the back gesture, like any other page.
2. A **fixed readout** at the top (one tile per group, value at the cursor) replaces values floating
   in the plot: nothing covers the curves.
3. The page reads well with two groups as with ten, on a 390 px phone as on a desktop.

## Non-Goals

- The « story of the day » sentences (direction C). They can come later as a line above the tiles.
- Any change to the API, the aggregation rules, the categories historized by default (spec 231
  stands for all of these).
- The history writer dropping a value that follows a write by less than 30 s (found during the
  test: a shutter's final position went missing). A separate issue.
- Live update of the page while it is open (as in 231: reopening or changing period refreshes).

## Behaviour

### Entry points

1. **A pill.** On the room page, a pill whose group has a series opens the page with that group
   first (`?group=<key>`). Such pills carry a thin outline
   (`border border-border`) so they read as touchable; a pill without history keeps no outline and
   keeps its current behaviour (#1140 offline names line).
2. **A « History » button** in the room header, shown when at least one group of the room has a
   series. From 1024 px: icon (clock) and label next to the zone title. Below 1024 px, where the
   title lives in the top bar: an icon-only button (36 px, `aria-label`) at the right end of the pill
   strip row. It opens the page with no group highlighted (the first group comes first).
3. **The address.** `/home/:zoneId/history?group=temp` can be bookmarked or shared. An unknown or
   missing `group` highlights nothing; an unknown zone shows the existing « zone not found » state.

Leaving: the browser back gesture, the « ‹ Bureau » link above the title, or the breadcrumb, which
reads « Home › … › Bureau › History » on desktop.

### Layout (artifact direction B, validated 2026-12-07)

Desktop (≥ 640 px), inside the usual app shell (sidebar, top bar):

- **Header row**: on the left a back link « ‹ {zone} » (`text-small`, primary ink) above the title
  « History » (`h1`, 28 px); on the right the window text (« hier 21:08 → aujourd'hui 21:08 »),
  back and forward arrows, the `24 h | 7 j` segmented control.
- **Cursor row**: a chip with the cursor time (« aujourd'hui 07:30 », filled primary, white text)
  and a hint « Glisser sur le tracé pour déplacer le curseur » in `text-caption` tertiary.
- **Tiles**: one tile per group with data, on one row (as many columns as groups, at least 4 on
  desktop). A tile is a card (surface, 10 px radius, no border) with: a coloured 8 px square and the
  group name (`text-caption`, secondary); the value at the cursor (`text-lead` 16 px, semibold);
  a sub-line (`text-caption`, tertiary): the setpoint for temperature (« consigne 20 °C »),
  « moyenne de {n} », « somme de {n} » (power) or « max de {n} » (CO₂) when several equipments make the value, empty otherwise. The tapped pill's tile comes first, with no other marking (a ring was
  tried and dropped: it said nothing the order did not).
- **Plot card**: one card (surface) holding the lanes: labels in a left column (150 px, group name
  `text-caption`, « Détail » / « Replier » link in
  primary ink for groups with several equipments), the plot to the right on the full remaining width.
  No value is printed in the label column or over the lanes.
- **Footnote** under the card: « Pas encore d'historique : Présence, Lumières » for groups the room
  has equipments for but no point in the window (see Empty groups), and the offline line of 231.

Phone (< 640 px):

- **Header bar**: back button (chevron), title « Historique » with the zone name under it in
  `text-caption`, then arrows and the segmented control on the right.
- **Cursor row**: the chip and the window text.
- **Tiles**: 2 columns when the room has 3 groups or fewer, 3 columns otherwise; with more than 3
  groups the tiles drop the sub-line.
- **Plot card**: lane labels move above each lane (label on the left, « Détail » next to it), the
  plot takes the full card width; hour ticks every 6 h.
- The bottom tab bar stays visible (the page is part of « Maison »).

### Lanes (changes from 231)

- Order, groups, aggregation rules and « Détail » are those of spec 231. The highlighted group still
  moves to the top of its kind.
- **Series colours** (artifact charter, new tokens in light and dark): temperature orange, humidity
  blue, luminosity light blue, presence green, lights amber (on), heating comfort as a warm tint with
  its label in the band, eco as a neutral tint with its label, shutters slate. Curves keep a 10 %
  area fill under the line. The setpoint is dashed in the temperature colour.
- **Heating band** carries the mode's name inside each segment wide enough (« Confort », « Éco »),
  plus the setpoint when the segment is wider than 110 px.
- **Luminosity** holds its last value until the next point (stepped) and up to the data end, so it
  no longer breaks into fragments: it is written on change only (5 % deadband). It starts at its first
  point inside the window (the sensors re-send at least about hourly, so the gap at the start stays
  short; the API is unchanged). Its log gridlines (100, 1 000…) are labelled inside the lane at the
  left edge, on a surface-coloured halo so the curve never covers them.
- **Night** shading stays, as a faint overlay over every lane.
- Min/max labels of 231 are dropped (the tiles and the cursor give the values).

### Empty groups

A group whose series all have no point in the window is **not drawn**: it is listed once in the
footnote « Pas encore d'historique : … ». The hatched band of 231 is removed. A band that started
recording inside the window is drawn from its first known state, with the part before left empty
(no hatching).

### Cursor

- The page opens with the cursor on **now** (the window end, which is now on the current window).
- Hover (desktop) or touch and drag (phone) moves it; it **stays where it was left** (no reset on
  leaving the plot). A click or tap places it.
- The cursor is a vertical primary-ink line across every lane, with a dot on each curve, and a chip
  on the time axis carrying its time; the axis tick under the chip is hidden.
- Changing period or window puts it back on the window end.

### Tile values

- At the cursor, each tile shows the group's aggregate value (231 `valueAtCursor`): curves
  interpolated, shutters stepped (« fermé » / « ouvert » when the rounded mean is 0 / 100 %, as on the pill, else « 48 % »),
  bands as their state word (« présent, 2/2 », « 1/2 allumée », « Confort »), « pas d'historique »
  before a band's first state.
- **While the cursor is on now** on the current window, the tiles whose group has a live zone value
  show that live value, the same as the pill: temperature, humidity, luminosity, power, presence,
  lights, shutters (mean position). The other groups show their value at the cursor.

### Periods and navigation

Unchanged from 231 (24 h raw, 7 d hourly curves and raw states, back arrow bounded by the raw
retention, forward disabled on the current window).

## Edge cases

- **Direct link to a zone with no series**: the page shows the header and « Aucun historique pour
  cette pièce » (the 231 empty text); the History button is not shown on such a room.
- **Direct link while InfluxDB is disconnected**: the API answers an empty result; same empty state.
- **`group` naming a group with no data**: nothing is highlighted.
- **Very long zone name** on the phone header: truncated with an ellipsis.
- **Seven groups or more on a phone**: tiles wrap on several rows of 3; the plot card follows.
- **Load error**: the 231 error text in place of the tiles and plot, the header still usable.

## Acceptance criteria

- [x] AC1 — Tapping the temperature pill of a room opens `/home/:zoneId/history?group=temp`, with
      the temperature lane and tile first; the back gesture returns to the room.
- [x] AC2 — The « History » button opens the page; it is absent from a room with no series.
- [x] AC3 — Pills with history open the page; pills without keep their behaviour (no outline since the amendment).
- [x] AC4 — On opening, the cursor is on now and the tiles of temperature, humidity, luminosity,
      power, presence, lights and shutters equal the pills.
- [x] AC5 — Moving the cursor updates every tile; leaving the plot keeps the cursor where it is.
- [x] AC6 — A group with no point in the window is absent from tiles and lanes and named in the
      footnote; no hatched band anywhere.
- [x] AC7 — The luminosity curve is continuous over a day where the sensor only writes on change.
- [x] AC8 — The heating band shows « Confort » / « Éco » inside its segments.
- [x] AC9 — The page renders in light and dark themes with the new series colours, and at 390 px
      with no horizontal scroll.
- [x] AC10 — The modal of 231 and its group chips are gone.

## Docs delta

| Page                             | Change                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `docs/user/zones.md` + `.fr.md`  | « Room history » section rewritten: a page reached from a pill or the History button, tiles at the cursor, cursor on now, empty groups in the footnote. Screenshot retaken (EN, FR). |
| `docs/specs-index.md` + `.fr.md` | Row 232; row 231 says its sheet was replaced by 232 before release.                                                                                                                  |

No API, data model or architecture change: `docs/technical/*` untouched.
