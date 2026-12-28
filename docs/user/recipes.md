# Recipes

Recipes are Sowel's answer to home automation **without scripting**. Each recipe is a reusable automation template: a thoughtful, road-tested pattern -- "Motion Light", "Presence Heater", "Pool Pump Schedule" -- that you drop onto a zone, fill in a few values, and let run.

You don't write code. You don't wire flows. You pick a recipe, configure its slots, and it works.

---

## What a recipe is

A recipe has two parts:

- A **definition** -- the template, written once by a recipe author and shipped as a plugin. It declares typed parameter **slots** (zone, equipments, durations, time windows, ...) and the behaviour to run when those slots are filled.
- An **instance** -- your application of the template. Each instance runs independently, with its own parameters and its own state.

You can have **multiple instances** of the same recipe. The same Motion Light pattern can run independently in your kitchen, your hallway, and your stairwell -- each with its own brightness setpoints and timeouts.

!!! info "A recipe instance is more than a script"

    Behind the scenes, a recipe instance is a small running program that listens to the event bus, keeps state across restarts, and reacts in real time. You don't need to know any of that to use it.

---

## The catalogue

Sowel ships several recipes through the official plugin registry. New ones land regularly.

| Recipe                      | What it does                                                                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Motion Light**            | Turns lights on for a fixed duration when motion is detected                                                                                                                             |
| **Motion Light (Dimmable)** | Same, with brightness that adapts to time of day (3 brightness slots: day / evening / night)                                                                                             |
| **Switch Light**            | Lights follow manual button presses -- toggle on/off, with optional max-on failsafe                                                                                                      |
| **State-Triggered Light**   | Turns lights on when a watched equipment hits a target state (e.g. gate opens at night)                                                                                                  |
| **Presence Heater**         | Switches pilot-wire heaters to comfort on motion and to eco after a timeout, with an optional night window                                                                               |
| **Heater Schedule**         | Weekly programme for pilot-wire heaters: weekday and weekend slots, six modes (comfort, comfort -1, comfort -2, eco, frost protection, off), comfort / eco on relay heaters              |
| **Socket Heating**          | Heats a room through smart sockets from the room's temperature: comfort on presence, eco after a timeout, optional night setpoint, cocoon boost from the tile or a button, cuts at 28 °C |
| **Presence Thermostat**     | Same idea, for thermostats with a writable target temperature; presence can come from the rooms you tick (« Presence zones ») instead of the thermostat's zone                           |
| **Auto Watering**           | Schedules irrigation by zone, with rain skip and weather-aware reduction                                                                                                                 |
| **Freecooling**             | Opens shutters or windows when outside is cooler than inside (and no rain in forecast)                                                                                                   |
| **Pool Pump Schedule**      | Runs the pool pump for a daily duration tied to water temperature                                                                                                                        |
| **State Watch**             | Monitors a data point and raises an alarm when it stays in a watched state too long                                                                                                      |
| **Auto-off timer**          | Turns an equipment back off a set time after it was turned on, whoever turned it on; a pilot-wire heater goes back to eco                                                                |

Browse the full list in **Administration > Recipes**, under **Store**.

---

## The Recipes page

**Administration > Recipes** (administrators only) shows every installed recipe, grouped by category, with the rooms where it runs:

- **6 active**: six instances are running, in the rooms named under the recipe.
- **Paused**: it has instances, all switched off.
- **Not used**: it is installed, but no room uses it yet.
- **Disabled**: the recipe itself was turned off, by an earlier version of Sowel or through the API, so it runs nowhere. **Enable** on its page brings it back.

![The Recipes page: installed recipes by category, with the rooms where each one runs](../screenshots/recipes-en.png)

The search field matches names, descriptions and keywords, and ignores accents. Opening the page looks for new versions, at most once every ten minutes, and **Refresh** does it at once. A recipe with a newer version shows its number in red, and a banner above the list does the updates.

| Category                  | What you find there                          |
| ------------------------- | -------------------------------------------- |
| **Lighting**              | Switch, motion or state driven lights        |
| **Heating and cooling**   | Presence heaters, thermostats, smart cooling |
| **Watering and pool**     | Garden watering, pool pump scheduling        |
| **Scheduling**            | Fixed-time or sun-based on/off programs      |
| **Safety and monitoring** | State watchers, runtime guards               |
| **Energy and display**    | Presence-driven displays, energy helpers     |

A recipe without a category, for example one from a personal source, appears under **Other**.

