# Equipments

Equipments are the core concept in Sowel. An equipment is a **functional unit** that you interact with daily: "Living Room Spots", "Bedroom Shutters", "Kitchen Sensor".

**A Device is what's on the network, an Equipment is what's in the room.** You never think about the Zigbee dimmer module installed behind the wall: you think about your living room lights.

![Equipments admin page grouped by zone and type](../screenshots/equipments-en.png)

## Creating an equipment

Go to **Administration > Equipments** and click **Add Equipment**.

### Step 1: Basic information

| Field       | Required | Description                                                            |
| ----------- | -------- | ---------------------------------------------------------------------- |
| Type        | Yes      | The equipment category (see [Equipment types](#equipment-types) below) |
| Name        | Yes      | A meaningful name like "Living Room Spots" or "Kitchen Sensor"         |
| Zone        | Yes      | Which room or area this equipment belongs to                           |
| Description | No       | A note for yourself                                                    |

!!! info "Type cannot be changed after creation"

    Choose the type carefully: it determines which devices are compatible and how the equipment is displayed. The one exception: a shutter, an awning, a door and a window can be switched into one another from the equipment's **Edit** form, since they bind the same way (see [Door](#access)).

### Step 2: Select devices

Click **Next: Select devices** to see a list of compatible devices. Sowel filters devices automatically based on the equipment type.

- Select one or more devices
- Click **Create**

Sowel binds the values and commands this type of equipment uses (temperature, humidity, battery...), and they are available on it at once. If something goes wrong, no equipment is created and the form says why.

!!! tip "You can skip device selection"

    You can create an equipment without a device and bind one later from the detail page.

### Multi-device binding

A single equipment can bind to **multiple devices**.

**Example:** Three separate IKEA dimmer modules power the spotlights in your living room. Create one "Living Room Spots" equipment and bind all three. One toggle turns all three on, and one slider dims them.

A light on several modules, or on several channels of one module, is one light everywhere: its page, its row, its tile, the phone, the zone commands, recipes and assistants.

- It shows **on** when at least one module is on. A module that is offline does not count, unless they all are.
- The button sends the same order to every module. If one does not answer, the others switch anyway, and Sowel raises its "order not confirmed" alarm for that one.
- The slider shows the level of the first dimmer. Each of the others takes the same proportion of its own range.

A **plug that meters** bound with a bulb is not one of its modules, or every press would cut the power of a smart bulb. A plug is a plain relay that measures; what dims or changes colour is always a module, even if it measures too. When a light has only relays and they all measure, they are all modules.

- When the plug is the one bound as `state`, the button drives the plug alone, however many bulbs stand behind it, and the light shows on when the plug is.
- When a bulb is bound as `state`, the button drives the bulbs and leaves the plug alone. With two bulbs, it drives both.
- The zone's _All lights off_ switches the plug and the bulbs in both cases.

A plug that **measures nothing** counts as a module, like a wall lamp on its own relay beside a dimmed ceiling lamp. If such a plug only feeds a smart bulb, turn on [Measures only](devices.md#measures-only) on the plug's page, or do not bind it. The button then drives the bulb, and the light shows on or off as the bulb does.

---

## Equipment types

Sowel ships a closed catalogue of equipment types. Every equipment in your home is one of these, and the type drives both the UI controls and the expected data shape. The [contracts page](../technical/data-model/contracts.md) lists everything each type reads and accepts.

### Families { #families }

Every type belongs to a **family**: what the equipment acts on or measures. The room view groups equipments by family, one section each, named after it, and the family colours the section title and the equipment's icon square.

| Family (colour)       | Types                                                                       |
| --------------------- | --------------------------------------------------------------------------- |
| **Lights** (amber)    | on/off, dimmable and colour lights                                          |
| **Openings** (indigo) | shutter, awning, door, window, gate, pool cover                             |
| **Climate** (brick)   | thermostat, radiator, VMC                                                   |
| **Water** (teal)      | water valve, pool pump, pool heat pump, water heater                        |
| **Energy** (green)    | energy meters, solar panel, UPS, home battery, EV charger, electric vehicle |
| **Sensors** (violet)  | sensor, weather station, weather forecast, camera                           |

Media players, appliances, plugs and relays, buttons and remotes, and displays have no family: they sit in sections of their own (**Media**, **Appliances**, **Plugs**, **Controls**, **Displays**), without a colour.

At rest an equipment's icon square takes the pale shade of its family. While the equipment **runs**, it takes the full colour: a light on, a radiator heating (comfort), a thermostat or a VMC on, a valve open, a pump or a water heater on, a charger or a car charging. Openings, meters and sensors never fill: their state is the pill on the row. The icon square of an equipment without a family never changes; its state is on its controls.

A **plug or relay** can be given a family, because the same plug drives a radiator in one room and a router in another: on the plug's page, **Configuration → Family** (administrators). A plug set to **Climate** sits in the Climate section, in its colours, and fills while it is on. **None** keeps it with the plugs.

### Lights

| Type                 | Controls                             | Expected data                               |
| -------------------- | ------------------------------------ | ------------------------------------------- |
| **Light (On/Off)**   | Toggle On/Off                        | state (on/off)                              |
| **Light (Dimmable)** | Toggle + brightness slider           | state, brightness                           |
| **Light (Color)**    | Toggle + brightness + color controls | state, brightness, color, color temperature |

### Shutters

| Type        | Controls                                   | Expected data                              |
| ----------- | ------------------------------------------ | ------------------------------------------ |
| **Shutter** | Open / Stop / Close + position display     | position (0% = closed, 100% = open)        |
| **Awning**  | Retract / Stop / Extend + position display | position (0% = retracted, 100% = deployed) |
| **Window**  | Open / Stop / Close + state pill           | position (0% = closed) and/or end state    |

Awnings share the shutter control surface (same position binding, same OPEN/STOP/CLOSE buttons) but use the awning vocabulary throughout the UI: _Déployé / Rétracté_ state pills, _Déployer / Rétracter_ button labels, dedicated "Stores bannes" group in the zone view. Mapping: RF-up = retract = position 0, RF-down = deploy = position 100. See the [somfy-rts plugin](https://github.com/mchacher/sowel-plugin-somfy-rts) for an integration example that handles both shutter and awning families against the same Somfy RTS hardware.

A **window** is a motorised window, such as a Velux roof window driven through a Somfy TaHoma box. It binds and is driven like a door: Open / Stop / Close, a slider when a position order is bound, and the door's state pill (Open, Closed, Moving, Fault; the position when no word is reported). It is listed with the other openings in the zone view, but it is counted on its own: the zone shows a windows pill (« 1/5 »), apart from the shutters and from the window contact sensors, and no « close all shutters » command ever reaches it. The zone commands **Open all windows**, **Stop** and **Close all windows** act on the windows of the zone and its sub-zones only. A window open by even 5 % counts as open.

### Climate

| Type             | Controls                                                | Expected data                                                                                                          |
| ---------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Thermostat**   | Temperature display, setpoint − / +, power on/off, mode | core: current temperature, setpoint, run state, power, operating mode; then whatever else the device offers, as extras |
| **Heater**       | Comfort / Eco toggle, or one button per pilot-wire mode | relay state (ON = eco, OFF = comfort), or pilot-wire mode with optional power/energy                                   |
| **Water Heater** | On/Off toggle, optional dedicated Solar toggle          | on/off relay state, optional solar-channel state, optional water temperature (display only), optional power/energy     |

Thermostat covers air conditioning, pellet stoves, and heat pumps. Heater covers individual electric heaters on a pilot wire (fil pilote), driven by a relay or by a pilot-wire module. Water Heater (chauffe-eau / cumulus) is an on/off relay for a hot-water tank: auto-binds the on/off channel (and its power/energy when the relay meters them); a water-temperature probe can be bound optionally and is shown but kept out of the room temperature average. Setpoint control is intentionally out of scope (that would be a thermostat).

A thermostat has a **core** and **extras**. The core is the small set every thermostat shares and every Sowel surface relies on: `temperature`, `setpoint`, `state`, `power`, `operationMode`, plus `outsideTemperature` when the unit carries an outdoor probe. Sowel recognises a device as a thermostat when it can be given a setpoint, whatever the plugin calls the key. Everything else the device offers (a fan speed, an ioniser, a pellet stove's programme and alarm reset, a vendor setting Sowel has never met) is bound too, but as an **extra**: the card leads with the core and lists the extras in a secondary section, one control per bound command (buttons for a choice, a toggle for an on/off, an action button for a one-shot, a stepper for a number) and one chip per reading. Extras vary from one thermostat to the next and never define the type. The operating mode uses a common vocabulary: `auto`, `heat`, `cool`, `dry`, `fan`, and `off` on units whose mode carries the stop.

On a thermostat, the on/off state reported by the device itself is bound under the `state` alias, the same on/off alias relay-style equipments use. This matters on a **submetered** thermostat (a heat pump measured by a clamp): there the `power` alias carries the live wattage, and the wattage cannot tell the UI whether the unit is on or in standby. If your thermostat card never shows as on, open the equipment's missing-bindings panel and add the device's power reading: it is offered as `state`. Legacy thermostats with the boolean bound directly under `power` keep working unchanged.

The setpoint has the same − / + buttons on the equipment page, in the Home rows, on the dashboard and in its phone panel, and so do a thermostat's numeric extras, an EV charger's current and a car's charge limit. The value follows each tap at once and one order leaves after the last one: about 0.6 s later for a cloud device, 0.15 s for a local one. See [Dashboard](dashboard.md#equipment-widget).

**Heater: relay or pilot-wire module.** It is one equipment type; what the device offers decides the controls.

- A **relay** on the pilot wire gives Comfort / Eco (relay ON = eco, OFF = comfort). Until Sowel has a reading of the relay, the heater shows « Unknown » rather than Comfort: a tap puts it in comfort, and its panel offers both modes.
- A **pilot-wire module** (NodOn SIN-4-FP-21 and similar, through Zigbee2MQTT) gives the modes it accepts among Comfort, Comfort -1 °C, Comfort -2 °C, Eco, Frost protection and Off. Sowel binds the mode and the power / energy readings, and leaves the module's on/off `state` out: on these modules it does not mean comfort or eco. A heater created before Sowel knew these modes shows its mode without buttons: open its missing-bindings panel and add what it offers, then remove the old `state` binding, or a recipe could still command it.
- The setpoint stays on the radiator: a mode lowers the target, it does not set one. Some radiators only follow the pilot wire once put in external programming, and older ones may ignore Comfort -1 and -2. Sowel shows the order the module sends.
- The Presence Heater recipe drives relays only; it refuses a heater that has no on/off `state`.

A water heater (and a switch) can also carry a dedicated **solar** on/off channel, independent from the main on/off: a second contact (e.g. a SONOFF MINI-ZBD Zigbee dry-contact relay driving the photovoltaic input of a heat-pump water heater). It is bound explicitly under the solar role, distinct from the appliance's normal operation. On a water heater left on permanent mains, only the Solar toggle appears; the card shows one toggle per bound channel. The solar channel is the actuator a solar-surplus recipe drives through the energy arbiter; the arbitration logic itself stays in the recipe.

### Access

| Type     | Controls                         | Expected data                                                       |
| -------- | -------------------------------- | ------------------------------------------------------------------- |
| **Gate** | Operate button + state indicator | gate state (open, closed; drawn open, without a word, when unknown) |

!!! tip "Dashboard icon"

    You can choose a specific icon for gates on the dashboard: standard gate, sliding gate, or garage door.

A gate can be driven by any on/off relay: a Zigbee dry-contact module (e.g. SONOFF MINI-ZBD), a LoRa relay channel, or a Somfy RTS remote. The command button triggers it as a momentary action. Configure the pulse behavior (inching / auto-off) on the device itself. If the gate's page says **This command does not move the gate**, first check the modes, recipes and buttons that use it, because they will move it once it is repaired. Then press **Change device** and choose the same device again. If one of them moves the gate today with the order `state`, change it to `command` afterwards: the repair removes `state`. Bind a door contact sensor (e.g. SONOFF SNZB-04P) to the same equipment to get the open/closed state; without one the state shows as unknown.

An administrator can turn on **Confirmation before action** on the gate's equipment page. Every press that would move the gate then asks first. This applies on the Dashboard, in the Home view, in the Equipments list and on the equipment page, with a slide on a touch screen and a dialog with a mouse. **Stop** never asks: it is sent at once. See [Gates that ask first](dashboard.md#gate-confirmation).

| Type     | Controls                                                 | Expected data                                                                   |
| -------- | -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Door** | Open / Stop / Close + state pill, slider with a position | end state (open, closed, opening, closing, fault) and/or position (0% = closed) |

A **door** is a motorised door that takes explicit Open / Close / Stop orders and reports where it is: a chicken-coop door with limit switches, a garage door driven by its own motor protocol. It binds like a shutter, but it is not one: it has its own « Doors » group in the zone view, its own zone count (« doors 1/2 »), and no « close all shutters » command ever reaches it. A garage door driven by a single impulse on a dry contact stays a **gate**.

The pill reads the door's own word first (Open, Closed, Moving, Fault), and its position when it reports no word. In a zone count, a door is open unless it is proven closed: moving, in fault or unknown, it counts as open.

!!! tip "Turning a shutter into a door or a window"

    A shutter, an awning, a door and a window can be switched into one another from the equipment's **Edit** form: the type selector offers those four. The equipment keeps its bindings, history, recipes and dashboard tiles. For every other type the selector stays locked. A recipe whose slot only accepts shutters keeps running, but its picker no longer offers the equipment the next time you edit it.

### Sensors

| Type                 | Controls / Display                                                                                     | Expected data                                                                                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sensor**           | Read-only multi-value display, auto-adapted                                                            | temperature, humidity, pressure, CO2, VOC, luminosity, noise, battery, motion, contact, water leak, smoke                                                                                                                                                           |
| **Weather Station**  | Multi-value display; a gauge that measures only rain gets a [rain tile](dashboard.md#equipment-widget) | temperature (with today's measured min/max shown underneath), humidity, pressure, rain (1 h and 24 h totals, plus _Rain today_ since midnight when the station reports it; history bars per hour and per day, each day cut at local midnight), wind, noise, battery |
| **Weather Forecast** | Day-by-day forecast cards (J+1 to J+5)                                                                 | weather condition, temperature min/max, rain probability, wind gusts                                                                                                                                                                                                |
| **Button or remote** | Not directly controlled (used as trigger)                                                              | action events (single press, double press, long press)                                                                                                                                                                                                              |

The generic **Sensor** type adapts its display automatically. Boolean sensors (motion, contact, water leak, smoke) get appropriate badges; numeric sensors get values with the right unit and icon. A sensor that has not reported yet shows a dash (–), never "OK" or "Closed": a smoke or leak sensor that keeps showing one has not been heard since it was added. A contact in that case has the open icon.

**What the sensor measures.** An equipment that reads the temperature or the humidity of a room has a **What the sensor measures** row in its Configuration card (admins only). It says **Air of the room** by default, and the reading counts in the zone's average. Pick **Outdoors**, **Water**, **Soil**, **The device itself** or **Something else** (a freezer, a closed box) to take it out.

**Motion sensitivity.** When a motion sensor exposes a sensitivity setting, its equipment page shows a **Motion sensitivity** row in the Configuration card (admins only), with Low, Medium and High. A battery sensor sleeps between two detections, so it takes the new value at its next wake-up, that is, the next motion it detects; until then the row says **Waiting for the sensor**. Lower it when a sensor triggers with nobody around.

Buttons are inputs only: bind them to a [recipe](recipes.md) action or a [mode](modes.md) toggle through **Administration > Buttons**.

### Energy

| Type                        | Controls / Display                                                 | Expected data                                    | Notes                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Energy Meter**            | Power (W) and daily energy (Wh/kWh)                                | cumulative energy (Wh)                           | Submeter for a circuit (heat pump, pool, EV charger). Feeds the [by-usage breakdown](energy.md#total-by-usage-toggle). |
| **Main Energy Meter**       | Same + drives the [Energy monitoring](energy.md) page              | power, energy (with HP/HC tariff classification) | One allowed per system.                                                                                                |
| **Energy Production Meter** | Production display + autoconsumption calculation                   | production power, cumulative production          | One allowed per system.                                                                                                |
| **EV Charger**              | Start/stop, vehicle state, power, session energy, charging current | see below                                        | A controllable load and a submeter. Deferrable by default for the [energy arbiter](energy.md).                         |

#### Home battery { #home-battery }

A **home battery** stores electricity for the whole house: it charges on the sun or the grid, and gives the energy back later. Its tile, its row and its page say the same three things: what it does (**Charging**, **Discharging**, **At rest** under 5 W, or **Full** at rest from 99.5%), the power without a sign, and the level. The bolt on its icon shows only while it charges. The equipment's page adds what the maker reports beyond that, such as the temperature or the number of cycles, and the [Live view](energy.md#live-battery) gives the battery a box of its own. A link leads to what it saves, on the [Costs page](energy.md#costs-battery).

- **Expected data:** power, positive while charging and negative while discharging; level in %. A battery that does not report its level works without it.
- **Two ways to measure it.** Its own integration (the battery, or its hybrid inverter), or a **separate meter** on its cable, such as a clamp. You can take both on one battery: the meter then gives the power, the battery its level, and the page says which device the power is read from.
- **Check the direction once**, on the equipment's page, while the battery charges or discharges: if its own app says the opposite, the house's consumption is wrong with it. Press **Reverse the direction** in the Configuration card. What is stored from then on is right; what was stored before stays as it was. When the meters contradict the battery, usually in the evening, its power is ignored everywhere, the stored energy included, the surplus arbiter pauses, and the page says so. Compare with the battery's own app before you reverse anything: panels without a production meter, or another wrong meter, give the same message, and reversing a right direction would spoil what is stored.
- **A battery that goes silent** reads **No reading**, with the age of its last reading instead of a power, and keeps its last level. This holds at rest too: 0 W that is no longer reported may be a plugin that stopped. With a separate meter, the power goes when the meter is offline, and the level alone when the battery's own device is.

**With a separate meter.** Pick the meter in the list of devices when you create the battery. Sowel shows what it reads now and asks what the battery is doing: a clamp reads positive or negative depending on how it was mounted. If the battery is at rest, or if you do not know, create it all the same and check the direction later. Three things to know:

- The meter must go **negative** when the current changes direction, and report at least once a minute or so, even when nothing changes. A plug that only shows positive values does not work, nor yet does a meter that only gives two counters, one in and one out.
- The meter measures the battery and nothing else on that cable.
- A meter that another equipment already uses is refused, or the battery's charge would count as consumption. If you had declared it as an energy meter, delete that meter first.

Sowel shows the battery, and [runs it if you ask](energy.md#battery-control) when its plugin takes orders. A house has one battery at most, and none is created without a power.

The home battery is in **beta**: it was tested on a simulated house, and the first real installations are trying it. Compare the figures with your battery's app during the first days, and [report](https://github.com/mchacher/sowel/issues/1593) what does not match.

#### Electric vehicle

An **electric vehicle** is a battery-electric or plug-in hybrid car, read from its maker's cloud. Its card draws the car as its own gauge: the body fills with the battery level (amber while charging, red under 20 %), and a charging post with its cable appears while the car is plugged in. Under it come the battery level, the electric range, the charging state (_Plugged in_, _Waiting for power_, _Charging_…) and, when the car's last report is more than 15 minutes old, how old it is: a sleeping car reports nothing, and an old battery level is not today's. Its detail page adds **Wake up** and **Start charging** buttons and a charge-limit setting when the car supports them, and a small refresh button that reads the car's latest report at once (it does not wake a sleeping car), and shows the charge limit on the battery bar. A click on the card opens that sheet, on desktop as on mobile.

Sowel defines what a car carries, whatever the maker: battery level, range, plugged, charging state, last report time, at home (yes/no, no coordinates), mileage, charge limit, and the wake, start-charging and refresh commands. A car is not an energy meter nor a flexible load: the charger measures and is controlled. Fuel and climate values of a plug-in hybrid stay visible as extras.

#### EV charger

An **EV charger** (borne de recharge) is a charging station for an electric vehicle, portable or wall-mounted. Its card shows whether a car is plugged in (_Unplugged_, _Plugged in_, _Charging_), the live power while it charges and the energy delivered this session; its detail page adds a start/stop toggle and a charging-current stepper bounded by the charger's own range. On mobile, a tap opens the detail sheet: starting a charge is never a single accidental tap. A charger offers no timed command: its charge is driven by a recipe and the energy arbiter.

Sowel defines what a charger carries, whatever the integration: start/stop (`state`), the vehicle state (`vehicle`), live power (`power`), energy history (`energy`), the charging current (`charge_current`), the session energy (`session_energy`), and the measured current and voltage. An integration that reports these provides a charger Sowel recognises on its own; the device picker offers it first. Anything else the charger reports (a status code, a temperature, the last session) stays visible as an extra.

A charger that is switched on does not make a car charge: the car decides. When a start order gets no charge within about 30 seconds while a car is plugged in, the alert says that the vehicle is not asking for current: its battery is full, it is asleep, or a charge is scheduled in the car or its maker's app. The alert clears as soon as the car starts charging.

The first supported charger is the dé portable charger, through the [Tuya (local)](https://github.com/mchacher/sowel-plugin-tuya) integration from its version 0.2.0 (earlier versions publish the charger without these categories). Charging from solar surplus or off-peak is a recipe's job, through the energy arbiter; the equipment only exposes and commands.

**A charger that reports nothing** (a wallbox with no connection, for instance) can still be followed through an energy meter on its supply line: a current clamp or a DIN-rail meter that Sowel already reads. Create an EV charger and pick that meter: the device picker lists energy meters after the chargers, marked _metered only_. Such a **metered charger** shows its power and energy, with no start/stop, and its charging sessions are found from its power (below). A clamp measures one phase: on a three-phase charger it sees a third of the energy. Do not enable energy management on it unless the meter also switches the line (a metering relay): otherwise Sowel cannot switch it.

#### Charging sessions and cost per vehicle

Every plug-in on a charger is a **charging session**, from plug-in to unplug: pauses and restarts inside it (solar surplus, clouds, off-peak) stay one session, and a session under 0.1 kWh is not kept. Its energy is what the charger measures, losses included, since that is what you pay. Each 5-minute window is priced at its own tariff (peak or off-peak), and **solar is free**: the car is served last by the sun, so it is charged only what the house had to buy from the grid because of it. In a home with a battery, **what the battery gives the car is free too** and is shown apart from the sun; the energy the battery buys from the grid is never charged to the car. The cost is computed when you read it, at the prices in force on the day the session started ([price history](energy.md#step-4-optional-configure-your-contract-prices-and-off-peak-hours)): a later price change does not touch past sessions, and correcting the price of that period does. A session that crosses a price change is priced whole at the prices of its start. A session can last several days (a car left plugged in over a weekend): its end then shows with its day, as in _Nov 7 12:11 PM → Nov 9 11:55 AM_.

Sowel then works out **which car charged**, from what the cars report through their maker's cloud: plugged in, charging, battery rising, at home. A car that said it was charging or plugged in a few minutes before the session opened counts too, unless another session was in progress at that moment. Sowel waits two hours after the unplug, because a car's cloud often reports late, and decides only when it is sure; otherwise the session stays **To attribute**. Every car known to Sowel is a candidate on every charger.

- **The charger's page** lists its sessions month by month, with the car each one belongs to (_auto_, _corrected_, or _To attribute_ with the reason). Tap a session to choose the car, **Other vehicle** for a guest (counted for no car), or **Attribute later**. Any user can do it, not only an administrator, and the choice is final: Sowel never changes it again.
- **The vehicle's page** has a **Home charging** section: the month's cost and energy, a bar split into grid off-peak, grid peak and solar (and battery, when it gave some) with the kWh and € of each part, the **cost per 100 km**, and the month's sessions.
- **The charge in progress** also shows on the vehicle's page, above the month, as soon as Sowel knows which car it would attribute it to: the live power while charging; during a pause, since when and why (charger switched off, the car's charge limit reached, or waiting for the car); after the unplug, the time it will be attributed, with a **That's …** button to attribute it now. It counts in the month only once attributed.

- **A metered charger** does not say when a car is plugged in, so its session starts when its power reaches 500 W and ends after 30 minutes under 500 W, dated at its last active minute; a pause under 30 minutes stays in the session. The rest is the same: cost, solar share, attribution, card on the car (without the reason of a pause).
- **Two chargers.** A car charges on one charger at a time: a car Sowel gives to a session on one charger is not a candidate for a session at the same time on another. And a charger can name a **usual vehicle** (on its page, for an administrator): when several cars could have charged during one of its sessions, the session goes to it (_usual vehicle_). It never takes a session no car claims, such as a guest's.
- **Two cars charging at once** on two chargers report to both sessions. Sowel tells them apart by what is measured: the power each car says it charges at, compared with each charger's (when its integration reports it), then the energy each car's battery took, compared with each session's energy (once Sowel has learned each car's energy per battery point). The list then reads _auto (power)_ or _auto (energy)_. When nothing separates them clearly, both stay to attribute. The usual vehicle is only for a charger that always serves the same car.
- **When Sowel guesses, it says so.** A session given by a usual vehicle reads _usual vehicle_, and so does the session on the other charger that it decided. A car Sowel last saw away from home must be seen home again before it can take a session. When two cars charge at once, they share the house's grid import and its solar.

The cost per 100 km is the price you paid per kWh at home, times the car's consumption, which Sowel measures itself: how much battery the car uses per km while driving, and how many kWh one battery point takes, learned from your home charges. Charging elsewhere (at work, on the motorway) does not distort it: a drive during which the battery rose is left out. It appears after a first home charge of at least 10 % and 50 measured km in the month. For a **plug-in hybrid** (a switch on its page, for an administrator), it is not shown: part of its km run on fuel.

Sessions start when this feature is installed: earlier months are not rebuilt. Energy → By usage counts all the charger's kilowatt-hours, solar included, at the price the house paid in each hour, so its € there differs from the sum of its sessions.

### Media

| Type             | Controls                                                                                | Expected data                                                          |
| ---------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Media Player** | Power on/off, source (inputs and apps), volume, mute, channel, arrows, digits, playback | power state, current source, volume level, mute, channel, picture mode |

The page of the equipment and the panel of its [dashboard tile](dashboard.md) hold the same remote control. It shows only what the device and its plugin offer.

- **Source**: one list for the inputs and the apps. You can pick one while the TV is off, if its plugin can turn it on.
- **Volume**: − and + move the level at once, and one order leaves after your last tap. The level is in the unit of the device, « 18 » on a TV, « -30.5 dB » on an AV receiver. Changing the level while the sound is muted turns the sound back on.
- **Arrows / Digits**: the switch chooses which keys are shown. The TV gets the digits in the order you press them.
- A key is sent once. If the TV did not get it, Sowel says why and never sends it later, nor a volume: a late digit would change the channel. Keys leave no line in the activity feed.

A TV that was set up before this remote control keeps the controls it had. Add the missing data and orders from its page to get the others.

**A metering plug beside a TV.** If you bind the plug to the TV's equipment to follow its consumption, its on/off command is bound too, as `state_2`. The on/off button switches the TV, not the plug, but anything that sends `state_2` cuts the power of the TV. To rule that out, open the plug's page in **Administration > Devices** and turn on [Measures only](devices.md#measures-only): Sowel removes the command after asking, keeps the measures, and no longer suggests the command.

To remove the command from this TV only, do it by hand. Sowel will suggest it again under **Bindings**:

1. Open the TV's page and unfold **Bindings**.
2. Under **Commands**, find the line that names the plug and click the unlink icon at its end. It appears when the mouse is over the line. The plug's measures, under **Data**, stay bound.

Either way, on a TV created before Sowel 1.109.0, the plug may have taken the alias `state`, and the TV's own command is there as `state_2`. Remove that one too, under **Commands**, then use **Add** to bind it again with the alias `state`.

### Appliances

| Type                | Controls / Display       | Expected data                                                                                                                     |
| ------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| **Washing machine** | Read-only status display | run state, phase (wash, rinse, spin...), progress (%), remaining time, energy and water used by the cycle, door, power and energy |
| **Appliance**       | Read-only status display | the same, for any other machine that runs a cycle (dryer, dishwasher)                                                             |

The tile and the equipment page show the state, then the phase, the progress and the remaining time while a cycle runs. A tap or a click on the tile opens the panel. What only one maker reports, such as the program, the spin speed or the detergent levels, is listed there under **Other data** and stays visible when the machine is off.

**From Appliance to Washing machine.** The edit form does not offer this change. An existing appliance keeps working as it is, with the same panel; choose **Washing machine** when you create a new equipment. If the `appliance-cycle` recipe is to follow it, update that recipe to 0.2.0 first, because its older versions refuse this type.

**Run state from a metering plug.** A machine that reports no state of its own (a washing machine behind a metering plug) can get one from a recipe that reads its power and publishes the state on the equipment, for instance `off` / `ready` / `running` / `finished`. The card, the panel and the history then show it like a state from the machine. With a plug, the card shows the machine on from 1 W, even without a state.

!!! tip "End-of-cycle notification"

    Use a `state-watch` recipe on the run state, with the value `finished`. A SmartThings washer reports it from version 2.2.0 of its plugin; an alarm already set on `ready` keeps working.

### Water

| Type            | Controls                                                                                   | Expected data                                                                    |
| --------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| **Water Valve** | Toggle On/Off, "Water for X min" timed action on a Zigbee valve (firmware-side auto-close) | state, flow rate (m³/h), battery, device status (normal / water shortage / leak) |

Designed for devices like the SONOFF SWV. Standard aliases: `state`, `flow`, `battery`, `status`, `duration`, `cycles`, `interval`, `capacity`, `autoCloseOnShortage`. Only `state` is required: the UI adapts to whichever are bound. Zones aggregate open/total valves and sum live flow across the tree.

### Pool

| Type               | Controls                               | Expected data                                                          |
| ------------------ | -------------------------------------- | ---------------------------------------------------------------------- |
| **Pool Pump**      | Toggle On/Off + daily runtime display  | pump state, daily runtime                                              |
| **Pool Cover**     | Open / Stop / Close + position display | cover position (0% = closed, 100% = open)                              |
| **Pool Heat Pump** | Target water temperature               | water temperature, target setpoint, mode, relay of the filtration pump |

Pool equipments work with the **Pool Pump Schedule** recipe (daily runtime tied to water temperature) and feed the pool widgets on the dashboard.

#### Water temperature of a pool heat pump

The probe only measures the pool while the water flows. When the filtration pump stops, every screen keeps the last temperature measured in flowing water. After 24 hours without a new reading, a dash replaces it.

Sowel knows that the water flows from the relay of the filtration pump, the one you choose when you create the equipment. When the pump starts, the temperature is refreshed with the first reading that follows. If several relays are bound, or none, or if the relay belongs to the same device as the probe, Sowel goes by the mode of the heat pump.

### Cameras

| Type       | Controls                                                                                                                       | Expected data                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **Camera** | Live view, snapshot refresh, monitoring on/off, detection by the camera on/off, spot light, siren, move, zoom, saved positions | snapshot, live stream, monitoring state, detection by the camera, spot light mode, last detection, saved positions |

The **Camera** type is vendor-agnostic: any camera plugin that reports the
right data can bind to it. None of these are required; the detail page only
shows the controls the bound camera actually offers.

!!! tip "Every feature is opt-in, per camera"

    Whether a given camera shows a live stream, lets you toggle monitoring, or reports detections depends only on which data/orders you bind to it, with the same binding mechanism as every other equipment type. Creating a camera from a discovered device auto-binds the snapshot, live stream and monitoring toggle; the spot light control, siren, and detection events are opt-in: add them later from the equipment's detail page ("Add binding") if you want them. A feature you don't bind is unreachable even via the API, not just hidden. This is a deliberate privacy control.

Live view and snapshots are proxied through Sowel's backend: your browser
never talks to the camera directly, and never learns its network address.

#### Detection by the camera

When the camera can turn its own detection on and off, its page has a **Detection by the camera**
switch next to the monitoring one. Unlike monitoring, turning it off keeps the picture: the camera
still films, it just stops looking for movement, people or animals, and its maker's app stops
alerting you. Like the monitoring switch, it is bound when the camera is created, and it moves at
once, then waits for the camera to confirm. It shows « unknown » when the camera does not say whether
it is on.

Do not confuse it with **Receive notifications** (see [Be notified of a detection](#be-notified-of-a-detection)),
which only chooses what Sowel tells your phones. The two are linked: with its detection off, the camera
may no longer report anything to Sowel, and Sowel's own notifications for this camera stop too.

#### Move, zoom and saved positions

A camera that turns shows arrows on the edges of its picture, live or not: each press turns it one
small step that way, and the picture is read again a second later. Only the directions the camera
accepts have an arrow. While a move runs, the arrows wait, so that presses do not pile up. A press the
camera could not follow is not tried again later: the camera never turns on its own minutes after.

The `−` and `+` buttons in the corner zoom. When the camera zooms by itself, they ask it to. Otherwise
Sowel enlarges the picture on your screen, ×2 then ×4: drag it to look at another part. This zoom
sends nothing to the camera and goes back to ×1 when the camera is turned off.

When the camera remembers positions, they are listed under the picture: press one and the camera goes
there. **Save this view** keeps the current view under a name (32 characters at most); **Edit** shows
a × to delete a position, after a confirmation. These are the camera's own positions, the ones its
maker's app shows too.

Creating a camera from a device that can do this binds the moves and the positions with the picture;
for a camera created before, add them from its page ("Add binding"). Arrows, zoom and positions are
hidden while monitoring is off.

#### The Cameras page

As soon as the house has an enabled camera, a **Cameras** entry appears: a tab in the bottom bar on a phone, a line in the menu on a computer. The page shows every camera, one under the other on a phone, with its latest picture (renewed every 30 seconds), how old that picture is and, when the camera allows it, a switch that turns monitoring on or off. The switch moves at once and Sowel writes « Turning off » until the camera reports the new state, within a few seconds or up to a minute depending on the integration. If the camera has not confirmed after 70 seconds, the switch returns to the real state and Sowel says so. A camera without this switch shows its room instead. Press a picture to open the camera's page, where the live view and the other controls are. Each camera also stays in its room, like any other equipment.

On a phone, the bar holds five tabs at most. In a house that has both cameras and energy data, **Modes** moves to the top of the **More** menu.

While the monitoring of a camera is off, Sowel shows its last view, blurred, with « Monitoring off »: nothing is broken, turn monitoring back on to see the picture again. Only a tiny copy of that view, 32 pixels wide, is kept, on your phone or computer, and signing out erases it. A device that has not shown this camera yet has a grey background and « No picture » instead.

#### Be notified of a detection

Turn on **Receive notifications** on the camera's page, or when you add the camera. Every phone and computer that turned notifications on in **My account** is then told of what the camera sees, for example « Person detected ». A press on the notification opens the camera.

Under the switch, choose among what your camera can tell apart (persons, animals, vehicles, movements) and the delay between two notifications of a same kind, five minutes unless you change it. Each kind counts apart: a cat does not hide the person who comes a minute later. A second person within the delay sends nothing, then or later. The switch is off at first, and only an administrator sees it. The notification carries no picture, and how soon it comes depends on the integration of the camera.

For Telegram, or a text of your own, bind the detection on the camera's page and add a notification on it in **Administration**, **Notifications**. Telegram is always in English. Turn the switch off in that case, or your phones are told twice.

### Other

| Type              | Controls                    | Expected data                         |
| ----------------- | --------------------------- | ------------------------------------- |
| **Plug or relay** | Toggle On/Off + state badge | state (on/off); optional power/energy |

A **metering plug** (e.g. SONOFF S60ZBTPF) is a `Plug or relay` that also
reports `power`/`energy`. Bind it as a switch and Sowel automatically captures
the metering: the card shows live power next to the toggle, the consumption
feeds the energy dashboard (history, HP/HC), and the plug appears in the live
submeter breakdown. It keeps its ON/OFF control. A basic relay with no
metering data behaves as a plain switch.

A plug sits in the **Plugs** section until you give it a [family](#families) (**Configuration → Family**): a plug that drives a radiator belongs in **Climate**.

#### UPS

A UPS (through the NUT plugin) has a read-only detail panel built on the same
flow diagram as the Live energy page. Its first line gives the state (On mains,
On battery, Battery low…) and, in large figures, the runtime left, then the
load and the battery level. Below, the diagram links the mains, the battery
and the protected load: the route carrying the power is a ribbon ending in an
arrowhead at the load, and a small bar under the load and under the battery
shows their level, in the warning or fault colour while on battery. While it
charges, the battery says so under its figure. Sowel never sends the UPS an
order: the orderly shutdown belongs to `upsmon` on each protected host.

---

## Managing equipments

In the list, an equipment whose devices are all unreachable is marked « Disconnected ». A sensor then no longer shows its last readings, only its battery if it is low. The on/off button of a light, a plug, a water heater or a water valve stays, in grey: its last state may no longer be true. On the equipment's page, it then says what it does (« Turn off », « Close ») instead of a state. The last flow of a water valve is not shown. A small warning sign means that some of its devices are unreachable, or that some readings are out of date.

### Detail page

Click on any equipment to see its detail page. It puts what you use first and what you set up last:

- **Use**: the header names the type and the room (« Thermostat, Living room »), then the controls adapted to the equipment type (value, setpoint, mode, buttons), the timed command when one is set, the charging sessions of a car or a charger, and the **history chart**, opened on the main series over the last 24 hours (temperature for a thermostat, power for a charger, position for a shutter, power for a home battery, battery level for a car). Fine settings stay folded: a thermostat's **Other settings** (remembered open or closed per equipment), a charger's raw **Charger details**. Pick another series or range in the chart as before.
- **Energy**: on a meter or a metered equipment, one card with the energy cumuls and the live electrical measures. On a meter it ends with what its maker reports beyond them, such as the frequency or the other phases.
- **Configuration** (administrators): one card at the bottom. Each setting is a folded row with where it stands (« Timed command, Disabled »): confirmation before action, order outcome, shared access, timed command, invert direction, already counted by, energy management, button actions, then the devices, history and bindings. A **?** next to a setting explains it. **Delete equipment** sits at the foot of this card; **Edit** stays in the header.

The **back** link returns to where you came from: the room, the dashboard, a mode, the equipment list. Opened from a direct link, it goes to the equipment's room (« Back to Living room »). The sidebar and the breadcrumb follow the same rule: the page sits under **Maison › room**, and under Administration only when you opened it from the equipment or device list.

The page loads the equipment once, then follows its live values without asking the server again. Only that first load, or a **Retry**, can fail. If the server is busy or cannot be reached at that moment, the page says so (« Server busy », « Cannot connect ») and offers **Retry**, unless Sowel already has the equipment in hand: the page then shows it and keeps it live, with no message. « Equipment not found » means the equipment really does not exist.

### An equipment of a Solite

An equipment brought by a [Solite](annexes.md) is marked **Solite: <name>** on its page. Solite
owns it: its name, type, room and bindings are set on Solite, so the page has no **Edit**, no
configuration card and no delete. **Open Solite** leads to Solite's pages. Its values, status and
history are Sowel's as for any equipment, it can go on the dashboard, in a recipe's settings or in
a mode, and it shows offline when Solite has been unreachable for a minute. Its orders go to
Solite, which applies its own rules: a refusal shows Solite's reason, and while Solite is
unreachable an order fails at once with **Solite unreachable** (see
[Ordering a Solite's equipments](annexes.md#ordering-the-annex)). Its Sowel-only settings (history
choices, confirmation, energy profile) stay at their defaults for now.

### Changing the device

From the detail page, click **Change device** to rebind the equipment to different devices. Sowel replaces all its bindings with those of the new devices. If this fails, or if the new devices offer nothing this equipment can use, nothing changes and Sowel says why.

On a device with several channels, pick the one you want. Otherwise Sowel takes the first one that still has a free command. On a two-channel dimmer, always pick it: a light that only switches channel 1 leaves its brightness free, and Sowel may take channel 1 again.

!!! warning

    This rebuilds the bindings from scratch, so custom aliases and per-binding
    historization settings are lost. To pick up new values without losing them,
    use **Add missing bindings** below.

### When a device is renamed or disappears { #device-gone }

**Renamed in Zigbee2MQTT**, a device keeps its equipments, its history and its place in the recipes. It takes its new name in Sowel too, unless you gave it one of your own there.

**Disabled, removed or no longer listed** by its integration, a device used by an equipment is not deleted. It shows offline, and so does its equipment. When it comes back, everything is as you left it. If it is gone for good, use **Change device** on its equipment, or delete the device from its page. A device no equipment uses is deleted at once.

**Replaced by another Zigbee device of the same kind**, remove the old one from Zigbee2MQTT, then give the new one the same name, before you use it in Sowel: it takes over the equipments of the old one. If the old one is still listed under another name, it keeps the equipments, and you have to bind them again by hand.

After an update, a device may stop providing a value or a command. In the **Bindings** section, the binding is marked « No longer announced by the device » after a day, and the count next to the title says how many are without a source. Remove the binding, or add the value that replaces it.

### Adding missing bindings

A plugin update can start publishing values a device did not report before. Those values reach the device, but an equipment bound before they existed does not pick them up on its own.

Open **Configuration > Bindings** on the detail page. When something is missing, Sowel says so and offers **Review**:

- every missing value is listed, checked by default
- uncheck anything you do not want, then confirm
- values that would be recorded in history are marked, and the total is shown before you confirm

Nothing is added until you confirm, so a value you removed on purpose only comes back if you ask for it. On a multi-channel device, only the channel this equipment already uses is offered.

**What an equipment draws.** A light, a pump, a ventilation or a valve created on a relay that measures also takes its power, energy, voltage and current, when the relay switches one thing and no other equipment already counts them. You no longer need an energy meter on the same relay: if you create one, declare it with [Already counted by](energy.md#when-one-meter-is-fed-from-another), or the consumption counts twice. An equipment created before Sowel 1.110.0 is not changed: add them here if you want its consumption on its page and in the energy breakdown. The same goes for the battery of a shutter and for the humidity of a thermostat, which then counts in the average of its room.

**What a meter reports beyond its measures.** A new energy meter also takes the other readings of its device, such as the frequency, and shows them under **Other readings**. They count in no total and are not recorded in the history by default. For a meter you already have, add them here. Remove the ones you do not need under **Bindings**.

If you never want the commands of a device, a metering plug for example, turn on [Measures only](devices.md#measures-only) on its page: they are no longer suggested.

### Historization

Each data value is historized to InfluxDB by default based on its category (temperature, humidity, power, motion, light and heater state, pilot-wire mode, door and window contacts...). From the detail page, you can override this per binding:

| Setting       | Effect                      |
| ------------- | --------------------------- |
| **Default**   | Follows the category rule   |
| **Force ON**  | Always historize this value |
| **Force OFF** | Never historize this value  |

### Timed command

An equipment can be told to act now and undo it after a delay: open the gate for a quarter of an hour, run the outside light for half an hour, water for twenty minutes. The engine holds the deadline, so a restart or a power cut does not lose it, and a deadline that passed while Sowel was down is honoured when it comes back, once the integration of the equipment is connected. The same goes for a deadline that falls while the integration is down. If that takes more than a minute, an alarm and a notification tell you, and the alarm ends when the equipment is put back.

A gate driven by a single impulse is a special case: closed by hand during the outage, a late impulse would open it again. Sowel therefore waits until its contact has reported twice, at least a minute apart. A minute later it sends the impulse if the gate is still open. It sends nothing if the gate is closed. A battery contact can take an hour or more to do so: the alarm tells you to check the gate meanwhile. A gate without a contact is not closed late: Sowel sends an alarm and leaves it to you.

Enable it from the equipment page, under **Timed command**. It is off by default. You choose the command, the command that undoes it, and the duration. On a sliding gate driven by a single impulse, the two commands are the same one and the panel says so.

The panel appears only on an equipment that reports a state for that command. Without one, ending the window by hand would go unnoticed and the deadline would act on an equipment that has moved since, which on an impulse gate means re-opening what you just closed.

Once enabled, the command shows up in two places:

- On the **Home** view, next to the equipment on its row, with the remaining time while a window is open.
- On the **Dashboard**, as a tile you pin beside the ordinary one, so "open" and "open for fifteen minutes" stay two different buttons.

Pressing the tile again while the window is open gives it more time rather than acting twice. Cancelling sends the closing command straight away.

#### Steps: each press asks for longer

With a single duration, you cannot say how much longer you need. Tick **Steps** under the timed command and pick the lengths the presses go through, for example a quarter of an hour, half an hour and an hour. Then:

- the **first press** acts and starts the shortest length;
- **each further press** moves to the next length, counted from that moment, and sends nothing;
- a **press past the last one** stops the countdown and leaves the equipment exactly as it is: the gate stays open, and nothing will close it.

That last press is not the same as cancelling: cancelling sends the closing command, stopping the countdown does not. Both are on the tile, side by side.

Two to six steps, shortest first. The first one is the duration, so the duration selector follows it rather than claiming a length of its own. Editing the steps while a window is running does not disturb it: the window keeps its own deadline and the next press picks up from the nearest step.

!!! warning "A contact that only certifies one direction"

    A gate's contact usually proves it is closed and only suggests it is open. If the contact says the gate is closed at the deadline, Sowel sends nothing. If you close the gate by hand without the contact seeing it, the window keeps running and will re-open the gate at the deadline. End the window from Sowel rather than by hand when that matters.

### Order outcome { #order-outcome }

For two kinds of order, Sowel reads what the device reports afterwards to tell whether the order
moved something, and says so in one line under the tile's name (desktop, phone and timed tile) and
on the equipment page. It is on by default for a **gate** and a **door**, off for a shutter, a window or an
awning; an admin switches it per equipment on the equipment page (« Follow order outcomes »).

- **A gate impulse** (an order whose value is `pulse` on a gate), when the gate's state is known
  (its position sensor, `closed`, or its `state`). From closed, the gate must open within 15 s;
  from open, it must close within 60 s (a pulse on an open gate may stop or reverse it before it
  closes). Any other value sent to a gate is left as before.
- **A door's Open or Close** (or a shutter's or awning's, once switched on), when its state speaks
  the end-state words: it has reported `CLOSED`, `OPENING`, `CLOSING` or `FAULT` at least once
  since Sowel started, as the LoRa coop door does. It must reach `OPEN` / `CLOSED` (or position
  100 / 0) within 60 s. A cover that only echoes `OPEN` / `CLOSE`, as most Zigbee covers do, stays
  silent even when switched on.

| The line reads                                            | When                                                                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------- |
| « Sent… »                                                 | the order was sent, the window is running                                   |
| « Moving… »                                               | the door reports it is travelling toward the target                         |
| « ✓ Opening confirmed » / « ✓ Closing confirmed »         | the expected state was reported (gone after 4 s)                            |
| « Fault: bottom contact » / « Fault: wiring » / « Fault » | the device reported `FAULT` (its `why` gives the reason; `NONE` gives none) |
| « No movement: command lost or gate blocked »             | a gate impulse from closed saw nothing within 15 s                          |
| « Still open: command lost or gate stopped on the way »   | a gate impulse from open did not see the gate close in 60 s                 |
| « No confirmation »                                       | a door order did not reach its end state within 60 s                        |
| « Stopped »                                               | someone stopped the door on the way (`STOP`)                                |

A fault or a missing confirmation also raises an alarm, pushed like the other alarms, and it clears
itself when the expected state finally arrives, even late. The alarm says what the gate or door
did (« Portail: still open after the command, lost or stopped on the way », « Coop door: fault
(bottom contact) »): in your language in the banner and the activity feed, and in the push in the
language of the user who turned push on (their **Language** preference). Telegram gets it in
English. A stopped door (`STOP`) raises no alarm.

**A gate impulse is never resent**: a second impulse would reverse the gate. A door's Open or Close
is absolute, so it is resent once if it was lost while the device or its integration was offline,
as any other order (not after a fault: the door answered). A second impulse whose gate
state Sowel cannot read yet (the state reads unknown until the next report) does not cancel the
first one's follow-up: the first one's outcome still comes. An order that could not be sent at all
(integration offline) shows no line: the error came back when it was given. The state cannot tell
a lost command from one the motor could not carry out, so both read the same. The line is live: a
reload shows nothing until the next order.

### Disabling an equipment

A disabled equipment behaves as if it weren't there for the engine, while staying visible:

| Where                        | Disabled equipment         |
| ---------------------------- | -------------------------- |
| Home view                    | Shown, without controls    |
| Dashboard and its own page   | Shown, without controls    |
| [Zone aggregation](zones.md) | Excluded                   |
| Recipes                      | Not triggered              |
| Mode impacts                 | Skipped                    |
| Administration > Equipments  | Still visible and editable |

### Deleting an equipment

**Delete equipment** is at the foot of the **Configuration** card of the detail page. Deleting removes the equipment from Sowel. The underlying devices are **not** affected: they remain available for new equipments.

!!! warning

    Deleting an equipment also removes any recipe instances and mode impacts that reference it.
