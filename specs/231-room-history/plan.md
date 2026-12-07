# Spec 231 — Plan

## Tasks

1. [x] Types: `ZoneHistorySeries`, `ZoneHistoryResult` (backend and UI).
2. [x] `CATEGORY_DEFAULTS_ON` += `motion`, `light_state`, `pilot_wire_mode`, `contact_door`,
       `contact_window`; tests of `resolveHistorize`.
3. [x] `queryHistory` `stepped` option (carry-in + end extension on a numeric series).
4. [x] `SunlightManager.getNights(from, to)`.
5. [x] `src/history/zone-history.ts`: selection, window, query; tests.
6. [x] Route `GET /api/v1/history/zone/:zoneId`, registered before `/:equipmentId/:alias`.
7. [x] UI `room-lanes.ts` (pure): lanes, aggregates per group (spec §Lanes), detail lanes; tests.
8. [x] `RoomHistoryPlot`, `RoomHistorySheet`, « Detail » toggle per group (validated mockup v2).
9. [x] Pills open the sheet; #1140 names line moved into the sheet; i18n EN/FR.
10. [ ] (Partly: the sheet was rendered locally with production data of one room over 24 h, light, dark and phone; 7 d and the arrows checked by tests only.) Manual check on a throwaway local backend with seeded InfluxDB data (24 h, 7 d, arrows,
        phone width, offline pill), then a check against the production data shape read-only.
11. [x] Docs delta (EN + FR), screenshot.

## Test Plan

### Modules to test

- `src/shared/history-defaults.ts`
- `src/history/history-query.ts` (`stepped`)
- `src/history/zone-history.ts`
- `src/zones/sunlight-manager.ts` (`getNights`)
- `src/api/routes/history.ts` (zone route)
- `ui/src/components/history/room-lanes.ts`

### Scenarios

| Module           | Scenario                                                                                      | Expected                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| history-defaults | `motion`, `light_state`, `pilot_wire_mode`, `contact_door`, `contact_window` with no override | `resolveHistorize` true                                                                                                           |
| history-defaults | Same categories forced off (`0`)                                                              | false                                                                                                                             |
| history-defaults | A category still off by default (`action`)                                                    | false (retro-compat)                                                                                                              |
| history-query    | `stepped: true` on a numeric series with a prior point                                        | first point is the carry-in at `from`, last extended to min(to, now)                                                              |
| history-query    | No `stepped` on a numeric series                                                              | unchanged output (retro-compat)                                                                                                   |
| zone-history     | Zone with a THR, a PIR, a relay heater, a light, a shutter, a button                          | selects temperature, humidity, motion, heater `state`, light `state`, `shutter_position`; not the battery nor the button `action` |
| zone-history     | `light_state` on a `switch` equipment                                                         | not selected                                                                                                                      |
| zone-history     | Binding forced off                                                                            | not selected                                                                                                                      |
| zone-history     | Disabled equipment, equipment of a sub-zone                                                   | not selected                                                                                                                      |
| zone-history     | Window 24 h                                                                                   | continuous series queried `raw`                                                                                                   |
| zone-history     | Window 7 d                                                                                    | continuous `1h`; boolean raw; shutter `stepped` raw                                                                               |
| zone-history     | One series query throws                                                                       | that series empty, others returned, error logged by `queryHistory`                                                                |
| zone-history     | Offline equipment with a series                                                               | its name in `offline`                                                                                                             |
| zone-history     | `resolveZoneHistoryWindow` no params                                                          | last 24 h ending now                                                                                                              |
| zone-history     | Window of 8 days / from before retention / to ≤ from / garbage                                | error                                                                                                                             |
| sunlight-manager | 24 h window over one night                                                                    | one interval, sunset → sunrise, clipped                                                                                           |
| sunlight-manager | 7 d window                                                                                    | 7 or 8 intervals, clipped at both ends                                                                                            |
| sunlight-manager | No coordinates                                                                                | `[]`                                                                                                                              |
| history route    | Unknown zone                                                                                  | 404                                                                                                                               |
| history route    | Invalid window                                                                                | 400                                                                                                                               |
| history route    | InfluxDB disconnected                                                                         | 200 with `series: []`                                                                                                             |
| history route    | `/history/zone/<id>` is not caught by `/:equipmentId/:alias`                                  | zone handler answers                                                                                                              |
| room-lanes       | Mixed series                                                                                  | groups ordered T°, RH, Lux, CO₂, Power, Presence, Heating, Lights, Openings, Shutters                                             |
| room-lanes       | Highlight = luminosity                                                                        | Lux group first among curves                                                                                                      |
| room-lanes       | Heater relay `state` vs light `state`                                                         | Heating vs Lights group                                                                                                           |
| room-lanes       | `bandIntervals` boolean 0/1 series                                                            | on intervals; first known time returned for the hatched part                                                                      |
| room-lanes       | `bandIntervals` pilot-wire enum                                                               | intervals per mode with comfort / eco / off levels                                                                                |
| room-lanes       | `valueAtCursor` line between two points                                                       | linear interpolation; before first point → null                                                                                   |
| room-lanes       | `valueAtCursor` band before first state                                                       | « no history »                                                                                                                    |
| room-lanes       | `gapSplit` gap > 3× median interval                                                           | line split in two segments                                                                                                        |
| room-lanes       | Luminosity lane                                                                               | log scale flag; humidity lane carries the 40–60 comfort band                                                                      |
| room-lanes       | `aggregateBands` two motion sensors, overlapping and disjoint intervals                       | union of the intervals (OR); count at the cursor 0, 1 or 2                                                                        |
| room-lanes       | `aggregateBands` heaters comfort + eco + off                                                  | warmest mode (comfort); « 1 of 3 » at the cursor                                                                                  |
| room-lanes       | `aggregateBands` lights                                                                       | on while any is on; « 2 on » at the cursor                                                                                        |
| room-lanes       | `aggregateCurves` two thermometers with offset timestamps                                     | mean per bucket; a sensor missing in a bucket left out                                                                            |
| room-lanes       | `aggregateCurves` power / CO₂                                                                 | sum / max                                                                                                                         |
| room-lanes       | Group with one equipment                                                                      | aggregate only, no detail lanes, no toggle                                                                                        |

Core test to see fail on purpose: `zone-history` selection (break the category filter, the
battery shows up).
