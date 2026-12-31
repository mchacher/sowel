# Equipment contracts

What each of the 34 equipment types reads, which orders it accepts, and under which names.
{ .sowel-lead }

## An example: a ventilation { #example }

A ventilation has two speeds. It is wired to a module with two relays, one for each speed.

The two relays say the same thing: on or off. So they have the same **category**, `on_off_state`.

But they do not do the same job. One is the low speed, the other the high speed. So the ventilation gives them two different names, their **roles**: `low` and `high`.

Now put the same module on two lamps. The module has not changed, and neither have its categories. The names have, because a lamp has one on/off, and it is called `state`.

| The module publishes | Category       | Role on a ventilation | Role on two lamps          |
| -------------------- | -------------- | --------------------- | -------------------------- |
| `state_l1`           | `on_off_state` | `low`                 | `state` of the first lamp  |
| `state_l2`           | `on_off_state` | `high`                | `state` of the second lamp |

The list of the roles of a ventilation is its **contract**. Thanks to it, a recipe asks any ventilation for `high`, without knowing which relay that is.

## The words { #words }

| Word          | What it is                                                                        | Who decides                              | On the ventilation           |
| ------------- | --------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------- |
| **Device**    | The hardware on the network                                                       | The plugin finds it                      | The module with two relays   |
| **Reading**   | A value a device publishes. The code calls it data                                | The device                               | `state_l1` is on             |
| **Order**     | What a device can be asked to do                                                  | The device                               | Turn `state_l1` on           |
| **Category**  | What a reading or an order is about: its meaning, its unit, its values            | The plugin picks it from Sowel's list    | `on_off_state`: on or off    |
| **Equipment** | A thing in the house, of one type, bound to one or several devices                | You create it                            | The ventilation of the house |
| **Type**      | The kind of thing an equipment is                                                 | You choose it when you add the equipment | `vmc`                        |
| **Role**      | The name of a reading or an order inside an equipment. The API calls it the alias | The contract                             | `low`, `high`                |
| **Contract**  | The list of the roles of a type                                                   | Sowel, once per type                     | `low`, `high`, `speed`, …    |

The categories are listed on the [devices page](devices.md).

## Reading a contract { #reading }

Each type has one table, with one line per role. The **Reading** and **Order** columns give the categories the role takes. An empty cell means that it has none.

The **Presence** column says when an equipment has the role:

| Presence                | Meaning                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------- |
| **Required**            | The equipment does not do its job without it                                        |
| **If published**        | Sowel adds it when the equipment is created, if a device gives it                   |
| **Worked out by Sowel** | No device gives it. Sowel computes it from the others                               |
| **Added by hand**       | Sowel never adds it by itself. The owner adds it on the equipment's page, if wanted |

An update never adds a role to an equipment that exists. When a contract gains one, the equipment's page says **1 new binding available from its devices**.

### Names given by the device { #names }

Most roles take their name from the contract, whatever the device calls the value: that is how `state_l1` becomes `low`. Others keep the name the device gives them: the probes of a sensor, the settings of a camera. The table then shows the usual name, and the line under it says so. Most electric measures keep their name too.

When a name is taken, the next one gets a number: `battery`, then `battery_2`.

### What an equipment draws { #own-use }

A lamp, a pump or a valve is not there to measure. But its relay often does, and then the equipment gets `power`, `energy`, `voltage` and `current`, on two conditions:

1. **The device switches one thing.** With several relays and one measure, nothing says which relay draws the current. The two speeds of a ventilation count as one thing.
2. **No other equipment has the power or the energy of that device.** The house would count the same consumption twice.

An electric heater is a special case. Its relay only drives the pilot wire, and would say 0 W while the radiator heats. So a heater takes its measures from a pilot-wire module, which feeds the radiator, or from a clamp.

These rules are for what Sowel does by itself. The owner can still add a measure by hand. A plug, a water heater and a meter are not concerned: measuring is their job.

## The 34 types { #types }

<!-- contracts: generated from src/shared/equipment-contracts.ts -->

<!-- prettier-ignore-start -->

<div class="grid cards sowel-links" markdown>

