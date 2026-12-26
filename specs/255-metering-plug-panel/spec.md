# Spec 255 — A metering plug's tile opens a panel

- **Status**: implemented, unreleased
- **Issue**: #1550 (both questions settled by the maintainer on 2026-12-25)
- **Amends**: spec 034 (« Tap = action » for `switch`), spec 201 (no panel for sockets)
- **Related**: spec 129 (metering plugs), spec 196 (corner sign of a tap), spec 252 (camera tiles)

## Context

A plug that measures power is a `switch` with a `power` or `energy` reading, often `voltage` and `current` too (spec 129). On the dashboard, a click or a tap anywhere on its tile switches it. There is no way to look closer at what it draws, and a stray tap cuts an aquarium pump or a freezer without a word.

Spec 034 chose the direct tap before metering plugs existed. Thermostats (#1432), sensors (#1486) and cameras (spec 252) have since moved to a panel.

## Goals

1. Look closer at what a plug draws, from its tile.
2. A stray tap never cuts what a metering plug feeds.
3. Nothing changes for the plugs that measure nothing.

## Non-Goals

- Plain plugs, lights, water heaters, valves and the other on/off types: a tap still switches them.
- The timed tile of a plug: it still arms its timed command.
- A confirmation before switching, like the one of gates (spec 146).
- The power on the tile itself.

## Functional Requirements

A **metering plug** is a `switch` for which `isMeteringSwitch` is true.

### FR1 — Click on a computer

On a computer, a click on the tile opens the panel. The on/off button of the tile still switches at once and does not open it. The title still leads to the equipment page.

### FR2 — Tap on a phone

On a phone, a tap opens the same panel and the corner sign is **›**. The tile carries no on/off button and never switches the plug.

### FR3 — What the panel shows

The panel shows, from top to bottom: the drawing of the plug with its state; the on/off button; the live measures (power, voltage, current, power factor); the energy totals; the link to the equipment page. The measures come first because the panel is at most 60 % of the screen, and the power is what one opens it for. Both are the sections of the equipment page: only what is bound or computed shows, and an old reading gives way to a dash with its age (spec 175).

### FR4 — Mode of a recipe

The mode pill of a recipe that drives the plug (spec 201) sits beside the panel's title, as in every other panel. It can now be changed from there on a phone.

### FR5 — No button when it cannot act

A disabled plug, or one without an on/off order, opens its panel without the button.

### FR6 — Edit mode

In edit mode a click or a tap on the tile does nothing. On a computer its nested controls stay live, as on every other tile (spec 201).

### FR7 — Every metering plug

It applies to every metering plug, with no option on the equipment.

## Acceptance Criteria

- [x] Computer: a click on the tile opens the panel and sends no order; the button sends one order and opens nothing.
- [x] Phone: a tap opens the panel and sends no order; the sign is ›.
- [x] The panel's button sends one order and the state follows.
- [x] A plain plug behaves as before on both.
- [x] Edit mode, disabled plug, plug without an order: as FR5 and FR6.

## Edge Cases

- A plug whose `power` is a boolean measures nothing: it stays a plain plug (#523).
- The plug is offline: its status shows beside the title, as in a sensor's panel, and the measures behave as on its page.
- The plug belongs to an annex that does not answer: the panel says why the order failed (spec 230), as the equipment page does.
- No energy total yet (no history database, or a new plug): that section is absent.
- The measures are taller than the panel: they scroll, the page link stays in view.

## Docs Delta

| Page (EN and FR)                               | Change                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `docs/user/dashboard.md` + `.fr.md`            | Click anywhere: metering plugs excepted; the new panel; mode pill on a phone; the › sign |
| `design-system/components/dashboard-widget.md` | Row for the metering plug                                                                |
| `docs/specs-index.md` + `.fr.md`               | Row 255                                                                                  |

Screenshots to retake: none.