The **Store** tab lists the recipes you have not installed. **Install and choose a room** installs one and opens the panel described below. [Trust levels and personal sources](plugins.md#trust-levels) work as they do for plugins.

### One recipe across the house

Select a recipe to open its page. It lists its instances, each with its room, what it acts on and its own switch. From there you can also:

- update the recipe when a newer version exists;
- **disable it everywhere**: every room keeps its settings, and you switch it back on room by room;
- **uninstall it**: the rooms lose the automation, and their settings come back if you reinstall it.

![A recipe's page: the rooms where it runs, each with its switch](../screenshots/recipe-page-en.png)

---

## Applying a recipe

There are two ways in:

- from the recipe: open it in **Administration > Recipes** and select **Activate in a room**. Only the rooms with the equipments the recipe needs are listed. When a single equipment fits, it is already picked. Once activated, Sowel opens the room, with the new recipe marked **Just added**.
- from the room: open it in **Home** and select the **+** of its **Recipes** list.

### Step 1: Pick a pattern

From a room, the list shows the installed recipes this room can take, each with its name and what it does.

### Step 2: Fill the slots

Slots are typed and validated. Depending on the recipe, you might be asked for:

| Slot type   | Example                                                 |
| ----------- | ------------------------------------------------------- |
| `zone`      | The room or area the recipe applies to                  |
| `equipment` | One or more equipments (filtered by required type)      |
| `duration`  | How long lights stay on after motion (e.g. `2m`, `15m`) |
| `time`      | A time of day (e.g. sunset, 22:00)                      |
| `number`    | A brightness, a temperature, a threshold                |
| `boolean`   | An on/off option                                        |

Sowel only shows you devices and equipments that are **compatible** with the slot. You can't bind a thermostat to a "lights" slot.

!!! tip "Most slots are pre-validated"

    If a slot looks empty or wrong, the **Save** button stays disabled and the recipe explains what's missing.

### Step 3: Save and let it run

The instance starts as soon as you save. Toggle it on/off from the recipe list anytime with the switch at the right of its row (administrators only).

In the recipe list, each row reads in two lines: the recipe's name, then what the instance acts on -- the equipment picked in its first equipment parameter, or the first two and a count (`Spot A, Spot B +2`) when it acts on several -- followed, after a comma, by the status the recipe reports of its own (a pool pump's filtration hours, a watch's « Erreur A01 après 1 min »). A live countdown, an override badge or a mode button sits on that second line too. The icon on the left is the recipe's own; a red dot on it means an instance is in alarm, and its line turns red.

When a zone runs several instances of the same recipe -- two watches on the stove, three on the UPS -- they are grouped: the recipe's name once, then one line per instance, each with its own switch.

Click a row (or a line of a group) to open the instance's **log** -- a per-instance trace of what it has done and why, newest first, split like the Activity panel into parts of the day (« Yesterday evening », « 26 October morning »), with how far back it reaches. Errors are in red. Every user can read it; on a phone it opens in a sheet named after the instance. An administrator finds a **Settings** button in it, which opens the instance's settings in their own window: a dialog on a computer, a full-screen page on a phone. The recipe's page opens them too, with the gear beside each room. On a computer, a list on the left jumps to a section when there are more than two, the footer says how many settings you changed, and duplicate and delete sit at its left, except from the recipe's page.

The same form activates a recipe and changes its settings, one setting per line:

- **A list of equipments or zones** is one line, such as « 10 of 10 ». Select it to tick them, one by one or with **Check all**.
- **Restore** under a value puts back the recipe's default.
- **Advanced settings** are folded at the end. They start open when you changed one of them.
- **An extra**, such as a second time range, waits behind its **+**. **Remove** takes it away.
- **A missing value or a number out of its limits** is refused, with the reason under its field.

![Zone view showing the Behaviors panel — Modes and Recipes — alongside the live Activity feed](../screenshots/activity-zone-view-en.png)

The zone view's **Behaviors** panel is where you toggle running recipes on the fly without going through the admin. The **Activity** panel on the right shows each recipe firing in real time.

---

## How recipes interact with [modes](modes.md)

Modes can flip recipes on or off as part of a single gesture. When you switch the house to **Night**, your "Motion Light" recipes can keep running but with the night brightness slot active; your "Auto Watering" can pause; your "Freecooling" can wake up.

A mode impact on a zone can do three things to a recipe instance:

- `recipe_toggle` -- enable or disable the instance
- `recipe_params` -- update its parameters (e.g. switch the brightness target)
- nothing -- leave it untouched

This is the glue that lets a recipe template behave differently across day / evening / night without you maintaining three separate instances.

---

## Why a recipe is not a script

In a typical hand-rolled setup, you write rules:

```yaml
- alias: kitchen_motion_light
  trigger:
    - platform: state
      entity_id: binary_sensor.kitchen_motion
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.kitchen_spots
      data:
        brightness_pct: 80
```

Now multiply this by every room, every time-of-day variation, every "but only if no one is sleeping", every "except during dinner". You end up with hundreds of YAML rules glued together with templates and conditions. Adding a new room means rewriting the rules.

A recipe encodes the **complete pattern** -- including the edge cases that took the recipe author six months to get right. You set the brightness, the duration, the rooms; the recipe handles the rest. When you add a new room, you create a new instance of the same recipe -- not a new rule to maintain.

!!! example "What you don't have to think about"

    Take **Motion Light (Dimmable)**. Out of the box, one recipe handles: multiple PIR sensors aggregated as a single signal, a brightness target that changes by time of day, manual brightness override detection (so dimming the light yourself doesn't get instantly overridden), a lux threshold (so it doesn't turn on at noon), button toggles to force-cancel, and recovery when the bridge reconnects after a Zigbee outage.

    You'd have spent a weekend hand-rolling that. The recipe ships with it.

---

## For developers

Want to write your own recipe?

- [Recipe Development](../technical/recipe-development.md) -- writing a recipe plugin, declaring slots, accessing helpers
- [Recipes -- technical reference](../technical/data-model/recipes.md) -- full type signatures (`RecipeDefinition`, `RecipeInstance`, `RecipeHelpers`) and runtime model
- [Plugin Development](../technical/plugin-development.md) -- how plugins are packaged and distributed
