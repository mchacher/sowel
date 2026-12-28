# Modes

Modes are **named operating profiles** for your home. A mode represents a state of living ("Comfort", "Away", "Night", "Eco") and defines what happens in each room when the mode is activated.

## Understanding modes

Think of modes as presets for your entire home. Instead of manually turning off lights, closing shutters, and lowering the heating when you leave, you activate the "Away" mode and everything happens at once.

**Example modes**:

| Mode        | Description                               |
| ----------- | ----------------------------------------- |
| **Comfort** | Heating on, lights warm and bright        |
| **Night**   | Dim lights, close shutters, lower heating |
| **Away**    | Everything off, security active           |
| **Eco**     | Reduced heating, lights only when needed  |

Several modes can be active together: Night and Guests, for example. When some modes must exclude each other, such as Home, Away and Holidays, put them in a [group](#mode-groups).

On a phone, Modes is a tab of the bottom bar. In a house that has both cameras and energy data, it is the first entry of the **More** menu instead.

![Modes page with three named profiles and a toggle to activate the current mode](../screenshots/modes-en.png)

## Creating a mode

Go to **Administration > Modes** and click **Add Mode**.

1. Enter a **name** (e.g., "Night")
2. Add an optional **description**

The mode is created but has no effects yet. Next, you need to define **impacts**: what happens in each zone when the mode activates.

## Mode groups

A group makes its modes exclusive: activating one of them deactivates the others of the same group. Modes outside any group are not affected and can be on together, as before.

To put a mode in a group, open the mode, click **Edit** and choose the **Group**: an existing one, or **+ New group…** to type a new name. A group exists as long as one mode carries its name, so it disappears with its last mode.

On the **Modes** page, each group is a card with its modes as radio buttons, followed by the **Other modes** with their switches. In the menu, the modes are listed under their group's name.

- The rule holds however the mode is activated: by hand, by the calendar, by a button or through the API.
- A group may have no active mode: click the checked mode to switch it off.
- A calendar slot should switch on only one mode per group: with two, both run in turn and the last one stays on.
- If you put an active mode in a group that already has an active mode, the most recently activated one stays active and the other is switched off. The form warns you before you save.

## Defining impacts

An impact is what happens in a specific zone when the mode is activated. Go to the mode detail page, then configure impacts per zone.

### Impact types

Each impact can contain one or more **actions**:

**Order actions**: send a command to an equipment:

- Turn off the living room lights
- Close the bedroom shutters
- Set the thermostat to 18 C

**Recipe toggle actions**: enable or disable a recipe:

- Disable the motion-activated light in the bedroom (so it does not turn on at night)
- Enable an energy-saving recipe when in Eco mode

A recipe is named with the equipment it acts on (for example "Presence thermostat, Stove"), so two instances of the same recipe can be told apart. An order on an electric heater reads as its mode, comfort or eco, and a setpoint in degrees.

### Example: Night mode

| Zone           | Actions                               |
| -------------- | ------------------------------------- |
| Living Room    | All lights off, close shutters        |
| Kitchen        | All lights off                        |
| Master Bedroom | Set brightness to 20%, close shutters |
| Hallway        | Disable motion light recipe           |
| Whole Home     | Set thermostat to 18 C                |

## Activating modes

There are three ways to activate a mode:

### Manual activation

From **Modes** in the menu, or from a mode's own page, flip the switch next to it. The mode takes effect immediately.

**Any user can activate a mode**, not only an administrator: switching the house to Night or Away is something the household does several times a day. Creating a mode, renaming it and choosing what it does to each zone stay reserved to administrators, so what a mode applies is always something an administrator decided.

### Event triggers

A mode can be triggered by a device event: typically a button press.

**Example**: You have a Zigbee button on your nightstand. Configure it as a trigger for "Night" mode: press the button and the entire house switches to night configuration.

To add an event trigger:

1. Open the mode detail page
2. Add a trigger
3. Select the equipment (e.g., your button)
4. Select the data alias (e.g., "action")
5. Set the trigger value (e.g., "toggle" or "single press")

!!! tip

    A single button can trigger different modes for different actions. For example: single press for "Night", double press for "Away".

### Calendar scheduling

Modes can be activated automatically on a weekly schedule. See [Calendar scheduling](#calendar-scheduling) below.

## Calendar scheduling

The calendar manages **weekly profiles** for automatic mode activation. This is how you automate your daily routine.

![Calendar page showing the active profile and its weekly time slots](../screenshots/calendar-en.png)

### Profiles

A profile is a named weekly schedule. You might have:

- **Workweek**: your regular Monday to Friday routine
- **Weekend**: a different schedule for Saturday and Sunday
- **Vacation**: relaxed schedule when you are home all day

Sowel comes with two built-in profiles, **Work** and **Holidays**, named in the language you use Sowel in.

Only one profile is active at a time. Switch between profiles with one tap.

### Time slots

Each profile contains time slots. A slot defines:

- **Day(s)**: which days of the week (Mon, Tue, Wed, etc.)
- **Time**: when the mode activates
- **Mode(s)**: which mode(s) to activate

**Example: Workweek profile**

| Days                | Time  | Mode    |
| ------------------- | ----- | ------- |
| Monday to Friday    | 07:00 | Comfort |
| Monday to Friday    | 09:00 | Away    |
| Monday to Friday    | 18:00 | Comfort |
| Monday to Friday    | 22:30 | Night   |
| Saturday and Sunday | 09:00 | Comfort |
| Saturday and Sunday | 23:00 | Night   |

### Managing the calendar

Go to **Administration > Calendar**:

1. Create or select a profile
2. Add time slots (day + time + mode)
3. Set the profile as active

The active profile's slots run automatically. When a time slot is reached, the specified mode is activated.

!!! info

    Manual mode activation always takes priority. If you manually activate a mode, it stays active until the next calendar slot fires or you manually change it.

## Tips

- **Start simple**: Begin with 2 to 3 modes (Comfort, Night, Away) and expand from there.
- **Use zones strategically**: Not every zone needs an impact for every mode. Only define impacts where the mode should actually change something.
- **Combine with recipes**: Modes can enable/disable recipes. This is powerful: for example, disabling motion-activated lights in bedrooms during Night mode so movement does not turn on the lights.
- **Calendar for routine, buttons for exceptions**: Use the calendar for your daily routine and button triggers for on-demand changes.
