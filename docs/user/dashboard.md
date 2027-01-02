# Dashboard

The Dashboard is the page Sowel opens on: a grid of widgets with the information and controls your household uses most.

## Overview

Unlike the Home view (which is organized by zones), the Dashboard lets you pick exactly what you want to see, regardless of room or equipment type. You might put your living room lights next to your outdoor temperature and your garage gate, all on one screen. On a computer, a line under the title sums up the whole home: how many lights are on, which shutters are open.

![Dashboard with a mix of equipment and zone widgets](../screenshots/dashboard-overview-en.png)

## Widget types

### Equipment widget

Displays a single equipment with its current state and quick controls.

- **Lights**: toggle switch, brightness slider (for dimmable lights)
- **Shutters**: position display with open/close controls
- **Sensors**: current values with appropriate icons and units
- **Thermostats**: temperature display, setpoint with − / + buttons, power
- **Switches**: on/off state badge

On/off equipments (lights, switches, plugs, water heaters, water valves, heaters, pool pumps, media players, single-action gates) toggle when you click **anywhere on the tile**, not just the button under the icon. A heater on a pilot-wire module opens its panel instead, to choose among its modes. A plug that measures its power and a TV you can control beyond on/off open their panel too (see below). Tiles with several controls (shutters, thermostats, pool covers, VMC) keep their own buttons. In edit mode the tile stops acting, so you can drag and rename it safely.

