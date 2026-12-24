# Spec 245: Plan

## Tasks

- [x] Categories, shared module, migration 055
- [x] Correction at discovery and in the annex mirror
- [x] Owner's choice: manager, route, UI row
- [x] Zone values, zone history, extremes: category alone
- [x] UI: labels, icons, history families, auto-binding
- [x] Tests, docs EN/FR
- [x] zigbee2mqtt and lora2mqtt plugins
- [ ] After the Sowel release: plugin releases, then the registry bump

## Test Plan

### Modules to test

`zone-aggregator`, `zone-history`, `weather-temp-extremes-tracker`, `equipment-manager`, `device-manager`, `annex-mirror`, the route, `MeasurePanel`, `zone-history-groups`.

### Scenarios

| Module            | Scenario                                                        | Expected                                   |
| ----------------- | --------------------------------------------------------------- | ------------------------------------------ |
| zone-aggregator   | `temperature` aliased `room_temp`                               | counted                                    |
| zone-aggregator   | every other temperature and humidity category                   | zone value null                            |
| zone-aggregator   | plain temperature on a water heater, charger, pool heat pump    | zone value null                            |
| zone-aggregator   | freezer probe taken out, then put back                          | the zone follows at once                   |
| zone-history      | same rule, and a weather station                                | station left out                           |
| extremes tracker  | a reading said not to be the room's                             | its min and max are gone                   |
| equipment-manager | choice, `null`, default chosen again, type change, wrong family | kept, cleared, cleared, kept, refused      |
| device-manager    | old plugin's declaration, twice; undeclared payload key         | corrected each time                        |
| equipment-manager | repair of rows of each kind, twice; a better declaration later  | corrected, the others untouched; let go    |
| annex-mirror      | choice made on the box, then undone                             | followed, without a rewrite each time      |
| charts            | units, main series and sparkline of the new categories          | one °C axis, temperature first, one series |
| MeasurePanel      | which readings are asked about; a pick                          | the room's kinds only; saved and refreshed |
