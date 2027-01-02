# Spec 257 — Motorised window equipment type

**Status**: Draft (2026-12-27)
**Depends on**: spec 115 (awning: sibling type, family widget and zone commands), spec 190 (door:
sibling type, end-state rule, type change within the cover family)

## Context

A motorised window — a Velux roof window on io-homecontrol, a chain actuator on a skylight — is
driven by `OPEN` / `CLOSE` / `STOP` and a position, exactly like a shutter. Sowel has no type for
it, so it is created as a `shutter` and inherits what a shutter _is_:

- it counts in the zone's « n/total shutters » and is drawn among the shutters;
- it obeys `allShuttersOpen` / `allShuttersClose`, so « close all shutters » at night closes the
  roof windows too, and the `freecooling` recipe, which opens shutters before sunrise, would open
  them;
- its pill and buttons speak of a shutter.

The awning (spec 115) and the door (spec 190) had the same problem and were solved with a sibling
type that reuses the shutter categories and only changes the nature. This spec does the same for
windows, with zone commands like the awning's, because closing every window of a floor at once
(rain, leaving home) is a common need.

A real case: a TaHoma box exposes five Velux roof windows (`io:WindowOpenerVeluxIOComponent`,
`uiClass: "Window"`) next to sixteen roller shutters; a plugin publishes them with the shutter
categories, and today they can only be bound as shutters.

## Goals

1. A new equipment type `window`: a motorised window driven by `OPEN` / `CLOSE` / `STOP`, reporting
   a position and/or an end state.
2. Its own place everywhere a shutter has one: zone view group, zone aggregation and pill, Dashboard
   tile, detail page, a `windows` Dashboard family widget — never mixed with the shutters.
3. Zone commands `allWindowsOpen` / `allWindowsStop` / `allWindowsClose`.
4. An existing `shutter`, `awning` or `door` can be switched to `window` (and back) from its edit
   form, keeping its id, bindings, history and recipes.

## Non-goals

- No change to `shutter`, `awning`, `door`, `gate` or `pool_cover` behaviour, categories,
  aggregation or zone commands.
- No new data or order category: a window reuses `shutter_move`, `set_shutter_position` and
  `shutter_position`, like the awning and the door.
- No change to the window **contact sensors** (`contact_window`) or to the zone's `openWindows`,
  which counts them. A motorised window has its own counter (FR5); the two stay apart so a window
  with both a motor and a contact is never counted twice.
- No zone commands in the Home zone header (`ZoneCommands`): like the awnings', the window zone
  commands live on the `windows` Dashboard family widget, in button actions and in the API.
- No rain or wind logic: closing the windows on rain is a recipe's job.

## Functional requirements

### FR1 — Type `window`

- `"window"` joins `EquipmentType` (backend and UI) and `VALID_EQUIPMENT_TYPES`.
- Display name: « Window » / « Fenêtre ».
- Family: `openings` (with shutter, awning, door, gate, pool cover).
- It is candidate-based (`CANDIDATE_BASED_TYPES`) and builds its candidates exactly like `shutter`
  (same `shutter_*` key grouping and the same category-first fallback).

### FR2 — Bindings (the contract)

The door's contract (spec 190 FR2), unchanged:

| Alias      | Kind  | Category               | Required | Meaning                                                    |
| ---------- | ----- | ---------------------- | -------- | ---------------------------------------------------------- |
| `state`    | order | `shutter_move`         | yes      | `OPEN` / `CLOSE` / `STOP` (STOP shown only if offered)     |
| `position` | order | `set_shutter_position` | no       | 0–100 (0 = closed, 100 = fully open)                       |
| `position` | data  | `shutter_position`     | no       | 0–100 (0 = closed, 100 = fully open)                       |
| `state`    | data  | any enum               | no       | end state: `OPEN`, `CLOSED`, `OPENING`, `CLOSING`, `FAULT` |

The end-state word binds automatically under the same rule as a door's. `RELEVANT_DATA.window` /
`RELEVANT_ORDERS.window` feed the manual « add binding » list. Mode impacts treat a window like a
shutter or a door (Open / Close / position).

### FR3 — Window state

The door's rule (spec 190 FR3), shared: a `state` word first, then the position (`0` → closed,
anything above → open), otherwise unknown. For counting, « open » means _not proven closed_: open,
moving and fault count as open; unknown does not (it is counted in the total). A window open at
5 % is open: a roof window left ajar lets the rain in. **Amended by #1768**: an unknown window counts
as open and is drawn open, and « État inconnu » is no longer written.

### FR4 — Controls and wording