A **setpoint** is set the same way everywhere (a thermostat, a pool heat pump, a zone's heating, an EV charger's current, a car's charge limit), with − / + buttons, 44 px on a tile and 56 px in the phone panel. Tap as many times as you need: the value moves at once, shown in blue with a dot until the device confirms it, and **one** order leaves after your last tap, about 0.6 s later for a device reached through its maker's cloud (Panasonic, MCZ, Legrand, Renault...), about 0.15 s for one on your network. Closing the panel right after the last tap still sends it. A cloud device only reports on its next poll, so the value you asked for stays on screen until it does (90 s at most) instead of jumping back meanwhile. A zone's heating keeps it until the average of its thermostats reaches it, not just until the first of them reports. If the order fails, the old value returns with « Setpoint not applied ». A car's charge limit says why instead, in the words of the car's maker, once. On a tile the setpoint is written the tile way, « 20,5° », like the temperature beside it.

On a phone, the thermostat and pool heat pump cards show the setpoint next to the temperature: « 21.0° → 20.0° », or « 21.0° – off » when the unit is off.

A thermostat opens its panel when you tap its card on a phone, or click its tile outside the buttons on a computer. The panel holds the same controls as its equipment page: the setpoint, the operation mode (auto, heat, cool...) and, folded under **Other settings**, everything else the unit offers, such as a heat pump's fan speed or a stove's profile.

A **sensor** opens its panel the same way, on a phone and on a computer. The panel lists everything the sensor reports: its readings with their 24-hour curve, its battery at any level and, folded under **Other data**, the rest, such as the voltage or the signal strength. When several sources report the same thing, two window contacts for instance, each has its own line with its name. **Open the page ›** at its foot leads to the full history.

A **washing machine** or another appliance opens its panel the same way: its state, its cycle and, under **Other data**, what only its maker reports.

A **plug that measures its power** opens its panel on a click or a tap, so that a stray one never cuts an aquarium pump or a freezer. On a computer, the button under the icon still switches it at once. On a phone, the button is in the panel. The panel shows the plug's state, its live measures (power, voltage, current) and its energy totals, whichever it has. A plug that measures nothing keeps switching on a tap.

A **home battery** and an **energy meter** (main, production or sub-meter) open a panel on a click or a tap, with everything they report. The battery's shows what it does, its power, its level and what its maker adds, such as the temperature of its cells or its state of health. The meter's shows its live measures, its energy totals and its other readings, such as the frequency. These panels only read: nothing in them switches or changes anything. A meter created before Sowel took these other readings needs them [added once](equipments.md#adding-missing-bindings).

A **media player** (a TV, a soundbar, an AV receiver) opens its remote control on a click or a tap. Its button, under the icon on a computer and beside it on a phone, switches it at once and opens nothing. The tile shows the current source and the channel when there is one, « TV – 5 Channel 5 » on a phone. The panel is the same everywhere and shows only what the device has: on/off, source, volume and mute, channel, arrows or digits, playback. While the player is off, only on/off and the source act. A player with on/off alone keeps switching on a click. See [Media](equipments.md#media).

A **camera** shows its picture, refreshed every minute. While its monitoring is off, its last view is blurred under a crossed-out shield. On a computer, the switch under the picture turns the monitoring on or off, and a click on the picture opens the camera. On a phone, a tap opens a panel with the picture, the live view and the switch. All the cameras together are in the [Cameras tab](equipments.md#the-cameras-page).

An equipment that is **offline** has the same tile whatever its type: paler than the others, with its icon and « Disconnected » in grey, without its last value or its controls. A click or a tap never sends an order: it opens the equipment's panel when there is one, with « Disconnected » beside its title, otherwise it does nothing. A sensor keeps its low battery sign on a computer, and a solar panel keeps reading « Standby », since its inverter can go offline every night. A timed tile cannot be started; a countdown already running stays, and can be cancelled. If the equipment does answer after all, its page keeps its on/off button. The panel of an equipment that only partly answers reads « Degraded » beside its title.

When a recipe drives the equipment and has a mode, its card shows that mode as a small pill under the title, on the left: « Cocoon » on the stove while presence-thermostat is in cocoon, « Eco » when it falls back. It follows the recipe live, on a computer and on a phone, and disappears when you turn the recipe off. On a computer, click the pill to move to the next mode, as on the zone page. On a phone, the tap opens the equipment's panel, where the same pill sits beside the title and changes the mode. Where a tap acts at once (a plug that measures nothing switches on or off), there is no panel: change the mode from the recipe's tile or the zone page. Only the equipment the recipe drives gets it, never the buttons or sensors it merely reads, and only for recipes that say which equipment their mode applies to (presence-thermostat and smart-socket-heating).

On a phone, a small sign in the top-right corner of each tile tells you what a tap does before you tap:

- **power symbol**: the tap acts at once: it switches the equipment on or off, or sends a gate its single command;
- **›**: the tap opens a panel with the tile's controls (dimmer, shutter, thermostat, charger...) or its details (sensors, weather, washing machine, camera, home battery, energy meter, plug that measures its power), or the remote control of a TV, whose tile also carries its own on/off button;
- **shield**: the tap asks you to slide to confirm before anything moves: a single-command gate with **Confirmation before action** turned on, and the timed tile of such a gate. A guarded gate with several commands shows **›**: its panel opens, and its buttons ask there.

A tile with no sign does nothing on a tap, and does not press in under your finger: solar panels, UPS. A disabled equipment is never switched from its tile. A car whose last report is old shows its age at the end of the state line.

To reach the equipment's own page (its 24-hour chart, its settings), click the **tile title** on a computer, or tap **Open the page ›** at the foot of the panel a tile opens on a phone. **Back** on that page returns to the dashboard.

When a panel holds more than it can show, drag the short line at its top **up** to make it taller, with a finger or with the mouse. Drag the line **down** to bring it back to its usual height, and further down to close it. A **click** on the line also switches between the two heights; from the keyboard, select the line, then press **Enter**, **↑** or **↓**. It opens at its usual height the next time.

A tile that shows a **power draw** in watts (a metering plug, a water heater, a solar panel, an energy meter) only shows it while the reading is recent. Past that, the figure gives way to a dash and the tile says how old the last reading is, instead of presenting an old value as a current one. The budget follows how often the source actually speaks: two minutes for a meter that reports continuously, ten for everything else, because several integrations poll on a five-minute cycle and a healthy appliance must not flicker on every poll. Readings that share a device age together: a solar tile drops its current and voltage along with the power, and the live measures on an equipment page do the same, since they all stopped arriving together. When the equipment is offline, its page shows a dash for all of them, with the age of the last reading under the power. A panel that simply wound down for the night still reads **Standby**, not outdated: it has stopped producing, but Sowel still hears from it. This is the same rule as the consumption breakdown on the Energy page.

The **weather forecast** tile shows tomorrow, and says how much the models agree on it: a badge at the foot of the tile (green reliable, orange fairly reliable, red unreliable). Click or tap the tile, on a computer as well as on a phone, to open a panel showing the five forecast days side by side, each with its condition, maximum, minimum, wind and a reliability badge, plus the model the forecast came from. It is the same badge as on the equipment page.

Reliability is published by the weather plugin from version 2.0 onwards. With an older plugin the tile shows no reliability at all and the panel shows no badge, because an unqualified day must never look like a reliable one.

A **rain gauge** (a weather equipment that measures only rain, such as a tipping-bucket gauge or a lone Netatmo rain module) gets its own tile: today's rain in large figures, the rolling 24-hour total underneath, and a pulsing dot while it has rained in the last hour. A gauge that does not report today's total shows the 24-hour total instead. Click or tap the tile to open a panel with today, the rolling 24 hours, the last 7 and 30 days, the last day it rained (looked up over six months) and 30 bars, one per day; hover or tap a bar to read that day's total. These figures come from the rain sensor's history, so a gauge that started recording recently says how many days it has measured, and never claims "no rain" further back than its first measured day. A station that also measures temperature, wind or humidity keeps its usual tile.

#### Gates that ask first { #gate-confirmation }

On a tablet or a computer, a gate tile says what a click does: a button under the state reads **Open**, **Close** or **Operate** (when Sowel cannot see the gate's state), and a gate with several commands shows them in words (**Open**, **Close**, **Stop**) rather than as raw values.

When an administrator turned on **Confirmation before action** on the gate's equipment page, every press that would move it asks first. On a phone or a tablet, a panel opens with a slide to confirm; with a mouse or a trackpad, a dialog asks with **Cancel** and a button naming the action (Enter confirms, Escape cancels). The question says what the press will do: _Close Portail?_ on an open gate, _Open Portail?_ on a closed one, _Operate Portail?_ when the state is unknown, and on a gate with several commands, the one you pressed. Nothing is sent until you confirm. **Stop** never asks: a stop that waits for a confirmation comes too late, so it is sent at once.

This applies everywhere a single tap or click moves the gate: its Dashboard tile at every screen size and the panel it opens, the timed tile when it starts (cancelling a running countdown does not ask), the gate's row in the Home view, the Equipments list and the equipment page. On a phone, a small shield in the corner of the tile marks a single-command gate that asks, and the timed tile of such a gate; a gate with several commands shows › and asks in its panel. A gate does not ask when a mode is activated, when a recipe's automation moves it, when a guest opens it from a shared access page, or when you press the small mode button of a recipe tile.

### Zone widget

Displays aggregated data for an entire zone. You choose which **family** of data to show:

| Family       | What it shows                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Lights**   | Number of lights on / total, with a quick "all off" action; when they all dim, their average level and a slider that gives each one the same percentage                                                |
| **Shutters** | Number of shutters open / total, average position                                                                                                                                                      |
| **Awnings**  | Number of awnings extended / total, with retract, stop and extend for all the awnings of the zone and its sub-zones                                                                                    |
| **Windows**  | Number of windows open / total, with open, stop and close for all the windows of the zone and its sub-zones                                                                                            |
| **Heating**  | Average temperature, heating status; with heaters, their common mode (or « Mixed ») and a flame button to put them all in a mode; the on/off button only when a thermostat of the zone can be switched |
| **Sensors**  | Average temperature and humidity, motion status; opens a panel with each sensor                                                                                                                        |

A **Sensors** widget covers the zone and its sub-zones, and shows motion as soon as one of their sensors detects it. When a smoke or leak detector is in alert, the tile says so first, in red, with the drawing of that detector. A sensor that is offline counts neither in the averages, nor in the motion status, nor in the alerts. Click or tap it to open its panel: the averages, then one row per sensor with its own readings, so a cold room does not hide behind a warm one. A low battery is flagged on the row of its sensor, and an offline sensor shows « Disconnected » instead of its last readings. A row opens the sensor's page.

### Recipe tile

Some recipes offer a tile of their own: a delivery window on a gate, a filtration cycle, a heating mode. Only recipes that declare one appear in the picker: most automations have nothing to watch at a glance and offer nothing.

What a recipe tile shows is chosen by the recipe itself, out of three things:

- a **status line**: what the automation is doing right now, in one sentence;
- a **countdown**: when it will act on its own, ticking down each second;
- one or more **buttons** cycling through the recipe's modes, which you can press straight from the Dashboard.

When a tile carries **one** button, you do not have to aim at it: a click anywhere on the tile does the same thing. A tile carrying two buttons keeps them as the only way in, since the tile itself cannot know which of the two you meant. Nothing happens on a click while the Dashboard is in edit mode.

A recipe that opens something physical (a gate, a door) asks before it acts: on a phone or a tablet, tapping the tile opens a slide-to-confirm panel naming what it is about to do, so a pocket tap never opens the gate; with a mouse, a click on the tile opens a dialog asking the same question. The small button always acts straight away, whatever the recipe.

You answer that question **once, on the equipment**. A recipe whose tile opens your gate reads that gate's own **Confirmation before action** setting: turn it on there and the tile asks, like every other tile, row and button that moves that gate ([Gates that ask first](#gate-confirmation)); turn it off and none of them does. No recipe can override what you decided for your own gate. Only a recipe that acts on several equipments at once, or on none in particular, falls back to a setting of its own, next to the rest of the automation's parameters.

A tile whose recipe instance is disabled is greyed out and keeps its place. If a recipe stops offering a tile after an update, the widget says so instead of vanishing; remove it yourself if you no longer want it.

## Adding widgets

1. Enter **edit mode**: on a computer, click **Edit** in the top-right corner of the Dashboard; on a phone or a tablet, tap **Edit the dashboard** under the last tile
2. Click **Add a widget**
3. In the modal, choose between:
   - **Equipment**: browse and select any equipment
   - **Zone**: select a zone and a data family
   - **Recipe**: pick one of the recipe instances that offer a tile

The widget appears at the end of your grid.

## Customizing widgets

### Reordering

In edit mode, drag and drop widgets to rearrange them. The order is saved automatically.

### Custom labels and icons

Each widget can have a custom label and icon that override the default equipment or zone name. This is useful when you want shorter names on the dashboard.

The icon picker offers the drawn icons that match the equipment type first, then every other one under **Other icons**, so a plug driving an air compressor or a 3D printer can wear that machine rather than a socket. A media player can wear a home cinema receiver or a loudspeaker, a home battery the house battery, a UPS a house battery or an inverter/charger, and a sensor reading those inverters the inverter/charger.

The **house battery** shows how full the battery is: its three modules fill with the charge, also written beside them. A lightning badge says it is charging, a down arrow that the house runs on it. On a **home battery**, the level and the direction are the ones its tile writes. A UPS may also report the current of its battery (a `battery_current` reading, in A, positive while charging): an arrow beside it then points up or down and grows thicker with the current, up to the battery's rated current (its `max_charge_current` or `max_discharge_current` reading, else 100 A); the direction then follows the current, so a battery that feeds the house at night reads as discharging. It takes the orange or red of the UPS status when there is an alert. The tile of a UPS or a home battery draws the picked icon on a computer and on a phone.

A chosen icon follows the equipment exactly like the default one it replaces: switch the compressor on and its drawing lights up, close the gate and the picked drawing closes. The picker's thumbnails are static previews; a tile always shows the current state.

### Sensor widget configuration

For sensor equipment widgets, you can choose which data bindings to display. By default, all bindings are shown. If a sensor reports temperature, humidity, and pressure but you only care about temperature, you can hide the others. This only changes the tile: its panel always lists everything.

### Removing widgets

In edit mode, click the delete button on any widget to remove it from the dashboard.

## Edit mode

Edit mode is an administrator action. On a computer it is toggled with the **Edit** button in the dashboard header. On a phone or a tablet, the **Edit the dashboard** button sits under the last tile, out of the way of the tiles you use every day. When active:

- An **Add a widget** button appears: in the header on a computer, in a bar that stays at the bottom of the screen on a phone or a tablet
- Each widget shows a **delete** button
- Widgets can be **dragged** to reorder
- Click **Done** (next to **Add a widget**) to exit edit mode; changes are already saved

![Dashboard in edit mode: drag handles, delete buttons, Add widget action](../screenshots/dashboard-edit-en.png)

!!! tip

    There is one dashboard for the whole house: every user sees the same widgets in the same order. Only an administrator can change it, so the edit button does not appear for the other users.

## Tips

- **Keep it focused**: The dashboard works best with 6 to 12 widgets. With too many, it is harder to read at a glance.
- **Use zone widgets for overview**: A zone "Sensors" widget for each floor gives you whole-house temperature at a glance.
- **Use equipment widgets for control**: Put your most-used lights and shutters on the dashboard for one-tap access.
- **Mobile-friendly**: On a phone, widgets become compact tiles, two per row; a tablet shows three per row. Put your most important widgets at the top.

![Dashboard on a phone: compact tiles, two per row](../screenshots/dashboard-mobile-en.png)

The dashboard follows the theme chosen in **My account → Profile**: Light, Dark, or System (the one your device uses).

## Opening animation

The installed app shows the Sowel logo winking for about a second and a half each time it opens; a browser tab does so on the first visit and after 8 hours away. To go straight to the page, turn off **Opening animation** in **My account → Profile**. The choice follows your account: another device shows the animation the first time, then no more.

![Dashboard in the dark theme](../screenshots/dashboard-dark-en.png)