- [Lights and plugs](#lights-and-plugs)

    [Light (On/Off)](#light_onoff)<br>[Light (Dimmable)](#light_dimmable)<br>[Light (Color)](#light_color)<br>[Plug or relay](#switch)<br>[Button or remote](#button)

- [Shutters, doors and gates](#openings)

    [Shutter](#shutter)<br>[Awning](#awning)<br>[Door](#door)<br>[Window](#window)<br>[Gate](#gate)<br>[Pool cover](#pool_cover)

- [Sensors and weather](#sensors-and-weather)

    [Sensor](#sensor)<br>[Weather Station](#weather)<br>[Weather Forecast](#weather_forecast)

- [Heating, air and water](#heating-air-water)

    [Thermostat](#thermostat)<br>[Electric Heater](#heater)<br>[Water Heater](#water_heater)<br>[Ventilation (VMC)](#vmc)<br>[Water valve](#water_valve)

- [Pool](#pool)

    [Pool pump](#pool_pump)<br>[Pool heat pump](#pool_heat_pump)

- [Energy](#energy)

    [Energy Meter (sub-meter)](#energy_meter)<br>[Energy Meter (main)](#main_energy_meter)<br>[Energy Meter (production)](#energy_production_meter)<br>[Solar Panel](#solar_panel)<br>[Home battery](#home_battery)<br>[UPS](#ups)

- [Electric car](#car)

    [EV charger](#ev_charger)<br>[Electric vehicle](#electric_vehicle)

- [Machines, screens and cameras](#machines-screens-cameras)

    [Washing machine](#washing_machine)<br>[Appliance](#appliance)<br>[Media Player](#media_player)<br>[Sowel display](#display)<br>[Camera](#camera)

</div>

<!-- prettier-ignore-end -->

<div class="sowel-contracts" markdown>

## Lights and plugs { #lights-and-plugs }

### Light (On/Off) { #light_onoff }

A light that turns on and off. The zone counts the lights that are on, and turns them all on or off.

`light_onoff`, offered for a device with an on/off order.

| Role                                    | What it is                                    | Reading                                 | Order          | Presence     |
| --------------------------------------- | --------------------------------------------- | --------------------------------------- | -------------- | ------------ |
| `state`                                 | On or off.                                    | `on_off_state`                          | `toggle_power` | **Required** |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                | If published |

### Light (Dimmable) { #light_dimmable }

A light with a level. The zone can also set the level of all its lights.

`light_dimmable`, offered for a device with an on/off order.

| Role                                    | What it is                                    | Reading                                 | Order            | Presence     |
| --------------------------------------- | --------------------------------------------- | --------------------------------------- | ---------------- | ------------ |
| `state`                                 | On or off.                                    | `on_off_state`                          | `toggle_power`   | **Required** |
| `brightness`                            | The level of the light.                       | `light_brightness`                      | `set_brightness` | **Required** |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                  | If published |

### Light (Color) { #light_color }

A light with a level and a color. The zone treats it like a dimmable light.

`light_color`, offered for a device with an on/off order.

| Role                                    | What it is                                    | Reading                                 | Order            | Presence     |
| --------------------------------------- | --------------------------------------------- | --------------------------------------- | ---------------- | ------------ |
| `state`                                 | On or off.                                    | `on_off_state`                          | `toggle_power`   | **Required** |
| `brightness`                            | The level of the light.                       | `light_brightness`                      | `set_brightness` | **Required** |
| `color`                                 | The color, in the format of the device.       | `light_color`                           | `set_color`      | If published |
| `color_temp`                            | Warm or cool white.                           | `light_color_temp`                      | `set_color_temp` | If published |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                  | If published |

### Plug or relay { #switch }

A plug, or a relay that drives something Sowel has no type for. Measuring is part of its job.

`switch`, offered for a device with an on/off order.

| Role                                    | What it is                                                              | Reading                                 | Order          | Presence      |
| --------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------- | -------------- | ------------- |
| `state`                                 | On or off.                                                              | `on_off_state`                          | `toggle_power` | **Required**  |
| `solar_state`                           | Whether the solar channel is on.                                        | `solar_state`                           |                | Added by hand |
| `solar`                                 | Turns the solar channel on or off. An ordinary on/off never reaches it. |                                         | `solar_toggle` | Added by hand |
| `power`, `energy`, `voltage`, `current` | What it draws.                                                          | `power`, `energy`, `voltage`, `current` |                | If published  |

### Button or remote { #button }

A wall button or a remote. A press can switch a mode, start a recipe or send an order.

`button`, offered for a device that publishes `action`.

| Role      | What it is                                                   | Reading   | Order | Presence     |
| --------- | ------------------------------------------------------------ | --------- | ----- | ------------ |
| `action`  | The press, in the words of the device: single, double, hold. | `action`  |       | **Required** |
| `battery` | The battery to replace. A low one raises an alarm.           | `battery` |       | If published |

[Named by the device](#names): `action`.

## Shutters, doors and gates { #openings }

### Shutter { #shutter }

A roller shutter. The zone counts the open ones, and opens, stops or closes them all.

`shutter`, offered for a device with an order to move or a position to reach.

| Role       | What it is                                                                      | Reading            | Order                  | Presence     |
| ---------- | ------------------------------------------------------------------------------- | ------------------ | ---------------------- | ------------ |
| `state`    | Open, close, stop. It is only an order: the position says where the shutter is. |                    | `shutter_move`         | **Required** |
| `position` | How far it is open: 100 is open, 0 is closed.                                   | `shutter_position` | `set_shutter_position` | If published |
| `battery`  | The battery of its module, when the module drives one motor.                    | `battery`          |                        | If published |

### Awning { #awning }

An awning. It works like a shutter, but the zone never counts it as one.

`awning`, offered for the same devices as a shutter.

| Role       | What it is                                                             | Reading            | Order                  | Presence     |
| ---------- | ---------------------------------------------------------------------- | ------------------ | ---------------------- | ------------ |
| `state`    | Extend, retract, stop. `CLOSE` extends the awning, `OPEN` retracts it. |                    | `shutter_move`         | **Required** |
| `position` | How far it is out: 100 is extended, 0 is retracted.                    | `shutter_position` | `set_shutter_position` | If published |
| `battery`  | The battery of its module, when the module drives one motor.           | `battery`          |                        | If published |

### Door { #door }

A motorised door, a garage's for instance. The zone counts it as open unless it is known to be closed.

`door`, offered for the same devices as a shutter.

| Role       | What it is                                                                            | Reading            | Order                  | Presence     |
| ---------- | ------------------------------------------------------------------------------------- | ------------------ | ---------------------- | ------------ |
| `state`    | Open, close, stop. It also says whether the door is open, closed, moving or in fault. | `opening_state`    | `shutter_move`         | **Required** |
| `position` | How far it is open: 100 is open, 0 is closed.                                         | `shutter_position` | `set_shutter_position` | If published |

### Window { #window }

A motorised window. It works like a door, and the zone counts it apart from the window contacts.

`window`, offered for the same devices as a shutter.

| Role       | What it is                                                                              | Reading            | Order                  | Presence     |
| ---------- | --------------------------------------------------------------------------------------- | ------------------ | ---------------------- | ------------ |
| `state`    | Open, close, stop. It also says whether the window is open, closed, moving or in fault. | `opening_state`    | `shutter_move`         | **Required** |
| `position` | How far it is open: 100 is open, 0 is closed.                                           | `shutter_position` | `set_shutter_position` | If published |

### Gate { #gate }

A gate moved by an impulse: the same order opens, stops and closes it. The contacts say where it is.

`gate`, offered for a device with an impulse or an on/off order, or with a contact.

| Role      | What it is                                         | Reading                            | Order                            | Presence            |
| --------- | -------------------------------------------------- | ---------------------------------- | -------------------------------- | ------------------- |
| `command` | The impulse that opens, stops or closes the gate.  |                                    | `gate_trigger` or `toggle_power` | **Required**        |
| `contact` | The contacts that tell whether the gate is closed. | `contact_door` or `contact_window` |                                  | If published        |
| `state`   | Where the gate is, from its contacts.              | `opening_state`                    |                                  | Worked out by Sowel |

[Named by the device](#names): `contact`.

### Pool cover { #pool_cover }

The cover of a pool. It can close over a person, so its orders are its own: closing the shutters of a zone never moves it.

`pool_cover`, offered for the same devices as a shutter.

| Role          | What it is                                                                                        | Reading            | Order                                           | Presence            |
| ------------- | ------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------- | ------------------- |
| `state`       | Open, close, stop. On a plain shutter module, Sowel gives the order the category of a pool cover. |                    | `pool_cover_move` or `shutter_move`             | **Required**        |
| `position`    | How far it is open: 100 is open, 0 is closed.                                                     | `shutter_position` | `pool_cover_position` or `set_shutter_position` | If published        |
| `cover_state` | Open, closed or in between, from the position.                                                    | `opening_state`    |                                                 | Worked out by Sowel |

## Sensors and weather { #sensors-and-weather }

### Sensor { #sensor }

Anything that measures or detects in a room. Its readings make the averages, the motion and the alarms of the zone.

`sensor`, offered for a device that publishes any reading of the table other than `motion_sensitivity` or `battery`.

| Role          | What it is                                                                  | Reading                                                                       | Order                    | Presence     |
| ------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------ | ------------ |
| `occupancy`   | Someone is there.                                                           | `motion`                                                                      |                          | If published |
| `sensitivity` | How easily the motion sensor reacts.                                        | `motion_sensitivity`                                                          | `set_motion_sensitivity` | If published |
| `contact`     | The contact of a door or a window. `true` is closed.                        | `contact_door` or `contact_window`                                            |                          | If published |
| `water_leak`  | A water leak.                                                               | `water_leak`                                                                  |                          | If published |
| `smoke`       | Smoke.                                                                      | `smoke`                                                                       |                          | If published |
| `temperature` | Only the air of the room, `temperature`, counts in the average of the zone. | `temperature`, `temperature_water`, `temperature_soil` or `temperature_other` |                          | If published |
| `humidity`    | Only the air of the room, `humidity`, counts in the average of the zone.    | `humidity`, `humidity_soil` or `humidity_other`                               |                          | If published |
| `pressure`    | The air pressure.                                                           | `pressure`                                                                    |                          | If published |
| `illuminance` | How light the room is.                                                      | `luminosity`                                                                  |                          | If published |
| `co2`         | The CO₂ in the air.                                                         | `co2`                                                                         |                          | If published |
| `voc`         | The volatile compounds in the air.                                          | `voc`                                                                         |                          | If published |
| `noise`       | The noise level.                                                            | `noise`                                                                       |                          | If published |
| `battery`     | The battery to replace. A low one raises an alarm.                          | `battery`                                                                     |                          | If published |

[Named by the device](#names): `occupancy`, `sensitivity`, `contact`, `water_leak`, `smoke`, `temperature`, `humidity`, `pressure`, `illuminance`, `co2`, `voc`, `noise`.

### Weather Station { #weather }

A weather station. The averages of the zone leave it out.

`weather`, offered for a device that publishes any reading of the table other than `co2` or `battery`.

| Role            | What it is                                                       | Reading                                | Order | Presence     |
| --------------- | ---------------------------------------------------------------- | -------------------------------------- | ----- | ------------ |
| `temperature`   | Outside, or in the room of an indoor module.                     | `temperature` or `temperature_outdoor` |       | If published |
| `humidity`      | Outside, or in the room of an indoor module.                     | `humidity` or `humidity_outdoor`       |       | If published |
| `pressure`      | The air pressure.                                                | `pressure`                             |       | If published |
| `wind_strength` | The speed of the wind. Its direction and its gusts are kept too. | `wind`                                 |       | If published |
| `rain`          | The rain of the hour. The totals of the station are kept too.    | `rain`                                 |       | If published |
| `noise`         | The noise level.                                                 | `noise`                                |       | If published |
| `co2`           | The CO₂ in the air.                                              | `co2`                                  |       | If published |
| `battery`       | The battery to replace. A low one raises an alarm.               | `battery`                              |       | If published |

[Named by the device](#names): `temperature`, `humidity`, `pressure`, `wind_strength`, `rain`, `noise`, `co2`.

### Weather Forecast { #weather_forecast }

The weather of the next five days. The table shows the first day. The others have the same roles, from `j2_` to `j5_`.

`weather_forecast`, offered for a device that publishes `j1_condition`.

| Role            | What it is                                            | Reading               | Order | Presence     |
| --------------- | ----------------------------------------------------- | --------------------- | ----- | ------------ |
| `j1_condition`  | The weather expected.                                 | `weather_condition`   |       | **Required** |
| `j1_temp_max`   | The highest temperature. The lowest is `j1_temp_min`. | `temperature_outdoor` |       | If published |
| `j1_rain_prob`  | The chance of rain, in %.                             | `rain`                |       | If published |
| `j1_wind_gusts` | The gusts expected.                                   | `wind`                |       | If published |

[Named by the device](#names): `j1_condition`, `j1_temp_max`, `j1_rain_prob`, `j1_wind_gusts`.

## Heating, air and water { #heating-air-water }

### Thermostat { #thermostat }

A thermostat, an air conditioner or a stove: it is given a temperature to reach. The zone can set them all at once. The name `power` is there twice, for an order and for a reading.

`thermostat`, offered for a device that has a `setpoint` or takes `set_setpoint`.

| Role                           | What it is                                                      | Reading                        | Order                | Presence     |
| ------------------------------ | --------------------------------------------------------------- | ------------------------------ | -------------------- | ------------ |
| `setpoint`                     | The temperature to reach.                                       | `setpoint`                     | `set_setpoint`       | **Required** |
| `temperature`                  | The temperature of the room.                                    | `temperature`                  |                      | If published |
| `outsideTemperature`           | The temperature outside.                                        | `temperature_outdoor`          |                      | If published |
| `state`                        | Whether it is on.                                               | `on_off_state`                 |                      | If published |
| `power`                        | Turns it on or off.                                             |                                | `toggle_power`       | If published |
| `operationMode`                | Auto, heat, cool, dry, fan or off.                              | `operation_mode`               | `set_operation_mode` | If published |
| `power`                        | What it draws now, in watts.                                    | `power`                        |                      | If published |
| `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use).                   | `energy`, `voltage`, `current` |                      | If published |
| `humidity`                     | The humidity of the room. It counts in the average of the zone. | `humidity`                     |                      | If published |
| `battery`                      | The battery to replace. A low one raises an alarm.              | `battery`                      |                      | If published |

All the other orders of the device are kept too, and its `generic` readings, under the name the device gives them. [Named by the device](#names): `humidity`.

### Electric Heater { #heater }

An electric radiator driven by its pilot wire, through a relay or a pilot-wire module. One of the two required roles is enough. The zone sets the mode of all its radiators.

`heater`, offered for a device that publishes `generic`, `on_off_state` or `pilot_wire_mode`.

| Role                                    | What it is                                                                                    | Reading                                 | Order                 | Presence     |
| --------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------- | ------------ |
| `state`                                 | The relay on the pilot wire. On is eco, off is comfort.                                       | `on_off_state`                          | `toggle_power`        | **Required** |
| `pilot_wire_mode`                       | The order on the pilot wire, from comfort to off.                                             | `pilot_wire_mode`                       | `set_pilot_wire_mode` | **Required** |
| `power`, `energy`, `voltage`, `current` | What the radiator draws, from a pilot-wire module or a clamp, [never from a relay](#own-use). | `power`, `energy`, `voltage`, `current` |                       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

### Water Heater { #water_heater }

A hot water tank switched by a relay. A second relay can be kept for the solar surplus. Measuring is part of its job.

`water_heater`, offered for a device with an on/off order.

| Role                                    | What it is                                                              | Reading                                 | Order          | Presence      |
| --------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------- | -------------- | ------------- |
| `state`                                 | On or off.                                                              | `on_off_state`                          | `toggle_power` | **Required**  |
| `solar_state`                           | Whether the solar channel is on.                                        | `solar_state`                           |                | Added by hand |
| `solar`                                 | Turns the solar channel on or off. An ordinary on/off never reaches it. |                                         | `solar_toggle` | Added by hand |
| `water_temperature`                     | The water of the tank.                                                  | `temperature` or `temperature_water`    |                | If published  |
| `power`, `energy`, `voltage`, `current` | What it draws.                                                          | `power`, `energy`, `voltage`, `current` |                | If published  |

### Ventilation (VMC) { #vmc }

A ventilation with one or two speeds, one relay for each. To change speed, Sowel turns one relay off before it turns the other on.

`vmc`, offered for a device with one or two on/off orders. In the order of their names, the first becomes `low` and the second `high`.

| Role                                    | What it is                                                               | Reading                                 | Order          | Presence            |
| --------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------- | -------------- | ------------------- |
| `low`                                   | The low speed.                                                           | `on_off_state`                          | `toggle_power` | **Required**        |
| `high`                                  | The high speed.                                                          | `on_off_state`                          | `toggle_power` | If published        |
| `speed`                                 | The speed, from the two relays. It can also be set: `off`, `v1` or `v2`. | `generic`                               |                | Worked out by Sowel |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use).                            | `power`, `energy`, `voltage`, `current` |                | If published        |

### Water valve { #water_valve }

A garden valve. The zone counts the open ones and adds up their flow. The settings of an irrigation valve have names of their own: `duration`, `interval`, `capacity`, `cycles` and `autoCloseOnShortage`.

`water_valve`, offered for a device that gives a flow or an irrigation setting.

| Role                                    | What it is                                         | Reading                                 | Order          | Presence     |
| --------------------------------------- | -------------------------------------------------- | --------------------------------------- | -------------- | ------------ |
| `state`                                 | On is open, off is closed.                         | `on_off_state`                          | `toggle_power` | **Required** |
| `flow`                                  | The flow of water.                                 | `water_flow`                            |                | If published |
| `battery`                               | The battery to replace. A low one raises an alarm. | `battery`                               |                | If published |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use).      | `power`, `energy`, `voltage`, `current` |                | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

## Pool { #pool }

### Pool pump { #pool_pump }

The filtration pump of a pool, on a relay.

`pool_pump`, offered for a device with an on/off order.

| Role                                    | What it is                                    | Reading                                 | Order          | Presence            |
| --------------------------------------- | --------------------------------------------- | --------------------------------------- | -------------- | ------------------- |
| `state`                                 | On or off.                                    | `on_off_state`                          | `toggle_power` | **Required**        |
| `runtime_daily`                         | How long it has run today.                    | `runtime_daily`                         |                | Worked out by Sowel |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                | If published        |

### Pool heat pump { #pool_heat_pump }

The heat pump of a pool. It is given a water temperature to reach. It can also read the relay of the filtration pump, to know when the water flows.

`pool_heat_pump`, offered for a device that has a setpoint and a water temperature, and measures no room.

| Role                                    | What it is                                                  | Reading                                 | Order          | Presence     |
| --------------------------------------- | ----------------------------------------------------------- | --------------------------------------- | -------------- | ------------ |
| `temperature`                           | The water of the pool.                                      | `temperature_water`                     |                | **Required** |
| `setpoint`                              | The temperature to reach.                                   | `setpoint`                              | `set_setpoint` | **Required** |
| `mode`                                  | Its mode, in the maker's own words.                         | `operation_mode`                        |                | If published |
| `outdoor_temperature`                   | The air outside.                                            | `temperature_outdoor`                   |                | If published |
| `state`                                 | The relay of the filtration pump. Here Sowel only reads it. | `on_off_state`                          |                | If published |
| `power`, `energy`, `voltage`, `current` | What it draws, on [two conditions](#own-use).               | `power`, `energy`, `voltage`, `current` |                | If published |

[Named by the device](#names): `mode`, `outdoor_temperature`.

## Energy { #energy }

### Energy Meter (sub-meter) { #energy_meter }

A meter on one circuit or one machine. It counts as a consumption of the house.

`energy_meter`, offered for a device that publishes `energy` or `power`.

| Role                                    | What it is              | Reading                                 | Order | Presence     |
| --------------------------------------- | ----------------------- | --------------------------------------- | ----- | ------------ |
| `power`, `energy`, `voltage`, `current` | What the circuit draws. | `power`, `energy`, `voltage`, `current` |       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them. One named like a reading of the table, or like a figure Sowel works out, gets a number: `energy_day_2`.

### Energy Meter (main) { #main_energy_meter }

The meter between the house and the grid. A house has one.

`main_energy_meter`, offered for a device that publishes `energy`.

| Role                                    | What it is                                                                         | Reading                                 | Order | Presence     |
| --------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------- | ----- | ------------ |
| `power`, `energy`, `voltage`, `current` | What the house takes from the grid. The power is negative when it sends some back. | `power`, `energy`, `voltage`, `current` |       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them. One named like a reading of the table, or like a figure Sowel works out, gets a number: `energy_day_2`.

### Energy Meter (production) { #energy_production_meter }

The meter of what the solar panels produce. A house has one, and it never counts as a consumption.

`energy_production_meter`, offered for a device that publishes `energy` or `power`.

| Role                                    | What it is                                    | Reading                                 | Order | Presence     |
| --------------------------------------- | --------------------------------------------- | --------------------------------------- | ----- | ------------ |
| `power`, `energy`, `voltage`, `current` | What the panels produce, as a positive value. | `power`, `energy`, `voltage`, `current` |       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them. One named like a reading of the table, or like a figure Sowel works out, gets a number: `energy_day_2`.

### Solar Panel { #solar_panel }

One solar panel, to follow it apart from the others. It never counts as a consumption.

`solar_panel`, offered for a device that measures a power and takes no order, or one channel of an inverter.

| Role                                    | What it is                       | Reading                                 | Order | Presence     |
| --------------------------------------- | -------------------------------- | --------------------------------------- | ----- | ------------ |
| `power`, `energy`, `voltage`, `current` | What the panel produces.         | `power`, `energy`, `voltage`, `current` |       | If published |
| `temperature`                           | The temperature of the inverter. | `temperature_device`                    |       | If published |

[Named by the device](#names): `temperature`.

### Home battery { #home_battery }

The battery of a house. It is neither a consumption nor a production. A house has one in service.

`home_battery`, offered for a device that gives the power of a battery, or a meter placed on one.

| Role               | What it is                                                                                          | Reading                    | Order               | Presence     |
| ------------------ | --------------------------------------------------------------------------------------------------- | -------------------------- | ------------------- | ------------ |
| `battery_power`    | Positive while it charges, negative while it discharges.                                            | `battery_power` or `power` |                     | **Required** |
| `battery_level`    | Its charge, in %.                                                                                   | `battery_level`            |                     | If published |
| `battery_setpoint` | The power asked of the battery, signed as `battery_power`: 0 is at rest. Only Sowel sends it.       | `battery_setpoint`         | `set_battery_power` | If published |
| `cell_voltage_min` | The voltage of its lowest cell. It falls when the battery is nearly empty, whatever its level says. | `battery_cell_voltage`     |                     | If published |
| `cell_voltage_max` | The voltage of its highest cell. A gap with the lowest one betrays a weak cell.                     | `battery_cell_voltage`     |                     | If published |
| `temperature`      | Its temperature.                                                                                    | `temperature_device`       |                     | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them. [Named by the device](#names): `cell_voltage_min`, `cell_voltage_max`, `temperature`.

### UPS { #ups }

A UPS, which keeps computers running during a power cut. Sowel only reads it.

`ups`, offered for a device that publishes `ups_status`, `battery_runtime` or `ups_load`.

| Role              | What it is                                                          | Reading              | Order | Presence     |
| ----------------- | ------------------------------------------------------------------- | -------------------- | ----- | ------------ |
| `status`          | On mains, on battery, battery low and so on.                        | `ups_status`         |       | **Required** |
| `battery`         | The charge of its battery, in %.                                    | `battery`            |       | If published |
| `battery_runtime` | How long it can still hold.                                         | `battery_runtime`    |       | If published |
| `load`            | The share of its nominal power in use, in %. Never watts.           | `ups_load`           |       | If published |
| `input_voltage`   | The voltage of the mains. The other voltages it gives are kept too. | `voltage`            |       | If published |
| `ups_temperature` | Its temperature.                                                    | `temperature_device` |       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them. [Named by the device](#names): `status`, `battery_runtime`, `load`, `input_voltage`, `ups_temperature`.

## Electric car { #car }

### EV charger { #ev_charger }

A charging station for a car. A charger that says nothing of itself can be followed by a meter alone.

`ev_charger`, offered for a device that publishes `ev_vehicle_state` or takes `set_ev_charge_current`, or one that measures a power.

| Role                                    | What it is                                                         | Reading                                 | Order                   | Presence     |
| --------------------------------------- | ------------------------------------------------------------------ | --------------------------------------- | ----------------------- | ------------ |
| `state`                                 | Whether the charge is allowed.                                     | `on_off_state`                          | `toggle_power`          | If published |
| `vehicle`                               | What the charger sees of the car: unplugged, plugged in, charging. | `ev_vehicle_state`                      |                         | If published |
| `charge_current`                        | The current asked for. The one measured is `current`.              | `ev_charge_current`                     | `set_ev_charge_current` | If published |
| `session_energy`                        | The energy since the car was plugged in.                           | `session_energy`                        |                         | If published |
| `charger_temperature`                   | Its temperature.                                                   | `temperature` or `temperature_device`   |                         | If published |
| `power`, `energy`, `voltage`, `current` | What the charge draws.                                             | `power`, `energy`, `voltage`, `current` |                         | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

### Electric vehicle { #electric_vehicle }

An electric car, as its maker's service describes it. It never counts as a consumption: the charger already measures it.

`electric_vehicle`, offered for a device that publishes `ev_range`, `ev_plugged` or `ev_charging_state`.

| Role             | What it is                                        | Reading             | Order                 | Presence     |
| ---------------- | ------------------------------------------------- | ------------------- | --------------------- | ------------ |
| `battery_level`  | Its charge, in %.                                 | `battery_level`     |                       | **Required** |
| `range`          | How far it can still go.                          | `ev_range`          |                       | If published |
| `plugged`        | Whether it is plugged in.                         | `ev_plugged`        |                       | If published |
| `charging_state` | What the car says of its charge.                  | `ev_charging_state` |                       | If published |
| `reported_at`    | When the car last reported.                       | `ev_reported_at`    |                       | If published |
| `at_home`        | Whether it is at home.                            | `ev_at_home`        |                       | If published |
| `mileage`        | The distance it has covered.                      | `ev_mileage`        |                       | If published |
| `charge_limit`   | The level at which its charge stops.              | `ev_charge_limit`   | `set_ev_charge_limit` | If published |
| `charge_power`   | The power the car says it charges at.             | `ev_charge_power`   |                       | If published |
| `wake`           | Wakes the car.                                    |                     | `wake`                | If published |
| `charge_start`   | Starts the charge.                                |                     | `ev_charge_start`     | If published |
| `refresh`        | Reads the car's latest report, without waking it. |                     | `ev_refresh`          | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

## Machines, screens and cameras { #machines-screens-cameras }

### Washing machine { #washing_machine }

A machine that runs a cycle. Sowel reads it and never switches it.

`washing_machine`, offered for a device that publishes `appliance_state`, `cycle_phase` or `power`.

| Role                                    | What it is                                                            | Reading                                 | Order | Presence     |
| --------------------------------------- | --------------------------------------------------------------------- | --------------------------------------- | ----- | ------------ |
| `state`                                 | What the machine is doing.                                            | `appliance_state`                       |       | **Required** |
| `on`                                    | On or off. The name `state` is taken by what the machine is doing.    | `on_off_state`                          |       | If published |
| `phase`                                 | Where the cycle is.                                                   | `cycle_phase`                           |       | If published |
| `progress`                              | How much of the cycle is done, in %.                                  | `cycle_progress`                        |       | If published |
| `remaining_time`                        | The time left.                                                        | `cycle_remaining_time`                  |       | If published |
| `cycle_energy`                          | The energy since the cycle started.                                   | `session_energy`                        |       | If published |
| `cycle_water`                           | The water since the cycle started.                                    | `cycle_water`                           |       | If published |
| `door`                                  | The door of the machine. It never counts as an open door of the room. | `appliance_door`                        |       | If published |
| `power`, `energy`, `voltage`, `current` | What it draws.                                                        | `power`, `energy`, `voltage`, `current` |       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

### Appliance { #appliance }

Any other household machine, with the contract of a washing machine. A recipe can work out `state` from the power of a plug.

`appliance`, offered for a device that publishes `appliance_state`, `cycle_phase` or `power`.

| Role                                    | What it is                                                            | Reading                                 | Order | Presence     |
| --------------------------------------- | --------------------------------------------------------------------- | --------------------------------------- | ----- | ------------ |
| `state`                                 | What the machine is doing.                                            | `appliance_state`                       |       | **Required** |
| `on`                                    | On or off. The name `state` is taken by what the machine is doing.    | `on_off_state`                          |       | If published |
| `phase`                                 | Where the cycle is.                                                   | `cycle_phase`                           |       | If published |
| `progress`                              | How much of the cycle is done, in %.                                  | `cycle_progress`                        |       | If published |
| `remaining_time`                        | The time left.                                                        | `cycle_remaining_time`                  |       | If published |
| `cycle_energy`                          | The energy since the cycle started.                                   | `session_energy`                        |       | If published |
| `cycle_water`                           | The water since the cycle started.                                    | `cycle_water`                           |       | If published |
| `door`                                  | The door of the machine. It never counts as an open door of the room. | `appliance_door`                        |       | If published |
| `power`, `energy`, `voltage`, `current` | What it draws.                                                        | `power`, `energy`, `voltage`, `current` |       | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

### Media Player { #media_player }

A TV, a soundbar or an amplifier. Nothing is required: one may only turn on and off.

`media_player`, offered for a device with a volume, a source, a channel, a mute or remote keys.

| Role                                    | What it is           | Reading                                 | Order          | Presence     |
| --------------------------------------- | -------------------- | --------------------------------------- | -------------- | ------------ |
| `state`                                 | On or off.           | `on_off_state`                          | `toggle_power` | If published |
| `input_source`                          | The source.          | `media_input`                           | `set_input`    | If published |
| `volume`                                | The volume.          | `media_volume`                          | `set_volume`   | If published |
| `mute`                                  | The sound is cut.    | `media_mute`                            | `toggle_mute`  | If published |
| `channel`                               | The channel.         | `media_channel`                         |                | If published |
| `key`                                   | A key of the remote. |                                         | `media_key`    | If published |
| `power`, `energy`, `voltage`, `current` | What it draws.       | `power`, `energy`, `voltage`, `current` |                | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them.

### Sowel display { #display }

A small screen that shows the house.

`display`, offered for a device that publishes `display_brightness`, `language` or `rssi`.

| Role               | What it is                        | Reading              | Order                    | Presence     |
| ------------------ | --------------------------------- | -------------------- | ------------------------ | ------------ |
| `brightness`       | The brightness of the screen.     | `display_brightness` | `set_display_brightness` | If published |
| `language`         | The language of the screen.       | `language`           | `set_language`           | If published |
| `wake`             | Wakes the screen.                 |                      | `wake`                   | If published |
| `rssi`             | The strength of its radio signal. | `rssi`               |                          | If published |
| `uptime`           | How long it has been running.     | `uptime`             |                          | If published |
| `firmware_version` | The version of its software.      | `firmware_version`   |                          | If published |

The maker's other readings, published as `generic`, are kept under the name the device gives them. [Named by the device](#names): `brightness`, `language`, `wake`, `rssi`, `uptime`, `firmware_version`.

### Camera { #camera }

A camera. Sowel shows its picture and its video. What it detects, its light and its siren are left for the owner to add.

`camera`, offered for a device that publishes any reading of the table.

| Role            | What it is                                                                 | Reading                    | Order                          | Presence      |
| --------------- | -------------------------------------------------------------------------- | -------------------------- | ------------------------------ | ------------- |
| `snapshot_url`  | The still picture.                                                         | `camera_snapshot_url`      |                                | If published  |
| `stream_url`    | The live video.                                                            | `camera_stream_url`        |                                | If published  |
| `monitoring`    | Whether the camera watches.                                                | `camera_monitoring`        | `set_camera_monitoring`        | If published  |
| `own_detection` | Whether the camera looks for movement. The picture stays when it does not. | `camera_detection_enabled` | `set_camera_detection_enabled` | If published  |
| `presets`       | The positions saved in the camera.                                         | `camera_presets`           |                                | If published  |
| `preset_go`     | Goes to a saved position.                                                  |                            | `go_to_camera_preset`          | If published  |
| `preset_save`   | Saves the current position.                                                |                            | `save_camera_preset`           | If published  |
| `preset_delete` | Deletes a saved position.                                                  |                            | `delete_camera_preset`         | If published  |
| `ptz`           | Turns the camera or zooms.                                                 |                            | `move_camera`                  | If published  |
| `detection`     | What was just detected: a person, an animal, a vehicle, a movement.        | `camera_detection`         |                                | Added by hand |
| `light_mode`    | The mode of its light.                                                     | `camera_light_mode`        | `set_camera_light_mode`        | Added by hand |
| `siren`         | Sounds the siren.                                                          |                            | `trigger_camera_siren`         | Added by hand |

[Named by the device](#names): `snapshot_url`, `stream_url`, `monitoring`, `own_detection`, `presets`, `preset_go`, `preset_save`, `preset_delete`, `ptz`, `detection`, `light_mode`, `siren`.

</div>

<!-- /contracts -->
