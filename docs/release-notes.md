# Release notes

Sowel has been versioned and shipped through CI/CD since `v1.0.0` (April 2026, spec 055). Every release is published as:

- A signed GitHub release with a generated changelog: [github.com/mchacher/sowel/releases](https://github.com/mchacher/sowel/releases)
- A multi-arch Docker image tagged `ghcr.io/mchacher/sowel:<version>` and `:latest`

This page summarises every published version, newest first. For the full diff between two versions use `https://github.com/mchacher/sowel/compare/v<a>...v<b>`.

**Updating a running instance.** Sowel polls GitHub every hour and surfaces the available update in the topbar. Click the pill to open the updates sheet and apply the new version in one click (added in v1.9.0). On the command line: `cd /opt/sowel && docker compose pull && docker compose up -d`.

---

## 1.114.x: Energy days that start at midnight

### v1.114.0 — 2026-12-31 { #v1-114-0 }

In the Month and Year views of the energy pages, a day started at 1 am in winter and at 2 am in summer. A battery charged from the grid just after midnight counted on the day before. Days now start at midnight, and the past ones are corrected by themselves. The app also opens faster.

**Before you update**

- **Some past days will change in the Month and Year views**, and sometimes a monthly total too, when older points had been counted twice. The Day view does not change. The correction runs once in the background after the update and takes a few seconds to a minute.
- It replaces stored daily values, so **make a backup first**: **Administration > Backup**.
- Days older than two years stay as they are, since their detail by hour no longer exists. So does a day whose detail has holes; Sowel lists those in its log.

**New**

- Feat (ui): **you can turn off the opening animation** (spec 276, #1749), in **My account > Profile > Preferences**. It is on by default, and each user chooses.

**Fixes**

- Fix (energy): **a day starts at midnight in the Month and Year views, and in the Bilan** (#1750, #1752). The first hours of the night are no longer counted on the day before, and yesterday appears about ten minutes after midnight.
- Fix (energy): **days counted twice in the monthly totals are put right** (#1752).
- Perf (ui): **the dashboard shows sooner when the app opens** (spec 276, #1751). Away from home, on a simulated 10 Mbit/s link, it is there in about 0.5 s instead of 1.7 s with the animation off. Sowel now compresses what it sends, about nine times less data at each opening.

## 1.113.x: The home battery makes better use of the sun

### v1.113.0 — 2026-12-31 { #v1-113-0 }

On its first cloudy afternoon in a real house, a battery run by Sowel stored about 74% of the sun the house left: it went down with each cloud at once, and waited 20 seconds to come back up. It now follows the sun both ways. The option is still a beta and off by default.

**Before you update**

- Nothing changes in your equipments, your recipes or your settings.
- **If Sowel runs your battery**, it will spend more time at a high charge power. If its socket or its circuit is weak, lower the maximum charge power in **Administration > Solar installation > Home battery**.

**New**

- Feat (ui): **a sheet on the tile of a home battery and of the meters** (spec 272, #1738). On the dashboard, a click or a tap on the tile shows all its readings without leaving the page. It sends no order.
- Feat (equipments): **a meter shows the other readings its device gives**, beyond power, energy, voltage and current (spec 272, #1738). A new meter gets them by itself. For an existing one, the equipment's page offers them: nothing is added without you.

**Fixes**

- Fix (energy): **the home battery follows the sun both ways once it charges** (spec 273, #1747). In a simulated house, with clouds each minute and a large load that comes and goes, it stores 85 to 91% of the surplus instead of 78 to 79%, depending on how often the meter reports. It may buy a little more from the grid when a cloud passes, and gives it back later, less the losses. To be confirmed on a real sunny day.
- Fix (energy): **the battery's power no longer swings with a grid meter that reports late** (spec 273, #1747). From about 8 seconds late, charge and discharge could go up and down without end. The battery still gives way at once when a load stops under a discharge, or starts under a charge.
- Fix (equipments): **a thermostat whose setpoint has not changed for an hour is no longer shown as degraded** (#1724, #1739). An old room temperature is still reported.
- Thanks to @luca95b (#1738, #1739).

How it works: [Letting Sowel run the home battery](user/energy.md#battery-control).

## 1.112.x: A home battery that stops in time

### v1.112.0 — 2026-12-30 { #v1-112-0 }

On its first real evening, a battery said 10% and was empty: its level is an estimate, and it drifts when the battery has not been full for weeks. Sowel now also reads its cells, and charges it fully from time to time. This is the option added in 1.111.0, still a beta and off by default.

**Before you update**

- Nothing changes if you have no home battery, or if Sowel does not run it.
- **If Sowel runs your battery, it will charge it to 100% from the grid in the first off-peak hours after the update**, or from 2 am if your tariff has none. Then it does so when the battery has not been full for 14 days. For a 2.4 kWh battery that is about 0.36 € at most. To change it: **Administration > Solar installation > Home battery > Full charge**, every 7, 14 or 30 days, or never.
- With a three-phase supply, lower the maximum charge power if the battery could trip its phase: Sowel does not know which one it is on.
- The cells need **Zendure 0.3.0**, which appears in **Connections** once Sowel is up to date.

**New**

- Feat (energy): **the battery eases off, then stops, before it is empty** (spec 275, #1741). When its lowest cell stays low for a minute, it gives half as much, then half again, then nothing. An oven that starts changes nothing. It gives again after a real charge, 10 points. The minimum level stays beside it, and the threshold is a setting, 3.10 V to begin with, to be confirmed on real evenings.
- Feat (energy): **a full charge now and then, off-peak** (spec 275, #1744). It sets the battery's level right when the sun does not fill it. The house stays under 80% of its subscribed power: the battery gives way to the car or the water heater.
- Feat (energy): the battery's page says when it charges itself from the grid to protect its cells, and when it was last full (#1741, #1744).
- Feat (energy): **the battery's readings are kept a year** in InfluxDB, in a bucket of their own, `sowel-battery`, with the power Sowel asked (#1741). It is there to understand the battery, and is created only in a home with one.
- Feat (energy): on the **Live** page, a home battery at rest fades like the panels at night (#1742). Its level stays easy to read.

**Fixes**

- Fix (energy): at night, panels that produce nothing no longer raise "Production: no reading received" on the **Live** page, nor turn their meter's status to degraded (#1736, #1740). A meter that is really cut is still reported.

How it works: [Letting Sowel run the home battery](user/energy.md#battery-control).

## 1.111.x: Sowel can run the home battery

### v1.111.0 — 2026-12-30 { #v1-111-0 }

Sowel can now give the home battery the power your house uses at each moment. It is an option, off by default, and a beta: it has run on simulated houses and on one simulated battery, and its trial on a real house comes after this version.

**Before you update**

- Nothing changes if you have no home battery, or if you leave the option off.
- The option needs a battery whose plugin takes orders. For now that is **Zendure 0.2.0**, which appears in **Connections** once Sowel is up to date.

**New**

- Feat (energy): **Sowel runs the home battery, if you ask** (spec 273, #1729, #1731, #1733). In **Administration > Solar installation**, the **Home battery** card turns it on. The battery then gives what the house takes from the grid and charges with the sun the house leaves. You set its maximum discharge and charge powers, its minimum level, and whether it discharges at all hours or in peak hours only. The battery's page says what Sowel is doing.
  - **First turn off the battery's energy management in its maker's app**, then check the maximum discharge power on the card: leaving that management can change it.
  - Sowel puts the battery at rest when it stops, when a meter goes silent or when something else commands the battery, and an alarm tells you after ten minutes. **If the machine that runs Sowel dies or freezes, the battery keeps its last power** until Sowel is back, or until it is full or at its own minimum. Set a maximum power and a minimum level in the maker's app too.
  - How it works and what to expect: [Letting Sowel run the home battery](user/energy.md#battery-control).
- Feat (auth): **a read-only token for a wall display** (spec 274, #1732). In **My account > Security**, an API token can be limited to what a display shows: it reads the equipments and the energy, and can neither change nor command anything. For authors of displays, `GET /api/v1/energy/installation` gives the subscribed power and the solar peak, and `GET /api/v1/equipments?type=` takes several types.

**Plugins and recipes**

- **Zendure** joined the registry (#1725): SolarFlow 2400 AC and 2400 AC+ batteries over the local network, in beta. Version 0.2.0 takes the orders of the option above (#1734).
- New versions of the recipe « Smart EV charging » and of Legrand Control (#1720).
- Docs: the design of a sheet for the home battery and the meters (spec 272, #1697). The sheet itself comes later.
- Thanks to @luca95b (#1697).

## 1.110.x: Equipments that keep everything they measure

### v1.110.1 — 2026-12-29 { #v1-110-1 }

Corrections for the moments when something goes wrong: an integration that stops answering, InfluxDB down, a backup to restore, two changes in the same second. Nothing changes in your equipments, your recipes or your settings.

**Before you update**

- **InfluxDB missing or stopped now raises an alarm** after five minutes. A house that runs without InfluxDB keeps this alarm.
- **Restoring a backup restarts Sowel.** The restore is done at the next start, so Sowel does not answer for a moment, several minutes with a long history. Without access to Docker, the Backup page asks you to restart it.
- **Your own scripts**: the API now answers a restore before the data is restored. Whatever writes to the database must wait for the restart.

**Fixed**

- Fix (notifications): **an alert is no longer lost when it closely follows another change** (#1710). A smoke alert less than a second after a temperature in the same zone was never sent. A contact that bounces can now send one notification for each opening.
- Fix (energy): **an InfluxDB outage no longer loses points** (#1708). Sowel keeps them in memory, about 18 hours at three points a second, and sends them when InfluxDB is back. They are lost if Sowel restarts during the outage. Past about six hours, some hours stay missing from the long-term energy history.
- Fix (backup): **a restore no longer stops halfway** (#1706). It used to run while your recipes were working, and could stop Sowel in the middle. The Backup page now says how the last restore ended.
- Fix (backup): importing a backup file asks for a confirmation, with the name of the file (#1714).
- Fix (equipments): **a gate receives its impulse only once** (#1705). After a failure, Sowel sent it a second time, which could stop the gate or send it back.
- Fix (equipments): **an integration that does not answer no longer blocks the others** (#1705). An order without an answer is reported as failed after 65 seconds, and the shutters of a zone close even if those of another brand stay silent.
- Fix (equipments): **a timed action missed during an outage is put back once the integration is connected** (#1707), and also when its first order got no answer (#1715). A gate only receives a late impulse if its sensor says it is open. Without a sensor, Sowel warns you and sends nothing.
- Fix (packages): plugins and recipes install the version the registry names (#1704). When an author had published a newer one, the install failed.
- Docs: several mistakes corrected in the manual (#1695).

None of the corrections on gates, shutters and timed actions was tried on real hardware.

**Plugins and recipes**

- New community plugin: **Fronius** (#1711), by @luca95b: solar production, grid meter, home battery and Ohmpilot, read over the local network. It is an early version.
- **Tasmota 1.4.0** (#1716): an air conditioner behind an infrared bridge becomes a thermostat, thanks to @luca95b.
- New versions of Zigbee2MQTT, LoRa2MQTT, displays, Polytropic, Renault, Tuya, the simulator, and of the recipes « Presence-driven display sleep » and « State Watch » (#1717, #1718), for the category names of v1.110.0. Nothing changes on screen.
- Thanks to @luca95b (#1711).

### v1.110.0 — 2026-12-29 { #v1-110-0 }

A light, a pump or a ventilation created on a relay that measures now shows what it draws. The surplus arbiter hands over properly between two loads, the room history shows the air conditioning, and every screen agrees on more equipments.

**Before you update**

- Nothing has to be updated together with Sowel: your plugins, your recipes and your Solite boxes keep working as they are. New versions of several plugins and recipes follow this one. They ask for v1.110.0, so they show up in **Connections** and **Recipes** once Sowel is updated.
- **Your existing equipments do not change.** They keep their readings, their names and their commands. Sowel only offers them the readings they were missing, on their page.
- **Your own scripts on the API**: some categories have a new name (spec 271). The names of the bindings, such as `state` or `temperature`, do not change.

  | Now                        | Before                                                                         |
  | -------------------------- | ------------------------------------------------------------------------------ |
  | `temperature_water`        | `pool_water_temperature`                                                       |
  | `setpoint`, `set_setpoint` | `pool_temperature_setpoint`, `set_pool_temperature_setpoint`                   |
  | `battery_level`            | `home_battery_level`, `ev_battery_level`                                       |
  | `session_energy`           | `cycle_energy`, `ev_session_energy`                                            |
  | `opening_state`            | `gate_state`, `cover_state`, and `generic` for the state of a door or a window |
  | `wake`                     | `display_wake`, `ev_wake`                                                      |
  | `operation_mode`           | `appliance_state` on a pool heat pump                                          |
  | `on_off_state`             | `appliance_state` on an EV charger                                             |
  | `water_flow`               | `generic` for a reading named `flow`                                           |
  | `generic`                  | `uv`, `solar_radiation`                                                        |

- **More readings are kept in the history by default**: the mode of an air conditioner, the water temperature, setpoint and mode of a pool heat pump, the battery level of a car, the on/off of an EV charger. If you had chosen for one of them, your choice stays.
- **Surplus arbiter**: a load without a power reading needs its shutdown delay set. Without it, Sowel cannot know that the load still draws after it was stopped.
- **Going back to v1.109.0** works. A « Presence-driven display sleep » recipe may then need a second restart of Sowel.

**New**

- Feat (equipments): **a new equipment keeps what its device measures** (spec 271, #1679). A light, a ventilation, a pool pump, a pool heat pump or a valve on a relay that measures takes its power, energy, voltage and current. You no longer need an energy meter beside it. The consumption is not counted twice: the relay must switch one thing, and no other equipment may already count it. A shutter keeps the battery of its motor, a thermostat its humidity, a weather station its CO₂.
- To add these readings to an equipment you already have, open its page and choose the bindings Sowel offers. The humidity of a thermostat then counts in the average of its room.
- Feat (ui): **the room history shows air conditioners and stoves** beside the heaters, in a « Climate » group (#1664). The band is warm when the unit heats, blue when it cools. For the days before the update, an air conditioner reads « running », since its mode was not recorded.
- New community plugin: **LG webOS TV** (#1661, #1674), by @luca95b, for the remote control added in v1.109.0.

**Fixed**

- Fix (energy): **the surplus arbiter hands over properly to a load higher in your list** (spec 270, #1665). It waits for the surplus to hold, stops only what is needed, and keeps the freed power for that load until it starts. The load that gives way gets less sun than before. This was tested on a simulated house, not on real appliances yet.
- Fix (equipments): **the water of a pool heat pump** (#1662). Every screen keeps the last temperature measured while the water was flowing for 24 hours, then shows a dash. The filtration relay is now recognised, and a reading taken in still water is no longer kept. An old value can stay up to 24 hours after the update.
- Fix (ui): **a smoke or leak alert comes first on the Sensors tile of a zone**, in red (#1657). It did not show there before.
- Fix (ui): **a disabled equipment offers no control**, on any screen (#1671). The buttons were there, and could only fail.
- Fix (zones): the lights tile of a zone reads and sets the right brightness for lamps that count in percent (#1660).
- Fix (zones): a shutter with two motors counts once, and Stop is no longer sent to a shutter that cannot stop (#1660).
- Fix (ui): a sensor that never reported shows a dash on a phone, a TV without a source shows « On », and « Turn on » no longer shows in a zone where nothing can be switched on (#1660).
- Fix (ui): the **Energy** entry appears in the menu as soon as the first meter is created, without reloading the page (#1693).
- Fix (ui): on a short screen, the whole side menu scrolls when **Administration** is open (#1690). Its last entries could not be reached.
- Fix (ui): on a phone, the on/off button of a TV tile is back to the size of the others, and as easy to touch (#1675).
- Fix (packages): **an update that needs a newer Sowel is no longer offered**, and is refused if it is asked for anyway (#1655).
- Fix (packages): a personal source says « no release yet » only when GitHub finds none (#1694). When GitHub refuses to answer, the page says so, and Sowel waits 10 minutes before asking again.
- Fix (recipes): when a light refuses an order sent by a recipe, **the recipe's log says which light and why** (#1656).
- Fix (solite): a Solite can be attached by its `.local` name again (#1658), and Sowel names Solite's current menus (#1663).
- Fix (logging): stopping Sowel while it updates a managed service no longer fills the log with thousands of identical lines (#1659).

**Documentation**

- The [technical guide](technical/index.md) has a new look and a new structure, and a page gives [what each of the 34 equipment types reads and accepts](technical/data-model/contracts.md) (#1678, #1683). The whole manual was proofread, in English and in French (#1689, #1692).
- Before each release, a trial now runs the last version and the new one side by side on the same simulated house, and compares them (#1687). A difference that was not announced stops the release.
- Docs: [Equipments](user/equipments.md), [Devices](user/devices.md), [Energy](user/energy.md) and [Plugin development](technical/plugin-development.md).
- Thanks to @luca95b (#1661, #1674, #1675), who also reported #1685 and #1686.

---

## 1.109.x: A home battery, a TV remote, and equipments on firmer ground

### v1.109.0 — 2026-12-28 { #v1-109-0 }

Sowel now follows a home battery, from the live view to the bill. A TV gets a remote control and a camera can be moved. Underneath, on and off have one name for every equipment, and a renamed Zigbee device keeps its equipments.

**Before you update**

- Nothing has to be updated together with Sowel: your plugins and recipes keep working as they are. New versions of several of them follow this one, in **Connections** and **Recipes**.
- **Update Sowel first, your plugins next.** An older Sowel offers the new versions of the Zigbee2MQTT, LoRa2MQTT, Tasmota, Panasonic, MCZ and SmartThings plugins too, but it does not understand them: the lamps are no longer counted, and « all lights » no longer reaches them. If that happened to you, updating Sowel repairs them. Only a lamp you added in the meantime needs its device linked again.
- **Your own scripts on the API**: a lamp, a plug or a pump now reports its on/off as `on_off_state` instead of `light_state`, and takes the order `toggle_power` instead of `light_toggle` (spec 264). An equipment created with `POST /equipments` and `deviceIds` now gets the names of the form (`state`, not `power1`), one channel, and no setting (spec 267). Read the names in the answer, and remove the step that adds `state` by hand: it now answers 409. The new field `channels` picks the channel. A new gate on a cover module takes open and close under `command`, no longer a position, and a module with two motors gives it no `command`. The equipments you already have keep their names.
- **A Zigbee lock added as a plug keeps its binding**, and « Turn off » unlocks it. Remove that binding by hand. The next Zigbee2MQTT plugin no longer offers a lock as a plug.
- **A TV with a metering plug bound to it**: look at its **Commands**, since `state` may be the plug and cut its power. The [Equipments](user/equipments.md) page says how to remove it.
- **A lamp behind an ESPHome or Smart Life relay** is now switched by the « all lights » orders, like the others (spec 264).
- **A light bound to several modules, or to several channels of a relay, is now driven whole** (#1626). A plug that does not measure, bound with a smart bulb, counts as one of them, so « Turn off » cuts it: turn on « Measures only » on its page. The « Auto-off timer » and « Schedule On/Off » recipes still switch the first module only, until their next version.
- **Going back to an older version** deletes the devices that are missing at that moment, with their bindings. Keep the backup made before the update.

**New**

- Feat (energy): **the home battery, in beta** (spec 258, #1593).
  - **What beta means**: it was tested on a simulated house. Compare the figures with your battery's app during the first days, and tell us on [#1593](https://github.com/mchacher/sowel/issues/1593) what does not match.
  - **You need something that measures its power**: a plugin that reads your battery, or a meter on its cable, such as a clamp. You can take both: the meter gives the power, the battery its level. No official plugin reads a battery yet, the [plugin guide](technical/plugin-development.md) says what to publish.
  - **With a meter**, its reading must turn negative when the current changes direction, and arrive about once a minute. Sowel asks what the battery is doing to find the direction, and you can reverse it later.
  - **The energy pages**: the Live page shows it charging or discharging, with its level. Consumption, Production, Costs and Bilan count it apart. Charging is no longer counted as consumption, and the bill stays what you buy from the grid.
  - **Charging a car**: the share that comes from the battery is shown apart from the sun.
  - **Surplus priorities**: the loads placed above the battery can start before it is full, those below wait for what it leaves. Sowel puts it just before the car, so what comes after the car also comes after the battery: check that place. Sowel does not control it.
  - **A reading that the other meters prove impossible** leaves the figures, and Sowel tells you what to check. Every panel therefore needs its production meter.
  - **Known limit**: the `sowel-energy-display` wall display does not know the battery yet. Its consumption and autonomy are wrong while it charges or discharges, and its day screen counts what the battery gives as bought.
- Feat (ui): **a remote control for the TV and other media players** (spec 256, #1589, #1618). The tile opens it: source, volume, channel, arrows or digits, playback, as far as the device allows. The on/off button stays on the tile. A key that waited more than 3 seconds is not sent.
- Feat (ui): **move and zoom a camera, go to its saved positions, turn its own detection on or off** (spec 261, #1596), when its plugin offers it.
- Feat (equipments): **motorised windows** (spec 257, #1592), such as Velux roof windows, counted and driven apart from the shutters. If you had declared a window as a shutter, switch it to « Window » from its page: the « all shutters » orders no longer reach it then. The awnings tile of the dashboard can be added again.
- Feat (devices): **« Measures only » on a device's page** (spec 263, #1633). None of its commands can be bound any more: a plug that measures a freezer can no longer cut it.
- Feat (ui): **new icons** for audio, home batteries and inverters (spec 260, #1595). An icon you had already picked for a UPS now shows on a computer too.
- New community plugin: **Smart Life / Tuya** (#1590), by @luca95b, for metering plugs and thermostats.
- Feat (services): a service that runs on the host's network, or that calls Sowel's API, can now be added to the catalog (spec 240, #1459). The second kind gets its own token when it is installed (spec 269, #1639, #1650): it can only read the equipments and the zones and send them commands, and it is revoked when you uninstall the service. Sowel's backup then holds that token, so keep your backups private. The services you have do not change.

**Fixed**

- Fix (devices): **a device renamed in Zigbee2MQTT keeps its equipments** (spec 265, #1638), and a device in use is no longer deleted when its integration stops listing it. It shows offline until it comes back. A binding that no longer gets anything says so after a day.
- Fix (equipments): **a gate no longer moves by itself** (#1638). A press made while the gate's relay or its integration was disconnected could be sent when it came back, minutes later, up to an hour for a plain relay.
- Fix (equipments): **a light on several modules is one light** (spec 266, #1645). It shows on when one of them is, and its button, its slider and the recipes drive them all. Before, they reached the first one only. A light bound with its metering plug behaves as before.
- Fix (ui): lights, shutters, water heaters and valves added long ago show their state or position on their own screens (#1645).
- Fix (equipments): **creating an equipment or changing its device is all or nothing** (spec 267, #1624). If something fails, no half equipment is left, and Sowel says why. « Change device » refuses a device this equipment cannot use, where it used to leave the equipment empty.
- Fix (equipments): **a gate whose command changes a setting of its module says so on its page**, with the button that repairs it (#1624). This only concerns a gate created through the API on some Zigbee relays. Check the modes and recipes that use it first: once repaired, they really move it. If one of them moves the gate with the order `state`, make it send `command` instead.
- Fix (equipments): a new heater or valve on a relay gets its on/off order whatever its name, and a dimmer with two channels keeps to its own (#1624).
- Fix (ui): « Water for N min » shows only on Zigbee valves, the only ones that understand it (#1624).
- Fix (ui): **a smoke or leak detector that never reported shows a dash** (#1632) instead of « OK ».
- Fix (ui): **the tiles of water valves and water heaters switch the right thing** (#1628). On a computer, a click could change a setting of the valve instead of opening it.
- Fix (ui): **a gate with two contacts is open as soon as one of them is**, and closed only when both say so (#1628). A gate with open, close and stop but no contact has no active button on the room page any more: use its own page or its tile.
- The on/off of washers, dryers, thermostats and stoves is now kept in the history by default, like that of lamps (spec 264).
- Fix (ui): the curves of contacts no longer swap open and closed (#1628).
- Fix (energy): **the live power of a Legrand meter is the one shown and used for the surplus**, no longer its half-hour average, and a meter that stopped answering is counted for an hour at most (#1628, #1645).
- Fix (equipments): when an integration comes back after an outage, **an order that was waiting no longer raises a false alarm** (#1589), for instance on a thermostat whose consumption is measured by a clamp.
- Fix (ui): in the surplus priority list, the arrows are easier to touch and work with a keyboard, and names are no longer cut on a phone (#1608).
- Fix (energy): the hour repeated in October has its own point (#1603).
- Fix (zones): a room's figures follow at once when a device goes offline or an equipment moves (#1468).
- Fix (ui): an offline equipment steps back in grey instead of red (#1588), and a newly found device shows without reloading the page (#1597).
- Fix (services): when a service does not start, **its passwords no longer show in the error message**, nor in Sowel's logs (#1650).
- Perf: the energy pages of a home with many meters ask InfluxDB up to five times less (#1636), and the first page loads less code (#1637).

**For plugin authors**

- One table says what each category means, its type and its unit, in [Devices](technical/data-model/devices.md) (spec 268, #1635). At discovery Sowel writes in the log what does not match. It refuses nothing.
- Docs: [Energy](user/energy.md), [Equipments](user/equipments.md), [Devices](user/devices.md) and [Plugin development](technical/plugin-development.md).
- Thanks to @luca95b (#1589, #1590, #1597, #1614, #1617, #1618, #1633), @ArnaudPLAT (#1592, #1595, #1596) and @computingify (#1459, #1468, #1639).

---

## 1.108.x: An offline equipment says so

### v1.108.0 — 2026-12-27 { #v1-108-0 }

An equipment that no longer answers now looks the same everywhere on the dashboard, and a tap on it sends nothing. A plug that measures its power opens a panel instead of switching off.

- Feat (ui): **the tile of a plug that measures its power opens a panel** (spec 255, #1579), with its state, its live measures and its energy totals.
  - **What changes on a phone**: a tap no longer switches the plug, so a stray one never cuts a freezer. The on/off button is in the panel.
  - On a computer, the button on the tile still switches at once.
  - A plug that measures nothing keeps switching on a tap.
- Fix (ui): **one tile for every offline equipment** (#1584): its icon in grey and « Disconnected ». Most tiles used to keep their last state, as if all was well.
  - A tap never sends an order. Before, Sowel could keep that order and carry it out when the equipment came back within the hour. The tap now opens the panel, when there is one.
  - A solar panel still reads « Standby », because its inverter can go offline every night. A sensor keeps its low battery sign on a computer.
  - On the page of a light, a plug or a water heater, the on/off button stays, in grey, and says what it does: « Turn off ».
- Fix (ui): **the panels and the water valve say it too** (#1586). « Disconnected » shows beside the title of every panel, and « Degraded » when only a part of the equipment answers. The button of an offline valve is grey, and its last flow is no longer shown.
- Fix (ui): **the last voltage and current of an offline meter no longer read as current** (#1577). A dash replaces them, with the age of the last reading.
- Fix (auth): **spaces around the username are ignored** when you sign in and when an account is created (#1582). A phone keyboard often adds one, and Sowel answered « Invalid credentials ». The password is never changed.
- New community plugin: **Miele** (#1576), by @luca95b. It reads a connected Miele washing machine: state, program, time left, energy, water and detergent levels. It sends no order.
- Plugin, to update from **Connections**: **Enphase Envoy 0.1.3** (#1561). When the gateway refuses its token, the plugin no longer asks Enphase for a new one every 15 seconds, which could lock your account.
- Chore (core): unused code removed (#1475).
- Docs: [Dashboard](user/dashboard.md) and [Equipments](user/equipments.md). The notes of past versions now thank their contributors (#1583).
- Thanks to @luca95b (#1576, #1577, #1579, #1581, #1582, #1584), @ArnaudPLAT (#1561) and @computingify (#1475).

---

## 1.107.x: Recipe settings that read well on a phone

### v1.107.0 — 2026-12-25 { #v1-107-0 }

The settings of a recipe have a new form, the same when you activate it and when you change it, made for a phone first.

- Feat (recipes): **one form for the settings of a recipe** (spec 254, #1570).
  - One setting per line: its name and help on the left, its value on the right.
  - A list of shutters or rooms opens on its own page, with **Check all**. Going back keeps what you typed.
  - The settings you can ignore are folded under **Advanced settings**. They open by themselves when you changed one.
  - **Restore** puts the recipe's default back. A missing or wrong value is said under its field.
  - The settings also open from the recipe's page, for each room it runs in.
- Fix (recipes): **four faults of the old form** (#1568): the first letter of a room was cut off, some durations showed as « 45m », a setting could read as changed when nobody touched it, and a value out of its limits was not said.
- Fix (ui): **a mode says what it does in plain words** (#1569, #1571): « Presence thermostat, Stove » instead of `presence-thermostat`, « Eco » instead of `state = true`, « Setpoint 17.0 °C » instead of `setpoint = 17`.
- New recipe: **Sunbath shutters** (#1560). In winter, while nobody is home, it opens the shutters when the solar panels say the sun is really there, and closes them when it goes. It needs a solar production meter, or one panel, and an outdoor temperature. Version 0.1.4 needs Sowel 1.107.0.
- Plugin, to update from **Connections**: **Zigbee2MQTT 2.13.1**. A Schneider S520567 shutter sent to 100% opened, came back down, and still read as open. It now stays open. Until you update, use the **Open** button rather than the slider at 100%.
- For recipe developers: two optional fields on a slot, `unit` and `advanced`. Existing recipes work as they are.
- Chore (deps): minor updates of the libraries (#1553 to #1557).
- Docs: [Recipes](user/recipes.md), [Modes](user/modes.md) and [Recipe development](technical/recipe-development.md).

---

## 1.106.x: Cameras on the dashboard, and notified in one switch

### v1.106.1 — 2026-12-24 { #v1-106-1 }

Fixes the camera pictures, which v1.106.0 no longer showed. Update if you have cameras.

- Fix (api): **the pictures of the cameras show again** (#1549). With v1.106.0, the Cameras page and the dashboard tiles read "Preview unavailable" for every camera: Sowel refused its own requests for light thumbnails. The cameras themselves were fine, and nothing needs to be set again.

### v1.106.0 — 2026-12-24 { #v1-106-0 }

A camera now shows its picture on the dashboard and can be switched on or off from there. One switch on its page turns its notifications on, and thumbnails show much faster.

- Feat (core): **one switch to be notified of what a camera sees** (spec 251, #1543), on the camera's page and when you add one. You no longer have to bind anything, or add anything in **Administration**.
  - Choose among what your camera can tell apart, and the delay between two notifications of a same kind, five minutes by default.
  - A press on the notification opens the camera.
  - The switch is off at first, and only an administrator sees it. The notification carries no picture.
  - **What changes**: if you added a notification on a camera's detection by hand, delete it when you turn the switch on. Otherwise each detection notifies you twice.
- Feat (ui): **the dashboard tile of a camera shows its picture on a phone too** (spec 252, #1544), where it was a grey icon that did nothing. A tap opens the picture, the live view and the monitoring switch. On a computer, the switch is on the tile. If the camera could not be switched, the tile says so.
- Feat (core): **camera thumbnails show much faster** (spec 253, #1545).
  - A picture you have already seen shows at once when you come back to a page, then is refreshed.
  - Thumbnails are light: 7 to 14 KB on the three cameras we measured, instead of 102 to 178.
  - Sowel keeps the last picture of a camera for one minute, in memory only. It is erased as soon as the monitoring is turned off.
- Fix (core): **notifications no longer replace one another on your phone** (#1543). Only the reminders of a same notification still do, and each one rings.
- Fix (equipments): **a micro-inverter can now be added as a solar panel** (#1547), when the device carries one panel. Only inverters with several panels were offered until now.
- New community plugin: **Enphase Envoy** (#1540), by Arnaud Plat. It reads an Enphase gateway on your network: production, grid, consumption and each micro-inverter.
- Plugin, to update from **Connections**: **Netatmo Camera 1.2.1** (#1546) says what each model can detect: persons, animals and vehicles outdoors, persons and animals for the Indoor Camera Advance. Without this update, Sowel also offers movements.
- Docs: [Be notified of a detection](user/equipments.md#be-notified-of-a-detection), the camera tile in [Dashboard](user/dashboard.md), and the picture's parameters in the [API reference](technical/api-reference.md).
- Thanks to @ArnaudPLAT (#1540).

---

## 1.105.x: Told of every camera detection

### v1.105.0 — 2026-12-24 { #v1-105-0 }

Sowel can now notify you each time a camera detects something, and says what it saw.

- Feat (core): **a notification at every camera detection** (spec 250, #1541), for persons, animals, vehicles and movements. Until now it went out only when the kind changed: two visitors an hour apart gave one notification.
  - The text reads « Person detected » under your own message, instead of the raw word of the camera. A push uses your language; Telegram is always in English.
  - The **Anti-spam** delay, five minutes unless you change it, counts for each kind apart: a cat does not hide the person who comes a minute later. A second person within the delay sends nothing.
  - Reminders do not apply to detections.
  - **To turn it on**: bind the detection on the camera's page, then add a notification on it in **Administration**, **Notifications**. Nothing is sent before that. The notification carries no picture.
  - **What changes**: if you already have a notification on a detection, you will receive more of them. Raise its **Anti-spam** delay to get fewer.
- Docs: [Be notified of a detection](user/equipments.md#be-notified-of-a-detection), and the rule for camera plugins in [Plugin development](technical/plugin-development.md).

---

## 1.104.x: Cameras easier to switch on and off

### v1.104.0 — 2026-12-24 { #v1-104-0 }

Turning a camera's monitoring on or off now shows at once, and a camera that is off shows its last view, blurred.

- Fix (ui): **monitoring is now a switch** (spec 248, #1535), on the Cameras page and on the camera's page. The former button looked like a label, and did not move until the camera's state was next read.
  - The switch moves as soon as you press it. The text beside the shield says « Turning off » or « Turning on » until the camera reports its new state.
  - If the camera has not confirmed after 70 seconds, the switch returns to the real state and Sowel says so.
  - On the Cameras page, this text takes the place of the room name.
- Feat (ui): **a camera that is off shows its last view, blurred** (spec 248, #1536), instead of a grey frame. You can tell which camera it is, on the Cameras page, the camera's page, the dashboard and the room.
  - Sowel keeps only a tiny copy of that view, 32 pixels wide, in the browser of your phone or computer. Signing out erases it. A device that has not shown the camera yet keeps the grey frame.
  - **What changes**: with monitoring off, Sowel no longer shows a sharp picture, even if the camera still sends one, and a live view in progress stops.
- Plugins, to update from **Connections**:
  - **Netatmo Camera 1.2.0** (#1533, #1534, #1537). The state follows an order at once, where it could take a minute, and an order that Netatmo refuses says why. A short outage at Netatmo no longer sends a notification. The plugin also calls Netatmo much less, ahead of the lower limit of 1 March 2027. In return, a change made in the Netatmo app can take about 5 minutes to show.
  - **Netatmo Weather 2.4.0** (#1537) reads the station every 10 minutes by default instead of 5, for the same reason. An interval you have already saved is kept.
- Docs: the switch and the blurred view in [Equipments](user/equipments.md#the-cameras-page).

---

## 1.103.x: Every camera in one tab

### v1.103.0 — 2026-12-24 { #v1-103-0 }

A house with cameras gets a tab that shows them all. New versions of your integrations and recipes show as soon as you open their page. Several fixes concern car charging and solar surplus.

- Feat (ui): **a Cameras tab** (spec 248, #1523), as soon as the house has a camera. It is in the bottom bar on a phone and in the menu on a computer.
  - Each camera shows its latest picture, how old it is, its room, and the button that switches its monitoring when it has one. Tap the picture to open the camera's page. Cameras also stay in their room, and there is nothing to set up.
  - **What moves**: on a phone, in a house that has both cameras and energy data, **Modes** is now the first entry of the **More** menu.
  - A camera whose monitoring is off says so, instead of showing an error. The last detection is in your language, and a refused order says why.
- Feat (ui): **updates show as soon as you open Connections or Recipes** (spec 249, #1531). You could wait up to an hour to see a version that was already out.
  - The page looks for new versions when it opens, at most once every ten minutes. A line under the title says when it last did, and **Refresh** does it again at once.
  - The banner shows from the first update, with its button. What can be updated is in red, and the counts in the menu and the top bar follow on their own.
  - If GitHub does not answer, the page says so and keeps the versions it already knew.
- Fix (equipments): **Sowel says when the car declines the charge** (#1522, #1524). If the charger is on, the car is plugged in and nothing starts, the alert says that the car is not asking for current: battery full, car asleep, or a charge scheduled in the car. It used to say that the order was not confirmed.
- Fix (energy): **a load that starts again shows it after about a minute** (#1517, #1520), instead of five, in the surplus arbitration. The solar energy it uses is counted sooner too.
- Fix (ui): **the arbitration table fits on every screen** (#1518, #1521). Its last columns were cut. The tolerated import is now under the surplus needed, and "Granted (not consuming)" becomes "Granted, idle".
- Fix (energy): **the peak and off-peak split is no longer rounded every minute** (#1473), by @computingify. The stored split of small loads was a little low, by 2 % on a car charger. Your bill and the charts do not change: they use the main meter. The history already stored stays as it is.
- Fix (api): **the address of a camera stays on the server** (#1528, #1530). With some makers, that address alone is enough to see the picture. Every client, administrators included, now reads `"[private]"` in `camera_snapshot_url` and `camera_stream_url`, over REST and WebSocket.
  - **If you use the API**: get the picture from `GET /api/v1/equipments/:id/camera/snapshot`, and the live view from `/camera/stream`. Sowel's own pages, recipes and history work as before.
- Fix (api): `GET /api/v1/services/catalog?refresh=true` was refused with a 400, so the list of services was never read again on demand (#1531).
- Plugins: **Netatmo Camera is now an official plugin** (#1525, #1529). It adds the Outdoor Camera Original and the Indoor Camera Advance to the Presence, and you sign in to Netatmo from Sowel. With several cameras, take 1.1.1, which shows each detection on the right camera.
- Docs: the Cameras page in [Equipments](user/equipments.md#the-cameras-page), updates in [Connections](user/connections.md), the arbitration table in [Energy](user/energy.md), and camera pictures in the [API reference](technical/api-reference.md).

---

## 1.102.x: One Connections page

### v1.102.1 — 2026-12-24 { #v1-102-1 }

Integrations and the services they need are now on one page, from the installation to the updates. A room's temperature comes from every sensor that measures its air, whatever the sensor calls it. Washing machines get their own type and panel, and the sensors' tiles open one too. Much of it started with the reports and pull requests of @luca95b.

- Feat (ui): **one Connections page for integrations and services** (spec 243, #1491, #1494, #1502, #1504). **Administration > Connections** replaces the Integrations, Plugins and Services pages. The former addresses lead to it.
  - Each line says how it is doing. What does not work comes first, with the reason and the button that settles it. The **⋯** button restarts, pauses or stops, and Sowel says which integrations a service cuts off before it stops.
  - **An integration installs with the services it needs**, in one form: the one already there, a new one, or yours elsewhere, whose address is tried before it is saved. You can leave the page during the installation.
  - Each integration has its own broker. **Change** moves it to another one, and the others with it if you want.
  - **Add a device** from the page of its integration, then give it a name and a room. For Zigbee this needs the plugin 2.13.0.
  - Updates of integrations and services show on their line, in the menu and in the top bar.
  - Removing an integration keeps its devices, offline, and offers to remove the services nothing uses any more.
  - A service that stays down for more than two minutes raises an alarm, unless you stopped it.
  - API: new routes to set up an integration, change or try the address of a service, and let devices in. `PUT /api/v1/settings` refuses a value outside the limits its integration declares (400 `invalid_setting`).
- Feat (ui): **calmer buttons across Sowel** (spec 247, #1514). Filled blue is kept for the button that sends a form or repairs a fault. The button that adds is outlined in blue, at the right of the title, and a chosen value is light blue. No button changed what it does.
- Feat (zones): **the kind of measure alone decides what a room averages** (spec 245, #1498, #1505). A temperature sensor was left out of its room without a word when its reading had another name than `temperature`.
  - **What may change for you**: a sensor left out until now counts in its room's average after the update. A probe in a freezer or in a closed box may therefore shift it.
  - To take a sensor out, open its page and choose what it measures under **What the sensor measures**, in the Configuration card. Its history stays.
  - Water, soil and device temperatures have their own kind and are never mixed with the room's air. Sowel corrects the readings it already has at startup.
  - The indoor module of a weather station no longer counts in a room's history page, as it already did not in its live average.
- Feat (equipments): **a washing machine type** (spec 246, #1503, #1510). Its panel shows the state, the phase, the progress, the time left, the door, and the energy and water of the cycle. What only its maker reports, such as the detergent levels, is listed under **Other data**, even when it is off.
  - A tap or a click on the tile of a washing machine or an appliance opens the panel. The tile shows the icon you choose.
  - Appliances you already have keep working and are not converted: the type is chosen when you create an equipment, and the edit form does not change it. **Update the Appliance cycle recipe to 0.2.0 before using it on a washing machine**: older versions refuse the new type.
  - API: creating an `appliance` or a `washing_machine` from a metering plug no longer binds the plug's on/off command, so a mode cannot cut the machine. Existing equipments keep theirs.
- Feat (dashboard): **a sensor's tile opens a panel with all its data** (#1486, #1488), by @luca95b: readings, battery at any level and, folded, voltage, signal and the rest.
- Feat (dashboard): **the Sensors tile of a zone shows its values** (#1487, #1489), by @luca95b: average temperature and humidity, and motion. Its panel has one row per sensor. When a sensor has several sources, each is named (#1493, #1495).
- Fix (ui): **an offline sensor says so** (#1492, #1496, #1499) on its tile, in its panel and on the Equipments page, instead of showing its last readings as if they were live. A sensor with no data bound is not marked as disconnected (#1501).
- Feat (api): **an API token limited to an assistant** (spec 241, #1477), by @computingify. Created with `scope: "assistant"`, it reads equipments and zones and sends intents, and nothing else. There is no screen for it yet.
- Fix (plugins): **a plugin still updates after its repository moved to an official owner** (#1511, #1512). The update used to fail, and so did the download of a missing plugin at startup. A move to another community owner is refused.
- Perf (docker): **the image is 40 % smaller** (#1490), about 150 MB to download instead of 250. This update still downloads it whole; the next ones fetch only what changed.
- Plugins and recipes to update, **after Sowel**:
  - **Zigbee2MQTT 2.13.0, right after Sowel**: it lets devices in from Sowel, and says what each temperature and humidity measures. Until it is updated, do not choose **Stop using** on a Zigbee network: the older version deletes its devices.
  - LoRa2MQTT 2.4.2 says what each temperature and humidity measures.
  - Samsung SmartThings 2.2.0 reports the washer's phase in Sowel's words and says when a cycle is finished. An alarm set on `ready` still works, one reading later than before.
  - Appliance cycle 0.2.0 accepts the washing machine type. State Watch 3.2.0 names every state of a machine.
- Docs: the new [Connections](user/connections.md) page, with [Services](user/services.md) and [Plugins](user/plugins.md) shortened; sensors and washing machines in [Equipments](user/equipments.md), the tiles in [Dashboard](user/dashboard.md), and the kinds of measure and machines that run a cycle in [Plugin development](technical/plugin-development.md).
- Thanks to @computingify (#1477) and @luca95b (#1488, #1489).

---

## 1.101.x: Every recipe on one page

### v1.101.0 — 2026-12-23 { #v1-101-0 }

You could see your recipes one room at a time only. They now have their own page, which shows where each one runs. This version also makes backups, alarms and second-factor sign-in safer, thanks to an audit by @computingify.

- Feat (recipes): **the new page Administration > Recipes** (spec 242, #1478) lists the installed recipes with the rooms where they run, and tells which ones are paused or not used.
  - A recipe's page switches it on or off room by room, updates it and uninstalls it. **Disable everywhere** switches it off in all its rooms and keeps their settings.
  - **Activate in a room** offers only the rooms that have the equipments the recipe needs. The "+" of a room still works as before.
  - **What moves**: recipes leave the Plugins page, which now shows integrations only. A recipe can no longer be disabled as a package: **Disable everywhere** replaces it.
- Feat (recipes): **a recipe knows why it stops** (#1470), so it can leave its equipments in a safe state when you switch it off, and leave them alone when Sowel restarts. Uninstalling a recipe now stops it at once, and it starts again with its settings if you reinstall it. **Update Sowel first, then your recipes**, to get:
  - eco setpoint when you switch off Presence Thermostat 1.3.1 or Presence Heater 1.0.3;
  - valves closed when you switch off Auto Watering 1.2.2;
  - a pool pump that is no longer cut when Sowel restarts, with Pool Pump Schedule 1.9.2.
- Fix (modes): **a mode has the last word** (#1471). It switches its recipes off before sending its own orders. A recipe that takes time to stop can still send its last order after the mode's.
- Feat (api): **`POST /api/v1/equipments/:id/intent`** (spec 239, #1430). Say `turn_on`, `turn_off`, `toggle`, `open`, `close`, `stop`, `set_position`, `set_brightness`, `set_setpoint` or `set_mode`; Sowel sends the right orders and answers `sent`, `noop`, `refused` or `failed`, with the reason. The existing order routes are unchanged. See the [API reference](technical/api-reference.md#intents-spec-239).
  - `GET /api/v1/equipments` lists the intents each equipment accepts, with the range or the modes each one takes.
  - The words mean the same thing on every device: position 100 is open, a brightness is a percentage, and an awning opens when it extends.
  - A gate moved by one impulse gets it only when its state says it moves the requested way. After an impulse from any source (tile, recipe, API), another one through an intent waits 60 s. Opening is refused when the gate asks for a confirmation.
- Feat (zones): **the room history is easier to read, mostly on a phone** (spec 232, #1462). One row per measure, with its value at the cursor, its lowest and its highest above the curve. The time stays on screen while you scroll.
- Fix (energy): **the totals of an equipment that changed zone are complete** (#1472). Its page kept only the part measured in one of its zones, so the year could miss months. The totals correct themselves: there is nothing to do.
- Fix (alarms): **an alarm ends with its cause, and comes back after a page reload** (#1469). It goes away when the plugin, service or equipment it is about is removed. An alarm still active is no longer hidden by a reload, so you may see one you had lost sight of.
- Fix (backup): **the backup includes the tables it left out** (#1466): second-factor secrets, phones registered for notifications, plugin sources, car charging and weather records. Restoring an older archive keeps what it does not contain. **Two things to know**: the archive holds the second-factor secrets in clear, like the other secrets it already had, so keep it in a safe place; and an older version of Sowel refuses an archive made by this one.
- Security (#1465): ten wrong second-factor codes in 15 minutes block that user's second factor for a while. Linking an account such as SmartThings accepts only an answer to the request Sowel made, once and within 10 minutes. The history routes of the API check the names and dates they receive.
- Fix (plugins): **a plugin update that fails goes back to the version before** (#1467). Two installs at the same time no longer collide. A plugin whose own id differs from its package's is refused, and the log says why. None of the plugins in the official list is affected.
- Plugins and recipes to update, besides the recipes above:
  - Zigbee2MQTT 2.12.1: devices come back online when the broker restarts (#1452). LoRa2MQTT 2.4.1: its status is right when Sowel starts before the broker.
  - Legrand Control 2.2.1, Legrand Energy 2.1.1 and Netatmo Weather 2.3.1 mark unreachable modules offline. Panasonic Comfort Cloud 2.3.3 no longer shows the password in the logs.
  - Motion Light 1.1.3 and Motion Light (Dimmable) 1.0.3: the lights stay off once the maximum duration has switched them off.
- Dependencies: es-toolkit 1.54.0 in the UI (#1461). Tests of the Solite client no longer depend on the machine's speed (#1480).
- Docs: the Recipes page in [Recipes](user/recipes.md), [Plugins](user/plugins.md), the room history in [Zones](user/zones.md), what a backup contains in [Deployment](technical/deployment.md), and the stop reasons in [Recipe development](technical/recipe-development.md).
- Thanks to @computingify (#1458).

---

## 1.100.x: Services installed by Sowel

### v1.100.1 — 2026-12-22 { #v1-100-1 }

To use Zigbee, you had to install a broker and Zigbee2MQTT beside Sowel, in a terminal. Sowel now installs them for you in a few clicks, then starts, stops and updates them.

- Feat (services): **Mosquitto and Zigbee2MQTT are installed from Sowel** (spec 238, #1429, #1438 to #1445), in the new page **Administration > Services**. You only have to choose the USB dongle in a list.
  - Sowel shows their state and a log you can read, without the values devices keep sending. It starts, stops and updates them. An update that does not start goes back to the version before, with its data.
  - Zigbee2MQTT's own interface opens through Sowel, with its device photos (#1447, #1451), for administrators only. Nothing is opened on your network.
  - Sowel's backup includes them: the Zigbee network and its paired devices come back with a restore.
  - A plugin that does not connect says which service is at fault, and offers to start it.
- **You already have your own Mosquitto or Zigbee2MQTT?** Nothing changes: they keep working. If you want Sowel to take over, the guide explains how, without pairing any device again.
- **What it needs**: access to Docker, which the official `docker-compose.yml` already gives. Without it, Sowel prepares the files to run by hand.
- Feat (dashboard): **on a computer, a click on a thermostat tile opens its panel** (#1432, #1433), as on a phone: setpoint, operation mode and other settings, without leaving the dashboard. The power button and the − / + buttons still act directly. The pool heat pump's tile opens nothing.
- Fix (ui): **the menu button works on a room's history page** (#1436, #1437), by @luca95b. On a phone, it did nothing there. The menu also closes when the page changes.
- Fix (ui): **the pool pump icon is readable again** (#1434, #1435). Its pressure gauge looked like a « no entry » sign, mostly in dark mode.
- Plugins: seven integrations now say they need a broker, so Sowel can fill in its address and password when you install or link the service from their panel: Zigbee2MQTT 2.12.0, LoRa2MQTT 2.4.0, Shelly MQTT 1.4.0, Tasmota 1.2.0, Somfy RTS Bridge 1.3.0, Sowel Displays 0.4.0 and APsystems 0.4.0 (#1449). Update them from the Plugins page. Settings you entered yourself are kept.
- Docs: the new [Services](user/services.md) page, the thermostat tile in [Dashboard](user/dashboard.md), the menu in [Zones](user/zones.md), [Managed services](technical/deployment.md#managed-services-spec-238) in Deployment, and `requires` in [Plugin development](technical/plugin-development.md).
- Thanks to @luca95b (#1437).

---

## 1.99.x: The full thermostat on the dashboard

### v1.99.0 — 2026-12-21 { #v1-99-0 }

Tapping a thermostat on the dashboard now opens everything its equipment page offers, operation mode included. A device can also say how finely its setpoint is set. Every change in this release, and two community plugins, come from a user, @luca95b.

- Feat (dashboard): **a thermostat's panel is its equipment page card** (#1424, #1428). Setpoint, operation mode (auto, heat, cool...) and, folded under **Other settings**, the rest of what the unit offers, such as a heat pump's fan speed or a stove's profile. A disabled thermostat offers no control, as on its page. The pool heat pump keeps its panel.
- Feat (devices): **an order can declare its step** (spec 236, #1423). An integration can say its setpoint takes 0.1 °C, and the − / + buttons follow it. Without it, they keep stepping by 0.5, so nothing changes for the integrations you already use.
- Fix (integrations): **Save starts a stopped integration once it is ready** (#1425, #1427). On an enabled integration that is not running, with its required fields filled, the button reads **Save and start**. A disabled integration still only saves.
- Registry: two community integrations by @luca95b, available since their merge: **SUPLA MQTT** (SUPLA channels over MQTT, thermostat orders optional, #1422) and **ESPHome** (nodes over the native API, #1426). The 0.1 °C setpoint step of SUPLA MQTT takes effect with this release.
- Docs: the thermostat panel in [Dashboard](user/dashboard.md), **Save and start** in [Getting started](user/getting-started.md), `step` in [Plugin development](technical/plugin-development.md).
- Thanks to @luca95b (#1422, #1423, #1426).

---

## 1.98.x: A hint on the gate page

### v1.98.0 — 2026-12-19 { #v1-98-0 }

A visitor who taps the disc on the shared access page, instead of sliding it up, is now shown the gesture. This release also fixes two sidebar glitches reported by a user, @luca95b.

- Feat (shared access): **a tap on the guest disc teaches the gesture** (spec 181 R5.25, #1408). A fingertip pulls the disc most of the way up twice, the chevrons light up and a line explains the gesture. A tap never opens anything. Until the phone has opened once, the disc also jumps a little when the page shows. With reduced motion, nothing moves: the chevrons light up and the line shows.
- Fix (ui): **the Home entry of the sidebar keeps its label when it opens** (#1415, #1417). Once opened, it showed the root zone's stored name, « Maison » whatever the interface language.
- Fix (ui): **only « New chart » is highlighted on the empty Analyse page** (#1419, #1420). The Analyse header was highlighted too, just above it.
- Security (deps): semver 7.8.6, fixing a ReDoS in version range parsing (#1418). Dependency updates: backend, UI, toolchains and GitHub Actions (#1410 to #1414).
- Docs: the tap demonstration in [Shared access](user/shared-access.md).
- Thanks to @computingify (#1408).

---

## 1.97.x: House and floor history

### v1.97.0 — 2026-12-08 { #v1-97-0 }

The history of the house or of a floor now shows what happened under it. On the house's page, the presence lane lights up as soon as a sensor anywhere detects motion, which is what a whole-house heat pump follows.

- Feat (zones): **a zone's history includes its sub-zones** (spec 235, #1400).
  - Each lane is computed over every equipment below the zone, as its pills are.
  - Under a parent zone, the detail shows one line per sub-zone (ground floor, first floor), and a sub-zone's name opens its own history.
  - The house's presence pill now opens the history.
  - In every zone, power adds the loads only (never the house total or the solar production), and the temperature leaves out a water heater's or a stove's own probe, as the pills already did.
  - The dashed setpoint is the zone's own thermostat's.
- Docs: [Zones](user/zones.md), room history section.

---

## 1.96.x: Motion sensor sensitivity

### v1.96.1 — 2026-12-08 { #v1-96-1 }

- Fix (equipments): **no more alarm after setting a motion sensor's sensitivity** (spec 234, #1398). Sowel expected the sensor to confirm within 30 s, but a battery sensor only takes the setting at its next motion. Each sensor sent an « order not confirmed » notification, then a « recovered » one at its next wake-up. These settings are no longer followed.

### v1.96.0 — 2026-12-08 { #v1-96-0 }

A motion sensor that fires with nobody around can now be made less sensitive from Sowel, without standing in front of it while the setting goes out.

**After the update:** update the Zigbee2MQTT plugin to 2.11.0 (Plugins). Then, on each motion sensor's equipment page, accept the two new bindings and pick a value in the « Motion sensitivity » row of the Configuration card. A battery sensor takes it at its next motion, and the row says « Waiting for the sensor » until then.

- Feat (equipments): **motion sensitivity on the equipment page** (spec 234, #1395). The row offers Low, Medium and High, for admins. It is fed by the new `motion_sensitivity` data and `set_motion_sensitivity` order categories, which a `sensor` equipment binds.
- Feat (plugins): **settings delivered when a battery sensor wakes** (zigbee2mqtt 2.11.0, plugin #31). A battery sensor only listens right after it sent a message, so a setting sent while it sleeps used to be lost. The plugin now keeps the sensitivity and hold time and sends them again at each wake-up, until Zigbee2MQTT confirms them. It gives up after 10 tries or 7 days. Other orders are unchanged. This plugin update installs on any version.
- Docs: motion sensitivity in [Equipments](user/equipments.md) and in [Plugin development](technical/plugin-development.md).

---

## 1.95.x: Presence zones

### v1.95.0 — 2026-12-08 { #v1-95-0 }

A presence thermostat can now count presence in the rooms you choose. A heat pump whose thermostat sits at the root of the house no longer has to heat because someone walked into the garage or a basement sensor fired on its own.

**After the update:** update the Presence Thermostat recipe to 1.3.0 (Plugins), then tick the rooms in its new « Presence zones » field. Left empty, the recipe watches its own zone as before.

- Feat (recipes): **a recipe can ask for a list of zones** (spec 233, #1390). The field shows every zone of the house as checkboxes, in tree order. A zone deleted later drops out of the list on the next save. Presence Thermostat 1.3.0 is the first recipe to use it.
- Fix (recipes): **eco comes back after the timeout again** (presence-thermostat 1.2.1, #1391; presence-heater 1.0.2, #1392). The countdown restarted on every change of the room's data (temperature, power, lights), not only on motion, so a busy zone never went back to eco. These two recipe updates are already in the plugin store and install on any version.
- Docs: the zone list slot in [Recipe development](technical/recipe-development.md).

---

## 1.94.x: Room history

### v1.94.1 — 2026-12-08 { #v1-94-1 }

Follow-ups to the room history, after its first day on a real house.

**After the update:** nothing to do.

- Fix (history): **a value that arrives less than 30 s after the previous one is no longer lost** (#1382, #1386). It is written once the 30 s are up, dated when it arrived, unless a newer value replaces it first. A shutter that reported 97 % and then 0 % a few seconds later stayed open in the history for hours. Points already recorded are not changed.
- Fix (zones): **the room pills are plain readings again** (#1385, #1387). They lose the outline v1.94.0 gave them, so on a phone the strip fits on one line again, and a tap still opens the history. The History button moves to the right end of the room's commands row (a clock icon alone on a phone).
- Fix (zones): **humidity is scaled on its own values** (#1385). The 40 to 60 % comfort band is tinted only where it falls inside that scale, so a dry room's curve is no longer squeezed against the bottom.
- Feat (zones): **lowest and highest values in the room history** (#1388). Two small rings mark each curve's lowest and highest points over the window. Their values sit by the curve's name and in the tiles, and a tap on one moves the cursor there. The setpoint's dashed line is named at its right end. A group with several equipments opens its detail from its name, which now carries a chevron and their number.
- Docs: the « Room history » section of [Zones](user/zones.md), and the history writer in the [architecture](technical/architecture.md) page.

### v1.94.0 — 2026-12-07 { #v1-94-0 }

A room now has its own history page. Tap a pill of the room (temperature, humidity, light level, presence, lights, shutters, power) or the new History button next to its title: every recorded series of the room shows on one time axis, curves on top and bands below, with one cursor that reads them all at the same moment. You can see whether the heating followed the presence, or why the room was cold this morning.

**After the update:**

- **Presence, lights, heaters and door and window contacts are now recorded by default.** Motion, light on/off, the heater relay and pilot-wire mode, and door and window contacts join temperature, humidity, light level and shutter position in the history. Their history starts with this update: until then, the page names them under « No history yet ». A binding you turned off by hand stays off.
- **The history needs InfluxDB.** Without it, the pills stay as they were and the History button does not show.

- Feat (zones): **room history** (spec 231, #1380, spec 232, #1383). The page lives at `/home/<room>/history`. Tiles at the top give each group's value at the cursor; the page opens with the cursor on now, so they first show the same values as the pills. Each group draws one line for the whole room, computed like its pill (mean temperature, presence as soon as one sensor detects motion, the warmest heater mode, the number of lights on, the total power); **Detail** opens one line per equipment. Periods of 24 h and 7 d, with arrows to step back through the seven days of raw data. Pills that open it carry a thin outline. New route `GET /api/v1/history/zone/:zoneId`.
- Docs: the « Room history » section of [Zones](user/zones.md) and the API reference.

---

## 1.93.x: Solite, an outbuilding seen from Sowel

### v1.93.0 — 2026-12-06 { #v1-93-0 }

Sowel can now attach a Solite, the small Zigbee box that runs an outbuilding on its own (a garage, a workshop, a studio). Its rooms, equipments and devices show in Sowel, you can operate them from there, and its recipes and modes are listed with their state. Solite stays the owner: what it runs is made and changed on Solite, and keeps running when the link drops.

**After the update:**

- **Nothing changes until you attach a Solite.** On Solite: Settings > Link with Sowel > Attach to Sowel; in Sowel: Administration > Solite > Attach a Solite, with the pairing code. See [Solite](user/annexes.md).
- **Two migrations add the `annexes` tables** and the link of mirrored rooms, equipments and devices to their Solite.
- **Solite updates show in Sowel only when Solite knows of them.** Until Solite checks for updates on its own (mchacher/solite#194), turn on its automatic check, or check by hand on Solite.

- Feat (core): **Solite annexes** (spec 230, #1357, #1375). An admin attaches a Solite by address or as found on the network, with its pairing code. Its rooms go under a zone you choose; its equipments and devices are mirrored read-only (a change through the API answers 409); orders go to the Solite and its answer shows. Its recipes and modes are listed with their state, and the link's state shows on its card.
- Feat (ui): **« Solite » everywhere, and the countdown of a Solite recipe** (#1371, #1372, #1373, #1376). The menu entry is Administration > Solite (`/solite`, old `/annexes` links redirect), its wording mirrors Solite's « Link with Sowel », and a running Solite recipe with a timer shows its countdown.
- Feat (ui): **Solite's updates in Sowel** (#1377, #1378). A newer Solite version, and Solite recipes with a newer version, show on its card, as a dot on its menu entry and in the top bar's updates list, each linking to the page on Solite where it is applied. `Annex.updates` in the API.
- Feat (ui): **a share icon on the shared-access guest page** (#1364). One tap opens the sheet on « Share this access ».
- Fix (ws): **the app resyncs when it comes back from the background** (#1353). A phone app suspended with a dead socket refetches every store after 30 s hidden, and a ping replaces a socket silent for 5 s. A car no longer shows unplugged for hours.
- Maintenance: dependency updates (#1356, #1358, #1359, #1361 to #1363, #1365 to #1370), including @fastify/static 11 and the minimatch and glob advisories. Registry: renault 0.3.0 (#1354).
- Thanks to @computingify (#1364).

---

## 1.92.x: Administration and My account

### v1.92.0 — 2026-11-29 { #v1-92-0 }

Settings is split in two. What describes the home (its name and location, the electricity contract, the solar installation, the users, the version) now lives in Administration, in four groups. What concerns you (profile, notifications, security) is under My account. This release also closes several gaps around sessions and removes the middle dots and em dashes from the interface.

**After the update:**

- **Where your settings went** (administrators): Settings > General is now Administration > Property (name, location, sunrise and sunset offsets) and Administration > Users (the shared access switch); Settings > Energy is Administration > Contract; Settings > Solar is Administration > Solar installation; Settings > Administration is Administration > Users; the version and its update are on Administration > Version. Old links and bookmarks still open the right page.
- **Restoring a backup now signs everyone out**, the administrator included: sessions are no longer saved in a backup. This reverses the v1.0.2 choice that kept users signed in after a restore. An access token already issued stays valid for up to 15 minutes.
- **A changed role, password or disabled account now applies to pages already open**: their live connection closes and reconnects with the current rights.

- Feat (ui): **Administration pages and My account** (spec 220, #1345, #1346). The Administration block is grouped under Property, Energy, Connections and System, with five new pages: Property (`/house`), Contract (`/contract`), Solar installation (`/solar`), Users (`/users`) and Version (`/version`). Settings becomes « My account » with Profile, Notifications and Security tabs for every role. The update dot moves to Administration. Old `/settings?tab=` links redirect. See [Energy](user/energy.md).
- Fix (backup): **sessions are left out of backups** (#1309, #1350). The export no longer contains them, and a restore leaves them empty, so a session revoked after the backup cannot come back. An older archive still restores; its sessions are ignored. An API token deleted after a backup still comes back with it.
- Fix (ws): **a user's open connections close when their sessions are revoked** (#1307, #1348): password change, disable, role change or administrator MFA reset. The page reconnects with the current role, or signs out when the account can no longer connect.
- Fix (auth): **the last enabled administrator, or your own account, cannot be disabled** (#1308, #1349), including through a role change in the same request. A disabled administrator can now be demoted or deleted. Errors of the user list actions are shown.
- Fix (ui): **« Up to date » after a version check that finds nothing** (#1344, #1347), and the server's reason when a check is refused. `POST /api/v1/system/version/check` now answers 503 with the reason when GitHub cannot be reached, instead of 200 with the cached answer.
- Fix (ui): **no middle dot or em dash in the interface** (#1343, #1351). Separators became commas, or « – » between decimal values; an empty value shows « – ». A lint rule and a locale test keep them out.
- Fix (ui): **the update overlay stays until the new version answers** (#1337, #1339) and ends on a new boot, for restarts and every role (#1338, #1342).
- Fix (ui): **the splash shows on every launch of the installed app** (#1340, #1341), not only after 8 hours away.

---

## 1.91.x: Mode groups, and heaters in zone orders

### v1.91.0 — 2026-11-28 { #v1-91-0 }

Modes can now exclude each other: put Home, Away and Holidays in one group and switching one on switches the others off. One zone order puts every heater of a room in the same mode. A relay heater Sowel has no reading of now shows as unknown instead of comfort.

**After the update:**

- **Modes**: nothing changes until you put modes in a group. Open a mode, click **Edit** and choose its **Group**. A calendar slot should then switch on only one mode per group. See [Modes](user/modes.md#mode-groups).
- **A migration adds `modes.group_name` and `modes.activated_at`.** Active modes stay active.

- Feat (modes): **mode groups, modes that exclude each other** (spec 219, #1335). A mode may belong to a group; activating it first switches off the other active modes of its group, whether it is switched by hand, by the calendar, by a button or through the API. A group may have no active mode. On the Modes page each group is a card with radio buttons, and the menu lists modes under their group. `group` in `POST` and `PUT /api/v1/modes`.
- Feat (zones): **heaters in zone orders** (spec 218, #1330). One zone order, `allHeatersMode`, puts every heater of a room (child zones included) in a mode. A pilot-wire module takes the mode when it accepts it. A relay goes OFF for comfort and ON for eco and is left alone for any other mode. The Home command bar and the zone Heating widget get an « All heaters » menu with the common mode checked, and button actions get « Heater mode ».
- Fix (equipments): **a relay heater with no reading is unknown, not comfort** (#1331, #1334). It shows « Unknown », no longer counts as heating and is left out of the zone's common mode. A tap on its tile puts it in comfort.
- Fix (ui): **integration defaults shown in the form can be saved, and Start saves them first** (#1328, #1329). A fresh Zigbee2MQTT whose defaults were enough no longer stays « not configured » with Save greyed out.
- Maintenance (registry): auto-off 0.1.0 (#1332) and heater-schedule 1.0.0 (#1333) added. Dependency updates (#1322 to #1326).

---

## 1.90.x: Pilot-wire heaters, and integrations that say why

### v1.90.0 — 2026-11-25 { #v1-90-0 }

Electric heaters on a pilot-wire module now get their real modes. An integration that cannot connect says why in its panel, and the MQTT plugins suggest the right broker address from Docker. Every thermometer keeps today's minimum and maximum.

**After the update:**

- **Pilot-wire heaters** (NodOn SIN-4-FP-21 and similar, through Zigbee2MQTT 2.10.0): a heater created before this version shows its mode without buttons. Open its missing-bindings panel, add what the module offers, then remove the old `state` binding, or a recipe could still command it. See [Equipments](user/equipments.md).
- **MQTT plugins**: update them (zigbee2mqtt 2.9.0 or later, lora2mqtt 2.3.0, tasmota 1.1.0, somfy-rts 1.2.0, shelly-mqtt 1.3.0, displays 0.3.0, apsystems 0.3.0) to see the reason a connection fails. A broker on the same machine is reached at `mqtt://host.docker.internal:1883`, which needs the `extra_hosts` lines of the official compose file. See [Preparing the host](user/host-setup.md#point-sowel-at-the-broker).

- Feat (equipments): **pilot-wire modes on the electric heater** (spec 217, #1319). The `heater` equipment covers both wirings: the relay it knew (ON = eco) and pilot-wire modules with up to six modes (Comfort, Comfort -1 °C, Comfort -2 °C, Eco, Frost protection, Off). The page and the sheet show one button per accepted mode, the Home row a selector. A pilot-wire module binds its mode and metering, not its on/off `state`. Zone heating counts heaters as warm in comfort; the thermostats' on/off button no longer reads heaters.
- Feat (plugins): **an integration says why it is not connected** (spec 216, #1317). Plugins may return one short sentence from `getStatusDetail()`; the integration panel shows it under the status while the plugin is not connected, and reads it again 3 s after a start. `statusDetail` in `GET /api/v1/integrations`. The seven MQTT plugins use it for unresolved names, refused connections, brokers that do not answer and rejected credentials, and prefill the broker URL with `mqtt://host.docker.internal:1883`.
- Feat (recipes): **today's extremes on every thermometer, and history for recipes** (spec 211, #1315). Any equipment with a temperature binding keeps today's minimum and maximum, not only weather stations. Recipes get a bounded, read-only `ctx.helpers.history.query()` (hourly or daily, up to 7 days, complete periods only).
- Docs: the host setup page explains which broker URL to use from the container (#1317); the manual links back to the showcase site and its articles (spec 209, #1313); a stable anchor for the spec 214 section (#1281); a roadmap folder with the AI recipes and MCP server ideas, and the spec 215 draft (#1314, #1316); the message architecture of the launch plan (spec 209, #1261).
- Maintenance (registry): the seven MQTT plugins for spec 216 (#1318), zigbee2mqtt 2.10.0 for pilot-wire modes (#1320).
- Thanks to @computingify (#1315).

---

## 1.89.x: Security hardening

### v1.89.0 — 2026-11-22 { #v1-89-0 }

A security release. Update every instance, first of all one reachable from the internet. The API check now applies however a request spells its path, sessions end when an account changes, an instance behind a tunnel sees its real clients, and an order can no longer carry device settings.

**After the update:**

- **Behind a reverse proxy or a tunnel** (Cloudflare Tunnel, Caddy, nginx), set `SOWEL_TRUSTED_PROXIES` to the address the proxy connects from, usually the Docker gateway `172.18.0.1` when `cloudflared` runs on the host. Without it, login limits stay shared by every remote client. See [Deployment](technical/deployment.md#behind-a-reverse-proxy-or-a-tunnel).
- **Changing a password now logs out every other browser** signed in to that account. API tokens are not affected: review them in Settings → Account.
- **A migration adds `users.token_version`.** Nobody is logged out by the upgrade.

- Fix (auth): **the authentication check applies to every spelling of an API path** (#1301). A path written with percent-encoded characters could reach some protected endpoints without a login. The check now decides on the route the server actually matched. An instance behind Cloudflare can also turn on URL normalization to origin.
- Fix (api): **login and MFA limits see the real client behind a tunnel** (#1302, #1304). Every request through a tunnel came from the same local address, so ten failed logins a minute from anyone locked out everyone, and the audit log recorded the proxy. The new `SOWEL_TRUSTED_PROXIES` (IPs or CIDRs, empty by default) lists the proxies whose `X-Forwarded-For` is believed; nobody else can choose their address. An invalid entry stops startup with a message that names the setting.
- Fix (auth): **sessions end when the account changes** (#1305, #1306). A password change ends every session of the account at once and hands the browser that made it a fresh one. A disable, a role change or an admin MFA reset ends that user's sessions. Every request re-reads the account, so a disabled account is refused and a demotion applies on the next request. `PUT /api/v1/me/password` now returns the new token pair.
- Fix (equipments): **an order value can no longer write device attributes** (#1310, #1311). Unless an order is typed `json`, its value is a string, number, boolean or empty, or, on an on/off order, the timed composite `{ <order key>, on_time?, off_wait_time? }` used by timed watering. Anything else answers `400` and nothing reaches the device. A timed action's revert is checked when it is armed. A mode, button or calendar action configured with an object value of another shape is now refused; none is known.
- Fix (ui): the phone tab bar is tighter, the icon closer to its label (#1290, #1293), and the selected tab keeps its label inside its bubble (#1294, #1295).
- Docs: the manual is a plain manual again, themed like the showcase site, user guide first (spec 209, #1287, #1288, #1289, #1292, #1296, #1297, #1298); the README links the showcase site (#1299); Netatmo API review notes (#1300, #1303).

---

## 1.88.x: A new logo, and recipes that publish data

### v1.88.1 — 2026-11-21 { #v1-88-1 }

A fresh install now sets up its long-term energy history. The README and the docs screenshots were redone.

**After the update:** an instance installed with the one-command installer before this version may lack the hourly and daily buckets. Restart it once and they are created.

- Fix (core): **Sowel waits for InfluxDB before creating its buckets and downsampling tasks** (#1284, #1285). On a first `docker compose up`, Sowel started a few seconds before InfluxDB answered, found no organisation and skipped the whole setup without trying again. A new install had no hourly, daily, energy or rain bucket and no downsampling task until its first restart. The setup now waits for InfluxDB, up to 120 seconds, then runs; if InfluxDB never answers, it logs one warning and startup is not blocked.
- Docs: the README is a storefront with a live-data hero (#1276, #1282), the energy, arbiter and devices screenshots are retaken (#1278) and the French navigation labels are all in French (#1279).
- Maintenance (registry): appliance-cycle 0.1.0 added (#1283).

### v1.88.0 — 2026-11-21 { #v1-88-0 }

Sowel has a new logo: one drawing used everywhere (app, splash, icons, docs), and the name written « sowel » in lowercase. A recipe can now publish a value on an equipment, as if a device had reported it. On a phone, the tab bar floats as a pill over the page.

**After the update:** an installed app keeps its old home-screen icon until you add it to the home screen again.

- Feat (ui): **one logo drawing in two weights** (spec 210, #1260). The mark existed as three slightly different drawings and the name as `SOWEL`, `Sowel` or nothing. It is now one drawing, with a tighter face, in a master weight from 32 px and a thicker one below. The wordmark is `sowel` in Nunito 700, the desktop sidebar included. Splash, favicons, app icons and the docs landing follow.
- Feat (recipes): **a recipe publishes data on an equipment** (spec 214, #1273). A recipe declares `publishes` on an `equipment` slot and calls `ctx.helpers.equipmentData.publish(equipmentId, alias, value)`. The value shows as a `virtual:recipe:` binding of the equipment: card, panel, history, binding pickers and other recipes read it like a device binding. An alias already bound to a device, derived by the core or published by another instance is refused with a `400`. Appliance cards now take on and off from the power first: a washer on a metering plug no longer shows Off mid-cycle. See [Recipe development](technical/recipe-development.md).
- Feat (ui): **the phone tab bar floats as a pill** (#1264, #1277). Below 1024 px the bottom bar becomes a rounded, translucent pill above the content, clear of the iPhone home indicator. The selected tab sits on a grey pill. The page keeps enough space at the bottom for its last line, and the install banner and restart toast sit above the pill.
- Feat (energy): **the arbiter counts down a claim's engage hold** (#1262, #1263). A covered claim waiting out its hold shows the time left (`m:ss`) and a bar of the hold already spent in the arbitration roster, and is granted when the hold ends rather than at the next tick. A meter outage restarts the hold. `loads[].engageAtIso` and `engageHoldS` in `GET /api/v1/energy/arbiter`.
- Fix (ui): **the integration Connect button names the plugin and the missing field** (spec 212, #1266). It read « Connect with Samsung » for every plugin; it now reads « Connect to <plugin> ». Start keeps its name, the empty required fields are listed under the buttons and marked on the form, and Connect saves unsaved edits first.
- Feat (ui): a washing machine among the recipe icons, for the upcoming appliance-cycle recipe (#1274).
- Fix (docs): the install command on the docs home page points at the script that exists (#1258).
- Maintenance (deps): the weekly library and toolchain updates (#1267, #1268, #1269, #1270).
- Thanks to @computingify (#1265, #1266).

---

## 1.87.x: Families that colour the house

### v1.87.0 — 2026-11-14 { #v1-87-0 }

The Maison view gets its colours: every equipment belongs to a family (lights, openings, climate, water, energy, sensors), and its section and tile take that family's colour. Nineteen sections become eleven. Healthy motion sensors and an idle charger no longer show as degraded.

**After the update:** on zigbee2mqtt, a battery sensor that dies is now caught only through Z2M's `availability` feature. Check that it is enabled (the plugin logs `Z2M availability feature enabled` at startup).

- Feat (ui): **equipment families colour the Maison view** (spec 208, #1253). An equipment belongs to the family of what it acts on or measures: Lights (amber), Openings (indigo), Climate (brick), Water (teal), Energy (green), Sensors (violet). Media players, appliances, plugs, buttons and displays keep neutral sections. A section titles itself in its family's colour, and every equipment tile (Maison, Equipments page, equipment page header) takes the family's pale tint at rest and its full colour while running. A detected motion, an open contact or gate, or a media player or appliance that is on no longer colours its tile: that state stays on the pills and controls. A plug or relay can join a family from its page (Configuration, Family), so a radiator plug sits in Climate. On a phone, the bottom bar shows the selected tab on a pill. Type labels: « Gate », « Plug or relay », « Button or remote ». `family` in `PUT /api/v1/equipments/:id`, plugs and relays only.
- Fix (equipments): **a quiet motion sensor or an idle charger no longer shows as degraded** (#1242, #1254). A device's battery and its internal temperature are no longer judged on freshness: a Tuya motion sensor sends its battery only along with a motion, and a charger at rest sends its temperature only when it changes. A low battery is still flagged by its value, a dead device by its status. A stale room temperature or humidity still marks its equipment degraded.
- Fix (ui): the French interface calls the heating mode « Cocoon », not « Cocon » (#1241, #1256).
- Maintenance (deps): the weekly library, toolchain and GitHub Actions updates (#1243, #1244, #1245, #1246, #1249, #1250, #1251), `web-push` 4 (#1252) and `i18next` 27 with `react-i18next` 18 (#1255).

---

## 1.86.x: Euros and kWh, and a lighter app

### v1.86.1 — 2026-11-11 { #v1-86-1 }

On a computer, the two columns of the Costs page's bill card now read the same way and line up.

- Fix (ui): **the bill card's columns mirror each other** (#1238, #1239). The euro column gets the same shape as the kWh one: a bar split into peak and off-peak euros, the two amounts, then the average price paid, which moves there from the kWh box. Label, figure, bar, amounts, sentence and comparison start at the same height on both sides, and the rule between the columns is straight again. The phone layout is unchanged.

### v1.86.0 — 2026-11-11 { #v1-86-0 }

The Costs page now shows what you consumed in kWh next to what you paid in euros, so a change in price no longer hides a change in consumption. The app itself is three times lighter to open: the first screen loads about 1.2 MB instead of 3.6 MB, and the other pages load when you first visit them.

**After the update:** a tab left open from before the update reloads once by itself the first time you open a page in it. Nothing to do.

- Feat (energy): **consumption in kWh on the Costs page** (spec 207, #1232, #1235). The bill card shows euros on the left, unchanged, and kWh on the right: the total consumed, a bar of grid peak, grid off-peak and solar used on site, the kWh bought from the grid, a kWh comparison for each view, and the average price paid per kWh. No line mixes the two units. `energy` in `GET /api/v1/energy/bilan`, with a grid kWh counterpart for each comparison.
- Feat (ui): **a lighter first load** (#1187, #1236). The first load goes from 3.6 MB (944 KB compressed) to 1.2 MB (324 KB compressed). Pages other than the Dashboard and Home load on first visit; the camera player loads when a live view starts. An installed app still opens every page offline. A page that fails to load no longer takes the navigation down, and losing the network while a page loads waits for it to come back instead of reloading. A plugin icon is now one of the icons the official plugins use; any other name shows a chip (`Cpu`).
- Fix (ui): unit symbols keep their case in uppercase table headers (« €/kWh », not « €/KWH ») (#1231, #1233).
- Fix (ui): the seasonal off-peak editor stacks winter above summer, so each slot stays on one line, and both season headers have the same height (#1230, #1234).

---

## 1.85.x: Prices that follow the calendar

### v1.85.0 — 2026-11-11 { #v1-85-0 }

Electricity prices get a history: every euro is now priced with the prices in force on its date, and for EDF Tarif Bleu Sowel takes those prices from a file kept in this repository, past ones included. Off-peak hours can differ between summer and winter, the Costs page shows the subscription apart from consumption, and the solar settings get their own tab.

**After the update, in Settings > Energy:** choose your contract (supplier, off-peak or single rate, subscribed power). For EDF Tarif Bleu, Sowel then lists every past price of that contract: check them and click « Add these N prices » to price your history with them. Until then, your current prices keep applying to every date, as before.

**Figures that change:** the costs by usage are now priced point by point at each point's price, solar included, so their totals move slightly even with a single price. Once past prices are added, past months are repriced with them.

**Going back to v1.84.0:** reinstall it and restore the backup taken before the update (`data/backups/`). A backup taken after the update holds the new `tariff_versions` table and is refused by v1.84.0.

- Feat (energy): **dated electricity prices** (spec 202, #1218). Settings > Energy > Prices lists the price periods (start, end, peak and off-peak €/kWh, fixed fee, power); « Add a price change » adds one from a date, the first one covers everything before. History, Costs, by usage, the arbiter's gain and EV charging sessions are priced at read time with the period of each point's date; a month crossed by a change is priced from its days. The contract (supplier, type, power) is stored apart. `GET/POST/PUT/DELETE /api/v1/settings/energy/tariff/versions`, `GET/PUT /api/v1/settings/energy/contract`; migration 044, seeded from your current prices.
- Feat (energy): **an electricity price file** (spec 203, #1221, #1223). `tariffs/electricity-prices.json` holds every EDF Tarif Bleu price published by the CRE (every power, off-peak and single rate, since 2012), rebuilt each night by a workflow that opens a pull request for the maintainer when the CRE publishes. Sowel reads it once a day: a new period published since the last read is added by itself, with a notification; past prices, late ones and a jump of 30 % or more wait for confirmation (« Add these N prices » or « Ignore »). Option « Update prices automatically » on the contract, « Check now ».
- Feat (energy): **seasonal off-peak hours** (spec 204, #1225). « My off-peak hours change between summer and winter » shows a winter schedule (November 1 to March 31) and a summer one (April 1 to October 31), for the Enedis reform of off-peak slots. Peak and off-peak energy is split with the schedule of the day's season from the save on; past energy keeps its split (#1219). Recipes get the off-peak slots of today's season.
- Feat (energy): **the subscription on the Costs page** (spec 205, #1227). Month and year show « Subscription 9 kVA », the fixed fee prorated by day up to today, and the total with it; the headline and comparisons stay on consumption. A period crossed by a price change shows « New prices » in its chart and lists the prices of each part.
- Feat (ui): **a Solar settings tab** (spec 206, #1226). Settings > Solar holds the solar installation and the surplus arbiter; Settings > Energy keeps the tariff. On a phone the tab bar scrolls sideways.
- Docs: the unlisted decks (#1217, #1220, #1222) and the method's step from goal to features (#1224).

---

## 1.84.x: What electricity costs

### v1.84.0 — 2026-11-10 { #v1-84-0 }

Energy gains a Costs page that answers in euros: what the grid cost, what solar avoided and what the surplus arbiter earned. Push can be turned on from Settings by every user, with a list of their devices, and a recipe's mode shows on the cards of the equipments it drives.

**Update presence-thermostat to 1.2.0 and smart-socket-heating to 0.5.1** with this version: without them, the Cocoon and Night modes are offered even when their temperature is not set (#1210).

- Feat (energy): **the Costs page** (spec 200, #1206). Energy > Costs, for a day, a month or a year: the grid bill (the Consumption page's € total), what solar avoided, the cost in paid HP, paid HC and avoided, the cost by usage, and a comparison (the 7 previous days, the month's pace and the same month a year earlier, the elapsed months of the year). A new meter books what the arbiter earns from the day it is installed; `GET /api/v1/energy/bilan`, migration 043.
- Feat (ui): **push from Settings** (#1199, #1201). Settings > Account > Notifications turns push on or off for the device in hand, for every user; the publishers page links to it.
- Feat (api): **push devices** (spec 199, #1200, #1202). Under it, « Your devices »: a name per device (from the browser by default, editable), « This device », the result of the last delivery, removal. A device the push service refuses 5 times in a row is removed; an outage on the Sowel side never counts. Migration 042.
- Feat (ui): **a recipe's mode on equipment cards** (spec 201, #1209). A recipe declares the equipment its mode applies to; their Dashboard cards show the mode as a pill under the title (Cocoon on the stove), which changes it on a computer and in the phone sheet.
- Fix (auth): a `standard` user can change a recipe's mode; it was refused silently (#1211, #1213).
- Fix (recipes): a recipe declares which cycle options need a setting (`requiresParam`); the core no longer names a recipe's parameters (#1210, #1214).
- Fix (ui): a charging session that ran past midnight shows its end day (#1203, #1205).
- Fix (ui): the top bar separates its path with « › » (« Énergie › Bilan »), and the attribution sheet its summary with « – » (#1207, #1208).
- Registry: zigbee2mqtt 2.8.2 (#1204), presence-thermostat 1.1.0 then 1.2.0, smart-socket-heating 0.5.0 then 0.5.1 (#1212, #1215).

---

## 1.83.x: Recipes at a glance

### v1.83.2 — 2026-11-09 { #v1-83-2 }

The bottom bar of the home-screen app on iOS sits closer to the foot of the screen.

- Fix (ui): the band under the bottom bar's labels is half the home indicator's safe area, 17 pt instead of 34 on an iPhone; the buttons stay above the home swipe (#1197).

### v1.83.1 — 2026-11-09 { #v1-83-1 }

The bottom bar of the home-screen app on iOS sits at the foot of the screen again.

- Fix (ui): the bottom bar is 49 px tall, like a native iOS tab bar, and each button fills its column, so a tap anywhere in it counts (#1195).
- If the top of the installed app is still blurred on iOS, remove the icon from the home screen and add it again: iOS sets the status bar style when the icon is added (#1164). You will have to sign in again.

### v1.83.0 — 2026-11-09 { #v1-83-0 }

A zone's recipes take two lines each and say what they watch: several instances of one recipe sit under its name and icon, a red dot marks an alarm, a tap opens the journal by part of the day, and the settings open in their own window.

- Feat (ui): **recipe rows in two lines** (spec 198, #1188, #1190). The name on the first line, what the instance acts on and its summary on the second, the switch alone on the right; the whole row opens it. Instances of one recipe in a zone are grouped under its name. Each recipe shows the icon of its package (`icon` in the manifest), with a red dot while an instance is in alarm.
- Feat (ui): **the journal by part of the day** (spec 198, #1188, #1191). A tap on a row opens its journal, grouped like Activity (« Ce matin », « Hier soir »…), times in HH:MM, errors in red; every user can read it. On a phone the sheet names the instance.
- Feat (ui): **settings in their own window** (spec 198, #1188, #1192). « Réglages » in the journal opens a 720 px window listing the recipe's groups in a side rail when there are more than two, with Duplicate and Delete in its footer; on a phone, a full-screen page with a back button.
- Fix (ui): the layout fits the visible screen, so the bottom bar of the home-screen app on iOS keeps its labels (#1189).

---

## 1.82.x: Names you can read, alarms you can place

### v1.82.0 — 2026-11-08 { #v1-82-0 }

Rows keep their names on a phone: readings give way, controls never do, a shutter or a gate shows its state in its icon, and a name that still does not fit scrolls. Recipe rows say which equipment each instance acts on, alarms say which room they come from, and explanations across the app are cut to one line.

- Feat (ui): **equipment rows keep their names** (#1163, #1171).
  - Read-only values give way first (fewer forecast days, secondary readings dropped); controls are never hidden; a long name wraps onto two lines instead of being cut.
  - Shutters, awnings, pool covers, doors and gates draw their state in the row icon; on a phone their state pill leaves every row of the type.
  - A name that still does not fit loops on a touch screen and ends in « … » with a mouse, scrolling on hover or focus; nothing moves with « reduce motion ». Recipe names use the same behaviour.
  - The whole row opens the equipment; a tap on a control never navigates.
- Feat (ui): **recipe rows say what they act on** (#1165, #1168). Under the recipe name, the equipment of its first equipment slot (« A, B +2 »). The countdown, override and mode pills move to the second line, so the name keeps the first (#1161, #1166). State Watch 3.1.0 adds what it watches (« Sur batterie · après 1 min »), once that plugin is updated.
- Feat (ui): **alarms name their room** (#1184, #1185). The alarms sheet and the Activity panel show the zone next to the source, linked to it; two equipments of the same name in two rooms are two alarms again.
- Feat (ui): **short explanations** (#1162, #1167). 157 hints, captions and context lines reviewed: 23 deleted, 53 shortened or moved to a tooltip. The arbitration card keeps one line before its table. The rule is written in `design-system/README.md` and guarded by a test.
- Fix (zones): a multi-channel light counts once, « all lights off » switches every channel, and on a phone a tap on a marked pill names the offline equipments (#1140, #1182).
- Fix (ui): the dashboard shows a loading state or the error, never « no widget », until it has loaded (#1150, #1180).
- Fix (ui): order-confirmation alarms, Activity times and the built-in week profiles read in the viewer's language (#1151, #1183); the remaining English error fallbacks and client-side 401/403 are translated (#1141, #1176); the recipe override badge and edit tooltip too (#1169, #1174).
- Fix (ui): the flow diagram's green icons reach 3:1 on the card (#1146, #1178); screen-reader text no longer stretches the page (#1149, #1177); the consumption legend stacks under the donut (#1170, #1172); iOS 26 no longer blurs the installed app's status bar (#1164).
- Fix (energy): the PV health card counts its days by calendar day across a DST change (#1143, #1175).
- Test (ui): the pool cover tile's state and controls are pinned (#1152, #1181).
- Registry: zigbee2mqtt 2.8.0 and 2.8.1 (#1173, #1179).

---

## 1.81.x: Energy pages that answer at a glance

### v1.81.0 — 2026-11-08 { #v1-81-0 }

The Energy pages say what is happening in plain words (spec 197): Live opens on « Import réseau » or « Export réseau » with one large figure, the flow shows every route as a ribbon with a bar under each node for its share, a grid deficit is no longer drawn as a fault, and Consumption and Production open on their total. A load handed back to the arbiter while it still runs now reads « hors arbitrage » everywhere.

- Feat (ui): **Live reads the grid** (spec 197, #1158).
  - The flow card opens on « Import réseau » / « Export réseau » / « Autonome », a 40 px figure and one sentence (« Le soleil couvre 34 % des 1,3 kW consommés »); the grid node says « import » or « export ».
  - From 1024 px the flow and the consumption breakdown sit side by side, so the surplus arbitration is visible without scrolling.
  - The breakdown folds stopped meters into one « À l'arrêt » line; « Autre » is shown in full as « non mesuré ».
  - The UPS panel uses the same headline: its runtime first, then load and battery.
- Feat (ui): **ribbon flow and share bars** (spec 197, #1159). Every active route is a ribbon of one width with a colour wave whose speed follows the power; a bar under each node gives its split (grid | solar for the house, house | export for the panels, load and battery level for the UPS). The wave stops with « reduce motion ». Same drawing on Live and on the UPS page.
- Feat (ui): **a deficit is a state, not an alarm** (spec 197, #1157).
  - The arbitration card draws a grid deficit in the grid's slate blue, says it once (« Déficit 4,8 kW », « Import réseau »), and keeps red for a withdrawn surplus.
  - Plainer words: « Puissance », « Import toléré », « Surplus requis », « Il manque », « Démarrera dès 600 W de surplus ».
  - The history is drawn to scale, ends on the live value, shows a readout on hover, merges equal quarters into runs, and reaches the current quarter.
  - A claim waiting through the night is shown « Au repos » instead of ten hours of « En attente ».
  - Lanes can be browsed with the keyboard.
- Feat (ui): **Consumption and Production lead with the figure** (spec 197, #1156). Each page opens on its total and one sentence (peak / off-peak / self-consumed; produced « sur X attendus aujourd'hui »), the charts keep their axes, the PV forecast draws « Attendu » dashed and « Réalisé » in solar green, and one segmented control serves Energy and Analyse.
- Fix (energy): **a load handed back while running reads « hors arbitrage »** (#1154, #1155). After a manual override or a timed pause, or after a restart, a load still running was listed « Au repos » while the history showed it running, and its run never closed. Its learned power now follows its real runs.
- Feat (ui): sunrise and sunset are back in the mobile top bar (#1133, #1144).
- Fix (zones): offline equipments are counted once each and named on the zone pill (#1134, #1139).
- Fix (ui): energy words and figures in readable text colours; the flow diagram fits a 360 px phone (#1126, #1142).
- Fix (ui): store load errors in French and by cause (#1124, #1138); spec 196 leftovers: percentages formatted, setpoint tiles, EV charge-limit taps (#1129, #1145).
- Fix (ui): iOS 26 no longer blurs the mobile top bar (#1136, #1153).
- Fix (backup): deterministic backup order on equal timestamps (#1125, #1137).
- Docs: screenshots retaken on the spec 196 interface (#1127, #1148). Tooling: the UI is formatted and gated by Prettier (#1128, #1147).
- Registry: six recipes bumped to their `dispatchOrder` releases (#1135).

---

## 1.80.x: A calmer, more consistent interface

### v1.80.0 — 2026-11-07 { #v1-80-0 }

The interface is refreshed without changing its identity (spec 196): it works on phones and tablets, reads as French in French, writes every number the same way, looks calmer, and the same gesture does the same thing everywhere. A submeter can now count a solar panel wired behind it as production.

- Feat (ui): **repair on phones and tablets** (spec 196, phase 1, #1118).
  - Pages that broke on a phone fit again (logs, page headers, the weather station, chart ticks), and tablets get the mobile chrome so the zone tree and the energy sub-pages are reachable.
  - Touch targets are 44 px on touch screens.
  - French UI: « Accueil », « En direct », « Marche / Arrêt », plurals, French typography.
  - Every number goes through one formatter: decimal comma in French, a narrow space before units, one precision per quantity.
  - Clearer errors (« Serveur occupé », network), and the equipment page no longer flips to « introuvable » on a failed refresh.
- Feat (ui): **a calmer look** (spec 196, phase 2, #1119).
  - Inter with one type scale and sentence case; numbers in Inter with tabular figures, mono kept for logs and ids.
  - Colour roles: amber means on, orange attention, red fault, green ok.
  - Greys tinted with the brand blue, and a dark theme in ocean night where cards stand out from the page again.
  - The top bar shows the clock only when you are in another time zone, and the connection only when it is degraded.
  - The Maison panels (equipments, automations, activity) share one layout; the activity becomes one continuous log grouped by part of the day.
- Feat (ui): **the same gesture everywhere** (spec 196, phase 3, #1121).
  - One setpoint control everywhere: every tap shows at once, one order leaves after the last tap, the requested value holds until the device reports, a failure reverts.
  - Mobile tiles show what a tap does (act, open, or ask first).
  - The equipment page puts use first and configuration last; back returns where you came from.
  - With « Confirmation before action » on, every path that moves the gate asks first. Stop never asks.
- Feat (energy): **energy colours told apart in the dark theme** (spec 196, #1120). The look is unchanged, but series that blended together in dark now separate, legends follow the theme, and sub-meter series use a themed palette. The `/energy/by-usage` API gains an additive `colorIndex`; `color` keeps its values.
- Feat (energy): **a submeter that sees local production** (spec 195, #1116, #1117). Tick « Local production flows through this meter » on a power-only submeter with a panel wired behind it: its negative power is counted as production and added to solar in self-consumption, history and Live, instead of inflating that circuit's consumption.
- Fix (recipes, equipments): **activity log without duplicates** (#1122, #1130). Enabling or disabling an automation shows one line, not two. A VMC speed change shows as one line (« VMC → V1 ») instead of one per relay.
- Registry: Presence Thermostat 1.0.1 names itself as the source of its setpoints in the activity log (#1131).
- Dependencies: backend, UI and GitHub Actions updates (#1111, #1112, #1113, #1114, #1115).

---

## 1.79.x: Telling two cars apart, and charging costs audited

### v1.79.0 — 2026-11-01 { #v1-79-0 }

Two electric cars charging at once on two chargers are now told apart by what is measured, and a full audit of the charging-cost calculation has been fixed throughout.

- Feat (energy): **telling two cars apart from their charge data** (spec 194, #1109). With either car on either charger, the sessions see both cars' reports. Sowel now compares the power each car says it charges at with each charger's power (a new optional `charge_power` on the electric vehicle, which the Renault plugin fills from its next version). It then compares the energy each car's battery took with each session's energy. The list reads « auto · power » or « auto · energy ». When nothing separates the cars clearly, the session stays « to attribute ». The usual vehicle is now only for a charger that always serves the same car.
- Fix (energy): **charging-cost audit** (#1107, #1108).
  - No more « solar » at night: the main meter's reading arrives about a minute late, and that lag used to read as solar.
  - Two sessions at the same time share the house's grid import instead of each counting all of it.
  - A meter silence counts as grid.
  - A car charging elsewhere no longer takes a guest's session at home.
  - A guess is shown as one, on both chargers.
  - Two cars are never swapped and presented as sure.
  - The battery is measured from just before the charge to just after it, which corrects the cost per 100 km.
  - A session attributed by hand keeps following its car's battery.
  - A restart keeps the charger's power.
  - A charger meter mounted the wrong way is logged.
  - A session shows the charger's current name.
- Fix (energy): **a car's « charging » reported just before the session opens counts** (#1105, #1106). This happens on a charger measured by an energy meter, which opens the session on its first 500 W.

---

## 1.78.x: A charger that reports nothing, and two cars at once

### v1.78.0 — 2026-11-01 { #v1-78-0 }

A charger that reports nothing can now be followed through the energy meter on its line, and two cars charging at once on two chargers are each given their own session.

- Feat (energy): **metered charger and usual vehicle** (spec 193, #1103).
  - **Creating it.** A wallbox with no connection can be followed through the energy meter on its supply line (a current clamp, a DIN-rail meter). Create an EV charger and pick that meter: the device picker now lists energy meters after the chargers, marked « metered only ».
  - **Its sessions follow its power.** A session starts at 500 W and ends after 30 minutes under 500 W, dated at its last minute of charge. Cost, solar share, attribution to the car and the card on the car's page work as for any charger.
  - **A usual vehicle per charger.** An administrator sets it on the charger's page. When several cars could have charged during a session, the session goes to it. It never takes a session that no car claims.
  - **One charger per car at a time.** A car already given to a session on one charger is not a candidate for a session at the same time on another. When both cars charge the same night, each on its own charger, both sessions are attributed.

---

## 1.77.x: The charge in progress, on the car

### v1.77.0 — 2026-11-01 { #v1-77-0 }

A car's page now shows the charge in progress, instead of waiting two hours after the unplug.

- Feat (energy): **the charge in progress on the vehicle page** (spec 192, #1101). Above the month, a card follows the session that is under way on the car Sowel would give it to. While the car charges, it shows the live power, the kWh and the cost so far. During a pause, it shows since when and why: the charger is switched off, the car has reached its charge limit, or the charger is waiting for the car. After the unplug, it shows when the session will be attributed, with a « That's … » button to attribute it now. A session still counts in the month only once it is attributed.
- Plugins and recipes: **`renault` 0.2.1** (#1099). A car plugged in with its charging flap open no longer reads « Unplugged ».

---

## 1.76.x: Charging cost per car, doors, and orders that report back

### v1.76.0 — 2026-11-01 { #v1-76-0 }

Sowel now tells you what charging each car at home costs, a motorised door gets a type of its own, and a gate or door order says whether it really happened. Also in this release: ended shared accesses from a booking platform clean themselves up.

- Feat (energy): **charging sessions and cost per vehicle** (spec 191, #1097). Every plug-in on an EV charger becomes a session, from plug-in to unplug. Each 5-minute window is priced at its own tariff, and solar is free: the car is served last by the sun, so it is charged only what the house had to buy from the grid because of it. The cost is frozen at the prices of the moment. Two hours after the unplug, Sowel gives the session to the car that reported charging or a battery rise during it; when it is not sure, the session stays « To attribute ». Anyone can set the car, or « Other vehicle » for a guest, on the charger's page, and that choice is final. The vehicle's page shows its month: cost, a bar split into grid off-peak, grid peak and solar, the sessions, and the **cost per 100 km**, computed from the home price and the car's measured consumption, so charging elsewhere does not distort it (hidden for a plug-in hybrid). Sessions start with this version.
- Feat (equipments): **a door type** (spec 190, #1096). A motorised door driven by Open / Close / Stop (a chicken-coop door, a garage door) was created as a shutter, so it counted among the shutters and obeyed « close all shutters ». It now has its own controls, a state pill (Open, Closed, Moving, Fault) and its own count in the zone. An existing shutter, awning or door can switch type from its edit form, keeping its history, recipes and tiles.
- Feat (equipments): **an order reports its outcome** (spec 188, #1088). Sowel confirms a gate impulse from its contact flipping, and a door Open / Close from its end state, without resending anything. The tile and the detail page say « confirmed », and an alarm is raised when the expected state never comes. On a shared-access page, the guest sees whether the opening was confirmed, and is told to look at the gate rather than press again.
- Feat (shared access): **ended accesses from a booking platform are deleted after seven days** (spec 189, #1089). A gîte with one booking a week no longer piles up dead lines. The journal keeps a trace, and an access created by hand is never deleted.
- Fix (shared access): **the hours of a time window can be typed on a phone** (#1087). The phone now opens its time wheel; before, the number pad had no « : ».
- Plugins and recipes: **`renault`**: a car plugged in with its charging flap open no longer reads « Unplugged » (mchacher/sowel-plugin-renault#6). Coming with its next release.
- Maintenance (deps): the weekly library, toolchain and GitHub Actions updates (#1090, #1091, #1092, #1094, #1095), and `croner` 11 (#1093), the scheduler behind the calendar, with steadier timing around clock changes.
- Thanks to @computingify (#1087, #1088, #1089).

---

## 1.75.x: Shared access by weekday, recipes that update whole

### v1.75.0 — 2026-10-25 { #v1-75-0 }

A shared access can now open on chosen days only, a recipe update no longer needs a restart to take full effect, and a new heating recipe joins the registry. Also in this release: security updates for two libraries the server uses.

- Feat (shared access): **a time window can name its days** (spec 187, #1084). « Every Friday 18:00–22:00 » can now be said. In the editor, each window folds its days behind « Choose days », with All / Weekdays / Weekend shortcuts. A window with no days still means every day, so existing accesses are unchanged and nothing is migrated. The visitor page names the weekday of the next opening (« Next opening: Friday 18:00 »).
- Fix (recipes): **a recipe update reloads all of its code** (#1073, #1085). Only the recipe's entry file was reloaded; the files it imports came back from the cache, so an updated recipe ran its new entry against the old version of the rest until Sowel restarted. Recipes now load from a fresh copy of their files, as plugins do, and a recipe no longer needs to be bundled into a single file for an update to apply.
- Fix (plugins, recipes): **a package loads even when its folder holds copies from a clock that ran ahead** (#1085). With such copies, for instance after moving the data volume from a host whose clock was ahead, the copy just made was deleted before it could be loaded, and the package failed at every start.
- Plugins and recipes (registry): **`smart-socket-heating`, new, 0.1.0 to 0.4.0** (#1071, #1072, #1074, #1075, #1076). Heats a room through smart sockets that feed electric radiators, from the room's own temperature: comfort when someone is there, eco after an absence, an optional night setpoint, and a cocoon boost from the tile or a button. It cuts at 28 °C and when the sensors go silent. From 0.4.0, a lone detection no longer heats an empty room, and the heating stops as soon as the room is empty.
- Security (deps): **`fast-uri` 3.1.9 and 4.2.3** (#1079) close several medium-severity advisories on URI parsing (scheme spoofing, host confusion); the server uses it through Fastify. **`ip-address` 10.7.5** (#1083) closes a medium-severity advisory where one long IPv6 string could stall the process. Also `fast-uri` (#1081) and `serialize-javascript` (#1080) in the UI build tooling.
- Docs (specs): **the state of Netatmo's API for its newer cameras** (#1078). The Indoor Camera Advance and the new outdoor camera are still invisible to third-party apps; Netatmo plans the fix in a firmware release at the end of October.
- Maintenance (deps): the weekly library, toolchain and GitHub Actions updates (#1066, #1067, #1068, #1069, #1070), and a UI test that failed on the day the clocks change (#1077).
- Thanks to @computingify (#1084).

---

## 1.74.x: Rain, counted right and kept for a year

### v1.74.3 — 2026-10-21 { #v1-74-3 }

The electric vehicle card gets a car drawn like the rest of the dashboard, and the desktop card opens the same detail as the mobile one.

- Fix (ui): **the vehicle icon follows the dashboard style** (#1064). The car drawn in 1.74.2 was a solid shape with black wheels; it now uses the thin strokes and soft fills of the other icons, and is brightened in dark mode like them. The battery rises in the body the way the water rises in the water heater, red under 20 %. A charging post and its cable appear only while the car is plugged in.
- Fix (ui): **the desktop vehicle card uses the same drawing, and a click opens its detail** (#1064), as on mobile. The charge limit, shown on the card until now, stays on the battery bar of the detail.

### v1.74.2 — 2026-10-21 { #v1-74-2 }

The electric vehicle tile is readable on a phone again. On a half-width card, battery, range, plug state and report age were joined into one line and cut off after the second item.

- Fix (ui): **the vehicle card on mobile draws the car as its battery gauge** (#1062). The body fills with the battery level: blue at rest, amber with a bolt while charging, red under 20 %. The battery sits on one line, the range and state on a second, and the age of a stale report moves to the corner of the card. The desktop tile and the detail sheet are unchanged.
- Plugins and recipes (registry): **`renault` 0.2.0** (#1061): several MyRenault accounts on one Sowel.
- Plugins and recipes (registry): **`mcz_maestro` 2.2.0** (#1060): two optional settings, `startup_profile` and `startup_eco_mode`, put the stove back in the chosen profile and eco mode each time it starts from off or from an alarm.

### v1.74.1 — 2026-10-18 { #v1-74-1 }

The backup taken before an update no longer runs a small host out of memory. On a 2 GB host it reached past 1 GB, the kernel killed Sowel mid-backup, and the update to 1.74.0 never happened. Restoring a backup costs less than half the memory it used to.

- Fix (backup): **the backup streams the history instead of loading it** (#1045). Each InfluxDB bucket is written row by row to a temporary file, then added to the archive. On a real instance, peak memory went from 1045 MB to 147 MB, for the same archive. The temporary files take about as much disk as the uncompressed history (about 150 MB there) and are removed as soon as they are in the archive.
- Fix (backup): **a backup that cannot be completed fails, and says so** (#1045, #1058, #1059). Before, a full disk during the pre-update backup crashed Sowel. Now the update is cancelled, the truncated archive is removed so it cannot push a good backup out of the rotation, and the export stops instead of running on in the background. If a bucket cannot be written to the temporary directory, the backup fails too: before, the bucket was dropped, and an update could go ahead on a backup without its energy history. A download that fails on the server side is now cut off, not handed over as a truncated ZIP.
- Fix (backup): **a restore reads the history as it writes it** (#1046). It no longer decompresses each bucket whole before writing it, so restoring the same backup went from 675 MB to 262 MB. A corrupt entry still stops the restore before any of its points are written. An entry that expands past its declared size is refused, as it was before.
- Plugins and recipes (registry): **`netatmo_weather` 2.3.0** (#1043): the rolling 24 h of rain is now summed from the hourly totals. Netatmo's own figure counts from midnight, and is published as today's rain. The plugin guide now gives each rain key one meaning (#1042).
- Plugins and recipes (registry): **`lora2mqtt` 2.2.0** (#1044, by Adrien Jouve): a LoRa tile shows `20°C`, not `20`, when the bridge declares the unit.
- Plugins and recipes (registry): **`state-trigger-light` 0.2.3** (#1048): a stale OFF report arriving before the lights confirmed ON used to cancel the off-timer, and the lights stayed on indefinitely.
- Plugins and recipes (registry): **`ev-charge-smart` 0.1.3 and 0.1.4** (#1041, #1056): the guaranteed minimum takes the surplus when the surplus is larger. A charge the charger starts by itself is taken over. The off-peak guarantee at night charges at the maximum current.
- Maintenance (deps): the weekly library, toolchain and GitHub Actions updates (#1049, #1050, #1051, #1052, #1054), and `vite-plugin-pwa` 2.0 (#1053), whose build output is identical to the one before.
- Thanks to @computingify (#1045, #1046).

### v1.74.0 — 2026-10-10 { #v1-74-0 }

A rain gauge gets its own tile, rain history reaches back a year, and a Netatmo rain module now shows the rain that fell: its history was four to eight times too low. The rain work is largely Adrien Jouve's, reviewed and completed before it was merged. Also in this release: a share button on the visitor page, and a round of dependency updates that closes a high-severity advisory.

- Feat (ui): **a rain gauge tile and its summary sheet** (spec 186, #1026). A weather equipment that measures only rain (a tipping-bucket gauge, a lone Netatmo rain module) no longer shows `— °C`: its tile shows today's rain, the rolling 24 h and a dot that pulses while it rains. Its sheet adds the last 7 and 30 days, the last rainy day (looked up six months back) and 30 daily bars. Days are cut in the home's time zone, and "today" agrees with every figure below it. A station that also measures temperature, wind or humidity keeps its usual tile.
- Feat (history): **rain history kept for a year** (spec 186 phase 2, #1027). A new `sowel-rain-hourly` bucket keeps the hourly rain points for a year (the shared hourly bucket keeps 90 days). It stores hours, not days, so nothing stored depends on the time zone; days are cut when you look. It is backed up and restored with the others.
- Fix (history): **a rain day starts at local midnight** (#1024). Daily rain was cut at UTC midnight, so a shower between midnight and 1 am in summer landed on the previous day. It now follows local midnight, like the energy views.
- Fix (history): **a late rain hour reaches the history** (#1036, #1038). An hour of rain that arrives once it is over (a late poll, a corrected total, a backfill) used to stay in the 7-day raw bucket. It is now written straight to the hourly history, and an hour is counted once even if the equipment changed zone.
- Feat (shared access): **share the invitation from the visitor's phone** (#1032). Settings › "Share this access" gains a Share button that opens the phone's share sheet (Messages, WhatsApp, email) with the invitation link, for a companion who is not there to scan the QR code. It only appears where the phone offers a share sheet.
- Docs (plugins): **`sourceTimestamp` is in seconds** (#1025), and the per-hour rain contract a plugin must follow is written down in the plugin guide.
- Plugins and recipes (registry): **`netatmo_weather` 2.2.0** (#1039, requires this version). The plugin published the dashboard's 5-minute rain reading, read twice or not at all depending on the poll, and the history took it for an hourly total: on the owner's station, 3.2 mm for a day that saw between 12 and 23. It now publishes Netatmo's own hourly totals, and after the update it rewrites the past year of rain history in about 45 minutes, the most recent weeks first.
- Security (deps): **`@fastify/busboy` 3.2.2** (#1017) closes two high-severity denial-of-service advisories on multipart parsing; in Sowel only the admin backup restore parses multipart. Also `fast-copy` 4.1.2 (#1035) and `source-map-js` 1.2.2 (build only, #1033).
- Maintenance (deps): `dotenv` 18 (#1001), and the weekly library, toolchain and GitHub Actions updates (#1028, #1029, #1030, #1031, #1002).
- Thanks to @computingify (#1024, #1025, #1026, #1027, #1032).

---

## 1.73.x: The charger, the car, and a surplus that varies

### v1.73.2 — 2026-10-04 { #v1-73-2 }

- Fix (energy): **an EV charger reading off is the car, not a wall switch** (#1022). The dé charger reports whether the car draws, not its own switch. A sleeping car after a recipe start therefore read as a charger switched off at the wall, and the arbiter put it in manual control for two hours. EV chargers are now left out of that detection; your own orders still take the charger back.
- Plugins and recipes (registry): **`ev-charge-smart` 0.1.2**: the arbiter taking the charger back no longer puts the recipe in manual mode; only your ON order does.

### v1.73.1 — 2026-10-04 { #v1-73-1 }

The first night and morning on the owner's installation.

- Fix (energy): **a modulating load's tolerated import no longer raises its budget** (spec 185 FR3b, #1019). With an import tolerance on the EV charger, the arbiter added it to the charging budget, so the car would have drawn about 300 W from the grid for the whole solar charge. The tolerance now only lets the charge start with less surplus and hold its minimum through a cloud; above the minimum the car takes the real surplus only.
- Plugins and recipes (registry): **`ev-charge-smart` 0.1.1** (#1018): switching the charger off by hand hands it back to the recipe at once; it used to stay out until the car was unplugged, which skipped a night's guaranteed minimum.

### v1.73.0 — 2026-10-04 { #v1-73-0 }

Sowel can now charge an electric car. This release adds two equipment types (the charger and the car) and three packages built on them: the dé charger over local Tuya, Renault cars through MyRenault, and a smart charging recipe. The arbiter can also give a load a power that follows the surplus, instead of all or nothing. Everything was checked on a real dé charger and a Renault Rafale, including waking a car that had fallen asleep with its charge paused.

- Feat (equipments): **EV charger equipment type** (spec 182, #1005, polish #1007). An `ev_charger` carries start/stop, the vehicle state (`disconnected` / `connected` / `charging`), live power, energy, session energy and the charging current. Its plugin publishes the categories and Sowel binds it on its own. Its card shows the state and the power; it is a submeter and a flexible load (deferrable by default). The timed command is not offered on it.
- Feat (equipments): **electric vehicle equipment type** (spec 183, #1008). An `electric_vehicle` carries the battery level, range, plugged and charging state, the car's own report time, at home (yes/no, no coordinate), mileage and its charge limit. It also has a `wake` order, because a car whose charge pauses falls asleep and ignores the charger, and a `charge_start` order where the maker allows it. Its card says how old the car's report is. A car is neither a meter nor a flexible load: the charger is.
- Feat (equipments): **`refresh` order on a car** (spec 184, #1009). It reads the car's latest report now, without waking it. A charging recipe uses it right after a start; the car's page has a small refresh button.
- Feat (energy): **modulating capacity claims** (spec 185, #1014). A load that can draw anywhere in a range declares that range (an EV charger: 6–16 A).
  - **Behaviour.** It starts at the minimum. The arbiter then raises its budget once more surplus has held for a minute and lowers it as soon as the surplus drops, with half a step of hysteresis each way.
  - **On a deficit.** Such a load is turned down before anything is switched off, and a load ranked above it can take what it holds above its minimum.
  - **What you see.** The arbitration table shows "budget X / max".
  - **Unchanged for other loads.** Claims without a range behave exactly as before.
- Fix (ui): **the activity names momentary orders and shows recipes in your language** (#1010). A wake read "Rafale → ON"; it now reads "Rafale → wake-up". A recipe that starts or acts shows its translated name.
- Fix (api): **saving an energy profile keeps its shutdown inertia** (#1012). The equipment form sent `releaseDelayS` and the API dropped it, so an inertial load (a thermodynamic water heater) could be flagged unresponsive.
- Docs: the French recipe guide gains the arbiter section (#1013); the arbiter deep-dive and the recipe guide describe modulating claims.
- Maintenance (core): the agent may invoke the `sowel-feature` skill (#1004).
- Plugins and recipes (registry):
  - **`tuya` 0.1.0 → 0.2.1** (#1003, #1006): the dé portable charger over the local network; an idle charger stays fresh, and a refused start says why.
  - **New: `renault` 0.1.0**: MyRenault cars as electric vehicles, with wake, refresh and charge limit.
  - **New: `ev-charge-smart` 0.1.0** (recipe): charges from the surplus with a current that follows it, guarantees a minimum by departure, and wakes a sleeping car.

---

## 1.72.x: A key to the gate, for a while

### v1.72.0 — 2026-10-01 { #v1-72-0 }

One new feature, contributed by Adrien Jouve and validated in production on his installation before it was merged. Someone who is not a Sowel user can now open a gate for a period and at certain hours, from their phone. The rest is fixes and a security sweep of the dependencies, which closes every open Dependabot alert.

- Feat (core): **shared access: let someone open a gate, for a while** (spec 181, #970). A child coming home from school, a tradesperson on Tuesday, a neighbour in August, the guests of a holiday let: until now the choice was to hand over a remote, to give out a Sowel account that opens everything, or to open the gate yourself. The feature is **opt-in and off by default**. While it is off, nothing changes and every new route answers 404.
  - **What the owner hands out.** An access is a link, plus a code by default, valid **for a period and at certain hours** on the house's clock. It opens only the gates it lists. The owner can hold it, revoke it or change its code in one click, list the phones set up on it and cut one of them, and every press leaves a line in a journal.
  - **What the visitor sees.** A small page of its own at `/access/` (strict CSP, no cookie, `noindex`), where a disc is pulled upward to open. A disc released short sends nothing. The page never shows whether the gate is open or closed: it is reachable by anyone holding a code. The visitor can share the access with a companion through a QR code.
  - **How the gate is pressed.** The core sends the gate's own command through the normal order path, so inversion, value resolution and delivery confirmation all apply. The Activity feed shows it as « Accès partagé — <label> ». Each gate has its own armed switch.
  - **Guessing.** A correct code is never slowed down. Failures are counted globally and held back, and the owner is alerted past 25 of them. A deployment that exposes this page needs a request quota at its reverse proxy; [the guide says why](user/shared-access.md#reverse-proxy-quota).
  - **For plugins.** `deps.sharedAccess` lets a plugin create accesses from a booking feed. The owner's profiles decide which gates open; the plugin only says who and when. A stay revoked by the owner stays revoked, even when the feed replays it.
  - Guide: [Shared access](user/shared-access.md).
- Fix (backup): **a restore keeps every column, not just those the first row had** (issue #939, #980). The restore built one statement per table from the first row's keys, so a column that row lacked was dropped for the whole table, silently. In the showroom fixture, the energy profile of 3 equipments out of 86 vanished and the arbiter restarted with no loads. Each row is now inserted with its own columns, and a column the schema does not know is reported in the restore result instead of failing it.
- Fix (ui): **the splash shows on a first landing only** (issue #976, #979). It showed on every full load for about 2 s: refresh, a deep link, a notification tap, the redirect after login. It now shows on a first visit, or after more than 8 hours away, and the dark theme is applied before the first paint.
- Fix (ui): **a TV gets its power button back, a dimmer uses its declared range, a long name no longer widens the page on a phone** (issues #932, #933, #950, #937; #983). A freshly bound TV had no power button, because its power order was bound under another alias. A dimmer declaring 0–100 read 39 % at full. A name without spaces pushed the equipment page sideways on mobile. `simulator` is now a known device source.
- Security (deps): **every open Dependabot alert closed** (#985, #986, #987, #989, #990, #991). `fast-uri`, `ip-address`, `brace-expansion` and `@grpc/grpc-js` are moved to patched versions, on the backend and in the UI. The 20 alerts, 9 of them high, were all transitive dependencies.
- Maintenance (deps): the backend and UI minor/patch and toolchain groups, the GitHub Actions group and `@babel/core` (#968, #971, #972, #973, #974, #981).
- Maintenance (tests): **a test could write into the real repository from a git hook** (issue #993, #994). Run from the pre-push hook in a git worktree, the registry-bump test inherited `GIT_DIR`, re-initialised the real repository as bare and committed onto the branch being pushed. Every git call in it now runs without the repository-local variables. Also: the pino-roll logger tests get room and a diagnosable deadline (issue #988, #992), and a CI comment says what really happens to queued runs on main (#995).
- Maintenance (plugins): the simulator joins the registry (0.3.0, then 0.4.0 and 0.4.1), with water-heater-solar 0.3.0, zigbee2mqtt 2.7.2 and apsystems 0.2.0 (#940, #975, #977, #978, #984).
- Thanks to @computingify (#970).

---

## 1.71.x: A load the arbiter is not driving

### v1.71.0 — 2026-09-13 { #v1-71-0 }

Three changes on one subject: what the arbiter does, and what it says, about a load it is not driving. A pool pump switched on at a wall button on the reference installation exposed all three in a single afternoon. It ran on grid import while the house exported more than 2.5 kW, the button that exists to take such a load back was inoperative, and the timeline drew a pump consuming 600 W as an empty cell.

- Fix (energy): **a suspension answers an event, not a standing condition** (issue #958, #962). A deferrable load running with no grant is read as somebody at a wall switch, and arbitration for it is suspended for two hours. But the detector armed on the situation rather than on the event that caused it, and the situation does not end when the suspension does: the load is still running, so a minute after each expiry an identical suspension began, for ever. Every claim in between came back denied, and a claim is exactly what would have resolved the contradiction the detector fired on. "Resume control now" was inoperative for the one case it exists for: on the reference installation, arbitration resumed at 11:32:26 was suspended again at 11:33:28, every single time. The state a suspension answers is now remembered, and the same unchanged state cannot arm a second one; switch the load off and on again and that is a new event. A pending claim deliberately does **not** exempt a load: a first version of the fix did, and left a load somebody had switched on unprotected for as long as a recipe kept asking for it. The protection is deferred by one delay, never removed. Two defects fell with it: a manual order cost four hours of suspension rather than two, the detector adding a phantom wall-switch event after the first expired, and a load past its suspension is now journaled as running outside arbitration, which is what keeps the timeline and the daily report from calling it idle while it draws.
- Fix (energy): **a denied claim is an audit event, not a state transition** (issue #959, #961). A refusal was read as "the load went idle", alongside a revoke, a release and a restart. For those three a claim that existed has ended; a refusal is journaled _instead of_ creating a claim, so there is nothing to end and nothing about the load has changed. The visible consequence was a pump suspended and running, correctly painted "running outside arbitration", wiped back to "at rest" by the next refused claim: an empty cell for a load consuming 600 W, for a whole afternoon. The same line corrects a quieter defect in the daily metrics, which closed a suspension span on any event able to change state, reasoning that the arbiter cannot deny a suspended load. The opposite is true: a refusal whose reason is the manual control is the one event proving the suspension still holds. Neither defect was reachable before pool-pump-schedule v1.8.3 made a recipe retry a refused claim every 15 minutes.
- Feat (energy): **"pilotage manuel" is a state of its own** (issue #960, #963). The arbiter has always had the state, and the load roster has always rendered it, but the timeline had no colour for it: a load under manual control borrowed the slate of "running outside arbitration" when it was running and the grey of "at rest" when it was not. A reader could not tell "the arbiter has stood down for two hours because somebody acted" from "running outside arbitration", which are two situations with two different remedies: only the first clears with a button. It is called manual control rather than suspended because what is suspended is the arbiter's control, not the load, and because the useful thing to say is who is driving. It reads the same whichever way the switch went, a first version having kept the grey for a load left off and made the roster pill and the timeline say different words about the same load at the same instant. Its hue is the house blue, the selection band on the timeline giving that token up in exchange, and the journal dot follows, a click on a cell scrolling to the row that explains it. No published figure moves: the daily metrics translate the new state back before counting it, deliberately, because those series are compared against their own history and re-baselining them to paint a cell differently would be the wrong trade.

---

## 1.70.x: What a caller is entitled to, and what yields first

### v1.70.0 — 2026-09-13 { #v1-70-0 }

Two fixes. A public health endpoint answered "is this alive" by handing over the engine's entire inventory to anyone who asked. A sensor tile too narrow for its three columns cut off the readings, the one thing on it worth reading. The rest is maintenance, and most of it is supply chain: every GitHub-owned action pinned by commit SHA, an advisory cleared that no tool would have opened a pull request for, and one grouping rule so that a version-locked family is never again split into two halves that cannot install.

- Fix (api): **the health detail is served to an authenticated caller, liveness to everyone** (issue #926, #928). `/api/v1/health` sat in `PUBLIC_ROUTES` and returned the full engine inventory to any anonymous caller: the exact engine version, the id and status of every installed plugin, and the device counts. The version pins an instance to a precise release and the plugin ids reveal which protocols and vendor clouds are in play, so together the three fields are reconnaissance material. The route stays public, because `scripts/install.sh` polls it to decide when a fresh stack is ready and uptime monitors need an answer without credentials. What varies is the payload: anonymously it reports liveness alone, and the detail is served to a caller carrying a valid JWT or API token. The auth middleware skips `PUBLIC_ROUTES` entirely and never populates `request.auth`, so rather than restating its prefix logic inside the route, token verification is extracted into a shared helper with an `optionalAuth` layer on top, for public routes that vary with authentication instead of rejecting. A token that is absent, malformed or expired degrades to the anonymous payload and never yields a 401, so a stale credential cannot break a monitor. The interface rebuilds its alarm banner from `health.integrations` after every WebSocket reconnect, through what was a bare fetch carrying no token; it now goes through the api client, or the banner would have silently restored empty.
- Fix (ui): **the readings are the last thing a narrow sensor tile gives up** (#938). A sensor tile squeezed its readings into a column too small for them and then scrolled them sideways: "16.8°C" cut mid-value with a scrollbar under it, while a third of the tile sat empty to the left of the picto. The cause was `overflow-y-auto` on the readings, not the `1fr auto 1fr` grid the tiles share. An item that scrolls has an automatic minimum size of zero, so the track stopped asking for the width its content needs and collapsed to a bare `1fr` share: on a 224 px card, 39 px of empty spacer, 120 px of picto, and 39 px left for a column that needed 51. `min-w-fit` gives the column its minimum back and the picto may now scale down to 72 px, so the empty spacer yields first, the drawing slides left and shrinks next, and the readings are the last thing on the tile to lose any ground. Verified in a browser against a live instance: at a 224 px card the tracks go from 39/120/39 to 27/120/51 with nothing clipped, at 168 px the spacer is gone and the picto is down to 117 px, and a wide tile is unchanged.
- Maintenance (ci): **every GitHub-owned action pinned by commit SHA, as third-party actions already were** (#927, #929). Every third-party action in this repository was already pinned by SHA; everything still on a floating tag belonged to a GitHub-owned org, which made the split look deliberate without being written down anywhere. All 22 remaining references now carry a SHA and a trailing comment naming the tag it resolved from. A tag is a mutable pointer: `@v7` resolves to whatever commit the owner has it pointing at when the workflow runs, so a workflow pinned that way names code rather than pinning it. The risk is concrete: `release.yml` checks out through `actions/checkout` in jobs that also authenticate to ghcr.io, so code substituted under a moved tag would run holding registry push credentials, which is the position needed to publish a poisoned image to every installation. This is the threat model spec 089 already applies to plugin distribution, where a sha256 is mandatory for every registry entry and a mismatched tarball is refused, precisely because a version number is not a content guarantee. Dependabot updates SHA pins in place while keeping the version comment, so the pins do not go stale.
- Maintenance (deps): **the backlog cleared, and one grouping rule so it does not recur** (#943, #944, #945, #946, #949, #952, #954, #955). Dependabot had split vitest 5 into one pull request for `vitest` and one for `@vitest/coverage-v8`, and both were red: the coverage package peers on an **exact** vitest version, not a range, so each failed `npm ci` against the half of the upgrade the other one carried. Neither was landable alone, and neither run mentioned that the other existed. The split followed a useful rule (majors stay individual, so one blocked major cannot hold a group hostage), but that rule is wrong for a family peer-locked to an exact version, which is the lesson of the six un-installable eslint pull requests of #797 one layer up. A `*-vitest` group now collects `vitest` and `@vitest/*` with no update-type restriction at all: every update type, always one pull request. Landed with it, all of the weekly backlog: vitest 5 across the backend and the interface, the minor/patch and toolchain groups on both sides, eslint 10.10, typescript-eslint 8.70, fastify 5.12.3, lucide-react 1.44 and React 19.3.0.
- Maintenance (deps): **adm-zip 0.6.1, clearing an advisory nothing had opened a pull request for** (#953). Dependabot alert 142 (GHSA-vwc7-r8mq-g2x9, moderate, runtime scope) had been open for four days with nothing proposing a fix, because the advisory records no patched version: extraction following destination symlinks was reported against a range ending at whatever was newest at the time. 0.6.1 shipped two hours after that morning's Dependabot run and blocks extraction from writing through symlinks inside the target, but the advisory has not caught up, and Dependabot only opens a security pull request when it has a fix to point at. Sowel was never exposed: the advisory concerns AdmZip's own extraction helpers, which appear nowhere here, and backup restore reads each entry's buffer and writes it itself, after refusing symlink entries, confining the resolved path under the data directory and holding the extension to a whitelist, which is the spec 089 C2 hardening. This was hygiene rather than an incident, so no code moved, and `npm audit` is back to zero.
- Maintenance (docs): **two unlisted decks on AI-assisted development** (#941, #942). Thirteen rules for building software with an AI, each shown with its real implementation in these repositories and its GitHub Copilot equivalent. Written for a talk and hosted here so it can be shared as a link: one cut aimed at numerical-computing engineers, one at developers, differing in the closing line of each rule, three worked examples and one extra trap about reviewing a diff out of reflex. Served verbatim as self-contained HTML rather than MkDocs pages, so each keeps its own layout and needs no nav entry, and kept out of the indexes three ways: absent from `nav`, `noindex` in the head, and the paths disallowed in `docs/robots.txt`. Unlisted, not private: the URL is enough to read them.
- Maintenance (plugins): pool-pump-schedule 1.8.3 in the registry (#951). A denied pump claim, after a manual order left an override active, was held for ever, so the pump never re-claimed solar surplus until the instance was restarted.
- Thanks to @computingify (#938).

## 1.69.x: Declared once, rather than inferred from whatever arrived

### v1.69.0 — 2026-09-08 { #v1-69-0 }

Three features, and each writes down a definition the engine never had. A thermostat was whatever two vendors' devices happened to expose, which is what led to spec 176. A second press on a timed command could only extend it by the same length. And the energy breakdown subtracted every submeter from the main meter, on the assumption that all of them measure current that flowed through it, which is false the moment a circuit is fed by a second utility supply. A fourth change corrects the solar forecast score, which was averaged over every hour, nights included.

- Feat (equipments): **what a thermostat is, declared once** (spec 177, issue #919, #923). A Sowel thermostat was whatever the Panasonic and MCZ devices exposed: their keys (`nanoe`, `airSwingUD`, `profile`, `resetAlarm`) were the auto-binding list offered in the product UI, a device needed the raw key `targetTemperature` to be offered as a thermostat at all, and the card carried a branch per vendor. That is the cause behind spec 176, whose own words were "an alias is not a vocabulary". The core is now declared once, in one shared module: room temperature, setpoint, on/off state, power, operating mode, and an optional outside temperature. A device is a thermostat when it carries a `setpoint` or `set_setpoint` category rather than one manufacturer's spelling of it, the room temperature and the operating mode resolve from categories like the rest of the core (`operation_mode` and `set_operation_mode` join the taxonomy with a closed vocabulary of auto, heat, cool, dry, fan and off), and a thermostat binds **every** order its device exposes: the core canonicalised, everything else kept as extras under its own key. The card leads with the core and renders the extras generically from each order's type, so the `resetAlarm`, `stoveState`, `profile`, `fanSpeed` and `ecoMode` branches are gone and a vendor key nobody anticipated still gets a control. No data, plugin, binding or migration change: an existing thermostat keeps every binding and every control it had. Part 2, making the plugins publish the contract themselves, is #922.
- Feat (equipments): **pressing again asks for longer, then gives up** (spec 178, #911). Spec 174 gave the engine one gesture: a second press extends the window by the same configured length, for ever. That answers "not yet" and never "how much longer": on the reference installation, getting an hour out of a gate configured at a quarter of one takes four identical presses, and the control cannot say what the next press will do, because every press does the same thing. The other half was missing too: cancel sends the revert, which closes the gate, and nothing meant "keep it open, stop counting". An equipment can now declare a **ladder** of window lengths, two to six of them, increasing, and a press walks up it. The first press acts and arms the shortest rung; each further press moves the deadline to now plus the next rung and dispatches nothing; and a press past the top **gives the deadline up without reverting**, so the gate stays open and nothing will close it. That last press is deliberately not the cancel button: "stop counting" and "close it now" are two intents and both keep their own control. The rung is persisted, so a restart cannot silently restart the climb and turn a give-up press into another hour, and a ladder edited under a running window re-places it by length rather than by index, a stored index meaning something else the moment the rungs move. The configured duration is forced to the first rung at write time, because two places claiming what the first press does is how they come to disagree. Everything without a ladder keeps spec 174 rule 3 exactly.
- Feat (energy): **a meter fed by a separate supply leaves the reconciliation** (spec 179, #909). Spec 173 declared one topology the reconciliation arithmetic could not see, a meter inside another one; this is the other. The by-usage partition and the live donut both compute "other" as the main total minus the sum of the submeters, which holds only while every submeter measures current that flowed through the main meter. A clamp on a circuit fed by a **second utility supply** (the case that raised it is an EV charging socket on another subscription) breaks that three ways at once, and enrolment being a blocklist, it lands in every reconciliation by default: the partition shows a slice the main total never carried, the residual is eaten down to that clamp, at 0 on the reference site, and spec 123 prices another supply's kilowatt-hours at the main tariff. Same design principle as spec 173, declare what is true of the switchboard rather than tick a "hide this" box: an equipment now says that it hangs off a different supply, and both surfaces render it **apart** (its own group, raw series, kilowatt-hours only, never in euros) while its card, its history and its charts stay untouched. The flag is refused on the main meter and on production types, since the reference cannot sit outside itself, and it is checked on the resulting pair of type and flag so a later retype cannot reach the forbidden state. A separate-supply meter cannot be a spec 173 parent either: nothing the partition renders can be "inside" a meter on another supply, so a containment declaration pointing at one is stored and simply left unused, and clearing the flag restores the subtraction untouched. Zone aggregation stays deliberately raw: the garage genuinely draws those watts, whichever meter bills them. Existing installations are unchanged.
- Feat (auth): **a standard user chooses which mode is on** (issue #912, #916). Spec 131 classified modes as configuration wholesale, and its edge-case table recorded a 403 for a standard user activating one. That conflated two things the spec separates elsewhere: what a mode **is**, and which mode is currently **on**. The same user was already trusted, one line above in the allowlist, with a zone command that turns every light in the house off, so refusing "put the house in Night" beside that was not a coherent boundary, and it left a partner or a teenager unable to do the one thing they do most. Activate, deactivate and apply-to-zone are now reachable by a standard user. The argument for it is delegation: activating a mode does more than flip a flag, since a mode's impacts can enable, disable or re-parameterise a recipe instance, and deactivating does not undo that. But an administrator authors those impacts, so a standard user chooses **when** a mode runs and never **what** it does. This is the same delegation the calendar and a physical button bound to a mode have always carried, neither of which asks for a role at all. Gating the recipe actions on the activator's role was the alternative and is worse: the same mode would half-apply depending on who pressed it. What a mode is stays admin-only, create, rename, delete and the impact routes untouched, and the add, edit and delete controls stay behind the admin check in the interface. Apply-to-zone gains the audit row it lacked, being the one of the three that dispatches orders without leaving a trace.
- Fix (energy): **the solar forecast is scored on the day's energy, not on an average of hourly powers** (issue #907, #908). The accuracy figure read "± 73 W over 168 hours" beside a 3.4 kW peak and a 23 kWh day, which is what prompted the report. The unit was right, both sides of the comparison being hourly mean powers, but the metric was not: averaged over every paired hour it is dominated by the night, where both sides are zero and the error is trivially perfect. On the reference site that is 74 of 168 hours, halving the figure, and the dilution is seasonal, so the score improves every autumn on its own and cannot be compared with itself. The headline is now the error on the daily energy integral, in kilowatt-hours and as a share of what was actually produced, over complete local days: 1.15 kWh and 5.2% on the same installation, against a cumulative bias of −0.7%. An integral cannot be diluted by hours that produce nothing. The running day is not dropped for being incomplete but reported on its own line, both sides summed over the hours elapsed, which is the only fair way to compare it and answers "is today on track". It also names its own source, the forecast issued yesterday, because the two "Today" figures come from different forecasts and wore the same word. The percentage is omitted rather than printed as 0% when nothing was produced to take a share of: a dead inverter under a live forecast used to look flawless. The window selector gains one and three days and opens on three, a week of hourly points being a picket fence; the accuracy window is floored server-side at seven days so zooming in cannot blank the score; and the forward curve is capped to the selected window, so a one-day zoom is no longer one day of history against five of forecast.
- Fix (ui): **a hand-picked icon follows its equipment, and the timed tile stops clipping its own button** (#910). A custom widget icon was drawn everywhere from the frozen preview props that exist for the picker's thumbnail, so every surface showed it in one fixed state: the air compressor and the 3D printer added in v1.66.0 stayed at rest whatever the plug was doing, and a socket given the "Prise" icon rendered lit for ever. A hand-picked drawing now inherits the state props of the type icon it replaces, applied once in the resolver from the same value that drives the state pill, so the icon and the pill cannot disagree and there is no second on/off rule to keep in sync. Booleans are carried across families, since the picker offers every icon under "Other icons", while numeric state is left alone, a level and a position not sharing a value space. The 3D printer keeps its own four-valued prop, a plug only ever knowing whether the machine is powered. Separately, the spec 174 timed tile stacked its illustration, state pill and control row 14 px past the bottom of the shared 160 px shell, whose `overflow-hidden` then cut the arm button in half, the one thing on the tile you are meant to press. The rows now have a priority: the illustration is the only thing dropped at phone width, and the state and the controls always land inside the card. On a 240 px desktop tile nothing moves at all.
- Maintenance (core): **a missing `.js` import extension is refused by the linter, not by the container** (#924). The backend is an ES module and runs `node dist/index.js`, so Node demands an explicit extension on every relative specifier, but `moduleResolution: "bundler"` lets `tsc` accept one without, and vitest resolves it too. A missing `.js` therefore compiles, lints, passes all 2556 backend tests, and throws `ERR_MODULE_NOT_FOUND` when the container boots. The thermostat review above caught exactly that, by hand, on a shared module the interface also imports; nothing in CI would have, and nothing would have caught the next one. An eslint rule now refuses a relative import, re-export or `export *` without an extension, in the backend only, type-only imports included, since dropping the `type` keyword from an exempt import is precisely the edit nobody reviews.
- Maintenance (ci): **three developer-machine hooks that failed for reasons unrelated to the change being pushed** (#917, #918, #920). The specs-index check spawned two processes per spec folder per index, 700 of them at 175 folders, taking 13 s on macOS and blowing vitest's default timeout. `npm run validate` and the pre-push hook were therefore red on a developer machine while CI stayed green on Linux, and people learn to bypass a hook that fails for an unrelated reason. Set membership does not need a process per element: 13 s became 0.06 s, and two sibling scripts with the same shape followed, `check-specs-index.sh` in full going from 1.81 s to 0.07 s and `check-specs-complete.sh` from 1.87 s to 0.14 s. Behaviour is unchanged and the fourteen tests covering both assertions still pass. The secret scan, meanwhile, tested for the Docker CLI before falling back to it, which is true on any machine where Docker Desktop is installed and not running: the fallback then failed to connect and blocked every commit until Docker was started. It now asks the daemon, the cheapest question that actually means "can I run a container right now".
- Maintenance (docs): **documentation screenshots are shot on a throwaway local instance** (#914, #915). The screenshot pipeline depended on a Raspberry Pi demo host reachable over SSH; a box that has to be kept alive, reachable and up to date for something needed a few times a year is a liability, every session began by repairing it, and it has now gone away entirely. It is replaced by a disposable Sowel on the developer's own machine, on its own port, project name and volumes so tearing it down cannot touch anything else, and with no Docker socket mounted, since that mount grants effective root and self-update is not needed here. The agent guide also now names the three repositories of the public demonstrator and the project map that holds its decisions, together with the rule that keeps the product clean: the demo never justifies a core change on its own.
- Maintenance (plugins): panasonic_cc 2.3.2 in the registry (#906), the companion release to spec 176.
- Thanks to @computingify (#909, #910, #911).

---

## 1.68.x: The alias that meant two things

### v1.68.0 — 2026-09-05 { #v1-68-0 }

v1.67.1 taught the order watchdog that `power` means two things on a submetered thermostat: the boolean sent to the cloud device and the wattage read from the clamp on its supply. This release fixes the rest of the product. The interface itself had been comparing that wattage to `true` for months and concluding, on every render, that a running heat pump was off.

- Fix (ui): **a thermostat's on/off is read from its own state, never from the clamp** (spec 176, #904). On a submetered thermostat every surface derived the toggle from `power === true`, and `2974 === true` is false: the card always showed OFF while the unit ran at 2974 W, every tap sent ON again (five ON orders in 90 seconds measured on production, from a user trying to stop the thing), and actually turning it off took a double-tap race inside the optimistic window, because the card also wiped its whole optimistic state on any data change while the clamp pushes a wattage every few seconds. The device's boolean now binds under `state`, the same on/off alias every relay-style equipment already uses, no new word in the data model; the alias was simply never offered to thermostats because the auto-binding whitelist predated the spec 077 categories. The binding is tagged `appliance_state` rather than inheriting the device's `power` category, and that one line is what keeps the energy engine honest: without it a submetered thermostat carries two category=power bindings and the arbiter, the submeter integrator and the energy panel each pick whichever row comes first. Every on/off read now goes through one resolver (the `state` alias first, a legacy boolean `power` second, a wattage never), and the optimistic toggle is cleared per alias, when its own mirror re-reports or after 90 seconds, instead of by whichever reading arrives next. Existing thermostats change nothing; a submetered one gains its state the day its owner adds the binding the missing-bindings panel now offers. Two latent bugs were fixed on the way: a freshly bound thermostat silently lost its power, setpoint and outdoor-probe points, and its power order landed under an alias no thermostat surface drives. Companion release: panasonic_cc 2.3.2 adds a follow-up poll 45 s after an order, because Comfort Cloud routinely still reports the pre-order state at the first poll and the next truth was five minutes away.
- Maintenance (deps): the weekly toolchain groups, with backend and UI minor/patch updates, typescript-eslint 8.69, codeql-action v4 (#896, #897, #898, #899, #900).

---

## 1.67.x: The clock a reading is judged on

### v1.67.1 — 2026-09-04 { #v1-67-1 }

- Fix (equipments): **an order is checked where it was actually sent** (#901, #902). Confirming an order means watching for the ordered value to come back, and the reading to watch was picked by alias alone, which assumes an alias means one thing per equipment. On a submetered appliance it means two: `power` is the boolean sent to a cloud thermostat and, at the same time, the wattage read from the clamp on its supply. The engine compared `true` to `646` on every order, which no poll could ever make true, so the watchdog expired every time and raised an alarm. Measured on one production instance over fifteen days: fifteen power orders, fifteen alarms, all of them false, on a heat pump that obeyed every one of them. The mirror is now resolved in order of preference, a binding on the very device the order was sent to, then the binding on another device when its type could report the value, then the ordered device's own state under the order key, which is where a cloud thermostat publishes what nobody bound. That last step is what makes such an order confirm rather than merely stop alarming. When none of the three exists the order is still tracked and replayed, but it stays out of the alarm surface, because an alarm nothing can resolve is noise. A device genuinely reporting the opposite state still alarms, which is the whole point of the feature.

### v1.67.0 — 2026-09-04 { #v1-67-0 }

An outdated wattage looks like a live one, and v1.65.0 started marking the difference in the interface. This release takes into account how often each source reports. Every freshness rule in the engine used a constant, and a Shelly at 1 Hz and a cloud poller on a five-minute cycle cannot share one window. The rest of the release is about failures that happened in silence, an update that blocked an instance for six hours without saying a word, and two checks that now run on the pull request.

- Feat (equipments): **a power reading is judged on the cadence of its own source** (spec 175, #883, #889). Four surfaces decided whether a wattage could be drawn as a live measurement, and they disagreed with each other: a meter three minutes into a healthy 300 s cycle was silent in the Live banner, "outdated" on its Dashboard tile, and dropped from its zone total, at one instant. All four already called the same classifier; what differed was the budget handed to it, and that budget came from the equipment's **type**. A type says nothing about how often a device speaks, `main_energy_meter` covering both a 1 Hz meter and a 300 s poller. The window now comes from what the source does: the median of the last ten intervals between arrivals, falling back to the integration's declared polling interval, falling back to a conservative ten minutes while neither is known yet. The budget is 2.5 times that cadence, floored at two minutes and capped at thirty, resolved once and carried on the binding, so every surface compares an age to the same number by construction rather than by discipline. Detection follows the source: a 1 Hz meter that dies surfaces in two minutes where it used to take ten, and a five-minute poller keeps its quiet. The factor is 2.5 and not 2 because a "300 s" poll routinely lands at 305 to 320 s, and at exactly twice the cadence a healthy source sits on the boundary and oscillates.
- Fix (ui): **the Live energy banner reads the measurement, not a clock alone** (#881, #882). It kept announcing that the grid or production reading had been frozen for three minutes, on meters that were working, and the screen could not settle the argument: power is rounded to the nearest 5 W below 1 kW, so a figure displayed as 2.4 kW can swing by 49 W without a pixel changing. The banner asked one question, and it was never about the measurement: how long since the last message arrived, against a hard-coded 120 s calibrated for a meter that streams every second. Both polled sources in the registry report on a 300 s cycle, so the banner lit three minutes out of every five, permanently, and got learned as noise. Silence is now allowed ten minutes, twice the slowest supported cadence, and a stuck value gets its own verdict, read from the timestamp of the last change of the stored value at full precision. A source that republishes a cached figure forever satisfies every arrival check ever written, and until now nothing asked.
- Fix (self-update): **an update that fails says so, whether the helper dies or never answers** (#880, #884, #885). Found on a live instance stuck on "update in progress" for six hours. The engine spawns a helper container and assumes the helper always stops it, so nothing cleared the `updating` flag when the helper died first: the full-screen overlay stayed up for the life of the process and every later update or restart answered 409, with a manual `docker restart` the only way out. On 2026-09-02 a ghcr.io timeout did exactly that. The engine now watches the helper it spawned, and reaching that callback means the swap did not happen, since a successful helper recreates Sowel and this process dies first. It releases the flag and reports the failure with the helper's last lines, in the overlay's own slot rather than by dropping the spinner, which was indistinguishable from an update that worked and forgot to reload. The second half covers the helper that never answers at all, a pull against a registry that accepts the connection and goes quiet: the wait is now raced against a fifteen-minute watchdog, far past a normal pull on a slow link. Giving up does not kill the helper, which may still be halfway through recreating the stack; it is removed only once it has actually exited.
- Fix (ui): **a refused plugin action lands under the row** (#880). Enable, disable and uninstall caught their errors and ignored them outright, and the update path dropped everything it did not recognise. The refusal now appears under the row and in the detail sheet, which is where uninstall lives. The case that exposed it: renaming a personal package's GitHub repository. GitHub redirects the old name, so the old package id keeps advertising an update that can never install, and the server's explanation never reached the screen.
- Maintenance (plugins): **six MQTT integrations shipped the same connection fix** (#891, and one report worth reading, `sowel-plugin-zigbee2mqtt#19`). A broker not yet reachable when Sowel boots is an ordinary startup race, but it left the plugin frozen on "disconnected" for its whole lifetime: device data stopped at the first retained message and orders were never dispatched, until the container was restarted. The subscriptions issued on the closed socket were never retried either, and since the client uses clean sessions that loss also happened after any later reconnection, not only at boot. The same file lived in six repositories, five of them byte for byte, so all six are released: zigbee2mqtt 2.7.1, somfy-rts 1.1.1, tasmota 1.0.7, shelly_mqtt 1.2.3, displays 0.2.2, apsystems 0.1.1. Update them from the plugins page.
- Maintenance (ci): **two gates moved to where they can still be answered cheaply** (#872, #886, #892, #893). A missing specs-index row used to fail at the tag, charging a release for a gap the author could have closed with one table row: v1.64.0 and v1.65.0 were both blocked that way, and both tags had to be force-updated. That half of the check now runs on the pull request, in both indexes, and prints the row to paste in the right language. The other gate is new: nothing verified that a registry entry's SHA256 was the hash of the tarball GitHub actually publishes for the version beside it, and a wrong pair breaks the install on every instance about an hour later, once the CDN has propagated. A bumped entry is now checked against its published asset, hash and manifest, on the pull request that bumps it. The release procedure itself was two checks behind what CI enforces, and now runs the same set (#894).
- Thanks to @computingify (#880).

---

## 1.66.x: What the engine could not say

### v1.66.0 — 2026-09-01 { #v1-66-0 }

Three features. The energy breakdown assumed that two clamps never measure the same current, when on a switchboard they can. Opening a gate for fifteen minutes was something no equipment could express, so three recipes each kept their own clock and already disagreed about when to cancel it. And a Dashboard card printed what a click would do, and did nothing when clicked.

- Feat (energy): **a meter can declare that it sits inside another one** (spec 173, #873). The by-usage breakdown splits the household total into slices and calls the rest "other", which holds only while the submeters are disjoint. The case that raised it: a guest house measured by one clamp, and its water heater, fed from that same board, by a second one. Both enrol as submeters, so the heater's kilowatt-hours landed in two slices and the residual lost the same amount, 2.09 kWh double-counted out of a 12.3 kWh day on one night cycle. Nothing could be configured around it: the only levers were deleting the measurement or switching off its historisation, a wrong number traded for a lost history. An equipment now carries `meteringParentId`, "my consumption is already counted by that meter", and the breakdown renders each parent minus its _direct_ children, which is what makes a chain add back up: for A ⊃ B ⊃ C, A−B plus B−C plus C is exactly A. The live donut on the same page follows the same rule, a child with no live reading subtracting nothing rather than spending "we do not know" as a number. What does not change is every place a meter is read as a sensor: the equipment card, the cumulative counters, the history API and the zone aggregation keep the raw measurement, because a card contradicting its own sensor would be worse than the bug. Only the partition subtracts, and it says so, "net of its submeters". The picker never offers an option that would fail, the route refuses a cycle by walking the graph the declaration would create rather than the pair, and deleting a parent clears the declarations inside it.
- Feat (equipments): **the engine holds "act now, revert after N"** (spec 174, #875). Nothing could express it, so every instance of it was a recipe holding its own clock: motion-light, state-trigger-light, delivery-gate, three copies of one deadline with three sets of cancellation rules. An equipment now carries at most one revert the engine owes it, and when. The action stays an ordinary order, inheriting inversion, value resolution and delivery confirmation untouched; what is added is the one thing that was missing, something that remembers across a restart that the gate in the yard is open. The deadline is a row and not a timer in memory: one still ahead is re-scheduled on its remainder at boot, and one that passed while the engine was down fires on the way up, that outage being the case the feature exists for. Four rules apply. A revert done by hand disarms the window, because firing later would undo the user's own hand. A second arm of the same action moves the deadline and dispatches nothing: "open again", from somebody looking at an open gate, means "give me more time". A revert that could not be sent raises an alarm and stops, the engine having no way to know whether a second send would put the equipment back or act on it again. And deleting the equipment takes the deadline with it. The command is configured per equipment by an administrator and armed from the equipment page, from a second tile pinned beside the ordinary one, or from the compact row, all three rendering one countdown that reads the engine's deadline on every tick rather than counting down from a number captured when the page opened. An equipment is only eligible if it carries both the order and a state reading tied to it: without one, a revert done by hand could never disarm the window, and the deadline would act on an equipment that has moved since.
- Feat (ui): **a click anywhere on a recipe tile fires its control** (spec 171, #868). Spec 169 gave a recipe instance a Dashboard tile and left the whole card inert: the only thing that acted was the pill at its foot, on a card that said "Ready — one click opens the Gate for 15 min". Every other widget on that Dashboard has actuated on a card click since spec 098. A tile rendering exactly one control now fires it from the whole card, same cycle and same next value, with the pill still there for anyone who prefers to aim; two controls and the card stays inert, since it would have to guess which one, and so do zero controls, a disabled instance and edit mode. Because that turns a 240 px square into a gate opener, the recipe declares what should be asked first. Reaching for `tile.confirmFrom`, naming the equipment slot the control actuates, is the answer that scales: that equipment's own "Confirmation before action" then decides alone, so the question is answered once, on the gate, for every surface that actuates it, and a user who turned the guard on for their Portail no longer gets a tile that fires on a tap. Where no equipment can be derived, a boolean slot named in `confirmParam` lets the instance decide, and `tile.confirm` remains the package's default for an instance never asked. On mobile the guarded card opens the spec 146 slide-to-confirm sheet naming the position it is about to switch to; the pill is never guarded and desktop never confirms, a small target and a mouse click being deliberate already.
- Feat (ui): **two workshop icons, and a printer that shows which of its four states it is in** (#876). A smart plug in a workshop most often drives a compressor or a 3D printer, and the picker had a shape for neither, so both wore a wall socket. The printer is off, powered and idle, printing, or in fault, and the last one is what a plug on it is watched for, so it takes a state rather than a boolean: the fault reads as a badge and not as a colour alone, so it survives a colour-blind eye and a 48 px picker cell.
- Maintenance: the agent guide asks for short, ordered answers in the terminal (#877).
- Thanks to @computingify (#868, #873, #875, #876).

---

## 1.65.x: A total, and the readings it refuses

### v1.65.0 — 2026-08-31 { #v1-65-0 }

The zone header gets one more number, the power its meters measure, and most of the work here went into deciding what may enter it. A clamp that stopped reporting keeps its last value, and a stale `0 W` reads as an appliance that is off. Three of the four changes are about that, and the fourth lets a personal package be updated from the top bar panel.

- Feat (zones): **a zone totals the power its meters measure** (spec 170, #866, #867). A zone could say how warm it is and whether anyone is there, but not how much this part of the house is drawing, although every watt of the answer was already in the engine. The case that surfaced it: a guest house metered by two clamps, one on the flat's own feed and one on a hob fed from the main board, so two equipments in one zone that nothing could add together. No single equipment can carry both readings, a binding alias being unique per equipment, and charts have no arithmetic between series. The zone header now carries a power pill summing the zone and all its descendants, through the same accumulator merge the water flow total already used. What may enter that sum is decided by rules the engine already applies elsewhere rather than by new ones: the grid total and the production meters never count, since that is exactly what separates a submeter from a house balance in the energy breakdown, and a reading past its freshness budget is dropped rather than counted as zero. A zone with no meter shows no pill, which is not the same as a zone whose meters all read `0 W`, and a clamp mounted backwards is summed as it reports, negative, because a negative total is a wiring fault worth seeing. The first implementation carried three defects, fixed in the same release (#867). A Legrand NLPC meter has no `power` channel at all, its live reading being `demand_5min`, so summing `power` alone read nothing and the meter dropped out of the total while its own card kept printing live watts. The freshness rule had no clock: the aggregator recomputes only when an equipment reports, and a clamp that went quiet reports nothing, so in the exact case the feature was written for, a zone holding two meters and nothing else, the total stayed frozen at its last value indefinitely. A 60 s tick now re-judges the zones that carry readings. And the sum is rounded to whole watts: tenths were never displayed, but they made sub-watt jitter on an idle plug publish an event up the whole chain of parent zones on every meter report in the house.
- Fix (ui): **an outdated wattage is no longer drawn as a live measurement** (#865, issue #839). Eight render sites across five files printed watts without ever consulting the age of the reading. The engine's own `stale` flag cannot answer that question, and deliberately so: the electrical window applies only to declared meters, because a tight window on a steady load would flag a healthy appliance as degraded on every reporting cycle, so a water heater carrying a power channel reports `stale: false` however old its value is. Measured on production: 560 W drawn and `0 W` displayed, the reading 944 s old, and a wood stove carrying a value 124 days old. The rule already existed and already served the live breakdown and the submeter feed; what was missing was a way for the tiles to ask it. They now do, and a reading that cannot be presented as current is replaced by a dash with its age beside it rather than by a number. Two sources get a looser budget because they cannot be fresher by construction: a `demand_5min` power is already averaged over five minutes, and the one solar integration in the registry delivers on a 300 s Tasmota cadence.
- Fix (ui): **a personal package updates from the top bar panel** (spec 172, #869). A package installed from your own GitHub source is only updated after you re-pin the fingerprint of the new version, which is the guarantee spec 136 exists to give. The updates panel offered an Update button for those packages, then printed the server's refusal as a raw error code in red, because it did not know how to raise the fingerprint dialog. The only way through was Administration then Plugins, so the panel built to be the one place updates happen was the one place a personal update could not. The dialog moves out of the Plugins page into a shared component and both surfaces raise the same one. The gate itself does not move: a new release is new content, and its fingerprint is still confirmed per version. What changes is only where the question can be answered.
- Maintenance (docs): fourteen screenshots refreshed across the documentation, an English page that was showing French, and one leak the anonymised fixtures had missed (#863, #864).
- Thanks to @computingify (#866, #869).

---

## 1.64.x: What the test suite cannot see

### v1.64.0 — 2026-08-30 { #v1-64-0 }

Four of the five changes here were shaped, or corrected, by looking at them on a phone. A five-day strip passed every component test and crowded the tile it was added to. A confidence rule had a computed height of zero and painted nothing, which jsdom cannot see because it computes no layout. A slide-to-confirm could not be completed with a thumb.

- Feat (ui): **the forecast tile qualifies tomorrow, and the five days sit behind a tap** (spec 168, #850, #851, #857). The dashboard tile showed tomorrow and nothing else, so the confidence the weather plugin has published since 2.0 was invisible on the surface where the forecast is actually read, and nothing said there was more behind the card. The tile now carries the same confidence pill as the panel and the equipment page, centred at its foot, and a tap opens a panel with the five days as columns: day, condition, maximum, minimum, wind, and each day's pill. Nothing appears when the plugin cannot qualify the day, because a grey badge reading "not qualified" spends the foot of a 212 px card saying nothing and is one more thing to mistake for a verdict. The first design shipped in this same release was a five-day strip under the summary and one vertical row per day in the sheet; seen on a real phone against production data, neither held, and both were replaced rather than kept. Two defects only the browser showed: the confidence rule had `box-content` zeroing its height, so `background-clip: content-box` had nothing to paint, and the confidence slots sat on three different baselines because a day with no verdict has nothing under its separator. The panel is now clamped to five columns rather than trusting the feed for its count: its paddings, type sizes and the slot reserved for the pill are tuned for exactly five across a 390 px sheet, and a plugin publishing seven days would have produced 46 px columns with the pill wrapping out of the slot held for it. The clamp drops from the far end, a forecast being least sure furthest out. Also fixed: a `NaN` published by a plugin passed the `typeof value === "number"` gate and rendered as the literal `NaN`, on the equipment page too.
- Feat (recipes): **a recipe package can declare a Dashboard tile, and an instance can be pinned beside the equipment it acts on** (spec 169, #853, issue #852). The declaration belongs to the package: an icon from a closed set, which state keys carry the summary and the countdown, and which actions get a control. A definition without a tile is never listed in the picker and cannot be pinned, because most recipes have nothing worth watching at a glance and the core should not hand them a surface their author never designed. The rendering is not new: the instance row already turns `state.summary`, `state.timerExpiresAt` and cycle actions into a status line, a live countdown and a mode pill, and the same descriptor now reaches a second surface reusing those components rather than reimplementing them. Recipes already publishing those keys gain a tile by adding one field, and not before. A package that stops declaring a tile does not lose the user their widget: it renders as unavailable, since deleting someone's dashboard layout because a third-party package changed its mind is the worse answer.
- Fix (ui): **the live energy page says which meter is frozen, instead of flagging the whole page** (#859, issue #854). The banner was raised from the spec 116 equipment status, a verdict on the whole meter that turns degraded when any streaming binding ages out, voltage and current at five minutes and energy at ten included. The flow diagram draws none of those. On the reference installation the production meter alone flipped online and degraded twelve times in twenty minutes, and the page answered each time with one anonymous "live data stale" sentence, over a grid figure that was updating once a second. The freshness question is now asked of the power readings the diagram actually draws, through the classifier the submeter breakdown and the `?role=submeter` feed already share, and the answer is one line per affected source with its own age: "Production: reading frozen for 3 min", with no grid line at all when the grid is fine. A meter degraded only by a reading this page never shows raises nothing. The page also gains the clock the breakdown already had, because a meter that goes silent sends no event and nothing would otherwise re-render the page at the moment its reading ages out.
- Fix (ui): **the gate confirmation slide fits a thumb** (#860, issue #858). The control filled the sheet, so on a 393 px phone it was a 353 px track with 295 px of travel, starting in the bottom-left corner of the screen: the point farthest from the thumb of the hand holding the phone, on a control whose whole purpose is one-handed use standing in front of a gate. The track is capped at 260 px and centred, so the knob starts at x=72 instead of x=20 and the sweep is 202 px, and the sheet sits 134 px off the bottom edge instead of 88. That height is bought with content rather than with empty space: growing the sheet and floating it off the bottom were both tried on the device and both read as a hole in the layout, so the cancel became a real button instead of a text link, deliberately narrower and lighter than the slide. Travel is derived from the rendered width, so the confirm threshold, the progress fill and the knob all followed the cap; the label did not, and it now takes whichever half the knob is not occupying rather than starting underneath it. A partial drag still snaps back and actuates nothing, which is the whole point of spec 146.
- Maintenance (specs): the UI redesign mockups moved into the spec that owns them (#856).
- Thanks to @computingify (#853).

---

## 1.63.x: A gate that only checked the spelling

### v1.63.0 — 2026-08-30 { #v1-63-0 }

The main fix is a privilege escalation that had been shipping for some time. The rest of the release is five defects of the same kind, where a guard existed, was believed to hold, and did not: a backup guardrail that could never fire, a stale reading presented as a live measurement, a release published without an image half the fleet could pull, and a whole tier of tests asserting on values the engine cannot produce.

- Fix (auth): **an authenticated non-admin could read every admin-only endpoint by percent-encoding one character of the path** (#836). Seven route files gate an admin surface with a hook comparing `request.url`, the raw request target. The router percent-decodes before matching, so `GET /api/v1/%62ackup` reached the `/api/v1/backup` handler while the hook saw a string it did not recognise and let the request through ungated. Nothing stood behind it for reads: the global role gate only inspects `POST/PUT/PATCH/DELETE`, so an admin-only `GET` had that hook as its only protection. Measured against a real router with a `standard` identity, the response body came back. What was exposed is the set worth protecting: the full system export, the server log, the settings map, MQTT broker credentials, notification channel tokens such as a Telegram bot token, and the user list. Mutations were never exposed, because the fail-closed global gate catches those whatever the spelling. The comparison now decodes once, which is what the router does; decoding until stable would be worse than the bug, since it would make the hook see a path the router never will and turn a 404 into a 403 on a route that does not exist. Four of the hooks also matched on a bare prefix, which would have gated a future sibling such as `/api/v1/users-export`. Every gate is now driven through a real router in the suite, asserting both that a non-admin is refused however the path is spelled and that an admin is still served, so the fix cannot pass as a blanket denial. Found while reviewing an unrelated schema conversion that had copied the same hook pattern.
- Fix (backup): **the restored-data guardrail could not fire on a restore, which is how production data normally arrives somewhere it does not belong** (#830, issue #790). The guardrail compares the instance id stored in the settings table, which travels inside backups by design, with the `.instance-id` marker beside the database, which is meant to describe this deployment. The marker was in neither exclusion list, so the export copied it into the archive and the restore wrote it back: both halves of the comparison came from the same deployment and the takeover was structurally always false. Restoring a production archive onto a second machine therefore produced a fully armed instance sharing the origin's MQTT client id, OAuth grants and notification channels, which is precisely the incident the guardrail was built after. Restoring your own backup on the same instance is unaffected and is pinned by a test, since that is the case the change could plausibly have broken. A deliberate shadow run keeps no prompt: it is a copy of production data by definition, the shadow gates already hold it inert, and confirming would stamp the origin's identity onto the shadow's marker.
- Fix (ui): **a submeter reading was presented as a live measurement whatever its age** (#833, issue #744). The consumption breakdown built its whole from the grid and solar meters, refreshed every few seconds, and its parts from whatever each plug last said, at full weight, however old. Measured on production: a water heater drawing 560 W was displayed as 0 W because its clamp had last reported sixteen minutes earlier, and a wood stove was contributing a reading 124 days old. The failure is quiet, since a stale `0 W` reads as "this appliance is off", which is a perfectly plausible thing for a water heater to be. The binding's own staleness flag cannot carry this: the engine applies its electrical window only to declared meters, on purpose, because a steady load stops producing updates and a tight window would flag a healthy appliance on every reporting cycle. A row past its budget now reads "reading outdated" with its age and contributes nothing to the total, the residual or the donut; it stays in the legend, so the missing reading is visible. The budget is two minutes for a declared meter and ten minutes otherwise, twice the slowest cadence any supported integration polls at, so a healthy appliance on a five-minute poll does not flicker in and out. The shares are also computed from the values actually displayed, so the figures on screen no longer contradict each other.
- Fix (api): **the submeter feed the energy display consumes now says whether a reading may be drawn** (#840, issue #832). The same stale readings shipped there unqualified, and a client cannot work a reading's age out for itself without restating the rule. The rule moved to a shared module and both surfaces call the same function: a rule restated per surface is how the breakdown and the arbitration card came to describe one appliance in two contradictory ways. Each entry carries `powerReadingCurrent`, additive so an existing client keeps parsing what it parses today. The energy display's firmware lives in its own repository and needs a change to read it. Equipment cards remain, tracked separately.
- Fix (ws): **free-form strings on the shared system topic are stripped for non-admin clients** (#835, issue #651). `system.error` and the two update events carry operator-facing prose assembled at the call site, on a topic every authenticated client subscribes to by default. No secret flows there today; what this removes is the dependence on every future author remembering. The event is still delivered and its structured fields survive, so a non-admin watching an update still sees the overlay. Alarm text is deliberately not redacted and the reason is now written down: it is rendered as the fallback for alarms with no translation key, so redacting it would blank the header issue banner, and it would close nothing while the activity feed mirrors the same prose on a topic every role may subscribe to.
- Fix (backup): **an archive could carry an entry its own restore would refuse** (#838, issue #829). The export and the restore derived a file's extension by different rules, so any `data/.<name>` entry skipped the extension whitelist entirely, at any depth, and the two dotfile entries in that whitelist had never matched anything. One derivation now serves both. Tightening the restore alone would have reversed the asymmetry rather than closing it, so the export is held to the same list and names what it leaves out, and a restore reports how many entries it refused instead of leaving that in a log line.
- Fix (ci): **an arm64 build failure published a release nobody could install** (#831, issues #764 and #638). The Release job declared the manifest promotion among its dependencies but never checked it, and the updater polls the GitHub Release rather than the container registry, so every Raspberry Pi would have been told an update was available and every pull would then have failed. Worse than the report: the amd64 job also pushed `:latest`, which `docker-compose.yml` pins, so an arm64 failure repointed it at an amd64-only manifest and the next pull would have failed outright rather than merely showing a phantom update. The Release is now gated on the manifest, `:latest` is published only once both architectures are merged, and a withheld release turns the run red instead of leaving a green run with a grey job. A dispatched tag can no longer publish a Release for a version that has no images. Workflow inputs no longer reach a shell script directly.
- Fix (backup): **an equipment name containing a backslash corrupted the InfluxDB half of a backup** (#844). Line protocol escapes with a backslash, and the tag escaper handled the comma, the space and the equals sign but not the backslash itself, so a name ending in one was written verbatim and the parser read the separator that followed as escaped: the tag swallowed the comma and the rest of the line was misread. Tag values carry equipment and device names, so this is whatever the household typed reaching a format with its own escaping. Found while triaging the code-scanning backlog, where two of the three candidates turned out not to be bugs at all: a request body cannot carry a `__proto__` key past the JSON parser, and a computed key in an object literal defines an own property rather than reaching the prototype setter. The same change takes checked-in build output and the operator scripts out of the scanner's scope, which removed a third of a 72-alert backlog that was reporting minified third-party code back to us and failing unrelated pull requests.
- Fix (packages): **a package id and a repo reference are checked where they become a path and a URL** (#845, #847). A package id reached `resolve(pluginsDir, id)` unchecked and the result was handed to `rmSync({ recursive: true })`, `rename()` and `cpSync()`, so an id of `../../etc` would not merely have read the wrong file. `getPackageDir` was already meant to be the one place an id becomes a path, but six call sites bypassed it with their own inline resolve, including install and uninstall. It now states what an id may be and then proves the resolved path stays under the packages root, because the two checks fail differently. The format allows underscores, which is not a detail: `panasonic_cc`, `legrand_energy`, `mcz_maestro` and `netatmo_weather` are real registry ids, and the lowercase-and-dashes rule that seemed obvious would have refused to load four shipped plugins. The same value also reached the path of an authenticated request to GitHub, so one checked constructor now builds that URL. `restoreFromFile` had the same gap in blacklist form, refusing `/`, `\\` and `..` while missing `.`, which resolved to the backups directory itself; it states what a filename may be instead, and refuses a path rather than quietly reading its last segment.
- Maintenance (ci): **third-party actions are pinned to a commit and every release job declares its permissions** (#846). The publisher of an action can move its tag, and these run with package-write rights. The cost is giving up automatic patch updates, which is acceptable because the dependency bot already proposes the new commit weekly, so the update becomes a diff somebody reads. Three jobs inherited the repository default token scope and now take the least they need, one of them nothing at all.
- Maintenance (ci): **test files are typechecked, and the 75 errors that hid there are fixed** (#842, issue #834). The compiler configuration excluded every test, so a test could assert on a type that does not exist and the checks stayed green. Three were exactly that: a filter proven against two event types removed from the engine, a debounce armed by a payload shape the bus cannot produce, and seven route files asserting that a role which has never existed is refused, while the one real non-admin role went untested. The rest is drift, each naming the type that moved under the test. No test behaviour changed, and the gate is blocking from the start because the count is at zero and the point is to keep it there.
- Fix (ui): **the Live page has one heading shape, and the flow diagram has a heading at all** (#848, issue #818). Four cards carried three different headings and one missing: the phase and consumption sections at one size with no icon, the arbitration card at another with an icon and a hint, and the flow diagram, the first thing on the page, unlabelled. The arbitration card read best, so its shape was extracted and used by all four rather than copied, which is how they came to differ.
- Maintenance (api): **the last hand-rolled request bodies are schema-validated** (#837, #841, issue #597). Widget, tariff and plugin bodies were deferred because they are conditional or nested; existence lookups stay in the handler and keep their original status, since converting a shape check is not a reason to renumber an answer a client may depend on. Running the same request bodies through both the old and new validation, and diffing the answers, is what kept the conversion honest: it caught a fractional weekday that no day could ever equal, a slot bound that accepted any truthy value, and a price of infinity that was silently stored as null and poisoned every cost computation until someone re-saved the form.
- Maintenance (docs): the documentation currency gates from spec 167 land alongside a sweep that corrected the architecture reference against the code, retired a French data model describing another product, and completed the specs index (#817, #819 through #827). The plugin registry tracks zigbee2mqtt 2.7.0 and pool-pump-schedule 1.8.2 (#816, #828).

---

## 1.62.x: What never happened, and never said so

### v1.62.0 — 2026-08-29 { #v1-62-0 }

Two of the three headline changes are about the same shape of defect: the engine did something, or failed to, and nothing on screen said so: an order dropped because its integration was not connected yet, and a plugin's new data sitting on a device without reaching the equipment.

- Fix (equipments): **an order issued before its integration is connected is no longer lost** (#812, issue #702). Recipe instances went live roughly ninety lines of boot before `integrationRegistry.startAll()` had connected anything, so their first orders were dispatched at integrations that could not carry them. Each failed with "Integration not connected" and was dropped: the recipe advanced its internal state as if it had acted, and nothing brought the device back in line until the next trigger, which for a schedule-driven recipe is hours. Two per boot on the reference installation, in every retained log file. Most were comfort setpoints the next evaluation re-applies, but one was a pool pump OFF, which is the exact failure class of the incident that produced spec 141. Investigating showed the boot window was one symptom of something wider: the guard that refuses to dispatch at a disconnected integration threw before the order outcome was emitted, so neither `equipment.order.executed` nor `equipment.order.failed` reached the bus, and the order confirmation tracker, which exists precisely to model "the order did not land", was blind to this whole class at any time of day. A mid-afternoon MQTT drop lost orders the same way. The fix is two-layered, because either half alone leaves a hole. Recipe instances now start at the very end of boot, behind a bounded wait on the integrations reporting connected, which removes the case that fired on every single restart; only running-instance state waits, since the API has been listening and the recipe packages loaded well before, and the cap means one unreachable cloud integration cannot hold every automation. Whatever still slips through is now held and re-dispatched once when that integration connects, within a window deliberately far tighter than the existing one-hour device-reconnect retry: a schedule-driven command replayed long after its slot would be worse than the one that was lost. Callers still receive the same error they always did, so no installed recipe package changes behaviour. That replay needed a signal that did not exist: `system.integration.connected` was in the event union and plugins were allowed to emit it, but nothing in core ever did, so no consumer could depend on one. The registry now derives it by sampling plugin status, which also covers a plugin that drops and recovers between two samples. A held order stays silent for a grace period before it is surfaced, because the integration is normally back within seconds and alarming on the failure itself would push a failure and a recovery notification per held order on an ordinary restart.
- Feat (equipments): **the values a plugin starts publishing after binding time are now offered, instead of staying invisible** (#813, issue #707). Auto-binding runs once, when an equipment is created. A plugin update that begins publishing new keys creates the device rows at discovery, but nothing revisits an equipment bound before those keys existed. Weather Forecast 2.0.0 published seven new points: the device showed thirty-two, the equipment kept its twenty-five bindings, and the card rendered exactly as before. The only remedy was the device selector, which removes every binding and rebuilds, losing custom aliases and per-binding historization, so owners added the keys one at a time, having first guessed that this was what was needed. Rebuilding automatically was considered and rejected: `data_bindings` records only what is bound and keeps no trace of what was deliberately unbound, so an automatic pass cannot tell a genuinely new key from one the owner deleted, and would become "Sowel puts back what you delete, once per plugin update". Making the trigger a user action removes the need to track that at all, and with it a table, a migration and a detection loop. The bindings section now reports what the devices publish that the equipment is not bound to and offers the list, everything checked, with unchecking as the way the owner keeps the decision; nothing is written before the confirm. Two things the proposal gets right that a plain difference would not, both found in review. On a multi-channel device the equipment owns one functional channel and which one is recorded nowhere but in its own bindings, so the channel is inferred from what is already bound: offering the default first candidate would have put a foreign relay's state and command on the equipment, the cross-channel pollution spec 150 exists to prevent, and left a count that could never reach zero for anyone bound to the second channel. And a point already bound under a renamed alias is skipped before an alias is allocated, so a second temperature sensor is offered `temperature` rather than `temperature_2`, which matters because the zone aggregator folds only the exact alias into the room average. Historization is resolved through the rule the history writer itself applies, moved to a shared module rather than restated in the interface, so the list marks what would start being recorded and counts it before the confirm. Until now, recording started silently. Forecast bindings are excluded by that rule, and the list says so.
- Feat (energy): **the arbitration roster fills the need on every row, and says why nothing is starting** (#809, issue #807). The Need column was filled for a pending claim only, so on a typical installation three rows out of four rendered a dash and read as missing data. That was the contract rather than a bug, but two things were wrong with it: what a load takes to start is a property of the load, true whether it runs, waits or sits idle, and blanking it hid the only place the engagement margin was ever visible. And the question a user actually asks in front of that table, why nothing is starting, had no answer on screen although the engine already computed the reason and rendered it nowhere. A gap column now shows it.
- Feat (ui): **the plugins list is rebuilt as a compact row with a detail sheet** (#805, issue #749). On a 390 px viewport the plugin name did not truncate, it disappeared: the action block was horizontal and refused to shrink, so it pushed the name out of the row entirely. The row is now compact and the detail moves into a sheet, which also gives the bulk update banner somewhere to live.
- Fix (ui): **the energy pages are no longer pinned to French** (#808, issue #730). The period selector existed twice, in the history and energy folders, as the same component, and only the Analyse copy was ever translated. The energy copy also pinned its date formatting to `fr-FR`, a literal repeated sixteen times, so an English user reading their own consumption got French headings and French dates.
- Fix (ui): **the alarm banner is worded in the reader's language** (#811, issue #720). The banner showed each alarm in whatever language its string happened to be written in. Low-battery alerts were composed in English, twice over, on the engine side and again in the interface; a failing integration was composed in French, both by the plugin raising it and by the block that restored it on reload. Whichever language the reader had chosen, some part of the banner contradicted it. The plugins' own poll-failure alarm was re-worded in the same pass.
- Maintenance (deps): **pino 10, and no worker thread for a logger that writes nothing** (#799). Held back because it did not fail the suite, it hung it: about twenty seconds became nine hundred and thirty-four, and one test file sat at over two thousand seconds at zero percent CPU. Blocked rather than busy, which pointed at worker threads rather than at anything pino 10 changed semantically. A silent logger now skips building a transport worker at all.
- Maintenance (deps): **suncalc 2, with the conversion rewritten** (#802, issue #674). Four separate changes in one major, each failing in its own way, so the conversion was rewritten rather than patched, and pinned.
- Maintenance (ci): **the development toolchain is grouped into one proposal per ecosystem** (#798). Excluding linters, the formatter and the compiler from the library groups was right, since a tooling bump fails checks on unchanged code and inside a library group that failure blocks every unrelated update. It also produced a stream of single-package proposals. They are now one per ecosystem.
- Maintenance (dev): **the Node version developers get is pinned, not just floored** (#804). The manifest declared a minimum, which was read as permission: a machine on Homebrew's plain formula sits on an odd-numbered line that never becomes LTS, so it ran a runtime nobody else in the pipeline uses.
- Maintenance (deps): **the interface moves to eslint 10** (#797), catching up with the backend. The four packages peer-lock to each other, so none of the individual proposals could install on its own; bumped together they resolve cleanly, with no runtime dependency touched. Type definitions for the backend follow (#800, #801).
- Refactor (ui): **the equipment type metadata moves into its own module** (#803). A module exporting both a component and something else loses fast refresh, so an edit there reloaded the page instead of preserving state.
- Tests (core): **the shutdown guard is bounded to the closure itself** (#795), adopting the technique from @alpitux's own fix for the same defect, which was open thirty-seven minutes before the guard was written and had not been looked at first.
- Docs: **the plugins detail panel and the bulk update banner are described** (#806), and the technical documentation catches up with this release: the integration lifecycle now covers the connection transitions the registry emits and what rests on them, and the plugin development guide says plainly that a new data point does not reach existing equipments on its own, where the owner picks it up, and why renaming a key is worse than adding one.

## 1.61.x: Off an end-of-life runtime, and a clean audit

### v1.61.0 — 2026-08-28 { #v1-61-0 }

This is a maintenance release, with no feature and no behaviour change. It has its own version because Sowel had been running on a Node that stopped receiving security patches four months earlier.

- Maintenance (core): **the runtime moves from Node 20 to Node 24, the active LTS** (#761, #768, #778). Node 20 reached end of life on 2026-04-30, so every instance had been running an unsupported engine since then. That outranks any single dependency advisory, because it is the thing everything else runs on. The move went to Node 22 first, then straight on to 24: Node 22 is an LTS but entered maintenance in October 2025 and ends on 2027-04-30, so landing there would have meant scheduling the next migration almost immediately. Node 24 runs to 2028-04-28. The line that actually decides the production runtime turned out not to be either `FROM node:` in the Dockerfile, but the NodeSource call in the third stage, which is a plain Debian image chosen for Python 3.13: bumping only the two `FROM` lines would have shipped an unchanged runtime with every check green. Node 24 forced one dependency along with it. `better-sqlite3` 11 compiled fine against Node 24 and passed every smoke test, then crashed ten of the test suites in worker teardown: its `Statement` destructor removes an environment cleanup hook after the environment is gone, which Node 22 tolerated and Node 24 asserts on. That is a teardown-order bug, invisible to anything short of running the suite, and it is exactly why the migration is verified by CI rather than by hand. `better-sqlite3` 13 fixes it, brings SQLite 3.49.2 to 3.53.4, and rather than deferring the same problem to the next Node major, it removes the category: version 13 abandons `prebuild-install` for N-API prebuilds, so the binary it ships is no longer bound to a Node ABI version at all. That also takes twenty-three packages out of the production tree, the entire download chain the old build helper needed. The move also crosses OpenSSL 3.0.19 to 3.5.7, which was treated as the real risk rather than the native modules; outbound TLS was checked against every endpoint the engine calls, and the reference installation's MQTT brokers turned out to use no TLS at all.
- Maintenance (backup): **the backup writer moves to archiver 8** (#752). Not a drop-in bump: archiver 8 removes the callable factory entirely, so both call sites now construct the format class directly. Because this is the code that produces the archive you would restore from after a disaster, it was verified rather than assumed: a real export and restore round trip against a copy of a production database, comparing a content hash of every backed-up table rather than a row count, since a writer that mangled values while preserving cardinality would pass a count check. All thirty tables came back identical. A test was added that reads the exported archive back with an independent unzip implementation and pins the compression method, so a future major cannot report success while writing an archive nobody can open.
- Maintenance (deps): **the frontend build moves to vite 8 and the test runner to vitest 4** (#750, #751). vite 8 replaces rollup with rolldown, so the bundle was compared rather than trusted: slightly smaller, same PWA precache set, and the built page was driven in a browser against real data to confirm it renders. vitest 4 removed the option the UI suite used to route component tests to jsdom, so the two tiers are now expressed as projects; test counts were checked on both sides of the change so the rewrite could not silently stop collecting a tier.
- Security (api): **the rate limiter can no longer be bypassed over IPv6** (#783). `@fastify/rate-limit` counted requests against the raw client address, so anyone holding an IPv6 prefix could rotate through addresses inside their own range and never reach the limit. Version 11.2.0 keys on the /64 prefix instead. There is no fix on the 10.x line, which is what forced the major. The endpoints this guards are the ones that matter, since login and multi-factor verification each carry a tighter limit of ten requests per minute on top of the global one. Sowel does not sit behind a trusted proxy, so the exposure was to direct IPv6 clients rather than to anyone able to forge a header.
- Maintenance (deps): **the remaining major upgrades** (#661, #771, #780, #781, #782, #786, #787). `@fastify/cors` 11 narrows a default set of allowed methods that Sowel already overrides explicitly, so nothing changes for it. `lucide-react` reaches 1.0, which removes the brand icons: every one of the one hundred and sixty-four icons the interface uses was checked against the new package before the bump, and the icon picker resolves through a static import map rather than by name, so no value stored in a dashboard can point at an icon that no longer exists. `@vitejs/plugin-react` 6 drops Babel outright, because Vite 8 performs the refresh transform through Oxc: eight packages leave the tree and the bundles come out identical byte for byte. The rest is lint and test tooling, where one entry was not cosmetic, since rollup carried a high severity path traversal advisory with no fix below 4.59.
- Maintenance (security): **the backend dependency audit goes from twenty-two findings to zero**, three criticals included (#669, #753, #754, #755, #757, #759, #760, #762, #765, #766). Most of it is ordinary advisory patching. The last four had no automated pull request at all, and the reason is structural: none of them needed a manifest change, so there was nothing for the updater to open a pull request against. Every parent already declared a range that admitted the patched child and the lockfile had simply gone stale, so refreshing those entries was the entire fix. Forcing the versions through `overrides` was measured and rejected: it scored worse on the audit count, and npm offers no safety net for one. A control test forcing a major that violated all three of its consumers' declared ranges still reported no invalid dependency at all, because npm treats an override as rewriting the spec rather than breaking it.
- Maintenance (logging): **dotenv no longer prints a banner on stdout at startup** (#758). Its version 17 default logs a line on load even when there is no `.env` file to read, which is the production case, and production logs are newline-delimited JSON captured by Docker. Hygiene rather than a live bug: the line never reached the file transport or the in-app log viewer.
- Tests (api): **the static file serving and the single-page fallback are now covered** (#763). The block that serves the entire React application had no test, so a green suite said nothing about whether a refresh on a client-side route still returns the application instead of a 404. Fourteen cases, including four traversal shapes.
- Fix (core): **the engine no longer risks crashing on the way down** (#792, reported by @alpitux from testing the release candidate). Four subsystems were constructed at startup and never torn down on shutdown, the equipment status tracker among them. It owns a sixty second tick and a two hundred millisecond debounce, and it stayed subscribed to the event bus for the whole shutdown, so live device traffic kept arming fresh work right up to the moment the database closed. A timer armed just before the close fires just after, and the recompute throws on a closed connection; in the worst observed case the crash handler then failed to log, because the logger's worker thread was already exiting, and re-entered itself for sixty fatal lines. Nothing was lost, since the container restarts itself. The defect had been latent since v1.14.0 and only became reachable in v1.55.0, when the graceful shutdown was fixed to actually run: before that the process exited before it could bite. The fix is one teardown call per subsystem, and a test that asserts the property rather than the instance, since anything the engine constructs that owns a teardown method must be stopped before the database closes. The unit tests on the tracker itself all passed before the fix, which is exactly why the guard checks the wiring instead.
- Maintenance (ci): **the merge gate drops from about 100 seconds to about 70, without dropping a check** (#784). The UI suite was running inside the backend job while the frontend job sat idle, the gitleaks workflow fired on every branch push and produced a duplicate required check, and the backend job cached the wrong lockfile path. Nothing was removed to get there: every check that gated a merge before still gates it.
- Maintenance (release): **a test build no longer moves the `:latest-arm64` tag** (#789). The manual workflow promises it does not touch `:latest`, and on the amd64 side that held, because the tag list is assembled conditionally. The arm64 job hardcoded `:latest-arm64`, so every test build repointed it. Caught while building the release candidate for this version. The multi-architecture `:latest` was never at risk, since it is assembled in a step that was already gated, but a floating tag pointing at a candidate build is a trap for whoever pulls it next.
- Maintenance (packages): **the pool pump and solar water heater recipes are bumped in the registry** (#748, #788).

## 1.60.x: Describing a load that has no meter of its own

### v1.60.0 — 2026-08-27 { #v1-60-0 }

- Feat (energy): **a recipe can now tell the arbiter whether its load actually needs current** (spec 166). Since v1.59.0 the ribbon can say that a granted load is consuming nothing, but only from the load's own power measurement, which leaves every unmetered load permanently described as "granted" however long it sits idle. On the reference installation that is two of four arbitrated loads: a pool pump exposing only an on/off state, and an inverter pool heat pump driven by a setpoint whose reported state comes from a different device than the one Sowel commands. Reading that relay state was considered and rejected, since it lies on a load with shutdown inertia and says nothing at all about an inverter. The component that knows is the one that asked for the surplus, so a claim handle gains a way to declare it, and the arbiter stays out of the appliance's business: it receives a yes or no and never asks why a pool is warm enough. A fresh measurement always wins, because the declaration says what the recipe wants while the meter says what the appliance does, and the gap between the two is exactly what the previous version was built to show. Two rules came from the review rather than the design: a state the meter has already set is held through a gap in reporting rather than handed back to the recipe, otherwise a load reporting more slowly than the two-minute freshness window flips between the two sources at every gap; and the first contradicting measurement overturns a declaration at once, since on such a load the confirmation window could never mature and a load drawing 2 kW would have read "granted, consuming nothing" for ever. Deliberately not a fault: a heat pump between compressor cycles and a water heater whose thermostat has cut off are both declared needing and measured idle, and both perfectly healthy. Nothing changes for a load with its own meter, and an installation where no recipe declares anything behaves exactly as it did. (#746)
- Maintenance (packages): **the Zigbee2MQTT plugin is bumped to 2.6.0** in the registry, carrying the wire literals of boolean readings added in v1.59.0. (#743)

## 1.59.x: One state for the arbitration surface

### v1.59.0 — 2026-08-27 { #v1-59-0 }

- Feat (energy): **the arbitration card now tells one story instead of two** (spec 165). The card is a roster table above a timeline ribbon, and until now each half decided a load's state on its own: the roster flattened four arrays in the browser and re-derived from their fields, the ribbon replayed the decision journal in the engine. Nothing kept them in step. A water heater holding a grant while drawing nothing read as muted green in one half and a solid "Granted" pill in the other, at the same instant; after sunset a waiting claim read "At rest" above and stayed yellow below. The engine now resolves every load's state in one place and publishes it, the browser renders it, and one vocabulary replaces the three key families that had drifted apart. No arbitration decision changed: not one grant, revoke or reservation differs. (#738)
- Feat (energy): **the ribbon tells a grant that produced something from one that produced nothing.** Every quarter under a grant was painted the same green, so a water heater sat off for a week under an unbroken green band and the surface built to answer "where did my surplus go" could not say that the allocation produced nothing. A quarter where the load held its grant and was measured drawing keeps the current green; one where it held the grant and was measured idle gets the same green at 35 %, muted enough to read at a glance. The measurement is the only evidence used, because a reported relay state lies on an inertial load. Observation only, no control change. (spec 164, #734)
- Feat (devices): **an integration can now declare what a boolean reading looks like on the wire.** Sowel deliberately refuses to guess the polarity of vocabularies like OPEN/CLOSED or LOCK/UNLOCK, since a wrong guess is worse than a visible warning. But it was also refusing on devices that are not ambiguous at all: a Tuya smart plug reporting `child_lock: "UNLOCK"` on an expose that states precisely which literal means on, producing a warning and a raw string in a column declared boolean at every discovery. An integration can now pass the pair it already knows, and the declaration wins over the built in vocabulary. Nothing changes when it is not declared, so the refusal to guess stays exactly where it was. Contributed by computingify. (#728)
- Fix (energy): **the journal no longer accuses a load that draws nothing of ignoring a revoke.** The watchdog had one proof that a load had stopped: grid export rising by half the revoked watts inside the grace window. That proof is worthless for a load that was consuming nothing, and in the evening the export keeps falling for reasons unrelated to the load. On a real installation the water heater, away for the week and drawing nothing, was revoked with the rest and ten minutes later the journal read "did not turn off on request". Worse, the same watchdog marked it unresponsive for twice the grace window, locking an innocent load out of any new grant for about twenty minutes. The watchdog now takes the load's own measurement over the grid proxy, and a load with no evidence either way still falls back to the export proxy, so a recipe that genuinely ignores a revoke is still caught. (#733)
- Fix (energy): **three defects found reviewing the new arbitration surface, fixed before they could reach an installation.** A load claimed before anyone opened the arbiter settings page got a roster row with no ribbon lane under it, the exact divergence spec 165 exists to remove. Dormancy was derived from the raw grid reading and sat in the event coalescing key, so a battery home crossing zero export at night emitted a status event per meter sample, refetching and flickering the card in every open tab. And the read model route's fallback had quietly fallen behind the fields added to it, hidden by an inferred return type. (#740)
- Maintenance (security): **three dependency advisories closed.** `@fastify/multipart` 10.1.1 (two advisories, on the backup upload path, verified end to end against a copy of production data before merging), plus the transitive `brace-expansion` and `serialize-javascript` fixes. (#665, #682, #735)
- Maintenance (deps): **the frontend dependency backlog is cleared.** Fourteen libraries move in one group, react 19.2.8, tailwind 4.3.3, recharts 3.10.1 and the rest, unblocked by a tooltip type migration recharts 3.10 required. i18next 26 and react-i18next 17 land together, along with @types/node 26, globals 17 and lint-staged 17. No behaviour change is expected anywhere; the tooltip formatting is pinned by new tests and the translation rendering was checked against real data. (#737, #739, #668, #659, #656, #666, #670, #660, #736)
- Docs: **an energy monitoring tour on docs.sowel.org**, and the deep dive articles are now reachable from the landing page instead of only by URL. (#731, #726)
- Thanks to @computingify (#728).

## 1.58.x: Knowing when the panels stop performing

### v1.58.1 — 2026-08-26 { #v1-58-1 }

- Fix (energy): **the panel health card now says where its reference stands while it builds.** Observed within an hour of v1.58.0 reaching a live installation: the household backfilled a year of production, opened the health card, and read a generic "waiting for clear midday hours" line. Underneath, the check was working and qualifying days were accumulating, but the reference needs 30 of them since the declared capacity change, and days from before that change describe hardware that is gone. The wait was correct, but the silence about it read as the history being ignored. The card now shows the days it already has and states its progress: how many clear days are in, how many are needed, and since when they count, with the threshold and the cutoff date coming from the server so the display cannot drift from the rules. The building-state chart deliberately omits the dashed reference line: a figure still under construction is not drawn as a standard. (#725)
- Docs: **two in-depth articles on docs.sowel.org**: the surplus arbiter (every setting documented, the decision loop, the failure modes) and panel health monitoring (the measured design and its validation against a real eight-month outage), each in a reader-facing half and a technical half, in English and French. (#723)

### v1.58.0 — 2026-08-26 { #v1-58-0 }

- Feat (energy): **Sowel now tells the household when the solar installation stops performing** (spec 162). v1.57.0 taught Sowel what the array should produce in any given hour; nothing noticed when it stopped. Once a day, measured production is divided by the sunlight that actually reached the panels (plane-of-array irradiance the forecaster already computes), on clear midday hours only (10-16 h local, direct fraction above 0.75, at least four such hours), so a cloudy week is skipped rather than counted as a failure. The day's ratio is compared with what the array has recently shown itself **capable of**: the 80th centile of the trailing 180 qualifying days, not a median. Replayed against a real eight-month single-panel outage on the reference installation, a rolling median covered 7 % of the fault days (the fault fills the window, becomes the reference, and is accepted as the new normal) while the high centile covered 91 % at the same 2 % false-alert rate. Three consecutive clear days more than 10 % below raise one alarm, through the same channel as every other Sowel alarm (notifications, banner, zone activity feed), with the reference frozen at the raise so the fault cannot erode its own baseline; three clear days back above it resolve it. On the replay the detector confirmed the outage in two clear days, held the alert through the winter, resolved it at the repair, and stayed silent through a +1 kWc extension that was declared. The card states its own limits plainly: how fast it can currently see at the rate clear days are arriving (near-dormant in December, and it says so), that it names a fault's size, and never which panel. (#719)
- Feat (ui): **PV monitoring now lives in Energy > Production, its configuration in Settings > Energy** (spec 163). The forecast, its accuracy record and the new health card had all landed on the production meter's equipment page, mixing hourly observation with a once-per-array-change admin act, and hiding "how is my solar doing" behind Equipments while the Production page was a lone bar chart. The monitoring panels now render under that chart, one block per declared meter; the declaration form and the fit-from-history action sit next to tariffs and the arbiter in Settings > Energy; the equipment page keeps what describes the meter as a device. The declared peak power stays visible on the monitoring view, because a stale declaration must be seen where it does the damage, and links, for admins, straight to the section that fixes it. (#721)

## 1.57.x: Knowing what the panels will produce

### v1.57.1 — 2026-08-25 { #v1-57-1 }

- Fix (energy): **the production chart now draws what the meter recorded, even before any forecast can be compared against it.** Reported an hour after v1.57.0 reached a live installation: the chart showed the expected-production curve over an empty past while the meter's own readings sat in the database, plainly known and invisible. The measured line was fed from the forecast-versus-actual comparison, which by design only holds hours where a forecast _issued the day before_ can be paired with what happened, and an installation declared this morning has no forecast history at all. So the line had nothing to draw for a full day, just when a household looks at it most. The comparison figure still counts only paired hours and is unchanged; the line no longer depends on it. (#717)

### v1.57.0 — 2026-08-25 { #v1-57-0 }

- Feat (energy): **an hourly forecast of what your solar installation will produce, to five days out** (spec 160). Sowel already knew what the panels _had_ produced; it could say nothing about what they were about to. The household declares the installation once (tilt, orientation, peak power, one entry per roof pitch) and everything else is measured rather than asked for. Shading in particular is never declared: the model learns it. On the reference installation it came out as 53 % efficiency at 08 h and 61 % at 20 h, which is that owner's trees, and 89 % at the hottest hours, which is thermal derating. The model is deliberately simple arithmetic, a scalar gain plus one coefficient per hour of the day, refit nightly on a rolling 45 days. Measured against three alternatives on 92 days of production data it beat a physical model of the array (158 W of hourly error against 310 W) and a fit over a dictionary of candidate orientations (323 W). Requires **version 2.3.0 of the Weather Forecast plugin**, which publishes the irradiance the projection needs. (#711)
- Feat (energy): **the forecast can be fitted from production you have already recorded, instead of waiting twelve days for it to learn** (spec 161). Learning from scratch needs about 120 usable daylight hours, so a household that had just declared its installation saw a provisional estimate for a fortnight. One action now rebuilds the model from history Sowel already holds. Measured on days the model had never seen: 186 W of hourly error, and 101.7 kWh predicted against 100.1 recorded. The window has to be bounded: the reference installation gained 1 kWc mid-window, and fitted across that date the gain describes neither the array before nor the one after, nearly doubling the error, to 325 W. So the window is the shorter of 45 days and an optional "unchanged since" date, which only the household can supply. Nothing is deleted until a fit has actually succeeded, so a mistyped date cannot cost you the history you had. (#713)
- Feat (ui): **forecast and reality on one timeline.** The expected-production curve and the forecast-versus-actual comparison were two charts stacked on top of each other, showing the same quantity in the same unit on stretches of time that touch: one ends at now, the other starts there. They are now a single chart: the past carries both curves, a marker says where the record stops, and the forecast continues alone. A past hour shows what was actually promised for it the day before, never a value recomputed since, which would flatter the model against its own record. The window reaches back 7, 30 or 90 days. (#714)
- Feat (ui): **the forecast's confidence reads as a colour, not as engineering notation.** `± 0.9 °C` under a temperature tells a household nothing it can act on. Each day now carries a three-level pill (high, moderate, low) with the contributing models named underneath. (#708)
- Feat (activity): **the zone activity feed now records alarms being resolved, not only raised.** It subscribed to `system.alarm.raised` and never to its counterpart, so every incident was told half: a mains outage appeared and never appeared to end. (#709)
- Fix (ui): **a production meter no longer labels the energy it produced as consumed.** The cumulative-energy card never looked at what the equipment was. (#714)
- Fix (ui): **dates and weekdays now render in French for a French household.** Three components compared the detected language against `"fr"` for equality, but the browser reports `fr-FR`; translations resolved correctly while every date beside them stayed American. (#713)
- Maintenance (packages): **the Weather Forecast plugin is bumped to 2.3.0** in the registry, carrying the ensemble confidence, the irradiance series and the 45 days of past irradiance the two features above need. (#715)
- Maintenance (packages): **the NUT community plugin is bumped to 0.2.0.** (#710)
- Maintenance (docs): **a maintainer playbook for triaging dependency updates**, distilled from a full backlog pass: read why a PR is red before acting, bump peer-coupled majors together, and the versions currently held back on purpose. (#690)
- Thanks to @computingify (#709, #710).

## 1.56.x: Knowing how much to trust the forecast

### v1.56.0 — 2026-08-24 { #v1-56-0 }

- Feat (ui): **the forecast card now shows how much to trust its own numbers** (spec 159). Until now it showed one temperature per day with no way to tell a figure the models agree on from one they do not, and a household acting on "tomorrow reaches 34 °C" had no way to know whether that meant 33 to 35 or 29 to 37. The card now prints the uncertainty under each daily maximum and names its source under the row: `AROME 2.5 km`, or `median of 4 models`. A day whose models span 8 °C reads immediately as not actionable, which no single blended number can express. The figures come from **version 2.0 of the Weather Forecast plugin**, which resolves each day across every model that covers the home instead of accepting an undisclosed pick, and derives a genuine rain probability from 51 ensemble members. Until that plugin is updated the card renders exactly as before, so the two can be updated in either order. (#704)
- Maintenance (packages): **a community NUT plugin joins the registry**. `sowel-plugin-nut` exposes the uninterruptible power supplies served by a Network UPS Tools server, the stream shipped by Synology, QNAP, Proxmox and most Linux hosts, and pairs with the UPS equipment type added in v1.53.0. It comes from outside the official author list, so Sowel flags it as a community package and asks for an explicit confirmation at install, showing the archive's fingerprint. It requires Sowel 1.53.0 or later. Contributed by adn-dev-adrien. (#703)
- Thanks to @computingify (#703).

## 1.55.x: Measuring the arbiter, and fixing what every restart was losing

### v1.55.0 — 2026-08-23 { #v1-55-0 }

- Feat (energy): **the arbiter's own behaviour is now measured and kept** (spec 158). The decision journal and the surplus series are purged after 7 days, so questions like "how often does this load start and get revoked minutes later" had no answer past a week, and every tuning change was argued from intuition. An hourly rollup now aggregates them into two daily tables kept 400 days: per load, the number of grants, revokes, **short cycles** (a grant revoked for a surplus deficit inside its own minimum-on window, i.e. a load that started on a surplus that did not hold), and the seconds spent granted, waiting, running outside arbitration or suspended. Per day, the export, the import, the surplus a load was actively waiting for, and the surplus a shiftable load could have used had something scheduled it. Read it with `GET /api/v1/energy/arbiter/metrics` or `scripts/energy/arbiter-metrics.ts`, which opens the database directly and therefore works on a restored backup with no running instance. Pure instrumentation: not one line of the arbiter changed, and no arbitration decision is affected. (#693)
- Fix (core): **the graceful shutdown now actually runs**. An early signal handler registered at the top of boot exited the process immediately, shadowing the real shutdown sequence registered later, and Node runs signal listeners in registration order. The consequence was invisible but real: on every container restart, stop, or self-update, integrations were never closed cleanly, the database was never closed (so the WAL was never checkpointed), and the InfluxDB write buffer was **dropped**, losing whatever energy points were still pending. A single handler now dispatches to the right behaviour depending on how far boot has got, bounded by a watchdog so a stuck plugin cannot turn a clean stop into a kill. (#696)
- Fix (devices): **a device message is now written in one transaction instead of one per attribute**, which is 10 times fewer bytes written to disk and 2.8 times less time per message on the engine's busiest path. The consistency half matters more: events were emitted between the writes, so any consumer re-reading several values of the same equipment saw a partially applied message, once per attribute. In the worst observed case the pool water temperature tracker could persist a stagnant-water reading as the last known good value and serve it for 24 hours. Gate state derivation, submeter classification and zone aggregation were affected the same way. An attribute that cannot be stored is now skipped and logged instead of discarding the whole message, so one bad value from a plugin can no longer make a healthy device look permanently offline. (#697)
- Maintenance (core): **the SQLite `synchronous` pragma is set explicitly** rather than inherited from a dependency's compile flag, so a future bump cannot silently change how often the database is flushed to disk. No behaviour change on an existing installation. (#694)

## 1.54.x: A tap-to-toggle dashboard and a shared power-flow diagram

### v1.54.0 — 2026-08-22 { #v1-54-0 }

- Feat (ui): **the whole dashboard tile now toggles an on/off equipment**. Lights, switches, plugs, water heaters, water valves, heaters, pool pumps, media players and single-action gates switch when you tap anywhere on the card, not just the small button under the icon, matching how the mobile card already behaved. Tiles with several controls (shutters, thermostats, pool covers, VMC) keep their own buttons, and in edit mode the tile stops acting so it can be dragged and renamed safely. A brightness-slider drag released off its track no longer flips the light off. (#689)
- Feat (ui): **the UPS detail panel is rebuilt on a shared power-flow diagram** (spec 157). The Energy > Live routing diagram is extracted into a reusable component, and the UPS panel is rebuilt on it: three cards (the live diagram, a margins-and-thresholds card, and a collapsed technical sheet) replace the previous flat list of undifferentiated rows. Field names are translated, booleans render as a check or a dash instead of the word "false", and no value appears twice. The Energy page renders exactly as before, guarded by a characterization test written before the extraction. (#688)
- Thanks to @computingify (#688, #689).

## 1.53.x: UPS equipment type

### v1.53.0 — 2026-08-21 { #v1-53-0 }

- Feat (equipments): **a new read-only UPS (uninterruptible power supply) equipment type** (spec 156). Model an inverter or UPS as one functional unit with its power state (on mains, on battery, battery low, bypass, overload, output off), its battery charge, its remaining autonomy and its output load. It binds whatever telemetry the plugin reports, renders only the values actually present, and carries no command surface on purpose: an accidental shutdown order to a UPS is unrecoverable, so the orderly-shutdown chain stays with the host running `upsmon`. A new "Power" group gathers UPS equipments in the zone and home views. The companion integration is `sowel-plugin-nut` (Network UPS Tools), which reads the stream shipped by Synology, QNAP, Proxmox and most Linux hosts. (#676)
- Maintenance: **dependency and CI updates**. React Router, PostCSS, nanoid, js-yaml and fast-uri were bumped on the UI, together with a backend minor/patch group and the GitHub Actions used by CI, several of them clearing security advisories. No functional change. (#641, #642, #643, #644, #645, #677, #678, #680)
- Thanks to @computingify (#676).

## 1.52.x: Two-speed ventilation and a steadier arbiter

### v1.52.8 — 2026-08-21 { #v1-52-8 }

- Security (ws): **the live WebSocket now enforces role-based authorization**. Privileged data (MQTT broker and notification publisher configuration, and the server log stream) is delivered only to admin sessions; a non-admin session can no longer subscribe to those streams. Admin behaviour is unchanged. (#646)
- Fix (equipments): **an equipment no longer reads a stale device status as a delivery failure**. After a restart the database still holds the status the last shutdown left behind, until the integration replays the real one a second or two later; the order-confirmation fast path used to treat that as proof the command could not be delivered and raise a false alarm. It now waits for real evidence, and a re-ordered load no longer produces repeated bogus warnings during an integration outage. (#635)
- Thanks to @computingify (#635, #636).

### v1.52.7 — 2026-08-20 { #v1-52-7 }

- Feat (energy): **a per-equipment shutdown delay for the arbiter**. An inertial load (for example an Atlantic Calypso water heater whose heat pump keeps running about 30 minutes after its solar contact opens) no longer triggers a false "revoke not honored" alarm on every release. Set the optional "Shutdown delay" on the equipment's energy panel so the arbiter waits out the tail before flagging it; the anti-cascade protection for other loads stays prompt. With no delay set, behaviour is unchanged. (#632)
- Fix (energy): **cumulative energy is no longer blanked out at the start of an hour, day, month or year**. A zero-width InfluxDB query (for example between 00:00 and 00:59 local, when no hour of the day is closed yet) used to throw and discard every cumulative value for the equipment, producing hundreds of warnings per night. Empty ranges now resolve to 0 without querying, so the readings stay stable across those boundaries. (#633)
- Thanks to @computingify (#633).

### v1.52.6 — 2026-08-19 { #v1-52-6 }

- Feat (equipments): **the per-equipment "invert direction" toggle (spec 154) now covers gate and boolean momentary triggers too**. A relay wired to pulse on the OFF edge instead of ON (reported on a SONOFF MINI-ZBD driving a garage door) can be flipped right from the equipment page, the same toggle already used to invert a shutter's open/close. It stays opt-in per equipment, so existing setups are unaffected. (#628)
- Thanks to @alpitux (#628).

### v1.52.5 — 2026-08-19 { #v1-52-5 }

- Feat (equipments): **a per-equipment "invert direction" toggle for shutters and awnings** (spec 154). When a motor's open and close are wired the reverse of what Sowel assumes, and the integration has no bridge-side invert, an admin can now flip the direction on the equipment itself. It applies to every command path (card, zone bulk actions, recipes, modes). (#623)
- Feat (ui): **recipe logs are now reachable on the phone (PWA)**. The log entry point was hidden below 640px; it now opens in a bottom sheet on mobile while keeping the inline panel on desktop. (#622)
- Feat (ui): **the arbiter roster table is now ordered by configured priority** instead of by state, so it reads consistently with the timeline. Each row's state pill still shows whether the load is granted, waiting, suspended or idle. (#621)
- Fix (energy): **an idle submetered load now rolls its daily total over at the hour and midnight boundary**. A power-only submeter that sat at 0 W could keep showing the previous day's cumulative energy overnight (for example a water heater stuck at 2.92 kWh); an hour-aligned refresh now recomputes it from history. (#619)
- Fix (ui): **the "en attente" cells on the arbiter timeline use the same soft waiting tint as the roster table** instead of a solid warning orange, so the timeline reads calmer. (#620)
- Fix (ui): **a two-speed ventilation (VMC) equipment now appears in its zone and home view**. It belongs to a new "Ventilation" group; previously it was silently filtered out of the zone list even though it worked. Its OFF/V1/V2 control is also now a compact segmented pill. (#625)

### v1.52.4 — 2026-08-18 { #v1-52-4 }

- Fix (ui): **the arbiter now labels a load outside arbitration as "hors arbitrage"** instead of the previous, less clear wording, so a load that the energy arbiter is not managing reads unambiguously. (#611)
- Fix (ui): **submetered energy values on the compact equipment card no longer append a redundant "aujourd'hui" suffix**, keeping the card reading tight. (#612)

### v1.52.3 — 2026-08-18 { #v1-52-3 }

- Fix (energy): **the arbiter activity timeline no longer shows a phantom "granted" ribbon after a restart**. When Sowel restarted while a flexible load was granted or waiting, the timeline replayed that state forward to the present even though the load had gone idle. Sowel now closes the dangling segment at the restart boundary, and repairs the persisted journal so every future replay is correct. The load table was always accurate. (#606)

### v1.52.2 — 2026-08-18 { #v1-52-2 }

- Fix (ui): **the "Solar" toggle on the compact equipment card now actuates again**. Tapping it did nothing (the equipment detail page was unaffected); the button's own click handler was being suppressed. Solar automation driven by the energy arbiter was never affected. (#600)

### v1.52.1 — 2026-08-18 { #v1-52-1 }

- Fix (energy): **a load that is manually overridden is no longer listed twice on the arbiter surface**. A flexible load that had a pending request when it was switched on at the wall now appears only as "Suspended", not also as "Waiting". (#599)

### v1.52.0 — 2026-08-18 { #v1-52-0 }

- Feat (equipments): **two-speed ventilation (VMC) is now a dedicated equipment type**. A 2-speed controlled-mechanical-ventilation unit can be modelled directly; its speed order is decomposed into a break-before-make relay sequence so the two windings are never energised at once. Pairs with the vmc-humidity recipe. (#573, #586)
- Feat (equipments): **a dedicated on/off command channel for solar equipment** (spec 152), so a solar production setup can be switched independently of its measurement channel. (#574)
- Feat (energy): **the arbiter surface shows a dormant night state** when no surplus is expected overnight, instead of an idle-looking blank. (#577, #581)
- Fix (cameras): **the HLS live-view proxy now rewrites nested master-to-variant playlists, serves binary `.ts` segments byte-for-byte, and honours the `EXT-X-MAP` tag**. This repairs corrupted segments that affected the Netatmo camera live view. (#580)
- Fix (energy): **the arbiter and activity feed refresh when the connection is re-established or the app returns to the foreground**, so a backgrounded tab no longer shows stale arbitration. (#589, #591)
- Fix (energy): **arbiter timeline pending spans are now closed correctly** instead of leaking open. (#584, #587)
- Fix (energy): **an energy-only submeter is kept out of the live-power display feed**, so the instantaneous power reading is not inflated. (#590, #592)
- Fix (ui): **the equipment detail page no longer refetches on unrelated equipment changes**. (#579)
- Fix (ui): **raw arbiter translation keys (such as the waiting state) are now shown as proper text**. (#575, #576)
- Under the hood: **API input validation hardened** (declarative body schemas across more routes, keeping the 403/404-before-400 ordering) and the equipment order-execution path refactored into named helpers, both fully test-covered. (#453, #482)
- Chore (registry): the vmc-humidity recipe published and updated for native VMC support; zigbee2mqtt registry entry refreshed. (#571, #572, #582, #585)
- Thanks to @alpitux (#579, #580) and @computingify (#585).

## 1.51.x: Two-factor authentication and a sharper energy arbiter

### v1.51.0 — 2026-08-17 { #v1-51-0 }

- Feat (auth): **two-factor authentication (TOTP) with backup codes**. Accounts can enable app-based 2FA (Google Authenticator, Authy and the like): a QR-code enrolment in the user settings, a six-digit code at login, and one-time backup codes to recover access if the authenticator is lost. (#541)
- Feat (energy): **a declared flexible load with no active claim now appears in the arbiter roster with a waiting state**. A load you have enrolled but that no automation is currently claiming shows as waiting on the arbitration surface and timeline, instead of being invisible until it next runs. (#561, #562)
- Change (energy): **the surplus arbiter no longer asks you to pick a load class; it is inferred from the equipment type**. The Pilotage énergie panel dropped the Comfort/Deferrable selector. Whether a load is a relay (pool pump, water heater) or self-regulating (thermostat, air conditioner) is a property of the equipment type, so Sowel derives it, and a type with no energy semantics can no longer be declared a flexible load. No migration; existing profiles are unchanged. (#555, #568, #569)
- Fix (energy): **the arbiter surplus curve and pill show the true signed grid balance** (export positive, import negative) instead of an internal reservation figure, so the reading matches your meter. (#563, #565)
- Fix (energy): **a submeter that reports no power measurement is dropped from the consumption breakdown** instead of showing a spurious zero row. (#560, #567)
- Fix (devices): **a `battery_low` indicator is categorised as a generic reading, not a battery level**. (#559)
- Chore (registry): zigbee2mqtt to 2.5.1 (battery_low twin fix), smart-cooling to 2.1.0 (surplus-proportional pre-cooling), pool-pump-schedule to 1.6.2. (#554, #556, #558, #564, #566)
- Thanks to @alpitux (#541) and @computingify (#559).

## 1.50.x: Per-equipment surplus tolerance

### v1.50.0 — 2026-08-16 { #v1-50-0 }

- Feat (energy): **how much grid import a flexible load will accept to run on a partial surplus is now set on the equipment, next to its nominal power**. The capacity arbiter engages a load once the surplus covers `nominal power + margin - tolerated import`; that tolerance used to be fixed by each recipe, and now lives on the equipment's energy profile (Pilotage énergie panel) alongside the nominal power and the minimum on/off times. An automation may still override it for a specific claim, but the equipment is the default source of truth, so the same load behaves consistently whatever drives it. Default 0 keeps the previous behaviour. (#550, #551)

## 1.49.x: Universal submetering

### v1.49.0 — 2026-08-16 { #v1-49-0 }

- Feat (energy): **any equipment that measures power or energy now counts in the energy balance, whatever its type**. Submeter enrolment used to be a per-type whitelist (dedicated meters plus metering switches and water heaters); it is now the inverse, so a metering thermostat (an air conditioner on its own energy clamp), a pool pump, an appliance or a metering dimmable light all enter the by-usage breakdown and have their power integrated to energy, with no per-type list to maintain. Only the house total and the production meters are excluded. A binding must carry a real numeric measurement: a boolean on/off reading exposed as "power" (a media player, a thermostat's own switch) is a state, not a measurement, and is never mistaken for a 0 W submeter. The energy display's submeter list is now ordered dedicated meters first so its fixed 8-meter capacity keeps the real clamps. (#523, #548)
- Feat (ui): **the energy profile minimum on and off durations are edited in minutes** instead of seconds, matching how the values are actually reasoned about. (#546, #547)
- Fix (energy): **open unmanaged runs are restored from the journal on startup**, so a load left running outside arbitration keeps its correct timeline after a restart instead of being painted unmanaged until its next full cycle. (#543, #544)
- Chore (registry): pool-pump-schedule bumped to 1.5.0 (the pool heat pump can now heat on solar surplus via its setpoint). (#545)

## 1.48.x: Typed device values and universal gate relays

### v1.48.1 — 2026-08-16 { #v1-48-1 }

- Fix (energy): **a load that is off is no longer painted as "running (unmanaged)" on the arbiter timeline**. A load switched off manually, by a button, or by its own regulation could stay drawn as an unmanaged run indefinitely: an off-triggered suspension mapped unconditionally to unmanaged, the end-of-run close only fired for recipe orders, and a suspension expiry lapsed silently. Decisions now carry the load's on/off state, any observed off (an order from any source or a reported off state, including a comfort load that stops on its own regulation) closes the unmanaged run, and a suspension expiry is journaled with the observed state. (#535, #536)
- Fix (ui): **the Analyse chart X axis stays legible when measurements and states are mixed**. Two series landing on the same instant under different timestamp spellings created two points at the same position, which disabled the axis label thinning and painted every label into an overlapping strip. Reported by Adrien Jouve (computingify). (#537, #539)
- Fix (ui): **the mobile dashboard icon picker opens above the cards in edit mode**. The edit-mode jiggle animation trapped the picker behind the cards below it, with a backdrop that only dimmed its own card; the picker now opens over the whole screen with a full-screen backdrop. Reported by Adrien Jouve (computingify). (#538, #540)
- Chore (registry): pool-pump-schedule bumped to 1.4.2. (#533)

### v1.48.0 — 2026-08-15 { #v1-48-0 }

- Feat (devices): **device values are now normalized once at ingestion, closing the "works in Zigbee2MQTT, fails in Sowel" family of bugs**. A boolean data point always carries a real boolean whatever the device sent ("ON", "true", 1...), numeric strings become numbers, and enum values are recased to their declared form, so every consumer (dashboard, zones, history, recipes, order confirmation) sees one stable type. A value that cannot be safely coerced is kept raw and logged once; polarity-ambiguous vocabularies like OPEN/CLOSED are never guessed. A declaration whose type contradicts its category (a contact sensor declared as text, for instance) is flagged in the log at discovery. No plugin update required: every protocol benefits. (spec 150, #530)
- Feat (equipments): **a gate can now be driven by any on/off relay, including Zigbee dry-contact modules such as the SONOFF MINI-ZBD**. Until now only LoRa relay channels and Somfy RTS remotes were offered as gate actuators; the device picker now proposes any on/off relay as the gate command (momentary action; configure the pulse/inching on the module itself), contact sensors remain bindable on the same equipment for the open/closed state, and the command button now actuates boolean relays (it silently dispatched nothing on them before). (spec 150, #530)
- Fix (ui): **dimmable and colour lights auto-bind again from the equipment creation flow**. The device selector's binding logic had drifted from the backend's and offered zero candidates for these two types; both sides now share a single implementation. (spec 150, #530)
- Fix (energy): **a freshly created power-only submeter shows its energy cumuls at 0 from creation**. A metering water heater that had never run showed its live power panel but no cumuls; it is now enrolled with zeroed counters at creation, and real values take over from the first measurements. (#527, #529)
- Fix (api): **the energy display's submeter query now returns metering relays**. The sowel-energy-display firmware fetches its breakdown via `?type=energy_meter`; since metering relays became consumption submeters that literal filter dropped them. A `?role=submeter` filter was added and the legacy value keeps returning the same submeter set, so an unflashed display picks up a metering water heater with no reflash. (#526, #528)
- Note (equipments): LoRa reed values arriving as strings ("0") previously derived a gate state of closed; normalization now derives open correctly (polarity fix).

## 1.47.x: Water-heater submetering and arbiter UI polish

### v1.47.0 — 2026-08-15 { #v1-47-0 }

- Feat (energy): **a water heater that only measures power is now counted in the energy balance**. A water_heater equipment bound to a power measurement, with no on/off command required, is now treated as a consumption submeter like a dedicated energy meter: its watts are integrated into energy, it appears in the by-usage breakdown, and its day energy shows on its card and detail view. Energy accrues forward from the moment the measurement is bound, with no retroactive backfill. Metering smart plugs (spec 129) also enter the by-usage breakdown for the first time. (#521, #522)
- Fix (energy): **the arbiter surplus curve stays live instead of freezing on a snapshot taken when the page opened**. (#514, #515)
- Fix (energy): **the arbiter state sticker is smaller and coloured by surplus or deficit**. (#511)
- Fix (ui): **the arbiter decision journal reasons follow the app language**. The grant and revoke reasons were shown in English only; they are now localised (FR/EN). (#518, #519)
- Fix (deployment): **container logs are capped and InfluxDB stdout is quieted**. Compose now bounds each container's log file size and sets INFLUXD_LOG_LEVEL so InfluxDB stops flooding stdout, keeping disk use and log noise down on a long-running instance. (#512, #516, #517)
- Internal (ui): the dashboard widget presentation now flows through a shared resolver, with switch, media_player and pool_pump migrated; no user-facing change. (#325, #513)
- Internal (tooling): the Sowel issue skill gained an agent-review phase before the PR is opened. (#520)
- Thanks to @computingify (#512).

## 1.46.x: Analyse page polish, resilient activity, and a clearer arbiter timeline

### v1.46.0 — 2026-08-15 { #v1-46-0 }

- Feat (energy): **the arbiter timeline is redesigned as a signed surplus/deficit curve with per-load ribbons and a decision journal**. The available-surplus view now reads as one continuous curve, green above the line when there is surplus and red below when the house is pulling from the grid, with a lane per profiled load and a running log of the arbiter's grant and revoke decisions. The surplus curve reuses the auto-consumption green so the timeline keeps a single green. (#495, #500, #508)
- Feat (core): **the activity feed and the arbiter decision journal now survive a restart**. Both were kept in memory and wiped whenever Sowel restarted; they are now persisted, so the recent history is still there after an update or a reboot. (#494, #499)
- Feat (equipments): **actuating a gate from a phone now asks for a confirming swipe**. A gate is slow and physical, so an accidental tap (a phone in a pocket) should not open it; a slide-to-confirm guards the action on mobile. (#320, #497)
- Feat (ui): **the Analyse page opens on your first saved chart, on today**. Visiting Analyse used to land on an empty chart builder; it now opens the first saved chart on today's date with the zone and equipment picker collapsed for a cleaner screen. A "New chart" entry (sidebar and mobile drawer) still reaches the empty builder. Reported by Adrien Jouve (computingify). (#498, #505)
- Fix (ui): **the chart point-detail tooltip fits the screen on mobile**. The long "Zone / Equipment / Metric" labels made the tooltip overflow the viewport; it is now a compact card that wraps its labels and stays on-screen. Reported by Adrien Jouve (computingify). (#498, #506)
- Fix (energy): **a relay On/Off curve is now drawn across the whole window**. A state series is only sampled when it changes, so a state that changed once, or not at all, inside the window was drawn from the first sample and stopped at the last one. The step line now starts at the window's left edge in the correct prior state and extends its last value to the right edge. Reported by Adrien Jouve (computingify). (#498, #507)
- Feat (auth): **API token management moved to Settings > Account, and the unused mobile QR login was removed**. Personal API tokens (used by external integrations such as the energy display) now sit next to the password on the Account tab, and the confusing, undocumented QR login on the System tab is gone. (#501)
- Fix (ui): **the dashboard edit button no longer overlaps the bottom navigation on mobile**. On devices with a home indicator the floating edit button dropped onto the "More" / Settings button; its offset now clears the safe-area inset. Reported by Adrien Jouve (computingify). (#496, #504)

## 1.45.x: Arbitration display fixes and UI cleanup

### v1.45.0 — 2026-08-13 { #v1-45-0 }

- Fix (energy): **a load that is actually running is no longer shown as "waiting for surplus"**. When a recipe runs a flexible load as a must-run fallback while its solar-surplus claim stays pending (a hot day with no surplus to grant), the arbitration surface listed it as waiting for surplus even though it was drawing several kW. Such a claim now reads "running (no surplus)" with its own marker; a genuinely idle claim is unchanged. (#491, #492)
- Fix (energy): **a pending arbiter claim shows the surplus it is waiting for, not its own draw**. A claim that tolerates buying a little grid engages well below its own rating, so quoting the full rating read as "it will never start". The row now shows the surplus the arbiter actually tests against, with the appliance rating and the tolerated grid import given as context, and the surplus timeline gained per-run spans for loads running outside arbitration. Contributed by Adrien Jouve (computingify). (#474)
- Fix (ui): **equipment widgets that share a name are told apart by their zone**. Two identically named sensors in different rooms were indistinguishable on the dashboard; each now shows its disambiguating zone on a second line, reusing the shortest-suffix labelling already used elsewhere in the app. Contributed by Adrien Jouve (computingify). (#488)
- Fix (ui): **idle nodes in the live energy diagram stay opaque**. A node at rest dimmed enough for the flow paths to bleed through its icon; the box now keeps full opacity while only its content dims. Contributed by Adrien Jouve (computingify). (#487)
- Fix (ui): **the energy-meter widget now renders on mobile and the media-player widget on desktop**. Each of the two dashboard widget categories rendered on only one breakpoint. (#323, #324, #485)
- Internal (ui): a large maintainability pass on the recipe and publisher UI, with no user-facing change. The 2200-line `ZoneRecipesSection` was split into focused per-component modules with a shared zone-options hook, the notification and MQTT publisher pages were unified onto a shared descriptor-driven editor and mapping-source layer, and a jsdom + Testing Library component-test tier was introduced. (#456, #387, #457, #458, #484, #486, #489, #490)
- Thanks to @computingify (#474, #487, #488).

## 1.44.x: API input validation and OpenAPI

### v1.44.0 — 2026-08-13 { #v1-44-0 }

- Fix (devices): **low battery alerts now name the affected equipment and stay scoped to its zone**. A sensor in low battery surfaced by device name only and showed up in every zone's activity feed. The warning banner and the zone activity now show the bound equipment name next to the device, and the alert is attributed to the equipment's own zone. Contributed by Adrien Jouve (computingify). (spec 143, #472, #473)
- Internal (api): **request bodies are now validated by declarative schemas across most API routes**. The hand-rolled checks duplicated inside route handlers were replaced with Fastify JSON schemas, giving one consistent validation boundary and a single `{ error }` shape for 400 responses. Routes, methods and status codes are unchanged; only the wording of validation error messages changes. Routes that gate on authentication or resource existence inside the handler keep their existing checks for now (tracked in #482). (#452, #475, #476, #477, #478, #479, #480)
- Internal (api): **an OpenAPI 3 description of the API is now generated from those schemas**, served as JSON at `/api/v1/openapi.json` for authenticated users. No interactive documentation UI is mounted. (#452, #481)

## 1.43.x: Low battery alerts and Analyse chart controls

### v1.43.0 — 2026-08-12 { #v1-43-0 }

- Feat (devices): **low battery alerts for battery-powered devices**. A battery-powered sensor could go flat silently: spec 116 treats the radio silence of event-driven battery hardware as normal, so a dead cell still showed as online while the low percentage sat unread. Sowel now watches the battery level of every battery-powered device, raises a system alert at 20% or below (clearing again at 25%), reminds once a week while it stays low, and resolves the alert when the cell is replaced. The equipment card shows a battery marker next to its readings. Devices are detected automatically, and precisely once the Zigbee2MQTT plugin 2.5.0 declares each device's power source. As part of this, system alarms (battery, unconfirmed orders, integration errors) now reach every enabled notification publisher instead of only the first Telegram one, so a web-push-only setup receives them too. Contributed by Adrien Jouve (computingify). (spec 143, #444)
- Feat (ui): **per-series colours and fitted Y axes on the Analyse chart**. Three things were out of reach on an Analyse chart. Series colours followed insertion order with nothing saved, so removing a series recoloured the rest; each series now opens a colour picker and the choice is saved. A measurement axis was anchored at zero, so a tank temperature living between 48 and 55 degrees read as a flat line at the top; a toggle now fits each measurement axis to its own range. And every measurement shared one scale; a chart plotting exactly two quantities now gets an axis each, left and right, grouped by unit. Both settings are optional, so charts saved before this change keep the palette order and the zero-anchored axis, except that a pre-existing chart plotting exactly two different-unit quantities will now open with split left and right axes. Contributed by Adrien Jouve (computingify). (spec 145, #446)
- Internal: broader automated test coverage (the UserManager, several previously-untested backend modules, and the useAuth and useWebSocket UI stores), a tidy-up of the shadow-mode boot gates and the UI API client, and a new CI gate plus backfilled design docs for the spec folders. No user-facing change. (#459, #461, #462, #463, #464, #465, #466, #467, #468)
- Thanks to @computingify (#444, #446).

## 1.42.x: State history and clearer navigation

### v1.42.0 — 2026-08-12 { #v1-42-0 }

- Feat (ui): **equipment states now appear in history, next to measurements**. On/off actuator feedback (a relay, a pump, a switch) was recorded but never drawn, because only numeric series were charted. State values are now stored numerically as well, so the Analyse page can plot a temperature curve and the relay driving it on a single chart, with the relay on its own 0/1 axis on the right. Covers, gates and locks that carry more than two values chart as a plain numeric series. The state historization is core; the Analyse mixed-axis was contributed by Adrien Jouve (computingify). (spec 144, #434, #442)
- Feat (ui): **recipes can show a live status line on their card**. A recipe can now surface a one-line summary of what it is doing, for example a pool pump showing "Filtration 2.1/9.6 h, off-peak" instead of that context living only in the recipe log. (#431)
- Feat (ui): **zone paths are shown in every zone dropdown and label**. Two rooms sharing a name (a "Bathroom" on each floor) were indistinguishable in most pickers; every zone now carries its disambiguating path everywhere. Contributed by Adrien Jouve (computingify). (spec 139, #433)
- Fix (ui): **the energy view is reachable right after local midnight**. "Today" was computed in UTC, so for the first hours after local midnight (until 02:00 in summer) the current day was treated as the future and its data was unreachable. It now uses the local calendar day. (#432)
- Fix (equipments): **report-on-change devices no longer flap between online and degraded**. A metering plug reports power only when it changes, so a steady load stopped updating and the tight freshness window tipped the equipment to degraded on every reporting cycle (180 status changes in an hour on one install). Power, current and voltage that arrive as a bonus on a non-metering equipment are now exempt from that window; dedicated meters still degrade on genuine silence. Contributed by Adrien Jouve (computingify). (spec 116, #440)
- Thanks to @computingify (#433, #440, #442).

---

## 1.41.x: Metering accuracy and acknowledgeable alarms

### v1.41.0 — 2026-08-12 { #v1-41-0 }

- Feat (ui): **banner alarms can now be acknowledged**. An alarm whose condition persists (a socket left unplugged, a plugin that stays offline) used to sit in the header alarm pill with no way to clear it. Each alarm now has an acknowledge action in the alarms sheet; acknowledged alarms move to a muted section you can restore them from, and the header pill only counts the ones you have not acknowledged. The acknowledgement is remembered in your browser and keyed to the exact alarm, so the same one stays hidden across reloads while a genuinely new problem reappears. The pill icon is now an octagon for errors and a triangle for warnings, matching the sheet. (#424)
- Fix (energy): **energy is no longer lost on meters that report many times a minute**. A live energy tick carries the watt-hours accumulated since the previous one, but the generic de-duplication treated it as a sample and dropped most of them, so a chatty meter (the Tuya PJ-1203A publishes about thirty ticks a minute) had its production pinned to zero and left the Production chart empty. Ticks are now summed into one point per minute, the grid energy series has a single writer to remove a double-write, and the HP/HC split is computed over the real one-minute window instead of a thirty-minute one, so energy is no longer smeared across a tariff transition. Past data is not backfilled; figures are correct from this release forward. Contributed by Adrien Jouve (computingify). (#415)
- Fix (equipments): **equipments backed by an on/off state are no longer flagged "degraded" while online**. A boolean power binding (Panasonic Comfort Cloud, a TV, a washing machine) refreshes on the integration's own cadence, often slower than the two-minute streaming window, so a steady on/off value read as stale and tipped the whole equipment to degraded even though the device was online and polling. Boolean states are now exempt from streaming staleness; numeric live reads (Shelly, Legrand clamps) still degrade on genuine silence. (#422)
- Chore (registry): pool-pump-schedule bumped to 1.2.0; smart-cooling to 1.4.0. (#427)
- Thanks to @computingify (#415).

---

## 1.40.x: Energy settings and Activity resilience

### v1.40.0 — 2026-08-11 { #v1-40-0 }

- Feat (ui): **energy settings now live in their own tab**. The tariff schedule and the surplus arbiter moved out of Settings > Administration, where they sat next to user management, into a dedicated **Settings > Energy** tab, so everything energy is in one place. Each of the arbiter's advanced thresholds gained a hover tooltip explaining what it does and its unit, so they are no longer opaque numbers. (#418)
- Fix (energy): the surplus arbiter **no longer mistakes an order re-delivery for a manual override**. When a flexible load's device dropped offline and reconnected with an unconfirmed order, Sowel re-sent that order (the delivery-confirmation retry from v1.39.0) and the arbiter read it as a human taking manual control, suspending itself for two hours. It now ignores its own retry channel, so a flaky Zigbee load no longer shows a spurious "Manual until ..." on its energy panel. (#420)
- Fix (ui): the **Activity panel recovers from transient load failures** instead of staying stuck on "cannot load activity" until you left the zone and came back. It now retries, offers a Retry button, reloads on WebSocket reconnect, and no longer lets a stale request overwrite a newer result. The WebSocket refetch bursts that could exhaust the request rate limit (a full reload per recipe or equipment event) are coalesced, and GET requests retry once on a rate-limit response. Contributed by Adrien Jouve (computingify). (#413)
- Thanks to @computingify (#413).

---

## 1.39.x: Energy surplus arbitration

### v1.39.1 — 2026-08-11 { #v1-39-1 }

- Fix (ui): several fixes to the energy surplus arbiter interface shipped in v1.39.0. The **Enable switch now appears whenever you have a main energy meter** (grid) instead of requiring a separate production meter, so a home whose solar shows up as grid export can actually turn the arbiter on. The **priority list is now honored as shown** (a newly declared load could previously be ignored until you reordered the list). Declaring a flexible load no longer dead-ends: the class and power fields appear when you tick the box, with an inline explanation of Deferrable vs Comfort, an explicit Save, and a confirmation before removing a load. Advanced thresholds can no longer be cleared to a value that silently disables the arbiter, the "Manual until" chip appears in real time, and several accessibility and wording issues were addressed. (#416)

### v1.39.0 — 2026-08-11 { #v1-39-0 }

- Feat (energy): **the energy surplus arbiter** (spec 140). One core referee hands solar surplus to your flexible loads in the priority order you choose, ending the tug-of-war where several surplus-aware automations each switch on when they see export, overshoot together, and collapse it. Declare a pilotable load (pool pump, water heater, ...) on its equipment page (class, nominal power, minimum on/off, pre-filled from the equipment type and its own measurement), enable the arbiter under Settings > Administration > Energy, and order your loads. Energy > Live gains an arbitration surface: an allocation bar of where production is going right now, a day timeline per load, and a plain-language decision journal. **Opt-in and off by default**, and the arbiter issues no orders itself. It is the foundation surplus-aware recipes claim capacity against (`ctx.helpers.energy`); the recipes that use it ship next, so on this release the arbiter is there to enable and observe. Hardened by two independent adversarial review passes before merge. (#412)
- Feat (equipments): **order delivery confirmation** (spec 141). A dispatched order succeeding only proved it reached the integration, not the device: a pool pump OFF sent into a 104-second offline window once left the pump running 15.5 h unnoticed (issue #398). Confirmable orders are now watched for the ordered value to actually appear within 30 s (immediate verdict when every target device is offline); if it does not, Sowel raises a warning alarm (forwarded as a push) and re-dispatches once when the device comes back within the hour. (#404)
- Feat (core): **restored-data guardrail**. A database restored from another deployment carries that deployment's MQTT brokers and channels, so a fully armed instance on such data fights the original. A restored instance now starts inert until you confirm takeover, so the two never race for the same devices. (#405)
- Fix (mqtt): each process uses a **unique MQTT publisher client id** (random per-connection suffix) and throttles reconnect warnings, so a dev instance running on a copy of a production database no longer mutually kicks the original off the broker. (#402)
- Fix (logging): daily log files are **date-stamped and retained across container recreation**, and pre-date-format log files left by older versions are purged automatically at boot. (#403, #408)
- Fix (ui): the equipments list **groups by zone identity, not by zone name** (two rooms sharing a name no longer merge), and the community-plugin badge shows a Users icon rather than a warning triangle. (#406, #411)
- Chore (registry): Zigbee2MQTT bumped to 2.4.0; pool-pump-schedule to 1.1.0; netatmo_weather to 2.1.0. (#397, #409)
- Docs: the several-Zigbee-coordinators setup rules are carried into the device and getting-started pages that already cover Zigbee; new user and developer documentation for the surplus arbiter. (#407)
- Thanks to @computingify (#406, #407).

---

## 1.38.x: Several Zigbee coordinators

### v1.38.0 — 2026-08-10 { #v1-38-0 }

- Feat (settings): **one Sowel instance can now serve several Zigbee coordinators** (large houses, outbuildings out of radio range, coordinator device limits). Zigbee2MQTT drives one coordinator per instance, so the `base_topic` setting of the Zigbee2MQTT integration now accepts a comma-separated list, one entry per Z2M instance on the shared MQTT broker. The core exposes the parsed list to the plugin, and a new **"Several Zigbee coordinators"** section in the host setup guide walks through the whole setup: one container per coordinator, the configuration differences, and why base topics and Zigbee channels must differ. Pairs with the Zigbee2MQTT plugin **2.4.0**, which requires this version. Contributed by Adrien Jouve (computingify). (#395)
- Fix (ui): recipe pickers now **auto-select a zone that holds exactly one candidate** instead of leaving a one-option dropdown, and the chips recapping a filled equipment-list slot read zone-then-equipment, matching the order of the controls that produced them. The candidate-filtering predicate, previously written four times inline, moves to a single tested helper. (#390, #393)
- Fix (packages): the update badge **no longer offers a release you already leapfrogged**. Personal-source installs download the latest release live, but the badge read a 1-hour release cache that nothing invalidated after an install: skip a version, install the next one, and the UI kept proposing a downgrade. The cache is now invalidated after every personal install or update, and a cached version older than the installed one is never surfaced as an update. (#391)
- Thanks to @computingify (#391, #393, #395).

---

## 1.37.x: Recipe tariff helper

### v1.37.1 — 2026-08-10 { #v1-37-1 }

- Fix (ui): **recipe equipment and zone pickers now spell out the zone**, so homonymous rooms and sensors can be told apart (spec 139). An installation with a bathroom per floor used to list "Salle de bain" several times with nothing to choose between, and equipment lists showed the bare name (integrations name every sensor "Température"). Each option now carries the shortest ancestor path that makes it unique, and the same helper tidies up the Analyse view labels. Contributed by Adrien Jouve (computingify). (#386)
- Fix (ui): the **Energy tariff page no longer shows its default hours as if they were saved** (#384). On an instance that never saved a tariff, the standard 06:00-22:00 HP / 22:00-06:00 HC schedule looked configured while it was not, so energy cost attribution and load-shifting recipes appeared broken. The form still lands on those hours for convenience, but a banner now marks them as a suggestion until you click Save. Reported by Adrien Jouve (computingify). (#388)
- Thanks to @computingify (#386).

### v1.37.0 — 2026-08-09 { #v1-37-0 }

- Feat (recipes): **recipes can read the configured HP/HC tariff schedule** (spec 138). A load-shifting recipe (water heater, pool pump, EV charger) no longer has to re-ask for off-peak hours the instance already knows: `ctx.helpers.getTariff()` returns today's off-peak slots and whether the current time is off-peak, straight from the schedule configured under Settings. Read-only by construction, and tariff **prices are deliberately not exposed** to recipe packages: knowing when energy is cheap is enough to schedule a load. Recipes should keep their own time slots as a fallback for instances with no tariff configured. Contributed by Adrien Jouve (computingify). (#379)
- Fix (api): reading the tariff configuration over the API (`GET /api/v1/settings/energy/tariff`) now requires the **admin role**, like the rest of the settings. Any authenticated user could previously read the schedule and the prices; writing was already admin-only, and recipes are unaffected since they read through the new helper. Found during review of #379. (#382)
- Docs: specs index catch-up (specs 137/138) and French translation of the new recipe tariff documentation. (#380)
- Thanks to @computingify (#379).

---

## 1.36.x: Plugin categories, search, energy live metering

### v1.36.0 — 2026-08-09 { #v1-36-0 }

- Feat (plugins): the Plugins page now **groups recipes by category** (spec 137: Lighting, Heating and cooling, Watering and pool, Scheduling, Safety and monitoring, Energy and display) in both the Installed and Store tabs, with a **search field** that filters integrations and recipes as you type, matching names, descriptions and keywords in the displayed language and ignoring accents. The Store tab also finally displays the French names and descriptions already authored in the catalog (they were silently dropped before). Categories come from the plugin catalog: existing installations pick them up automatically, no recipe update needed. (#375)
- Feat (equipments): **live electrical data on energy meters**: the zone-view card of every meter type (consumption, main, production) now shows the live instantaneous power next to the daily consumption, whether the meter reports a direct power reading or a Legrand NLPC 5-minute demand. The equipment detail page gains an **Electrical metering** panel with live power, voltage, current and power factor tiles, each shown when the corresponding data is bound; the "Energy consumption" cumuls panel is unchanged. (#377)
- Feat (ui): the mobile **"More" drawer** now exposes the full Administration navigation (Devices, Equipments, Zones, Plugins, Logs, Backup, ...) from a single source of truth shared with the desktop sidebar, including the plugin-update badge. Non-admin users get the consultation pages (Equipments, Zones) in the main section. Previously only Settings, Analyse and four admin entries were reachable on mobile. (#374)
- Docs: new **Plugins user guide** page on docs.sowel.org: the two tabs, finding a plugin, trust levels, personal sources, and the fingerprint confirmation flow. (#371)
- Chore (core): installation-specific operations context moved out of the public repository into a private companion repo; new agent skill for personal recipe development; specs index updated. (#368, #370, #372)

---

## 1.35.x: Personal plugin sources

### v1.35.0 — 2026-08-08 { #v1-35-0 }

- Feat (plugins): **personal plugin sources** (spec 136). Add your own public GitHub repositories as plugin sources and install your own integrations and recipes without going through the central registry, neither for the first publication nor for version bumps. A third trust tier appears next to official and community: personal entries carry a blue **Personal** badge, and trust follows a trust-on-first-use model. Sowel downloads the release tarball, shows its version and SHA256 fingerprint in a confirmation dialog, then pins the hash; any later content change (updates included) asks again with the new fingerprint, and backup restores verify re-downloads against the pinned hash. The registry install path is unchanged, and personal packages get extra guards: the manifest repository must match the source, and a plugin id cannot shadow a registry entry. Everything is managed from the new "Personal sources" section of the Plugins page. (#367)
- Chore (registry): **Zigbee2MQTT plugin 2.3.1**: per-device availability topics are now ignored when Z2M's availability feature is disabled, so stale retained availability messages left on the broker no longer mark working devices offline at every boot or reconnect. (#365)
- Chore (registry): **Schedule On/Off recipe 2.0.1**: water heater equipments (introduced in v1.34.0) can now be picked in the recipe's equipment slot. (#366)

---

## 1.34.x: Water heater equipment

### v1.34.0 — 2026-08-08 { #v1-34-0 }

- Feat (equipments): new **water heater** equipment type (spec 135). ON/OFF control through the standard on/off relay channel (Zigbee relays such as the Tuya WHD02 work out of the box), an optional **water temperature** display bound under its own alias so it never skews the zone's room-temperature average, and automatic power/energy display when the relay meters consumption (like metering switches). Creating one from a relay device binds everything automatically, and a custom state-aware icon shows when it is heating. Full desktop and mobile dashboard support. (#359)
- Fix (equipments): boolean on/off commands sent to Zigbee relays through the REST API or by automations were **silently ignored**: the call returned success, but Zigbee2MQTT dropped the payload because binary switches expect their declared wire form (`"ON"`/`"OFF"`), not a JSON boolean. Integrations can now declare the wire representation of a boolean order at discovery time, and Sowel translates the value at dispatch: `true` becomes `"ON"`, or `"LOCK"`, or whatever the device declares. Pairs with the Zigbee2MQTT plugin v2.3.0, which declares those values; orders that do not declare them are dispatched exactly as before. (#360, #362)
- Fix (equipments): relay modules exposing on/off as a boolean order (Tuya WHD02 and similar) could not be associated with a **light or pool pump** equipment: the binding candidate rule only accepted ON/OFF enums for those types, although the same relay bound fine as a switch. Both now accept boolean on/off orders, aligned with the switch rule. (#358)
- Chore (registry): **Netatmo camera** community plugin 1.0.0 added (Netatmo Presence: snapshot, live view, monitoring toggle, spot light, motion detections), binding into the camera equipment type introduced in v1.31.0. By Romain (alpitux). (#356)
- Chore (registry): **Zigbee2MQTT plugin 2.3.0**: the Tuya PJ-1203A bidirectional dual-channel energy meter now lands as one device per channel feeding the energy pipeline (signed energy deltas, same shape as the Shelly Pro 3EM), contributed by Adrien Jouve (computingify); plus the Tuya relay binding fix and the binary wire-value declarations used by the order fix above. (#357, #363)
- Thanks to @alpitux (#356).

---

## 1.33.x: Reliability fixes

### v1.33.0 — 2026-08-07 { #v1-33-0 }

- Fix (equipments): battery-powered remotes and wireless buttons are no longer shown as **"Disconnected"** just because they have been silent. These devices only transmit when pressed, so silence is normal: the red badge was a false alarm (and it trained users to ignore red badges, hiding real disconnections). They now stay online; genuine low battery still shows through the battery signal. Applies to every integration (Zigbee, LoRa, ...). (#348)
- Fix (recipes): updating a recipe from the store now restarts its running automations immediately. Before, the new version was loaded and shown in the form, but running instances kept executing the previous version's logic until manually toggled off and on, with nothing to say so. (#349)
- Fix (plugins): the **Refresh** button on the Plugins page now shows a just-published catalog change within seconds instead of waiting several minutes. It was hitting a cached copy that the refresh could not bypass; it now reads the up-to-date source directly. (#353)

---

## 1.32.x: Weather daily min/max

### v1.32.0 — 2026-08-05 { #v1-32-0 }

- Feat (equipments): weather station equipments now show **today's measured minimum and maximum temperature** in small under each temperature reading, on the desktop dashboard widget, the mobile dashboard widget, and the equipment detail page (outdoor and indoor modules). Sowel tracks the envelope itself from the temperature samples it already receives, so it works with any station that reports a temperature, without configuration and regardless of vendor. The envelope resets at local midnight and survives restarts. Note for the first day after updating: the min/max starts counting from the update, so it becomes fully accurate the next day. (#344)

---

## 1.31.x: Camera equipment

### v1.31.1 — 2026-08-05 { #v1-31-1 }

- Fix (notifications): a notification mapped to an on/off source (typically a recipe alarm) fired its message on both transitions, so a fixed text like "washing machine done" was also sent the moment the alarm cleared; for a state-watch on the idle state, that is exactly when the machine starts a cycle. Such notifications now fire only when the source activates; notifications mapped to state texts (e.g. a mode name) or numeric values are unchanged. (#342)

### v1.31.0 — 2026-08-05 { #v1-31-0 }

- Feat (equipments): new vendor-agnostic **camera** equipment type (spec 133). A camera equipment shows a periodically refreshed snapshot (equipment detail page and dashboard widget) and an on-demand live view (HLS), plus optional monitoring on/off, light mode and siren controls when the integration exposes them. Media is proxied through the Sowel backend, so the browser never talks to the camera or vendor relay directly and the camera's real URL is never exposed. Each feature is enabled by simply binding its data/order category, enforced server-side. No camera integration ships in core: vendor plugins provide the devices (a Netatmo camera community plugin is on its way). Known limitation: live view is not yet available on iOS Safari (snapshots work everywhere). Contributed by Romain (alpitux). (#339)
- Fix (ui): the service worker rule that keeps API calls network-only never actually matched, because the pattern was tested against the full URL instead of the path. No known user-facing impact, fixed for correctness. (#339)
- Chore (plugins): the legacy Netatmo Security plugin (monitoring on/off only) is removed from the plugin store, superseded by the camera equipment type and the upcoming Netatmo camera plugin. Instances that already installed it keep running it; it is simply no longer listed or updated. (#340)
- Thanks to @alpitux (#339).

---

## 1.30.x: Three-phase metering

### v1.30.0 — 2026-07-31 { #v1-30-0 }

- Feat (energy): the Energy → Live page can now show a per-phase power breakdown for three-phase installations. A main energy meter equipment may carry `power_l1` / `power_l2` / `power_l3` data bindings (a convention any integration exposing per-phase power can adopt), and when at least two phases are bound, a "Phase breakdown" panel renders one bar per phase under the live flow diagram, making an unbalanced phase visible at a glance. Single-phase installations are unaffected: without those bindings the panel does not exist. Pairs with the Legrand Energy plugin v2.1.0, which now discovers Legrand Drivia with Netatmo three-phase meters (NLY modules, ref. 412175) as a "Total" device plus one device per phase. Contributed by Romain (alpitux). (#336, legrand-energy #1)
- Thanks to @alpitux (#336).

---

## 1.29.x: Standard role and dashboard parity

### v1.29.4 — 2026-07-26 { #v1-29-4 }

- Fix (ui): the rain barchart tooltip showed the wrong bar on the 7-day view. A 7-day window renders 8 daily bars, so the weekday used as the chart key repeated and hovering one bar could show another day's value (e.g. hovering today's ~1 mm bar showed "Sunday 19 / 0 mm"). Bars are now keyed on their timestamp. (#334)
- Fix (history): rain totals collapsed to ~0 mm on the 30-day view. Rain is a cumulative total but the daily history stored only the average (about the total divided by 24). Daily rain is now summed from the hourly data, so the 30-day view shows real totals, matching the 24h and 7-day views (which were already correct). (#334)

### v1.29.3 — 2026-07-21 { #v1-29-3 }

- Fix (ui): the bulk "Stop all shutters" / "Stop all awnings" commands (zone toolbar, whole house, dashboard zone widget and its detail sheet, and the physical button-action picker) are now hidden when any shutter in scope cannot actually stop mid-travel (e.g. Bubendorff via iDiamant). This extends the single-shutter fix from v1.29.2 to grouped commands, which act on the whole zone subtree. Groups where every shutter supports Stop are unaffected. (#332)
- Thanks to @alpitux (#331, #332).

### v1.29.2 — 2026-07-20 { #v1-29-2 }

- Fix (ui): the shutter Stop button is now hidden when the bridge cannot actually stop the motor mid-travel. Some bridges (confirmed on Bubendorff shutters via an iDiamant with Netatmo bridge) only pause briefly before continuing to the original target, so a Stop button there was misleading. An integration signals this by omitting "STOP" from the move order; every shutter that keeps a real Stop is unaffected. (#327)
- Fix (equipments): shutter auto-binding now works for integrations that do not use Tasmota-style key names. Adding a shutter whose device exposes current_position / target_position / state (e.g. Legrand / Bubendorff Home+Control) produced an equipment with no bindings, shown as offline; a category-based fallback now binds it correctly. (#327)
- Thanks to @alpitux (#327).

### v1.29.1 — 2026-07-19 { #v1-29-1 }

- Fix (auth): follow-up to the v1.29.0 Standard role. A Standard user could still see config controls that the server rejects with a 403 (Edit / Delete on an equipment, the equipment Configuration panel, mode activation, chart save / delete, the update pill). These are now hidden, and the config-only pages (devices, calendar, integrations, plugins, MQTT / notification publishers, logs, backup) redirect a Standard user to the dashboard. Actuation (lights, gates, shutters, zone commands) and personal settings (profile, password, API tokens) are unchanged. (#319)

### v1.29.0 — 2026-07-19 { #v1-29-0 }

- Feat (auth): the **Standard** role is now scoped to viewing and operating. A Standard user can browse the dashboard and zones, see equipment states, and actuate equipments (open a gate or a door, toggle a light), but can no longer create, rename or delete equipments, recipes, zones or modes, nor change any configuration. All configuration is now admin-only, hidden in the UI and enforced server-side (a blocked action returns 403, so it cannot be worked around). This answers the surprise that a Standard account could alter equipments and recipes by accident. No migration needed: existing Standard accounts simply lose the config actions they should not have had. (#319)
- Fix (ui): a custom widget icon is now shown identically on a PC browser and on mobile. The desktop dashboard ignored the custom icon for most widget types (a pool-pump icon chosen for a plug showed on Android but reverted to the plug icon on desktop); it now honors the chosen icon for lights, switches, shutters, awnings, thermostats, heaters, water valves and pool equipment, matching mobile. (#318)

---

## 1.28.x: Watering weekdays

### v1.28.2 — 2026-07-18 { #v1-28-2 }

- Fix (ui): on the mobile dashboard, a contact sensor (door/window) modelled as a **Capteur** now shows "Ouvert / Fermé" instead of a bare "Oui / Non". The mobile widget card was formatting boolean sensor values generically; it now uses the same category-aware labels as the desktop card and the zone view (also fixes motion / water-leak / smoke labels on mobile). Note: a motorised door/gate is best modelled as an **Ouvrant**, which already derives open/closed from a contact and displays correctly everywhere. (#316)

### v1.28.1 — 2026-07-18 { #v1-28-1 }

- Fix (weather): rain totals could balloon to absurd values (e.g. 1392 mm over 24h from an actual 11.9 mm), which permanently blocked the Auto Watering rain-skip and plotted a flat "11.9 mm every hour" on rain charts. Netatmo's rolling 1h / 24h totals (`sum_rain_1` / `sum_rain_24`) were summed at every poll. Sowel now reads them as the totals they already are, and no longer stores them as time series. Live weather values are unchanged; existing rain charts self-correct within ~24h. (#312)

### v1.28.0 — 2026-07-17 { #v1-28-0 }

- Feat (recipes): recipe forms now support multi-select option fields, shown as toggle chips instead of a single dropdown. This powers a new per-slot **day of week** selector in the Auto Watering recipe (update the recipe to v1.2.0): each watering slot can be limited to chosen weekdays, and leaving it empty keeps watering every day. Example: water at 07:30 on school days and at 09:00 on Wednesday and the weekend. Existing watering schedules are unchanged. (#310, auto-watering #2)

---

## 1.27.x: Metering-aware switch

### v1.27.1 — 2026-07-10 { #v1-27-1 }

- Fix (equipments): creating a Switch / Plug on a metering device (e.g. SONOFF S60ZBTPF) now binds its power/energy, not just the on/off channel. v1.27.0 shipped the display side but the binding step missed the metering data. Note: plugs bound before this fix keep their on/off-only binding; re-create or re-bind them to pick up power/energy. (#302)

### v1.27.0 — 2026-07-10 { #v1-27-0 }

- Feat (equipments): a Switch / Plug now surfaces power and energy when the device reports them. A metering smart plug (e.g. SONOFF S60ZBTPF over Zigbee2MQTT) modelled as a Switch shows its live power next to the on/off toggle, feeds the energy dashboard (history and HP/HC), and appears in the live submeter breakdown, while keeping its ON/OFF control. A basic relay with no metering behaves exactly as before. (#300)

---

## 1.26.x: Notification re-notify

### v1.26.0 — 2026-07-07 { #v1-26-0 }

- Feat (notifications): notification mappings gain an explicit re-notify option. While a mapped value stays "active" (e.g. a State Watch alarm), the notification is re-sent on a fixed cadence and stops silently once it clears. Pick "None", "Indefinitely" or "Limited to N reminders" per mapping; it is separate from the anti-spam throttle. (#294)

---

## 1.25.x: Notification mapping editor

### v1.25.0 — 2026-07-01 { #v1-25-0 }

- Fix (ui): the notification mapping editor restores the zone filter when you re-edit a mapping. A recipe or equipment picked in a specific zone (e.g. a State Watch in the cave) no longer shows "all zones" with an unfiltered source list. (#291)
- Feat (ui): the recipe source dropdown now shows the equipment(s) each recipe instance applies to, e.g. "State Watch (Machine à laver)", so several instances of the same recipe are distinguishable. (#291)

---

## 1.24.x: Web Push notifications

### v1.24.3 — 2026-06-29 { #v1-24-3 }

- Fix (notifications): Web Push notifications are split into a title (the message) and a body (the value). A longer notification such as "Garage door open since" followed by a timestamp now reads on two lines instead of being truncated onto one. Telegram keeps its single-line format. Note: the "from Sowel" line on the notification is added by the browser/phone itself (it always shows which app sent the push) and cannot be removed.

### v1.24.2 — 2026-06-29 { #v1-24-2 }

- Fix (notifications): the "Test channel" button now delivers a real notification for the Web Push channel. It previously only validated the VAPID keys without sending anything, so it looked like nothing happened. It also returns a clear error when no device has enabled push yet. (#288)
- Fix (notifications): Web Push notifications no longer show a redundant "Sowel" title. The installed app (and the browser) already labels the notification with the Sowel name, so the message itself is now the notification heading. (#288)
- Fix (ui): the Administration > Notifications page is now readable on mobile. The publisher actions move onto their own row, the channel (Telegram or Web Push) is labelled correctly instead of always showing "Telegram", and mapping rows wrap cleanly. (#288)

### v1.24.1 — 2026-06-29 { #v1-24-1 }

- Fix (core): Web Push now works on iOS and Safari. Apple's push gateway rejected every notification (HTTP 403) because the default VAPID subject used a `.local` domain, which Apple refuses (Chrome and Android were unaffected). The default is now a valid contact, and existing instances self-heal the stored value on update without regenerating keys, so previously registered devices keep working. (#287)

### v1.24.0 — 2026-06-29 { #v1-24-0 }

Web Push as a notification channel for the installed PWA, plus two mobile layout fixes:

- Feat (core): new **Web Push** notification channel alongside Telegram. The installed PWA (over HTTPS) can receive native push notifications. VAPID keys are generated and stored on first boot, subscriptions are per user, and expired endpoints are pruned automatically. Configure it from Settings > Notifications: enable push on a device, then map a "Web Push" publisher to any equipment, zone or recipe value. (#284)
- Fix (ui): on mobile, the current time and sunrise/sunset are now shown in the top bar (they were desktop-only). (#285)
- Fix (ui): on mobile, the Wh / € toggle on Energy > Consumption is now reachable; it no longer overflows off-screen next to the period selector. (#285)

---

## 1.23.x: Sun-aware recipe building blocks

### v1.23.0 — 2026-06-24 { #v1-23-0 }

Recipe form building blocks for sun-aware scheduling (spec 126):

- Feat (recipes): new `select` recipe slot type, rendered as a dropdown with per-language option labels. A recipe can now offer a small closed list of named choices.
- Feat (recipes): new `ctx.helpers.getSunlight()` exposing the current sunrise, sunset and daylight flag to recipes (from the existing sunlight manager, offsets applied), so a recipe can schedule on sun times. Pairs with the `sunlight.changed` event to re-sync across days.
- Feat (recipes): new `hiddenWhen` slot rule, so a recipe form shows only the relevant field (e.g. a fixed-time picker for "fixed time", a minute offset for "sunrise/sunset"); the irrelevant field is removed from the layout, keeping the form aligned.
- Feat (ui): `number` recipe slots render as numeric inputs (with min/max), so values like a positive or negative minute offset can be entered cleanly; recipe slot grids use equal-width columns.

These ship for the new **Schedule On/Off** recipe (fixed time / sunrise / sunset windows), available from the plugin store.

---

## 1.22.x: Smart plug controls and Zigbee on/off binding

### v1.22.0 — 2026-06-23 { #v1-22-0 }

Zigbee on/off equipment binding fixes and smart plug controls:

- Fix (equipments): Zigbee2MQTT plugs and relays (Lidl, Legrand, ...) are now proposed when binding a `switch` (smart plug) equipment. Their on/off command is a boolean `light_toggle` order, which the binding matcher previously only recognised as an enum ON/OFF, so only Tasmota devices appeared. (#276)
- Feat (ui): `switch` (smart plug) equipments now have on/off controls everywhere (compact card, equipment card, detail page) plus a dedicated dashboard widget with a wall-socket picto and ON/OFF toggle, instead of a read-only badge. (#277)
- Fix (equipments): Zigbee water valves (e.g. SONOFF SWV) are now proposed when binding a `water_valve` equipment, and bind their full surface (state, flow, battery, irrigation) instead of being dropped. (#278)

New recipe in the store: **Schedule On/Off** ("Programmation horaire"), up to 3 daily ON/OFF windows for any on/off equipment.

---

## 1.21.x: Solar panel equipment

### v1.21.0 — 2026-06-12 { #v1-21-0 }

Solar Panel equipment + APsystems integration (spec 125):

- Feat (equipments): new `solar_panel` ("Solar Panel" / "Panneau Photovoltaïque") equipment type. One equipment = one PV panel = one inverter channel; binding a multi-channel inverter offers one candidate per channel (Panel 1 / Panel 2), a channel already used by another panel is no longer offered, and selection is single-device. Read-only.
- Feat (core): new generic `temperature_device` DataCategory: the internal temperature of a device (e.g. an inverter), distinct from `temperature` so it never pollutes a zone's room-temperature average. Streaming (15 min freshness) and historized by default.
- Feat (ui): dedicated solar dashboard widget: PV panel logo, produced power, current and voltage, identical on desktop and mobile, "Veille" when not producing. New "Solar" group on the Maison view, and a read-only detail panel (power / energy / voltage / current / inverter temperature).
- New plugin: `apsystems` (read-only), which discovers APsystems micro-inverters (DS3 / YC600 / QS1) from the [ESP32-ECU](https://github.com/mchacher/ESP32-ECU) MQTT bridge, one device per inverter, using the firmware Name as the stable identity so a hardware swap keeps the Sowel config (the serial is exposed as a read-only data point). Install it from the plugin store.

---

## 1.20.x: Energy cost valuation + shadow mode

### v1.20.0 — 2026-06-03 { #v1-20-0 }

Energy cost valuation (spec 123):

- Feat (energy/api): `GET /api/v1/energy/history` now returns `cost_hp`, `cost_hc` and `cost_total` (€) on every point and in totals, computed at read time from the existing `TariffPrices.hp` / `TariffPrices.hc` (€/kWh) already stored in `energy.tariff` settings. Per-point cost reflects the raw bucket consumption (matches chart bar tooltips); totals cost reflects the grid-side hp/hc (autoconso-subtracted) and matches the summary card. When the tariff is missing or both prices are 0, every cost field is exactly 0 and the request succeeds.
- Feat (energy/api): `GET /api/v1/energy/by-usage` adds per-submeter `cost` plus `totals.costByEquipment`, `totals.otherCost`, `totals.totalCost`, using a period-blended €/kWh derived from the main meter's HP/HC totals for the same window. Submeters store only `energy` (no HP/HC channel) so the blended rate keeps the cost computation to a single Influx pass; the trade-off is a slight (~5 %) attribution skew for an equipment running exclusively in HC vs. invoice-grade attribution. When there is no main meter, the blended rate is 0 and submeter costs are 0.
- Feat (UI/energy): new Wh / € toggle in the Energy page header. Cost mode swaps the bar chart Y axis and tooltips, the summary card totals and the by-usage stacked bar to euros. Toggle preference persisted in `localStorage` (`sowel_energy_unit`). When the tariff is not configured the toggle is disabled with a tooltip pointing to Settings > Tariff. Autoconso has no billed cost and is therefore hidden from the chart in € mode.
- Feat (UI/settings): TariffSettings shows a one-line hint under the prices, "Ces prix valorisent toute votre consommation passée et future", to show that prices apply at read time (changing prices re-values past data).
- Change (energy/api): `/api/v1/energy/status.tariffConfigured` semantics tightened from "any `energy.tariff` setting blob exists" to "at least one of `prices.hp` / `prices.hc` is > 0". A schedule-only tariff with 0/0 prices no longer enables the cost UI.

Shadow mode (spec 124):

- Feat (core): new `SOWEL_SHADOW_MODE=1` env var. When set, Sowel boots its HTTP server and serves the UI normally, but every outbound subsystem is gated off both at boot and at runtime: no plugin starts (no MQTT connect, no cloud poll, no OAuth refresh), no recipe instance is restored or armed, no MQTT publisher connects, no notification publisher subscribes, no GitHub version polling. The runtime gates on `PluginLoader.loadPlugin` and `RecipeManager.startInstance` mean that an admin clicking _Enable_ on a plugin or recipe inside a shadow instance does NOT cause it to dial out: the SQLite row updates, but the runtime stays inert.
- Feat (api): `GET /api/v1/system/mode` returns `{ shadowMode: boolean }`, used by the UI banner. Auth required, accessible to any authenticated user.
- Feat (ui): full-width amber **SHADOW MODE** stripe above the sidebar and content on every page, non-dismissable, when `shadowMode === true`. Localized FR + EN.
- Feat (logs): when shadow mode is active, a `warn`-level structured log line `module: "shadow-mode"` is emitted at boot with the container hostname, so any accidental activation of shadow mode on production is immediately visible in `docker logs sowel` and can be alerted on.
- Docs: new internal playbook in `scripts/howto-shadow.md` (not published to docs.sowel.org) describing the full lifecycle of a shadow instance: pre-flight checklist, backup, run with `SOWEL_SHADOW_MODE=1`, restore, test, cleanup, and a recovery section for the "I forgot to set the env var" case.

---

## 1.19.x: Display wake action

### v1.19.1 — 2026-06-02 { #v1-19-1 }

- Fix (UI/equipments): the auto-binding flow now picks up the `wake` order on display equipments. Before this fix, the `RELEVANT_ORDERS["display"]` whitelist in `bindingUtils.ts` listed only `language` and `brightness`, so even after the firmware advertised the new `display_wake` capability (iter 036) and the displays plugin v0.2.1 exposed it on the device, the equipment creation flow silently filtered it out. Result: the presence-display recipe v0.2.0 refused to start with `Display "..." has no order of category "display_wake" — firmware too old`. Fix: add `wake` to the display whitelist. Companion to spec 122. Note: the UI's `CANDIDATE_BASED_TYPES` set still excludes `display` (asymmetry with the backend's `binding-candidates.ts` which treats display as an "all"-candidate type). Aligning those is a follow-up; the whitelist fix is the minimal patch for the user-visible issue.
- Feat (UI/displays): the equipment card in the zone view now surfaces a display's current brightness inline next to the type label: `Display · 30 %` when lit, `Display · Off` when brightness is 0 (the recipe-driven sleep state). Previously the user had to click into the equipment detail page to read the slider value to know whether the panel was asleep.

### v1.19.0 — 2026-06-02 { #v1-19-0 }

- Feat (core): new `display_wake` order category for the display equipment type. A no-value action that tells the display to restore its last user-chosen brightness from local NVS. Spec 122. Used by the presence-driven sleep recipe (`sowel-recipe-presence-display` v0.2.0+) so the recipe no longer needs to know the user's preferred brightness level. Companion changes: `sowel-plugin-displays` v0.2.0 routes the order to `<prefix>/<id>/cmd/wake`; sowel-energy-display iter 035 splits NVS into `current_pct` + `user_pct`, restores `user_pct` on tap-wake or `cmd/wake`, and auto-extinguishes 2 minutes after a tap-wake if the recipe has not confirmed the wake.

---

## 1.18.x: Display equipment type

### v1.18.4 — 2026-06-02 { #v1-18-4 }

- Fix (UI/display): brightness slider polish. The v1.18.3 echo-driven draft clear left a short window where the rendered value could flash back to the previous binding value between the user release and the server echo. Replaced by a flat 1.5 s post-commit hold: the slider pins on the user's target until the firmware round-trip has reliably landed, no flicker. Slider step bumped from 5 to 10 (`min=0 max=100 step=10` → 11 well-spaced stops including the "Off" position at 0), per user feedback that the 5 % step felt too fine and the touch hit on 0 was unreliable.

### v1.18.3 — 2026-06-02 { #v1-18-3 }

- Fix (UI/display): brightness slider now commits the order on `onPointerUp` (pointer release) instead of via the 300 ms trailing debounce of v1.18.2, with no perceived latency between releasing the slider and the panel reacting. A 500 ms fallback debounce on `onChange` still covers keyboard / accessibility paths where pointerup never fires. The local draft value also stays pinned to the user's target until the WebSocket round-trip echoes the same value back, so the thumb no longer snaps back to the stale binding during the ~700 ms server cycle.
- Feat (UI/display): the slider's `min` lowered from 5 to 0 so the panel-off state ("Off", full LEDC duty zero on the firmware side) is reachable from the equipment detail card. The numeric readout renders "Off" instead of "0 %" when the value reaches zero. Companion firmware change on sowel-energy-display iter 035 supports 0 as the explicit off value, falls back to the default 80 % at boot if NVS holds 0 (recovery against a stuck panel after a power cycle while a sleep recipe was active), and wakes the panel on any tap when off (failsafe in case the recipe stops dispatching).

### v1.18.2 — 2026-06-02 { #v1-18-2 }

- Fix (UI/display): the brightness slider on the display equipment detail page is now debounced (300 ms trailing). React's `onChange` on a `<input type="range">` fires on every pointer-move event during a drag (5..10 / s). Before 1.18.2, each event posted to `/api/v1/equipments/:id/orders` and the displays plugin republished a `cmd/brightness` per event, hammering the firmware and amplifying the cmd flood. A slow scrub from 100 % to 5 % now produces exactly one MQTT cmd (the final value). Live thumb + numeric readout still track the drag locally for responsiveness. Companion firmware fix on sowel-energy-display iter 035 marshals the cmd through `lv_async_call` with coalescing to absorb any flood that still slips through.

### v1.18.1 — 2026-06-02 { #v1-18-1 }

- Fix (UI/equipments): the "Add equipment" device picker now filters down to display-capable devices when the equipment type is `display`. The v1.18.0 version forgot the `display` entry in `DeviceSelector`'s `EQUIPMENT_TYPE_CATEGORIES` and `bindingUtils`'s `RELEVANT_DATA / RELEVANT_ORDERS` maps, so the picker listed every device on the system and the create-with-devices flow silently bound nothing. Filters now match on the canonical display fields (`display_brightness` / `language` / `rssi`) and auto-create the 5 data bindings (firmware_version / uptime / rssi / language / display_brightness) + 2 order bindings (language / brightness) when the user picks a supervised device. Spec 120 follow-up.

### v1.18.0 — 2026-06-01 { #v1-18-0 }

- Feat (equipments): new `display` equipment type for Sowel-supervised displays. Companion plugin `sowel-plugin-displays` (separate repo) discovers displays via MQTT (retained `state` payload, LWT-driven availability) and exposes them as Sowel devices that bind to the new `display` equipment. The first vendor is the sowel-energy-display AMOLED firmware (iter 035, separate repo); future e-paper / OLED / ePOS displays follow the same wire contract with zero plugin change. New `DataCategory` values: `firmware_version`, `uptime`, `rssi`, `language`, `display_brightness`. New `OrderCategory` values: `set_language`, `set_display_brightness`. New widget family `displays` (zone-level aggregation `displaysOnline / displaysTotal`). New `DisplayPanel.tsx` on the equipment detail page renders the canonical fields with an inline language dropdown and brightness slider, hidden when the matching binding is absent. The dashboard widget picker hides displays: they are meta / control surfaces, not "things in the home" to be summarised. Spec 120 + 121.
- Feat (plugins/registry): added `displays` plugin (v0.1.0, owner mchacher, official): install from Admin → Plugins → Browse to start supervising displays. The plugin exposes `mqtt_url` / `mqtt_username` / `mqtt_password` / `topic_prefix` (default `sowel-display`) in its settings page.

---

## 1.17.x: Energy history per-period aggregation

### v1.17.0 — 2026-05-31 { #v1-17-0 }

- Feat (backend/api): `GET /api/v1/energy/history` and `GET /api/v1/energy/by-usage` now return a fixed number of pre-aggregated buckets per period: 24 hourly for `day`, 7 daily Mon-Sun for `week`, 28-31 daily for `month`, 12 monthly Jan-Dec for `year`. Pre-spec-119 a `?period=week` query returned 168 hourly points and `?period=year` returned ~365 daily points, forcing every consumer (web UI `EnergyBarChart.tsx` and the new sowel-energy-display firmware iter 034) to re-aggregate client-side. The aggregation now happens once in InfluxDB via Flux `aggregateWindow(every: $resolution, location: $tz)`, with bucket boundaries aligned to the server's local TZ (`Europe/Paris` by default; logged at startup). HP / HC tariff split is preserved on every bucket. Empty buckets are returned zero-filled so consumers iterate `0..N-1` without gap-handling code. `EnergyHistoryResponse.resolution` gains a new `"1mo"` literal for the yearly bucket. Spec 119.

---

## 1.16.x: Analyse chart improvements

### v1.16.0 — 2026-05-30 { #v1-16-0 }

- Feat (UI/Analyse): per-category chart families locked to a single chart. `temperature` / `humidity` / `pressure` / `co2` / `voc` / `noise` / `luminosity` / `power` / `voltage` / `current` / `wind` / `battery` form the **Measurements** family (line chart). `rain` / `energy` form the **Cumulative** family (bar chart). `motion` / `contact_door` / `contact_window` / `water_leak` / `smoke` form the **States** family (step chart on a `[0, 1]` axis with semantic tick labels: "fermé" / "ouvert", "absent" / "présent", etc.). The series picker greys out cross-family bindings with a "Famille incompatible" tooltip; a "Vider le graphe" button resets the family lock. Spec 118 F2 / F5 / F7.
- Feat (UI/Analyse): min/max envelope band on slow-moving Measurements series (temperature, humidity, pressure, CO2, VOC, noise, luminosity, power) at 1h / 1d resolution. A semi-transparent shaded area is drawn around the mean line between the API's `min` and `max` fields (already returned by the downsampled buckets). A global header toggle "Enveloppe min/max" turns the band on/off in memory; default on. Tooltip rows show `21.5 °C (18 / 26)` when the band is rendered. Spec 118 F1.
- Fix (backend/history): cumulative-category history queries (`rain`, `energy`) now read the pre-aggregated `mean` field from downsampled buckets (`sowel-hourly`, `sowel-daily`) instead of filtering on the raw `value_number` field that only exists in the raw bucket. The previous query path silently returned zero points on every aggregated rain / energy chart and fell back to the raw bucket, which holds only a few days of live-writer data. Caught on sowelox right after a 12-month rain backfill: the "Pluie" chart on Mois view stayed empty despite `sum_rain_24` daily totals being correctly written by the Netatmo backfill script. Spec 118 F8, with new `buildFluxQuery` unit tests covering both the downsampled and raw-bucket branches.
- Fix (UI/nav): clicking "Analyse" in the sidebar while on a saved-chart sub-route (`/analyse/<chartId>`) now navigates back to the empty workspace at `/analyse` instead of only toggling the section expansion. The previous click handler called `preventDefault` for any path starting with `/analyse`, making the new-chart workspace unreachable once a saved chart had been opened. Spec 118 F9.
- Feat (UI/Analyse): the empty Analyse workspace opens the add-series picker by default and preselects the first zone, so the chart-creation flow (zone → equipment → metric) is visible immediately on `/analyse`. The empty-chart placeholder shrinks to a quiet dashed panel pointing at the picker above. Spec 118 F9.
- Change (history): wind direction and gust details (`wind_angle`, `gust_strength`, `gust_angle`) are no longer historized by default. They remain visible live in the `WeatherPanel` (compass arrow, gust hero) but disappear from the Analyse picker on new installs and after redeploy on existing ones. Legacy points already in InfluxDB are harmless and decay with retention. Spec 118 F6.

---

## 1.15.x: Live submeter breakdown

### v1.15.7 — 2026-05-30 { #v1-15-7 }

- Fix (UI/Analyse): in the Année / Mois views, the X axis repeated the same month label many times ("mars mars mars … avr. avr. avr."). Root cause: the X axis was wired as categorical strings so every daily data point became its own X position. Switch to a continuous time scale (epoch ms + `tickFormatter`) so Recharts spaces ticks evenly by time and the formatter renders "mars" only where a tick actually lands. `minTickGap` is now period-aware (60/70/80/90 px for day/week/month/year).

### v1.15.6 — 2026-05-30 { #v1-15-6 }

- Feat (UI/Analyse): the Analyse page time-range selector is replaced with the same calendar navigator the Energy page uses: period tabs (Jour / Sem / Mois / Année) + prev/next chevrons + an "Aujourd'hui" reset. Users can now scrub to any absolute calendar window (a specific Tuesday, last August, 2025 overall) instead of only "the last N hours/days ending now", which was a blocker for visualising backfilled historical data on a chart. The 4 tabs are equal-width for visual rhythm, and the navigator layout mirrors the Energy header (title left, navigator right).
- Feat (UI/Analyse): mobile burger + saved-charts drawer (`AnalyseMobileNav`), like the Energy mobile nav. On `/analyse/*` the topbar burger opens a drawer listing the user's saved charts plus a "Nouveau graphique" entry, so users can switch between charts without going through the desktop sidebar. The h1 page title is hidden on mobile (the topbar already shows it), reclaiming vertical space for the chart.
- Feat (UI/Analyse): friendly metric labels everywhere a binding chip or legend appears, even on saved charts. The chart pills, tooltip and legend now show "Température extérieure" / "Batterie Module Extérieur" / etc., rather than the raw alias (`temperature_2`, `battery_3`). Saved charts re-fetch their equipment's bindings at load to enrich the labels.
- Change (mobile UX): drop the redundant `⋮` MoreVertical button in the mobile topbar: it opened the same drawer (Settings / Plugins / Account / Logout) as the bottom-nav "Plus" button. One entry point, no duplicate.
- Fix (UI/Analyse): TZ-correct date arithmetic in the period navigator. The previous shift used `toISOString().slice(0, 10)` (= UTC date string), which silently lost a day when local time was ahead of UTC: the forward arrow appeared stuck and backward skipped days. Replaced with a local-date formatter.

### v1.15.5 — 2026-05-30 { #v1-15-5 }

- Fix (history): outdoor temperature and humidity bindings (`temperature_outdoor` / `humidity_outdoor` categories, typically the Netatmo outdoor module) are now historized by default. The `CATEGORY_DEFAULTS_ON` whitelist in `history-writer.ts` only knew the indoor variants, so on-by-default fell through to OFF and no point was ever written to InfluxDB. Existing equipments pick up the change at next history-writer cache refresh (any `equipment.updated` event, or boot). First `resolveHistorize` unit-test file added to lock the contract for the on-by-default set.
- Feat (UI/history): replace raw binding aliases (`temperature_2`, `humidity_2`, `battery_3`, …) with equipment-level human-readable labels everywhere a binding chip or legend appears: Analyse picker chips, series pills, chart Tooltip / Legend, and the History panel of the equipment detail page. Indoor / outdoor disambiguation comes from the data category itself (`Température intérieure` vs `Température extérieure`); only multi-instance categories with no semantic sibling (typically multiple batteries on a multi-module weather station) leak a device name as a disambiguator (`Batterie Module Extérieur` / `Anémomètre` / `Pluviomètre`). Hovering a chip still shows the raw alias as a tooltip for power users.

### v1.15.4 — 2026-05-29 { #v1-15-4 }

- Fix (UI/weather): the Netatmo outdoor module (NAModule1) is now bindable on a `weather` equipment. The category filter in the device selector only listed `temperature` / `humidity` (indoor variants), so the outdoor module, the only one carrying the _outdoor_ temperature, was hidden from the compatible-devices list and silently skipped by the auto-binding loop. Add `temperature_outdoor` and `humidity_outdoor` to the filter, and to `SENSOR_DATA_CATEGORIES` so the bottom-sheet detail view picks them up too. Locked with unit tests.
- Feat (UI/weather): rework the dashboard weather widget to surface **outdoor and indoor temperatures side by side** when both modules are bound. Humidity is dropped from the compact view (the second temperature is the more useful comparison). When only one of the two is bound, the single temperature carries its explicit `Extérieur` / `Intérieur` caption, since reading just `20.5°` left the user wondering which it was. Lookup is by category, not by alias, so the Netatmo key collision (both modules send `key: "temperature"`) is handled correctly.
- Feat (UI/weather): the bottom sheet (tap the widget) is reorganised by physical module: one compact section per device (Outdoor Module, Indoor Station, Rain Gauge, Wind Gauge) with the device name and battery in the section header. Same mental model as the equipment detail page (`WeatherPanel`), rendered as stacked sections instead of a card grid. Per-row `(Intérieur)/(Extérieur)` suffixes are removed: the section header is the disambiguator.

### v1.15.3 — 2026-05-29 { #v1-15-3 }

- Change (deployment): in-app self-update is now **enabled by default**. The official `docker-compose.yml` mounts `/var/run/docker.sock` into the Sowel container, so the "Update now" button in the Admin UI works out of the box on a fresh install. The `docker-compose.override.example.yml` opt-in template is gone. **Security trade-off**: mounting the Docker socket gives the Sowel container effective control over the host's Docker daemon, so a successful RCE against Sowel would escalate to host root. For hardened or multi-tenant deployments, remove the `docker.sock` line from the compose file to opt back out: the rest of Sowel keeps working, only the in-app updater is disabled. This reverses the v1.7.0 (spec 105) decision after field feedback: nearly every install hit the "update unavailable" message without guessing they had to copy an override template. Existing installs are NOT touched; the new default only applies to compose files freshly fetched from the repo.

### v1.15.2 — 2026-05-28 { #v1-15-2 }

- Fix (core): the official `docker-compose.yml` now declares `extra_hosts: ["host.docker.internal:host-gateway"]` on the `sowel` service. MQTT-based plugins (Zigbee2MQTT, LoRa2MQTT, Tasmota, Shelly, Somfy RTS bridge...) can now reach a broker hosted on the same machine via `host.docker.internal:1883`, with no need to hard-code the host's LAN IP (fragile under DHCP). Existing installs pick up the change after refreshing their compose file or pulling the new image with the manual block added (see `docs/user/host-setup.md`).
- Fix (UI/PWA): removed an unconditional service-worker unregister loop that ran on every page load and killed the PWA registration as soon as `vite-plugin-pwa` installed it. Chrome on Android refused to show the install prompt because no controlling SW existed at evaluation time. Install banners now appear again on HTTPS deployments; existing visitors should clear site data once so the previous wipe doesn't replay.
- Fix (UI/weather forecast): creating a `weather_forecast` equipment from the UI now auto-binds the 25 data points emitted by the Open-Meteo plugin. The frontend auto-binding map had no entry for `weather_forecast`, so every `j1_*`..`j5_*` key was silently filtered out and the resulting equipment displayed an empty forecast panel. The relevant Sowel categories (`weather_condition`, `temperature_outdoor`, `rain`, `wind`) are now declared and locked by a unit test.

### v1.15.1 — 2026-05-27 { #v1-15-1 }

- Feature (API): new optional `?type=<EquipmentType>` query parameter on `GET /api/v1/equipments`. Returns only equipments of the requested type (e.g. `?type=energy_meter`). Unknown values return an empty list rather than a 400 so callers can safely forward user input. Lets memory-constrained clients (like the sowel-energy-display ESP32 firmware) drop a 100 KB payload to a few KB by asking only for the entries they need.

### v1.15.0 — 2026-05-27 { #v1-15-0 }

- Feature (Energy UI): a "Consumption breakdown" donut now sits below the Maison/Réseau/Solaire diagram on the Live page (spec 117). One segment per `energy_meter` submeter and an "Other" residual for what no clamp measures, sized by instantaneous power (W). Updates reactively from the existing equipments WebSocket stream, no new endpoint or DB change. Colors match the historical By-usage chart so a given clamp keeps the same color in both views. Offline submeters drop out of the donut but stay listed greyed in the legend.

## 1.14.x: Equipment availability

### v1.14.1 — 2026-05-26 { #v1-14-1 }

- Fix (UI): the "Total" label under the Production solar chart now equals the sum of the stacked bars (autoconsumption + grid injection). Previously the label was sourced from the raw inverter `energy` series while the bars summed the per-minute `autoconso` and `injection` series, and the two could drift by ~1 kWh per day because of cross-meter timing skew. Visual only, no data lost.

### v1.14.0 — 2026-05-26 { #v1-14-0 }

- Equipments: every equipment now exposes a derived `status` field (`online` / `degraded` / `offline`) computed in memory from the backing devices' `status` and the freshness of streaming bindings (spec 116). The UI ships amber "Degraded" and red "Disconnected" badges on every surface where users see equipment values: compact zone rows (badge replaces controls when fully offline), equipment detail header, energy cumuls panel (with last-update caption), zone aggregation pills (`(N unavailable)` hint when an offline equipment was excluded from a metric). The Live Energy page gains a top banner that flags stale or disconnected meters explicitly. Triggered by a real bug: a Shelly Pro 3EM switched off at the electrical panel kept the live energy graph displaying its last value as if it was live, with zero indication of staleness.
- Plugin contract: a new mandatory section in `plugin-development.md` documents that every plugin MUST keep `device.status` truthful via `updateDeviceStatus()`. A prod audit found 24 devices stuck at "online" with `lastSeen` between 1 hour and 49 days; those are upstream plugin bugs to fix (Z2M `availability` topic, MCZ Socket.IO disconnect, etc.), not Sowel core gaps. Sowel intentionally does not add a generic `device.lastSeen > timeout` watchdog because battery-powered Zigbee endpoints can stay silent for days without being offline.
- API: new `GET /api/v1/system/sunlight` endpoint exposing sunrise / sunset / isDaylight (#218). Also: `GET /equipments` and `GET /equipments/:id` payloads gain `status` + optional `statusReason`; `GET /zones/:id/aggregated` payload gains `unavailableEquipmentsByCategory`; WebSocket gains a new `equipment.status.changed` event broadcast on every transition.

## 1.13.x: Awning equipment

### v1.13.2 — 2026-05-24 { #v1-13-2 }

- Fix (zones): excluded `pool_cover` equipments from the shutter zone aggregates (`shuttersOpen` / `shuttersTotal` / `averageShutterPosition`). Pool covers share the `shutter_position` data category with shutters and were being counted, which surfaced phantom "all shutters" pills and bulk commands on Piscine zones (and their parent zones, e.g. an Outdoor → Pool subtree inherited them recursively). The `allShuttersOpen/Stop/Close` zone orders already targeted `type=shutter` only so executing the phantom command was a no-op: only the UI was wrong. The fix also makes awning and pool_cover exclusions uniform (positive `type === "shutter"` check).

### v1.13.1 — 2026-05-24 { #v1-13-1 }

- Fix (zones): dropped the `awningsDeployed` / `awningsTotal` zone aggregates that shipped by mistake with v1.13.0. Awnings reuse the `shutter_position` data category but are intentionally not aggregated at the zone level: the dashboard awning widgets compute their counts locally. The "Stores bannes X/Y" pill is removed from the zone view, and a regression assertion now guarantees awnings don't pollute the shutter aggregates either. Bulk zone commands (`allAwningsExtend/Stop/Retract`) are untouched.

### v1.13.0 — 2026-05-23 { #v1-13-0 }

- Equipments: new `awning` equipment type (spec 115), sibling of `shutter`. Same control surface (position 0–100 + OPEN/STOP/CLOSE), with awning-specific vocabulary throughout the UI: "Déployer / Rétracter" buttons, "Déployé / Rétracté" state pills, and a dedicated "Stores bannes" group in the zone view. The mapping is RF-up = retract (position 0), RF-down = deploy (position 100).
- UI: V3 awning illustration shipped across the dashboard (single-equipment widget, family widget, zone-family widget, mobile widget card, detail sheet slider) and the home view (compact card, hero icon, aggregation pills, group header). Open state = window + cassette + 10 trapezoidal scalloped stripes in Sowel primary blue / primary-light. Closed state = window + cassette + small retracted fringe. Two icon components: `AwningIcon` (24 viewBox, state-aware) for icon contexts, `AwningWidgetIcon` (56 viewBox, 120 px, gradient polish) for dashboard widgets.
- Fix: the awning detail page used to render an empty card: controls were gated on `isShutter` only, so `Extend/Stop/Retract` never showed. Same gate was missing on the single-equipment dashboard widget (showed only the position number, no icon). Both fixed.
- Plugin: new `somfy-rts` integration in the registry ([repo](https://github.com/mchacher/sowel-plugin-somfy-rts), v1.0.3). Bridges the open-source [somfyrts2mqtt](https://github.com/mchacher/somfyrts2mqtt) ESP32 + CC1101 hardware (v0.2.0+) into Sowel: auto-discovers Somfy RTS shutters and awnings from retained Tasmota SENSOR topics, parses position/direction/target, and dispatches OPEN/STOP/CLOSE + percentage to `cmnd/<root>/<remote>/...`.

## 1.12.x: Weather station UX

### v1.12.1 — 2026-05-20 { #v1-12-1 }

- Build: raised the PWA workbox precache cap to 5 MiB. The main UI bundle crossed the 2 MiB default after the spec 114 rework, which broke the v1.12.0 Docker build. No runtime change. A follow-up will split the bundle via `manualChunks` so the cap can come back down.

### v1.12.0 — 2026-05-20 { #v1-12-0 }

- UI: weather station rework (spec 114). The "Station Météo" widget now renders a clean 1×1 tile on both PC and mobile (outdoor temperature in big mono font + humidity below, nothing else), and a tap (or click on desktop) opens a drawer with the full reading. The drawer also surfaces the Sowel-computed `rain_24h` / `rain_1h` totals, so users whose Netatmo plugin only auto-bound the bare `rain` (mm/h) device-side still see the actual 24 h rainfall. The compact zone row now shows 4 values (temp / humidity / `mm/24h` rain / wind) with the same computed-data fallback. The equipment detail `WeatherPanel` injects the computed values into the rain module card too, and the wind module gained a small directional arrow + compass abbreviation derived from `wind_angle`.
- UI: history bar chart readability. On 7 d / 30 d ranges, raw hourly samples are now bucketed into daily totals (so a single rainy afternoon shows as one Thursday bar rather than two detached spikes labelled "jeu. 14" twice). Per-range tick cap (7 d → 7 labels, 30 d → 10), two-line X labels on 7 d (weekday + day), compact `DD/MM` on 30 d, responsive font size on mobile widths. Tooltip switches to "Thursday 14 May" on daily buckets.
- UI: PWA. Added the standard `mobile-web-app-capable` meta alongside the Apple-specific one to silence the Chrome deprecation warning in DevTools.

## 1.11.x: Plugin soft isolation

### v1.11.1 — 2026-05-19 { #v1-11-1 }

- Reliability: Sowel now installs process-wide handlers for `uncaughtException` and `unhandledRejection` (spec 112). When a throw escapes every other guard (a `setInterval` callback in the core, an unawaited promise in an MQTT publish, a native module surprise), the new handlers log a `fatal` entry with the full stack to stdout and to `data/logs/sowel.N.log`, then exit cleanly so Docker's restart policy reboots the container. Before, an uncaught crash left no trace and Docker just looped silently. After, every post-incident investigation has at minimum one log line to start from. No behavior change in the nominal path; the handlers are pure safety net.
- Security: new audit log persists every security-sensitive action in the new `audit_log` SQLite table (spec 113). Captured events cover authentication (login success/failure, logout, API token create/delete), user management (create/update/delete/password change), settings updates, mode activation/deactivation, backup export/restore, and plugin install/uninstall/update/enable/disable. Each entry records the actor (user id + username + token kind), source IP, action, target, and a JSON `meta` blob with redacted values for sensitive keys (`password`, `token`, `secret`, `apiKey`). A new admin-only endpoint `GET /api/v1/audit` exposes the trail with filters by actor, action prefix, and date range. Retention is 365 days, purged at boot.

### v1.11.0 — 2026-05-19 { #v1-11-0 }

- Security hardening: every integration plugin now runs with scoped Proxies on its `PluginDeps` (spec 111). Four invariants are enforced at the JS layer: a plugin can only read or write settings under its own `integration.<own-id>.` prefix (plus a small allowlist of globals like `home.latitude`), can only emit events from a `system.*` whitelist (no domain-event impersonation), can only mutate devices belonging to its own integration, and lifecycle method errors (`refresh`, `getStatus`, etc.) are confined with typed fallbacks instead of crashing the core. Validated locally against the 13 plugins of the registry with zero false positives. No breaking change for plugin authors: the `PluginDeps` shape and method signatures are bit-for-bit identical, so existing plugins keep working without modification. The isolation is unconditional in this release; there is no opt-out. Rollback is via Docker image downgrade.
- Audit: spec 089 (plugin supply-chain SHA256) plus spec 111 together close the dominant plugin threat vectors. Residual gaps (direct `better-sqlite3` access from a plugin, arbitrary `fetch`, infinite loops, `process.exit`) require hard isolation via worker threads and are documented as out of scope until the registry grows past trusted owners.
- Docs: new "Plugin scoping" section in `plugin-development.md` (EN+FR) explaining the four invariants for plugin authors, the explicit allowlists in `scoped-deps.ts`, and what the Proxy does not protect against.

## 1.10.x: Changelog at your fingertips

### v1.10.3 — 2026-05-17 { #v1-10-3 }

- Refactor: every binding resolution across the UI and the recipe engine now goes through a shared category-first resolver. Manually re-bound equipments (where the alias defaults to the device key) keep working everywhere: zone view, equipment detail, mobile dashboard sheet, mobile direct toggle, close-all-valves, and recipe-driven dispatch (motion-light, switch-light, presence-heater, state-trigger-light). Closes the latent bug class behind the v1.10.2 pool-cover incident. Spec 110.

### v1.10.2 — 2026-05-17 { #v1-10-2 }

- Fix: the pool pump's ON/OFF toggle no longer wraps to a second line under the icon in the compact zone view.
- Fix: pool cover (and any shutter) OPEN/STOP/CLOSE buttons reappear in the zone compact view, the mobile dashboard sheet, and the equipment detail page when the binding was created with the device key as alias (e.g. after a manual re-bind through the UI). The controls now resolve the move/position bindings by category, mirroring the dashboard widget's existing logic.

### v1.10.1 — 2026-05-17 { #v1-10-1 }

- Fix: a partial discovery announcement from an integration plugin no longer silently destroys equipment bindings. Before, if a Tasmota / Zigbee2MQTT / etc. device temporarily failed to advertise one of its keys on reconnect, the `device_data` / `device_orders` row was deleted and the FK CASCADE wiped any equipment binding to it. The pool cover lost its open/close command this way after the v1.10.0 restart. Bound rows are now preserved across partial re-discoveries; only truly orphaned rows are still cleaned up (spec 109).

### v1.10.0 — 2026-05-17 { #v1-10-0 }

- Each row of the topbar updates sheet now exposes a discreet changelog icon next to the Update button. Click it to open the matching release notes (this page for Sowel core, the plugin's GitHub release page for plugins) in a new tab (spec 107).
- Release Notes moved into the User Guide table of contents.
- CI now refuses to publish a release unless this page has an entry for the new version in both EN and FR (spec 108). Side effect: every in-app "View changes" link is guaranteed to land on a populated section.

---

## 1.9.x: Actionable updates pill

### v1.9.0 — 2026-05-17 { #v1-9-0 }

- Topbar updates pill now opens an `UpdatesSheet` listing Sowel core + outdated plugins, with a one-click `Update` button per row (spec 106). Replaces the old blind redirect to `/plugins`, which left core updates invisible.

---

## 1.8.x: Charts & activity feed

### v1.8.1 — 2026-05-17 { #v1-8-1 }

- Time-series charts now use a linear time scale on the X axis. Motion / contact / sparse weather data is no longer visually compressed when events are bunched in time.

### v1.8.0 — 2026-05-16 { #v1-8-0 }

- New activity feed in zone view (spec 101). Shows the last 24 h of events with a responsive cap (10 on mobile, 100 on desktop), filtered by binding category and scoped to the current zone.

---

## 1.7.x: WAN hardening

### v1.7.0 — 2026-05-15 { #v1-7-0 }

- WAN hardening (spec 105): CSP and WebSocket Origin check tightened for safe public exposure behind a Cloudflare tunnel. Google Fonts allow-listed for the Nunito heading font. Docker socket accessible to the non-root `sowel` user.
- CI: native ARM64 GitHub runner with parallel builds: multi-arch release time dropped from ~15 min to ~3 min.

---

## 1.6.x: Design system + plugin supply chain

### v1.6.6 — 2026-05-15 { #v1-6-6 }

- Setup wizard auto-triggers the restart after submit; unified decimal separator for latitude/longitude inputs.
- CI: GHCR retention policy: old container versions auto-pruned on each release.

### v1.6.5 — 2026-05-15 { #v1-6-5 }

- First-login Home setup wizard. Restart helper now passes `--force-recreate` so it actually restarts.

### v1.6.4 — 2026-05-15 { #v1-6-4 }

- Plugin install only refuses _escaping_ symlinks now; internal symlinks are allowed (spec 089 C1).

### v1.6.3 — 2026-05-14 { #v1-6-3 }

- Self-update normalises the compose file to `:latest`, force-recreates the container, and verifies the new version (spec 104).
- CI: GitHub Release creation gated behind successful ARM64 build.

### v1.6.2 — 2026-05-14 { #v1-6-2 }

- Plugin supply chain hardening (spec 089 C1+C2): SHA256 hashes pinned in the registry, community-namespace install confirmation, restore path confinement, extension whitelist, symlink refusal, size cap.

### v1.6.1 — 2026-05-14 { #v1-6-1 }

- Docker build fix: `design-system/` is now copied into the UI build stage.

### v1.6.0 — 2026-05-14 { #v1-6-0 }

- Major UI overhaul to design-system parity (specs 094–100):
  - New design-system palette and tokens
  - Sidebar refactored into reusable components
  - Zone view 2-column layout on desktop with cluster aggregation strip and variant pills
  - Icon-only zone command toolbar
  - Dashboard widget chrome unified
  - Typography polish (letter-spacing, H1 standardisation, tabular nums by default)
  - Equipment row chrome refactor and light-on glow
  - Strict mock alignment on zone panels, mobile parity with mockup
- One-command installer (`install.sh`) added.

---

## 1.5.x: Energy & recipes expansion

### v1.5.10 — 2026-05-10 { #v1-5-10 }

- Internal docs revert.

### v1.5.9 — 2026-05-09 { #v1-5-9 }

- Recipe picker rewritten as a compact popover (side-positioned on desktop, bottom sheet on mobile). Pastel palette + rounded corners on the by-usage energy chart.

### v1.5.8 — 2026-05-08 { #v1-5-8 }

- New `state-trigger-light` recipe (spec 092). Recipe slots gain `crossZone` and `includeDescendants` constraints, plus a zone-first picker for single-equipment slots.

### v1.5.7 — 2026-05-08 { #v1-5-7 }

- Power-only submeters and a by-usage energy breakdown chart (spec 091). Submeter cumulative Wh exposed as computed equipment data.

### v1.5.6 — 2026-05-03 { #v1-5-6 }

- Per-mapping enable/disable toggle on MQTT publishers (spec 090).

### v1.5.5 — 2026-05-03 { #v1-5-5 }

- Plugin hot-load: transitive imports cache-busted.

### v1.5.4 — 2026-05-03 { #v1-5-4 }

- Plugin API: `getDeviceDataLastUpdated` getter exposed; `shelly_mqtt` registry bump.

### v1.5.3 — 2026-05-03 { #v1-5-3 }

- Energy production query falls back to the hourly bucket when raw is missing. Consumption tooltip splits HP/HC into grid-only + autoconsumption.

### v1.5.2 — 2026-05-03 { #v1-5-2 }

- Compact header pills replace the alarm banner and integration warning. Live-energy status splits by which source dominates the supply. Plugin unload always calls `stop()`.

### v1.5.1 — 2026-05-03 { #v1-5-1 }

- Self-consumption writer (spec 086 steps E+F), plus aggregator/history bug fixes. New `getDeviceDataValue` getter for plugin baseline hydration.

### v1.5.0 — 2026-05-02 { #v1-5-0 }

- Live power-flow page (`/energy/live`) with auto-detection of sources. Shelly MQTT plugin added to the registry. History migration tool for orphaned equipments.

---

## 1.4.x: Pool heat pump

### v1.4.2 — 2026-05-01 { #v1-4-2 }

- Mobile dashboard renders pool heat pump like a thermostat. Disabled integrations stay visible on the Integrations page. Enable/disable toggle surfaced directly on the row.

### v1.4.1 — 2026-05-01 { #v1-4-1 }

- Persistent Disable/Enable toggle on the integration drawer. Old `ghcr.io/mchacher/sowel` images auto-pruned after self-update.

### v1.4.0 — 2026-05-01 { #v1-4-0 }

- New `pool_heat_pump` equipment type plus the Modbus plugin scaffolding it relies on.

---

## 1.3.x: Pool equipments

### v1.3.2 — 2026-04-19 { #v1-3-2 }

- Alarm reminder logic moved into the Telegram notification publisher (spec 083). Theme-aware fills for the pool pump icon (dark mode). Open/Closed pill in compact shutter and pool cover cards.

### v1.3.1 — 2026-04-19 { #v1-3-1 }

- Recipe slot layout: equal-width columns for homogeneous pairs.

### v1.3.0 — 2026-04-19 { #v1-3-0 }

- New `pool_pump` and `pool_cover` equipment types (spec 081), with inline controls in the compact zone view and a dedicated channel picker on the device side. Multi-channel devices can now back multiple equipments. Plugin registry can be reloaded on demand from the UI.

---

## 1.2.x: Equipment dispatch v2 + domain categories

### v1.2.15 — 2026-04-19 { #v1-2-15 }

- Tasmota plugin registered v1.0.0 (spec 080). Plugin `install()` redirects to `update()` on reinstall.

### v1.2.14 — 2026-04-18 { #v1-2-14 }

- Devices store enum values; UI surfaces dynamic action values (spec 079). New `zone_order` button effect type with zone-first equipment selection (spec 078).

### v1.2.13 — 2026-04-18 { #v1-2-13 }

- Refactor: `dispatchConfig`, `apiVersion`, brute-force fallback removed (spec 074). v2 dispatch is now the only path.

### v1.2.12 — 2026-04-18 { #v1-2-12 }

- Order categories for zone-order resolution (spec 077). New outdoor temperature/humidity categories and updated `netatmo-weather` plugin (spec 076).

### v1.2.11 — 2026-04-18 { #v1-2-11 }

- New domain categories for `media_player`, `appliance`, and `thermostat` (spec 073).

### v1.2.10 — 2026-04-18 { #v1-2-10 }

- Thermostat zone order resolves through the setpoint category (spec 070).

### v1.2.9 — 2026-04-18 { #v1-2-9 }

- Zone orders resolve aliases by category instead of hardcoded names (spec 069).

### v1.2.8 — 2026-04-18 { #v1-2-8 }

- Order dispatch v2: plugins receive `orderKey` directly instead of a `dispatchConfig` blob (spec 067).

### v1.2.7 — 2026-04-15 { #v1-2-7 }

- Shutter zone orders use the OPEN/CLOSE state instead of a position.

### v1.2.6 — 2026-04-12 { #v1-2-6 }

- New `onChangeOnly` option on MQTT publishers.

### v1.2.5 — 2026-04-12 { #v1-2-5 }

- Restore snapshot on every reconnect. This reverts the v1.2.4 change after side effects.

### v1.2.4 — 2026-04-12 { #v1-2-4 }

- MQTT publishers no longer loop on snapshot when the broker reconnects; re-publish on mapping change.

### v1.2.3 — 2026-04-12 { #v1-2-3 }

- Removed the PID file lock: it caused a Docker crash loop on container restart.

### v1.2.2 — 2026-04-12 { #v1-2-2 }

- Internal cleanup.

### v1.2.1 — 2026-04-12 { #v1-2-1 }

- Self-update helper container preserves the host compose `working_dir`.

### v1.2.0 — 2026-04-12 { #v1-2-0 }

- Plugin registry decoupled from the Sowel release cadence + `sowelVersion` compatibility field (spec 066).

---

## 1.1.x: Water + freecooling

### v1.1.7 — 2026-04-12 { #v1-1-7 }

- Update badges and buttons now use red instead of amber.

### v1.1.6 — 2026-04-12 { #v1-1-6 }

- Internal cleanup.

### v1.1.5 — 2026-04-12 { #v1-1-5 }

- Self-update helper container keeps `AutoRemove` off temporarily for debugging.

### v1.1.4 — 2026-04-12 { #v1-1-4 }

- Internal cleanup.

### v1.1.3 — 2026-04-12 { #v1-1-3 }

- Self-update pulls by version tag instead of `:latest` (avoids racing with concurrent releases).

### v1.1.2 — 2026-04-12 { #v1-1-2 }

- New freecooling recipe: closes shutters before sunrise (spec 065).

### v1.1.1 — 2026-04-12 { #v1-1-1 }

- Recipe packages can hot-install and hot-update without engine restart.

### v1.1.0 — 2026-04-12 { #v1-1-0 }

- New `water_valve` equipment type (spec 062) and auto-watering recipe (spec 063).
- Computed weather data: rain-1h / rain-24h plus cumulative bar charts (spec 064).
- Timezone is now auto-derived from the home location (spec 061), with a safe fallback when the settings table is missing on a fresh install.
- Recipe UX polish, clock seconds, plugin auto-start after install/update.

---

## 1.0.x: First versioned releases

### v1.0.8 — 2026-04-11 { #v1-0-8 }

- Internal cleanup.

### v1.0.7 — 2026-04-11 { #v1-0-7 }

- Self-update helper container pattern + detection improvements (spec 060).

### v1.0.6 — 2026-04-11 { #v1-0-6 }

- Internal cleanup.

### v1.0.5 — 2026-04-06 { #v1-0-5 }

- Remote plugin registry, fetched at runtime with local fallback (spec 059).
- Docker base image switched to Debian Trixie for Python 3.13+ (Panasonic Comfort Cloud bridge compatibility).
- CI builds `amd64` only at this stage (~5 min vs ~15 min), with ARM64 added back later.
- Semver-aware comparison for plugin updates.

### v1.0.4 — 2026-04-06 { #v1-0-4 }

- Internal cleanup.

### v1.0.3 — 2026-04-06 { #v1-0-3 }

- Backup line-protocol export handles non-string InfluxDB values. Restore clears `recipe_log` to avoid orphan FK refs. Docker runtime keeps `python3` for the Panasonic Comfort Cloud plugin bridge.

### v1.0.2 — 2026-04-06 { #v1-0-2 }

- Backup now includes `refresh_tokens` so a restored instance keeps users logged in.

### v1.0.1 — 2026-04-06 { #v1-0-1 }

- Backup `PRAGMA foreign_keys` moved outside the SQLite transaction (it had no effect inside).

### v1.0.0 — 2026-04-06 { #v1-0-0 }

- First versioned release. Adds `package.json` versioning, the Dockerfile, the GitHub Actions release pipeline, and the reference `docker-compose.yml` (spec 055). Everything before this point lives in pre-release git history only.
