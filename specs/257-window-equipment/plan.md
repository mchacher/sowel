# Implementation Plan — Spec 257

## Slices

### Slice A — Core

- [x] A.1 — `window` in the type unions, `VALID_EQUIPMENT_TYPES`, `CANDIDATE_BASED_TYPES`, the
      shutter candidate branch (door end-state rule), cover family, order outcome types
- [x] A.2 — zone aggregation `windowsOpen` / `windowsTotal`
- [x] A.3 — zone orders `allWindowsOpen` / `allWindowsStop` / `allWindowsClose`
- [x] A.4 — widget family `windows` (route `VALID_FAMILIES`, migration 058)

### Slice B — UI

- [x] B.1 — type option, type meta, family, bindings, i18n
- [x] B.2 — controls: `useEquipmentState`, `ShutterControl`, pill, tiles, sheet, `WindowIcon`
- [x] B.3 — zone group, pill, publisher sources, modes
- [x] B.4 — `windows` family widget and button actions group

### Slice C — Docs

- [x] C.1 — the docs delta, EN and FR

## Test Plan

### Modules to test

`binding-candidates`, `equipment-type-change`, `order-outcome-tracking`, `equipment-manager`,
`zone-aggregator`, `intents`, dashboard route, migration 058, UI `bindingUtils`, `door-pill`,
`CompactEquipmentCard`, `equipment-family`.

### Scenarios

| Module                 | Scenario                                                 | Expected                                            |
| ---------------------- | -------------------------------------------------------- | --------------------------------------------------- |
| binding-candidates     | `window` on a shutter-style device                       | same candidates as `shutter`                        |
| binding-candidates     | `window` on a device with an end-state enum              | `state` data bound like a door's                    |
| equipment-type-change  | shutter, awning, door, window                            | the four cover types offered                        |
| equipment-type-change  | light_onoff, gate, pool_cover                            | only the current type                               |
| order-outcome-tracking | `window`                                                 | trackable, off by default                           |
| equipment-manager      | create a `window`                                        | accepted                                            |
| equipment-manager      | update shutter → window                                  | type changed, id and bindings kept                  |
| equipment-manager      | `allWindowsClose` on a zone with a window and a shutter  | `CLOSE` to the window only                          |
| equipment-manager      | `allWindowsOpen` on a child-zone window, from the parent | the window receives `OPEN`                          |
| equipment-manager      | `allShuttersClose` on a zone with a window               | no order to the window                              |
| equipment-manager      | `allWindowsStop` on a zone without windows               | `executed: 0`, no error                             |
| equipment-manager      | `allWindowsOpen` on an inverted window (spec 154)        | `CLOSE` sent to the device                          |
| zone-aggregator        | one closed (0 %), one open (5 %) window                  | windowsOpen 1, windowsTotal 2                       |
| zone-aggregator        | window with a position                                   | shutter counts unchanged                            |
| zone-aggregator        | window and an open `contact_window` sensor               | openWindows 1 and windowsOpen counted separately    |
| zone-aggregator        | window in a child zone                                   | counted in the parent                               |
| zone-aggregator        | window with neither state nor position                   | in total, not open                                  |
| dashboard route        | create a zone widget, `windows` then `awnings`           | 201                                                 |
| migration 058          | rows, cascades, both families accepted, unknown refused  | rows kept, CHECK widened by `windows` and `awnings` |
| bindingUtils (UI)      | `window` relevant data and orders                        | same as door                                        |
| door-pill (UI)         | window at 0 %, 100 %, 40 %, `CLOSED` word                | Fermée, Ouverte, 40 %, Fermée                       |
| CompactEquipmentCard   | window at 0 %, window in `FAULT`                         | Fermée, Défaut                                      |

Retro-compat: the existing door, awning and shutter tests pass unchanged.

## Validation Plan

- `npm run validate`
- `bash scripts/check-docs-parity.sh`, `check-docs-impact.sh`, `check-specs-index.sh folders`
- Agent review (`sowel-reviewer`)
- Live check on a Velux roof window bound through the TaHoma plugin: open to 20 %, close, zone
  close, with the user watching.
