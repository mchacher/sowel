# Zones

Zones represent the **spatial structure** of your home. They organize your equipments into rooms, floors, and areas -- and they automatically compute real-time status for each space.

## Creating zones

Go to **Administration > Zones**.

### Building your zone tree

Zones form a hierarchy (tree structure). A typical setup:

```
Home
  Ground Floor
    Living Room
    Kitchen
    Hallway
    Bathroom
  First Floor
    Master Bedroom
    Kids Room
    Office
  Outdoor
    Garden
    Terrace
    Garage
```

To create a zone:

1. Click **Add Zone**
2. Enter a name
3. Select a parent zone (or none for a root zone)

You can nest zones to any depth, but 2--3 levels is usually enough (Home > Floor > Room).

### Reordering zones

Zones have a display order that controls how they appear in the sidebar. You can reorder zones within the same parent by dragging them in the zone list.

### Editing and deleting

- Click a zone to edit its name or move it to a different parent
- Delete removes the zone and **unassigns** its equipments (they are not deleted)

!!! warning

    You cannot delete a zone that has child zones. Delete or move the children first.

## Zone aggregation

This is one of Sowel's most powerful features. Every zone automatically computes **aggregated data** from the equipments it contains. No configuration needed.

### What gets aggregated

| Data                         | Logic                                   | Example                              |
| ---------------------------- | --------------------------------------- | ------------------------------------ |
| **Temperature**              | Average of all temperature sensors      | 21.5 C (avg of 2 Aqara sensors)      |
| **Humidity**                 | Average of all humidity sensors         | 45%                                  |
| **Luminosity**               | Average of all light sensors            | 320 lx                               |
| **Motion**                   | OR across all motion sensors            | "Motion" if any PIR detects presence |
| **Motion duration**          | Time since last motion state change     | "Calm for 15 min"                    |
| **Lights on**                | Count of active lights                  | 2 / 5 lights on                      |
| **Shutters open**            | Count of open shutters                  | 1 / 3 shutters open                  |
| **Motorised doors open**     | Count of motorised doors not shut       | 1 / 2 doors open                     |
| **Motorised windows open**   | Count of motorised windows not shut     | 1 / 5 windows open                   |
| **Average shutter position** | Average position across all shutters    | 65%                                  |
| **Open doors**               | Count of open door contacts             | 1 door open                          |
| **Open windows**             | Count of open window contacts           | 2 windows open                       |
| **Water leak**               | OR across all water leak sensors        | Alert if any sensor detects water    |
| **Smoke**                    | OR across all smoke sensors             | Alert if any sensor detects smoke    |
| **Power**                    | Sum of the zone's consumption submeters | 48 W (a flat's feed + its hob)       |

### What counts as the room's temperature

The temperature and the humidity of a zone are those of the air in its rooms. Outdoor probes, a water heater's tank, the soil and a device's own chip are left out.

