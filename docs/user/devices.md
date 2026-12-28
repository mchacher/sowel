# Devices

Devices are everything wired to Sowel: a Zigbee bulb, a Shelly relay, a Netatmo weather station, a LoRa sensor, a Panasonic heat pump talking to a cloud API. Sowel auto-discovers them through **integration plugins** and turns them all into the same shape.

**A Device is what's on the network. An [Equipment](equipments.md) is what's in the room.**

You will rarely manipulate devices directly -- they are the technical layer that everything else in Sowel sits on top of. But understanding what Sowel does to them is what explains why the rest works without glue code.

![Devices admin page — auto-discovered hardware across integrations](../screenshots/devices-en.png)

---

## One data model for the whole house

Every protocol describes its hardware differently. A Zigbee thermometer sends its temperature one way; a Netatmo cloud API sends it another; an ESPHome device sends it a third. If you have ever wired up a "smart home" by hand, you know the cost: every new device means new YAML, new templates, new nuance.

Sowel takes the opposite path. It defines a **single, normalized data model**, and the plugins do the translation work.

The data model is a closed list of about fifty **semantic categories** that match what a home actually measures:

| Theme    | Categories                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------- |
| Climate  | `temperature`, `humidity`, `pressure`, `co2`, `voc`, `noise`                                            |
| On / off | `on_off_state`: a lamp, a plug, a pump, a TV                                                            |
| Light    | `light_brightness`, `light_color_temp`, `light_color`, `luminosity`                                     |
| Movement | `motion`, `contact_door`, `contact_window`                                                              |
| Energy   | `power`, `energy`, `voltage`, `current`                                                                 |
| Safety   | `water_leak`, `smoke`, `lock_state`                                                                     |
| Outdoors | `temperature_outdoor`, `humidity_outdoor`, `wind`, `rain`, `uv`, `solar_radiation`, `weather_condition` |
| Pool     | `pool_water_temperature`, `pool_temperature_setpoint`                                                   |

The full list lives in the [technical reference](../technical/data-model/devices.md).

A `temperature` is always a number in °C, and always the air inside a room. Water, soil, a device's own chip or a freezer have their own categories (`temperature_water`, `temperature_soil`, `temperature_device`, `temperature_other`), so they never blur a room's average. A `motion` is always a boolean. A `light_brightness` is always normalized to the same scale, regardless of whether the underlying device speaks 0--255 or 0--100.

The consequence is simple: **the rest of Sowel doesn't care where the data comes from**. A zone that aggregates "average temperature" works whether the underlying sensors are Zigbee, LoRa, or a cloud API. A recipe that triggers on motion doesn't need to know which integration provided the signal.

---

## The translation is done by plugins

Every integration ships as a **plugin** distributed from GitHub:

- `sowel-plugin-zigbee2mqtt` -- Zigbee devices via the Zigbee2MQTT bridge
- `sowel-plugin-shelly` -- Shelly relays and meters
- `sowel-plugin-netatmo-hc` -- Netatmo Home Coach (weather, air quality)
- `sowel-plugin-panasonic-cc` -- Panasonic heat pumps via Comfort Cloud
- `sowel-plugin-mcz-maestro` -- MCZ pellet stoves
- ... and so on

Each plugin does three things:

1. Connect to its data source (MQTT broker, cloud API, serial bridge, ...)
2. Discover the devices it sees
3. Translate every data point and every command into Sowel's shared vocabulary

You add an integration once, in **Administration > Connections**, and Sowel takes care of the rest. New devices that appear later are picked up automatically.

!!! tip "Browse the plugin catalogue in-app"

    Open **Administration > Connections** and choose **Add** to see what is available.

---

## Auto-discovery and auto-typing

When a plugin reports a device, Sowel reads what the plugin exposes and **automatically figures out**:

- The right **category** for each data point (`temperature`, `light_brightness`, ...)
- The right **type** (`number`, `boolean`, `enum`, `text`)
- The right **unit** (°C, %, kWh, lx, ...)

You write no schema. You configure no binding rules. A new device shows up in **Administration > Devices**, fully typed, ready to bind to an equipment.

!!! info "What you actually do as a user"

    Most of the time, you never touch the devices page. You go straight to **Administration > Equipments**, click **Add Equipment**, choose a type ("Light (Dimmable)", "Motion Sensor", ...) -- and Sowel filters the device list to show only the compatible ones. Click. Done.

---

## Stable identity

