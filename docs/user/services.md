# Services

A **service** is a program that runs beside Sowel because an integration needs it: a broker that carries the messages (Mosquitto), or the one that talks to the Zigbee dongle (Zigbee2MQTT). Sowel installs them, connects them to each other and to the integrations, then watches, updates and backs them up. You need no terminal.

They are listed under **Administration > Connections**, below the integrations (admin only). Most of the time you have nothing to do here: adding an integration brings the services it needs. See [Connections](connections.md#when-it-needs-a-service).

| Service         | What it is for                                                                        |
| --------------- | ------------------------------------------------------------------------------------- |
| **Mosquitto**   | The MQTT broker. Zigbee2MQTT, Tasmota, Shelly and many other devices talk through it. |
| **Zigbee2MQTT** | Connects Zigbee devices, through a USB dongle or a network coordinator.               |

Already have a broker or a Zigbee2MQTT of your own? Nothing changes: they keep working, and show as **On another machine**.

---

## Before you start

Sowel must have access to Docker on its machine. The official `docker-compose.yml` gives it, for the **Update** button already. Without it, Sowel says so and offers to [prepare the files for an install by hand](#install-by-hand).

!!! warning "What access to Docker means"

    Whoever controls Sowel can control the whole machine, since Sowel can start any container on it. This was already true for its own updates. Keep the administrator accounts for people you trust, with a strong password, and turn on two-step sign-in if Sowel can be reached from outside.

---

## A service on its own

To install a service without an integration, choose **Add** in **Administration > Connections**: the services are at the end of the list.

### Several dongles

Open the Zigbee integration. Under **Services used**, choose **Add another**, with another name, another **base topic** and another channel. One broker and one integration serve them all. See [Several Zigbee coordinators](host-setup.md#several-zigbee-coordinators) for the choice of channels.

---

## Devices that use the broker directly

Tasmota, Shelly and others publish to the broker themselves. Two settings of Mosquitto concern them:

- **Reachable from the local network** opens port 1883 of the machine. Sowel turns it on when you add an integration whose devices need it. The service's page then gives the address, the port, the user and the password to copy onto the device.
- **Accept devices without a password** is off by default. It is meant to replace a broker that asked for none. No password is checked any more, even a wrong one, so a device that kept old credentials still connects. In return, anyone on your network can read and control your devices.

---

## A service's page

Click a service to open its page: its state, its version, what it is linked to, its log and its settings.

![The page of a Zigbee2MQTT service](../screenshots/services-detail-en.png)

- **Start**, **Stop** and **Restart** do what they say. Before a stop, Sowel names the integrations it cuts off. A stopped service stays stopped, even after the machine restarts.
- **Edit** changes its settings, then restarts it. Its data is kept.
- **Open its interface** opens Zigbee2MQTT through Sowel, for signed-in administrators only. Nothing is opened on your network.
- **Log** shows what the service does, live. **Events** leaves out the routine lines: the values devices send, which Sowel already shows, and Sowel's own health checks. **Alerts** keeps the warnings and errors, **All** shows everything. Click a line to read the whole message. The download gives the log as the service wrote it.
- **Settings** is folded. Click it to read them. Those of a service only one integration uses are on that integration's page.

A service runs on its own: restarting or updating Sowel does not stop it.

| State           | What it means                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------- |
| **Running**     | All is well.                                                                                       |
| **Not working** | It runs but does not answer, or it keeps restarting. Its log says why.                             |
| **Needs you**   | Something only you can do: plug the dongle back in, choose another one, free a name already taken. |
| **Error**       | The last operation failed. The page gives the reason and what you can do.                          |
| **Removed**     | Its container was deleted outside Sowel. **Create it again** brings it back with its data.         |

A service that keeps restarting, or that stays down for more than two minutes without you having stopped it, also raises an alarm.

---

## Integrations and services

Once an integration goes through a service, Sowel fills in its address, user, password and base topic, and follows any change. **Change**, on the integration's page, moves it to another one: see [Change a service for another](connections.md#change-a-service-for-another).

For a program Sowel does not know, the broker address is `mqtt://sowel-mosquitto:1883` from a container on Sowel's network, with the user **sowel** and the password shown under **Users and passwords**, on the service's page.

---

## Updates

When a new version is ready, it shows on the service's row and in the updates panel, with Sowel's and the integrations'. Nothing is installed without you.

During an update, Sowel first copies the service's data. If the new version does not start, it goes back to the previous one with its data.

---

## Backups

Sowel's [backup](../technical/deployment.md#backup-restore) includes the services: their settings, their passwords, the Zigbee network and its paired devices. After a restore on another machine, Sowel installs them again. If the dongle is not the same, the service waits for you to choose it.

!!! warning "A backup file holds your passwords and Zigbee keys"

    Keep it in a safe place.

---

## Uninstall

**Uninstall** stops the service and lets you choose:

- **Keep the data**: a new install finds the Zigbee network and its devices again.
- **Delete the data too**: for Zigbee2MQTT, every device will have to be paired again. Sowel asks you to type the service's name.

A service still used cannot be uninstalled: Sowel names what uses it. Remove those integrations first, or give them another source.

---

## Move your current install to Sowel

You run Mosquitto or Zigbee2MQTT yourself and want Sowel to take over. This is done by hand, in a terminal on the machine, with a few seconds to a few minutes without Zigbee. No device has to be paired again.

Make a [backup](../technical/deployment.md#backup-restore) first, and move **one service at a time**. The old programs stay in place, ready to start again.

!!! note "Container names"

    The commands below use `sowel-zigbee2mqtt` and `sowel-mosquitto`, the names Sowel gives when its `docker-compose.yml` is in a folder named `sowel`. Otherwise, `docker ps -a` shows yours.

### Zigbee2MQTT

1. Bring your Zigbee2MQTT up to the version Sowel offers, or close to it, so that only one thing changes at a time.
2. Note its **base topic**, its **channel** and its **data folder** (often `/opt/zigbee2mqtt/data`). The first two are in `configuration.yaml`.
3. In **Administration > Connections**, choose **Add**, then Zigbee2MQTT among the services at the end. Install it with the **same dongle, the same base topic and the same channel**. For the broker, choose **One I already have** and give the address of yours. For a broker on the same machine, that is `mqtt://` followed by the machine's IP address on your network, such as `mqtt://192.168.1.10:1883`. `localhost` and `host.docker.internal` do not work from a service.
4. In the **Advanced settings**, tick **Install without starting**, then install.
5. Stop the old one and copy its data:

   ```bash
   sudo systemctl disable --now zigbee2mqtt

   cd /opt/zigbee2mqtt/data
   sudo tar --owner=0 --group=0 --exclude=./log -cf - . | docker cp - sowel-zigbee2mqtt:/app/data
   ```

6. In Sowel, **Start** the service. Check in its log that it finds your devices, then try a few of them.

!!! danger "Never both at once"

    Two Zigbee2MQTT on the same dongle disturb each other. To go back, stop the service in Sowel **first**, then start the old one: `sudo systemctl enable --now zigbee2mqtt`.

`--owner=0 --group=0` matters: without it, the service cannot write its own files and keeps restarting with `EACCES` in its log.

### Mosquitto

Everything that uses MQTT loses its connection for a few seconds: note beforehand which devices use the broker.

1. In **Administration > Connections**, choose **Add**, then Mosquitto among the services at the end. Install it with **Reachable from the local network** on. If your broker asks for no password, also turn on **Accept devices without a password**: your devices then have nothing to change. Otherwise, each device needs the user **devices** and its new password.
2. In the **Advanced settings**, tick **Install without starting**, then install.
3. Stop the old one and copy its retained messages:

   ```bash
   sudo systemctl disable --now mosquitto

   cd /var/lib/mosquitto
   sudo tar --owner=1883 --group=1883 -cf - mosquitto.db | docker cp - sowel-mosquitto:/mosquitto/data
   ```

4. In Sowel, **Start** the service, then check that each device publishes again. Some programs do not reconnect by themselves: restart them.

To go back, stop the service in Sowel, then `sudo systemctl enable --now mosquitto`.

If your old programs run in Docker, replace the `systemctl` commands with `docker stop` and `docker start`, and read their files from their volume.

---

## Install by hand

Sowel cannot install a service itself when it has no access to Docker. **Install by hand** then prepares the `docker-compose` file and the settings files for you to run on the machine, with the values to type in the integration. Sowel does not follow, update or back up a service installed this way.

---

## When something goes wrong

**"A port it needs is already used on this machine."**
Another broker already listens on port 1883, often a Mosquitto installed by hand. Use it (**One I already have**), or [move it to Sowel](#move-your-current-install-to-sowel).

**"The USB dongle is not plugged in."**
Plug it back in, then **Start**. If you replaced it, use **Choose the dongle**.

**The service runs, but the integration stays disconnected**
Open the integration: it names the service at fault, and leads to it. If the integration and Zigbee2MQTT use two different brokers, the service's page says so.