- Three buttons: « Ouvrir » / « Stop » / « Fermer », the shutter's arrows; Stop follows the
  existing rule (shown unless the move order's enum omits `STOP`).
- A position slider only when a position order is bound.
- A state pill, feminine in French: « Ouverte » / « Fermée » / « En mouvement » / « Défaut »
  (EN: Open / Closed / Moving / Fault). With a position but no state word, the pill follows the
  position (100 % → Ouverte, 0 % → Fermée, otherwise `n %`).
- Same surfaces as a door: zone row, equipment card, detail page, Dashboard tile (desktop and
  mobile) and its detail sheet.

### FR5 — Zone

- In the zone view, windows are listed in the « Ouvrants » / « Openings » section with the
  shutters, awnings and doors (the sections follow the families since spec 208). Their row keeps
  its state pill on every screen width (no state-aware row picto).
- `ZoneAggregatedData` gains `windowsOpen` and `windowsTotal`, counted over the zone and its
  descendants (FR3 rule). They are independent from `openWindows` (contact sensors); both stay.
- A zone pill (window icon + `n/total`) when `windowsTotal > 0`, highlighted when
  `windowsOpen > 0`.
- `windowsOpen` / `windowsTotal` are offered as zone sources to the publishers.
- Windows are not in any `allShutters*` / `allAwnings*` zone command.

### FR6 — Zone commands

- `allWindowsOpen`, `allWindowsStop`, `allWindowsClose`: `types: ["window"]`, order category
  `shutter_move`, values `OPEN` / `STOP` / `CLOSE`, acting on the zone and its descendants like the
  shutter and awning triplets (same endpoint `POST /api/v1/zones/:id/orders/:orderKey`).
- They appear on the `windows` family widget (FR7) and in the button actions picker, in a new
  « Windows » group (the picker offers the shutter triplet today); `allWindowsStop` is hidden there
  when a window in scope cannot stop, with the rule that already hides `allShuttersStop`.

### FR7 — Dashboard family widget `windows`

- `"windows"` joins `WidgetFamily`, with `WIDGET_FAMILY_TYPES.windows = ["window"]`.
- It is offered in « Add widget » like `shutters` and `awnings`: a per-zone tile with the
  `windowsOpen/windowsTotal` count and the Open / Stop / Close zone commands, and its detail sheet
  listing the zone's windows.
- The dashboard route accepts `family: "windows"`, and migration `058` recreates
  `dashboard_widgets` (as migration 029 did) so that its `family` CHECK lets `windows` through,
  and `awnings` with it: the dialog offered that family (spec 115) while the route and the CHECK
  refused it.
  The CHECK stays narrower than `WidgetFamily` for the families the dialog does not offer.
- With no window known to be open, the tile and the sheet say « Toutes fermées » only when each
  window is proven closed, and « État inconnu » as soon as one says nothing.

### FR8 — Icons

- List / type icon: Lucide `Grid2x2` (a four-pane window), both states; the state shows in the pill.
- Dashboard tile: a new `WindowIcon` picto, closed or open (sash tilted) by FR3.
- Family widget icon: `Grid2x2`.

### FR9 — Changing the type within the cover family

- `COVER_FAMILY_TYPES` becomes `shutter`, `awning`, `door`, `window`: the edit form offers the four
  for any of them, through the existing `PUT /api/v1/equipments/:id`.
- Order outcome tracking (spec 188) is available for a window, **off by default** like a shutter's
  (a window reports its position, not a separate end state).

## Acceptance criteria

- [ ] A `window` can be created from a device exposing `shutter_move` and a position; its `state`
      order and `position` order and data bind automatically.
- [ ] The window's tile, card, zone row and detail page show Ouvrir / Stop / Fermer and the FR3
      pill; a slider appears only with a position order.
- [ ] A zone holding a closed and an open window shows the windows pill « 1/2 »; its shutter pill and
      shutter counts, and `openWindows`, are unchanged by the windows.
- [ ] `allShuttersClose` on that zone sends nothing to the windows; `allWindowsClose` sends `CLOSE`
      to every window of the zone and its children, and to nothing else.
- [ ] A `windows` widget can be added to the Dashboard for a zone and drives its windows.
- [ ] An existing `shutter` can be switched to `window` from its edit form; id, bindings, history
      and the recipes that reference it are unchanged.
- [ ] EN and FR wording present; docs updated in both languages.

## Edge cases

- A window with neither a state word nor a position: pill hidden, counted in `windowsTotal`, never
  in `windowsOpen`.
- A window offline: counted like an offline door (the aggregator's existing rule).
- `allWindowsOpen` on a zone without windows: `executed: 0`, no error, as for the other triplets.
- A recipe slot restricted to `shutter` holding an equipment switched to `window` keeps running;
  the picker no longer offers it when the slot is edited (same caveat as spec 190). This is the
  point for roof windows: `freecooling` stops opening them once they are windows.
- A motor wired the other way round: the « invert direction » switch (spec 154) is offered for a
  window as for a shutter, since a window is in the shutter family of the UI (`isShutterFamily`).

## Docs delta

| Page (EN and FR)                                                   | Change                                                                    |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `docs/user/equipments.md` + `.fr.md`                               | Window row and paragraph under Openings; type change lists four types     |
| `docs/user/zones.md` + `.fr.md`                                    | Windows open/total in the aggregation table and the pill list             |
| `docs/user/dashboard.md` + `.fr.md`                                | The `windows` family widget                                               |
| `docs/technical/data-model/{equipments,zones}.md` (EN only, no FR) | `window` type; `windowsOpen` / `windowsTotal`; the zone commands          |
| `docs/technical/api-reference.md` + `.fr.md`                       | `window` in the action table; the three zone order keys; `windows` family |

Screenshots to retake: none required (no existing screenshot shows the changed surfaces).