Each device gets a UUID that stays with it. Sowel recognises it by its `(integrationId, sourceDeviceId)` pair and, for a Zigbee device, by its hardware address. The practical consequences:

- **Rename a Zigbee device** in Zigbee2MQTT, or **re-pair it**, and it keeps the same UUID -- your equipments and recipes stay bound to it.
- **Disable or remove a device** an equipment uses, and Sowel keeps it, offline, until it comes back or you delete it. See [When a device is renamed or disappears](equipments.md#device-gone).
- **Migrate to a new Zigbee2MQTT instance** and, as long as the source device IDs are preserved, your home still works.
- **Reinstall an integration plugin** and your devices come back with the same identities.

This sounds boring until the day you have to do it.

### With several Zigbee coordinators

A home with several Zigbee coordinators runs one Zigbee2MQTT instance per coordinator, all declared in a single plugin — see the "Several Zigbee coordinators" section of [Preparing the Host](host-setup.md). The first network in the list keeps its device names as-is; the following ones prefix theirs with their base topic, so that two networks can host a `kitchen_lamp` each without their devices merging.

That prefix is **part of the source device ID**, so it falls under the rule above:

- Adding a network **at the end** of the list leaves every existing device untouched.
- Reordering the list, renaming a base topic, or adding or removing a prefix **changes the source device IDs** of the affected network. Those devices may come back as new ones: their equipments then stay linked to the former ones, shown offline, until you change their device.

!!! tip "Decide the naming before you bind"

    Right after you declare a new network, its devices have no bindings yet — that is the one moment where changing your mind about the prefix costs nothing. Once you have built equipments on top, it does not.

If your device names are unique across all your networks, dropping the prefix (`zigbee2mqtt_annex:`, with a trailing colon) keeps a single flat inventory sorted by name, rather than pushing a whole network to the bottom of the list under its base topic. The trade-off is that two devices sharing a name would then silently become one.

---

## Measures only

Some devices both measure and switch, and you only want the measures: a metering plug behind a TV, or behind a freezer that nobody should switch off.

Open the device and turn on **Measures only**. Sowel keeps reading it, but its commands are never bound to an equipment nor suggested again. If equipments already use them, Sowel names these equipments and asks before removing the commands. When another device switches the same equipment and says whether it is on, the equipment shows the state of that one, not of the device that only measures.

The device is then offered where only readings count (an energy meter, a sensor), no longer as a plug or a light. To add it to a TV, choose **Show all devices** in the device list. Turning the setting off offers the commands again; it binds nothing by itself. To bind them again, open **Bindings** on the equipment page and choose **Review**, or **Add** under **Commands** when nothing is suggested.

This setting only concerns Sowel: the button on the device and its maker's app still work.

---

## Devices of a Solite

The devices of a [Solite](annexes.md) attached to Sowel belong to the **Solite** integration.
They carry the names, data and orders set on Solite, and their values arrive live from Solite.
Their source id is `<id of the Solite in Sowel>/<the device id on Solite>`. They are marked **Solite: <name>**,
and cannot be renamed, deleted or bound to another equipment in Sowel: pairing, naming and binding
happen on Solite. A device renamed on Solite takes its new name at the next reconnection.

---

## Why it matters

Most home automation tools ask you to write rules against raw protocol-specific events:

```yaml
# A typical hand-rolled setup
- alias: motion_kitchen_light
  trigger:
    platform: mqtt
    topic: zigbee2mqtt/aqara_motion_kitchen
    payload_path: $.occupancy
  action: ...
```

That works -- until you replace the Aqara sensor with a Tuya one, add a second sensor, or split the kitchen into a zone with three motion points. Now you have multiple alias rules, MQTT topics in your code, and a maintenance burden that grows with your hardware.

Sowel sits one layer above that. Recipes and zones reference **categories and aliases** (`motion`, `temperature`, `state`), not topics or vendor-specific identifiers. The plugin does the translation work once, and everything you build on top -- equipments, zones, recipes -- keeps working when the hardware changes.

!!! example "Same data, three sources"

    A Zigbee bulb, a Shelly relay, and a Netatmo station all expose `temperature` the same way: same category, same unit, same equipment binding. Swap any one of them out -- nothing else needs to change.

---

## For developers

If you are writing or extending an integration plugin, the technical reference is here:

- [Devices -- technical reference](../technical/data-model/devices.md) -- full type signatures, schema, category list
- [Plugin Development](../technical/plugin-development.md) -- writing a plugin, registering devices, exposing data and orders
- [Architecture](../technical/architecture.md) -- where devices fit in the reactive pipeline