Sowel cannot guess that a thermometer sits in a freezer or a closed box. Say so on the sensor's page: **Configuration > What the sensor measures**, then pick **Something else**. The reading stays on its page and in its history, and leaves the zone's average. See [Sensors](equipments.md#sensors).

### Recursive aggregation

Aggregation is **recursive**: a parent zone automatically merges data from all its child zones.

**Example**: The "First Floor" zone aggregates data from Master Bedroom, Kids Room, and Office. If there is motion in any of those rooms, the First Floor shows "Motion". The temperature shown is the average across all three rooms.

This means you can glance at a floor-level zone and know the overall status without checking each room individually.

### How it appears in the UI

In the **Home** view, each zone displays a **status header** with aggregated data shown as colored pills:

- **Temperature** pill (e.g., "21.5 C")
- **Humidity** pill (e.g., "45%")
- **Motion** pill with duration ("Motion" or "Calm 15min")
- **Lights** count pill (e.g., "2/5"); a light with several channels counts once, lit when any of its channels is on
- **Shutters** count pill (e.g., "1/3"); a shutter with two motors counts once, open when either motor is
- **Doors** count pill for motorised doors (e.g., "1/2"), apart from the door contact alert
- **Windows** count pill for motorised windows (e.g., "1/5"), apart from the window contact alert
- **Alert** pills for open doors/windows, water leaks, smoke
- **Power** pill (e.g., "47 W", or "2.4 kW" above the kilowatt) when the zone has at least one meter

#### Room history

With history enabled (InfluxDB), a room can show what it recorded on one page, **History**. Open it by tapping a pill (the group of the pill you tapped comes first), with the **History** button at the right end of the room's commands row (a clock icon alone on a phone), or with its address, `/home/<room>/history`, which you can bookmark. The back gesture, the arrow by the title or the breadcrumb take you back to the room. On a phone or a tablet, the menu button (☰) opens the zone tree from here too, to go to another room.

- **One lane per measure**, all on one time axis: curves (temperature with its setpoint dashed, humidity, light level on a log scale, CO₂, power), then bands (presence, climate with the mode written in it, lights, doors and windows) and the shutters' mean position. Each curve is scaled on its own values; on a computer the scale is on the right. Night is shaded.
- **The value at the cursor** is written by each lane's name. The page opens with the cursor on now, and the values are then the same as the pills'. For a curve, ↓ and ↑ give the lowest and highest values over the window shown, marked by two small rings; tapping one takes the cursor there.
- **The cursor** follows the pointer, or a finger dragged across the lanes, and stays where you leave it. Its time sits on the axis at the top, which stays on screen while you scroll. The arrow keys move it once the plot has focus.
- Each group draws one line for the whole room, computed like the pill: the mean of the thermometers, presence as soon as one sensor detects motion, the climate at the warmest mode among the heaters and air conditioners, the number of lights on. When a group has several equipments, its name carries a chevron (« Temperature › »): tapping it opens one line per equipment under it, each with its value at the cursor and all on the same scale, and tapping it again closes them.
- **Climate** covers heaters, air conditioners and stoves. An air conditioner is drawn while it runs: orange when it heats (« Heat »), blue when it cools (« Cool »), grey in auto, dry or fan. A stove, which has no mode, reads « Heat » while it runs. Where the mode is not known yet, the band says « running ».
- A zone that has sub-zones (a floor, the whole house) reads its own equipments and those of every zone under it, like its pills: the house's presence is on as soon as a sensor anywhere detects motion. Its detail then has one line per sub-zone (« Ground floor », « First floor ») rather than one per equipment, and a sub-zone's name opens that sub-zone's history. In every zone, as in its pills, power adds the loads only (never the house total or the solar production), the temperature leaves out a water heater's or a stove's own probe, and the dashed setpoint is the zone's own thermostat's.
- **24 h | 7 d** switches the period; the arrows step back one period, as far as the seven days of raw data kept. Over seven days, curves are hourly means and bands keep every change.
- A group with nothing recorded in the window is not drawn: a line under the lanes names it (« No history yet: Presence, Lights »). Presence, lights, heater modes and door and window contacts are recorded from the update that added the room history; an air conditioner's mode, from the update that added it to this page.
- The page is read when it opens or when you change the period; it does not update by itself.

![Room history of a living room, the three thermometers open](../screenshots/room-history-en.png)

Today's sunrise and sunset are not a zone pill: they sit in the top bar, on every page (e.g., "07:22 – 17:17", a moon at night). On a phone they give way when two of these already share the bar: alert, update or restart pills, the home time (shown when you are in another time zone), the connection indicator.

When an equipment is offline, it is left out of the pills it would feed, and those pills carry a small orange dot. Hovering the pill on a computer names the offline equipments. With history enabled, tapping the pill opens the room history (above), which names them under its lanes. Without history, tapping the pill names them in a line under the pills; tap it again to hide them. A zone whose lights (or shutters) are all offline still shows the pill, greyed out with a dash, so you can follow the dot from the parent zone down to the room it comes from. Only real lights count: a pool pump whose state looks like a light's is not counted as an offline light.

Below the header, equipments are grouped by [family](equipments.md#families) (Lights, Openings, Climate, Water, Energy, Sensors, then Media, Appliances, Plugs, Controls and Displays) with inline controls. Each panel (Equipments, Behaviors, Activity) has its title on a block of its own, with how many items it holds; each family is a block under it, its title and icon in the family's colour. An equipment's icon square takes the pale shade of its family, and its full colour while the equipment runs (a light on, a radiator heating, a valve open).

Tap or click anywhere on an equipment's row to open its page, except on one of its controls (switch, shutter buttons, dimmer, setpoint, timer), which acts on the equipment and leaves you where you are. Shutters, awnings, pool covers, doors and gates show their state in the row's icon: the shutter's slats lower as it closes, a gate or door icon is drawn open or closed, and the icon names the state for screen readers (“Open 40%”). On a phone their state pill is left out of every row of the type, so it is read from the icon; from 640 px wide the pill is back. A door in fault or moving, and a gate whose state is unknown, keep their pill everywhere. A motorised window draws no state in its icon: its pill stays on every screen. For everything else, on a narrow screen the readings give way first: the row shows fewer forecast days and drops its secondary values, while a row without controls always keeps its first value. Controls are never hidden; when they and the name don't fit side by side, the name wraps onto a second line instead of being cut. A name still too long for two lines goes onto a single line: on a phone or a tablet it scrolls slowly in a loop, resting a moment on its first words each time, and only while it is on screen; with a mouse it ends in an ellipsis (…) and scrolls when you point at the row or reach it with the keyboard. With reduced motion turned on in your system settings, it never moves and ends in an ellipsis (…). A recipe's name in the Behaviors panel does the same on its single line.

### Power aggregation

The power pill answers "how much is this part of the house drawing right now". It sums the equipments a zone holds that measure a **load** (a dedicated `energy_meter`, a metering plug, any equipment reporting watts) across the zone and all its descendants. This is what lets one zone total two circuits fed from different boards, which no single meter can do.

Three rules are worth knowing:

- **The grid meter and production meters never count.** A zone holding your main meter or your solar meter does not add them in, so a total never mixes what the house draws with what it imports or produces.
- **No meter means no pill, not "0 W".** A zone that measures nothing shows nothing. A zone whose meters all read zero shows `0 W`, which is a measurement, and the difference matters.
- **A reading that stopped arriving is dropped, not counted as zero.** A clamp that went quiet says nothing about whether its load is running, so it leaves the sum rather than pulling it down. Sowel re-checks this every minute, so a meter that dies clears itself from the total even in a quiet zone.

!!! warning "A feed meter and its own submeters double-count"

    If a zone holds both a meter on a circuit and a meter on a load fed by that circuit, the load is counted twice: once inside the feed, once on its own. Sowel has no meter hierarchy, so keep the two in different zones, or read the total knowing what it overlaps. The same overlap already affects the "Other" residual on the Energy page.

## Activity feed

Each zone has a live **Activity** panel on the right side of the Home view. It is a glance widget that shows what just happened in the zone: orders dispatched, motion detected, recipes started, mode changes, sunrise/sunset, alarms.

The panel reads as one log, newest first: one line per event, its time on the left, a thin line linking the events. When the log crosses into another part of the day, a small label marks it: "This morning", "Overnight", "Yesterday evening", "Monday afternoon". The part of the day you are in carries no label. Parts of the day follow local time: overnight before 6:00, morning until noon, afternoon until 18:00, evening after.

The log holds the most recent events, not a fixed period: the last 100 on a computer, the last 10 on a phone, never older than 7 days. The subtitle next to the title says how far back it reaches, from the oldest event shown: "since 14:05", "since yesterday 18:12", "since Monday 07:30". In a busy house a hundred events can cover only a few hours. An order's value reads as everywhere else in the app: "On" / "Off", "20.5°" for a setpoint.

![Zone view showing the Activity panel in the right column](../screenshots/activity-zone-view-en.png)

### What is tracked

| Category            | Triggered by                                                                        | Example                                                      |
| ------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Order**           | Any equipment order dispatched by a recipe, mode, button, manual API call           | `Lumière → On manual`, `Lumière → Off by Motion Light`       |
| **Motion**          | Motion sensor rising edge (binding category `motion`)                               | `Motion detected on PIR Living Room`                         |
| **Recipe**          | Recipe instance start / stop                                                        | `Recipe Motion Light started`                                |
| **Mode**            | Mode activation / deactivation                                                      | `Mode Night activated`                                       |
| **Sunlight**        | Sunrise or sunset transition                                                        | `Sunset`                                                     |
| **Alarm**           | System alarm raised, recipe errors, water leak, smoke detection                     | `Smoke detector Kitchen: Smoke detected`                     |
| **Alarm (cleared)** | The same alarm going away — mains restored, battery back up, plugin reachable again | `nut: Retour secteur — ups est réalimenté (batterie à 58 %)` |

Each item shows **who triggered it**: a recipe name, a mode name, "manual" for direct UI actions, the button id, or "external" for inbound MQTT.

An alarm that belongs to a room, such as the low battery of a bound sensor, also names that room: `Door sensor: Low battery: 10% · Bedroom`. When two rooms share a name, the parent is added (`Floor 1 › Bedroom`). The alarms sheet, opened from the alarm chip in the top bar, shows the same room next to the source, as a link to the room. An alarm with no room (an integration, a device bound to no equipment) shows none.

### Coalescing

When a recipe dispatches multiple identical orders in a quick burst (e.g., Motion Light turns off three appliques at the same time), the feed merges them into a single row with a count: `Applique x 1 ×3 → Off by Motion Light`. The window is 500 ms; the same alias, value, and source are required for merging.

### Sub-zones toggle

By default, the panel only shows events whose zone matches the one you are viewing, plus events that apply globally (mode changes, sunrise/sunset, system alarms). When you are on a parent zone (for example "Home"), enable the small Network-icon toggle in the panel header to also include events from all sub-zones — that is what the screenshot above shows, with the toggle filled blue.

The toggle appears only on zones that have children. Your choice is remembered across navigation (stored in the browser).

### Mobile

On mobile, the panel sits below the **Behaviors** section and shows only the 10 most recent items. It is a glance, not a history. To investigate further, use the **Logs** page.

![Activity panel on mobile (10 items cap)](../screenshots/activity-mobile-en.png)

### Live status

The pill in the top right shows `● live` when the app is connected to Sowel via WebSocket. If you lose connection it switches to `○ offline` and the panel stops receiving new items until reconnection.

### Memory window

The Sowel engine keeps the last **7 days** of events (capped at 2000 entries) and **keeps them across a restart**. For anything older, use the Logs page.

## Zone orders

Each zone exposes automatic orders that you can use from the UI or in automations:

| Order                 | Effect                                                    |
| --------------------- | --------------------------------------------------------- |
| **All Off**           | Turns off all equipments in the zone (and child zones)    |
| **All Lights Off**    | Turns off all light equipments in the zone                |
| **All Lights On**     | Turns on all light equipments in the zone                 |
| **All heaters: mode** | Puts every heater of the zone (and child zones) in a mode |

A light with several channels is switched on or off on all of them.

**All heaters.** On the Home view, the flame button of the command bar opens the modes the zone's heaters can take, the current one checked when they all share it. A heater on a relay only takes Comfort and Eco: any other mode leaves it as it is. A heater on a pilot-wire module takes the modes it accepts, and keeps its mode for the others. Disabled heaters are left out.

These are available in the Home view, in the API, and as actions in recipes and modes.

## A zone brought by Solite

A [Solite](annexes.md) attached to Sowel becomes a zone under the parent zone you picked, and its
rooms become sub-zones of that zone. They are marked **Solite: <name>** and have no edit buttons:
they are renamed, moved, added and deleted on Solite, and Sowel follows within a few seconds.
**Open Solite** leads there. Sowel refuses any change of them with "Managed by the Solite
"<name>": change it on Solite", and no zone or equipment of Sowel can be put inside them.

The Solite's own name and its place in your tree are Sowel's: change them from **Administration >
Solite**. Its rooms aggregate like any zone, and the parent zone counts the Solite's lights,
shutters, motion and temperatures with its own.

The **Behaviors** panel of a Solite's room also lists, under **Runs on Solite**, Solite's own
recipes set on that room, with their state, read-only: they are changed on Solite (see
[What runs on Solite](annexes.md#what-runs-on-the-box)).

## Tips

- **Match your physical layout**: Zones should reflect how you think about your home. If you say "the living room", that should be a zone.
- **Don't over-nest**: Two or three levels (Home > Floor > Room) is usually enough. Deeply nested trees are harder to navigate.
- **Outdoor zones**: Create an "Outdoor" zone for garden sensors, gate, and any exterior equipment.
- **Aggregation drives value**: The more sensors and equipments you assign to zones, the richer the aggregated status becomes. Even a single temperature sensor in a room makes the zone header useful.
