# Connections

Everything Sowel talks to is under **Administration > Connections** (admin only). The page has two parts:

- An **integration** brings the devices of one brand or one technology: Zigbee, Shelly, Netatmo, your air conditioner. This is what you add, configure and remove.
- A **service** is a program some integrations need, such as an MQTT broker. Sowel installs it with the first integration that asks for it, and keeps it running. See [Services](services.md).

![The Connections page](../screenshots/connections-en.png)

Each line gives its state: **Connected** or **Running** when all is well, otherwise what is wrong. What needs your attention comes first, with the button that settles it: **Reconnect**, **Retry**, **Resume**.

The **⋯** button at the end of the line opens the other actions:

- for an integration: refresh it, restart it, pause it;
- for a service: open its interface, see its log, restart it, stop it. Before a service in use is stopped, Sowel says which integrations it cuts off.

The rest of the line opens the page of the integration or the service.

---

## Add an integration

1. In **Administration > Connections**, choose **Add**.
2. Type a brand or a kind of device, and choose the integration. The list says what you must have, such as an account with the maker or a USB dongle.
3. Fill in what is asked, then choose **Add**. The other settings have a good default and are folded.

You can leave the page during the installation: Sowel carries on. If it stops on a problem, the page gives the reason. **Retry** resumes from there, and what is already done is kept.

Personal and community integrations ask for a confirmation first: see [Plugins](plugins.md#trust-levels).

### When it needs a service

The form then has a **Services needed** part. For each one:

- **Install it on this machine**: Sowel installs it and connects the integration to it. This needs access to [Docker](services.md#before-you-start).
- **I already have one elsewhere**: type its address. Sowel tries it before saving anything.
- If the service is already there, nothing is asked.

Zigbee, for instance, needs Zigbee2MQTT, which itself needs a broker. Both are in the same form: choose your dongle, then **Add**.

![Adding Zigbee and its services](../screenshots/connections-add-en.png)

!!! tip "The Zigbee channel is chosen once"

    It is in the **Advanced settings**, 11 by default. Change it before pairing: later, some devices may have to be paired again.

### When you sign in with the maker

Some integrations send you to the maker's site to approve the access. You come back to the integration's page. When the approval runs out, the page says so and **Reconnect** renews it. To link another account, choose **Reconnect the account** at the bottom of the page.

---

## Then, the devices

On the integration's page, choose **Add a device**. What the panel asks depends on the integration:

- **Zigbee**: Sowel looks for new devices while the panel is open, four minutes at a time. Put the device in pairing mode. If you have several Zigbee dongles, choose the network first. With an integration older than version 2.13, open Zigbee2MQTT and allow new devices there: the panel says so.
- **Devices that connect to the broker themselves** (Tasmota, Shelly): the panel gives the address, the port, the username and the password to copy onto the device. If this machine gets another address, **Change the address** corrects it there.
- **Accounts**: add it in the maker's application first, then choose **Read the list again**.

When it arrives, give it a name and a room. Sowel proposes what it can be used as, and creates the [equipment](equipments.md). With **Later**, it stays in [Devices](devices.md), and the panel offers it again next time.

A few integrations have no such button: their devices are found without you doing anything, or are typed in the settings.

---

## The page of an integration

Choose an integration to open its page.

- **Settings**, with **Edit**. The settings of a service that only this integration uses are there too, such as the Zigbee dongle and channel. Leave a password empty to keep the one in place.
- **Services used**, with **Change** to go through another one. An integration that accepts several, such as two Zigbee networks, can **use another one too**, or stop using one of them. Its devices then stay in Sowel, offline, and work again when you use it again.
- **Pause** keeps the integration and its settings, and Sowel stops reading its devices. **Resume** starts it again.
- **Update**, when a version is available, here or from the list. Settings, devices and history are kept. **What's new** tells what the version brings. If the update fails, the version before stays in place and the page says why. When there are several, services included, the banner above the list updates them all.

Opening the Connections page looks for new versions, at most once every ten minutes. The line under the title says when it was last done, and **Refresh** does it at once. What can be updated shows in red, in a banner above the list and on its row.

### Change a service for another

Say you used a broker on a NAS and want the one Sowel runs:

1. Open one of the integrations that use it. Beside the broker, choose **Change**.
2. Choose the new one. The box **Change it for … too** moves the other integrations at the same time.
3. Choose **Change**. If something fails on the way, Sowel says what has moved and what has not.

Zigbee2MQTT moves with the Zigbee integration, since both must go through the same broker.

!!! note "The devices have to follow"

    Tasmota or Shelly devices keep sending to the old address. Sowel cannot change it for them: it gives the new values to copy onto each device.

---

## When something is wrong

The integration goes to the top of the list with the reason, and its page has the button that fixes it when there is one.

| What the list says     | What to do                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| **Waiting for …**      | The service it goes through has stopped. The notice on top of the list starts it again.   |
| **Missing: …**         | A service it needs is not there. Open the integration, then **Finish the installation**.  |
| **Zigbee2MQTT …**      | Its own service has stopped, or its dongle is unplugged. Its page starts it again.        |
| **To finish**          | Some settings are still missing.                                                          |
| **Not signed in yet**  | Open the integration, then **Sign in**.                                                   |
| **Must sign in again** | Open the integration, then **Sign in**.                                                   |
| **No connection**      | The page gives the reason the integration reports. Check the settings, then **Retry**.    |
| **No news for …**      | None of its devices has answered for over two days. Check that they are on and connected. |

---

## Remove an integration

**Remove**, at the bottom of its page. Its devices stay in Sowel without news, and come back if you add the same integration again.

If services are left without use, Sowel offers to remove them too. Their data is kept: a new installation will offer to take it back, and your Zigbee devices will not have to be paired again.
