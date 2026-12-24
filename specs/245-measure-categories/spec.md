# Spec 245: `temperature` means the air of a room

Issue: #1498.

## Context

A zone shows the mean of its thermometers. Until now a reading of category `temperature` counted only if its binding was also named `temperature`. The name did the work the category should do:

- a sensor whose device calls its reading `room_temp` was left out, and nothing said why, while its humidity counted;
- the category was a catch-all. The Zigbee2MQTT and LoRa2MQTT plugins filed a chip's temperature and the soil's under `temperature`, and a water heater's tank was kept out by its alias alone;
- humidity had no rule at all: a sensor in a closed box always counted.

The zone sparkline already filtered on the category alone, so it could disagree with the value next to it.

## Decision

`temperature` is the temperature of the air inside a room, and `humidity` its humidity. Nothing else. The category alone decides what a zone averages.

## Functional Requirements

### FR1: Categories

New: `temperature_water`, `temperature_soil`, `temperature_other`, `humidity_soil`, `humidity_other`. Existing and unchanged: `temperature_outdoor`, `temperature_device`, `humidity_outdoor`, `pool_water_temperature`, `setpoint`. `_other` is for what has no category of its own, such as a freezer or a closed box.

### FR2: The category alone

The alias plays no part in the zone's live values, the offline list, the zone history (server and UI) and today's extremes. A `weather` equipment stays out of the zone history as it already does of the live values: only the alias rule was hiding it there.

### FR3: Readings declared too broadly

- The keys `device_temperature`, `soil_temperature` and `soil_moisture` are stored under their own category even when a plugin declares `temperature` or `humidity`. Sowel can be updated before its plugins.
- A plain `temperature` bound to a water heater, an EV charger or a pool heat pump gets the category of what it measures. A `temperature` bound as `setpoint` becomes a `setpoint`.
- The same rules are applied to the stored rows at each startup (`repairMeasureCategories`), not once in a migration: a backup taken before this version is corrected too, and an override is dropped once a plugin declares the reading better.

### FR4: The owner's choice

- `PATCH /api/v1/equipments/:id/data-bindings/:bindingId` with `{ category }` says what a reading measures. A temperature can become any temperature category, a humidity any humidity one. `null` goes back to the default.
- The choice is kept in `data_bindings.user_category`, apart from `category_override`, which Sowel recomputes. It survives a change of equipment type.
- The equipment page has a row "What the sensor measures" in its Configuration card (admins only) as soon as a reading counts as the room's, on any type but a weather station.

## Non-Goals

- Telling the owner in the zone view which sensors are averaged.
- The zone sparkline still includes the indoor module of a weather station: InfluxDB points carry no equipment type.
- Rewriting past InfluxDB points: they keep the category they were written with.

## Edge Cases

- A sensor left out by its name until now enters the average at the update. This is the point of the spec; the release notes say so and how to take one out.
- A binding removed and added again loses the owner's choice.
- An equipment mirrored from an annex refuses the choice, like every other setting. It follows the one made on the box.

## Acceptance Criteria

- [x] A sensor reading of category `temperature` aliased `room_temp` counts in the zone, live and in the history.
- [x] No other temperature or humidity category counts, even aliased `temperature`.
- [x] `device_temperature`, `soil_temperature` and `soil_moisture` declared by an old plugin are stored under their own category.
- [x] A water heater's, a charger's and a pool heat pump's plain temperature stay out of the zone after the update, and after the restore of an older backup.
- [x] An owner can take a freezer probe out of the average and put it back, and the zone follows at once.
- [x] The choice survives a change of equipment type.
- [x] Zone values computed from production's data are the same before and after.

## Docs delta

EN and FR: `docs/technical/api-reference`, `docs/technical/plugin-development`, `docs/technical/recipe-development`, `docs/user/zones`, `docs/user/equipments`. EN only pages: `docs/technical/data-model/devices.md`, `equipments.md`, `zones.md`, `docs/user/devices.md`. No screenshot to retake.
