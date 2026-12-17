# Voice Assistants (Matter)

Sowel can act as a **Matter bridge** on your local network. Once paired, a voice assistant that
speaks Matter, such as Alexa, lists the equipments you chose and drives them: « Alexa, turn on the
bedroom lamp ». Everything stays on your network: no cloud account, no gateway box, no Home
Assistant.

!!! note "Off by default"
Until you turn it on, the bridge listens on nothing and announces nothing. Only an **admin**
can set it up.

## What can be exposed

| Equipment type  | What the assistant can do                             |
| --------------- | ----------------------------------------------------- |
| Light (On/Off)  | Turn on, turn off                                     |
| Plug or relay   | Turn on, turn off                                     |
| Shutter, awning | Open, close, stop, and set a position when it has one |
| Gate            | Open and close (see [the gate](#the-gate))            |

The equipments of an attached [Solite](annexes.md) of the same types can be exposed too. Dimmable
and colour lights, thermostats, heaters, sensors and doors are not exposed.

Every command the assistant sends reaches the equipment as an **explicit order**, the same one the
tile on the dashboard sends: `ON`, `OFF`, `OPEN`, `CLOSE`, `STOP` or a position. Sowel never sends
a toggle on behalf of an assistant, so « turn on » said twice leaves the light on.

## Installing

The bridge announces itself with multicast DNS, which does not cross the default Docker network. On
Linux, run Sowel on the **host network**:

1. In your `docker-compose.yml`, enable `network_mode: host` (the file ships with it commented
   out). The pairing state needs no volume of its own: it sits in the `data` volume. With the host
   network, `ports:` no longer applies and the other containers are reached on `localhost`; the
   comments in the file say what to change for InfluxDB.
2. On the host's firewall, allow **UDP 5540** (Matter) and **UDP 5353** (mDNS) from your **local
   network only**. Never open them to the Internet or to a guest Wi-Fi.
3. IPv6 must be on for the host. The link-local address is enough, no public IPv6 is needed.
4. The voice assistant must be on the same network as Sowel.

The port is `5540` unless the `SOWEL_MATTER_PORT` environment variable says otherwise, and the
state lives in a `matter` folder inside Sowel's data directory (`/app/data/matter` in Docker) unless `SOWEL_MATTER_STORAGE` says otherwise.

## Setting up

1. Open **Administration > Matter** and switch **Matter bridge** on. The page shows a QR code and a
   manual pairing code.
2. On each equipment you want to expose, open its page, **Configuration > Voice assistants
   (Matter)**, switch it on, optionally give it a **voice name**, and save. Equipments are
   **hidden by default**.
3. In the Alexa app: **Devices > + > Add device > Matter**. Scan the QR code, or type the manual
   code. Accept the warning about an « uncertified device »: the bridge is not a certified
   product, and it is not a defect.
4. Alexa lists the exposed equipments. Ask for them by voice.

The **Matter** page then shows who it is paired with and the list of exposed equipments, with
their voice names and whether they answer. That list is read-only: each name leads to the
equipment's page, where the setting lives. Exposing an equipment while the bridge is off is allowed,
and the page says it will appear once the bridge is on.

## Voice names

The voice name is what the assistant hears. Left empty, it is the equipment's name.

- It is at most **32 bytes** long, an accented letter counting for two. A longer name is refused
  when you save.
- Two exposed equipments cannot share a name, whatever the capitals and accents: the assistant
  would not know which one to drive. The form names the other equipment.
- Renaming an equipment in Sowel updates its name for the bridge without creating a duplicate in
  the assistant. Alexa often keeps the name it learned when pairing: rename it in the app
  (**the device > Settings > Edit name**).

## The gate

A gate has one button, so a voice command could not tell what it does without looking at the gate.
Sowel therefore only sends the impulse when it matches the gate's **known state**: « open » on a
closed gate, « close » on an open one, and nothing when the gate is already where you asked.
A gate whose state is not known refuses the command. After any impulse, from a voice command or
from anywhere else in Sowel (a tile, a recipe), the gate refuses another voice command for 60
seconds: it is still travelling, and a second impulse would reverse it.

!!! warning "Anyone who can be heard can open it"
A visitor, or the television, can say « open the gate ». Matter has no spoken code. Turn on
**Confirmation before action** on the gate (its **Configuration**): opening by voice is then
refused, while closing still works. The gate's voice row warns you while it is off.

## Resetting the pairing

**Reset pairing** on the Matter page forgets every paired assistant and draws a new code. Assistants
lose the bridge and its equipments; your exposure settings are kept. Do it when a pairing is stuck, or
when you want to revoke a controller.

The Matter state is **not part of backups**: after restoring a backup on another host, pair again.

## When Alexa does not find the bridge

- Is Sowel on the host network, and is the Matter page showing **Waiting for pairing**?
- Are UDP 5540 and 5353 open from the local network, and is the speaker on the same network?
- Is IPv6 enabled on the host?
- A state **Error** on the page gives the reason: a port already in use is the usual one. Change
  `SOWEL_MATTER_PORT` or free the port.
- A pairing that never finishes can often be cleared by a **Reset pairing**, then by pairing again.

An equipment that is offline in Sowel shows as **not responding** in the assistant, and comes back
by itself.
