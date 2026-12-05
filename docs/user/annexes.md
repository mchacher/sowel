# Annexes

A Solite box is a small box with a Zigbee radio that
automates an annex on its own: a garage, a workshop, a studio at the end of the garden. Attached to
Sowel, it becomes an **annex**: Sowel knows the box, and shows whether the link with it is up.

The box stays the owner of its annex. Its devices, rooms, equipments and recipes are made and
changed on the box, and its recipes keep running when the link drops. Sowel changes nothing on it.

!!! note "What is there today"
This version attaches a box, watches the link, shows the box's rooms, equipments and devices
in Sowel with their live values, and orders its equipments from Sowel. Listing what runs on the
box comes in a next version.

Only an **admin** can attach, change or remove an annex.

![The Annexes page with one connected annex](../screenshots/annexes-en.png)

## Attaching a box

1. On the box: **Settings > Link with Sowel > Attach to Sowel**. The box shows its address and a
   code of 6 digits, valid 5 minutes.
2. In Sowel: **Administration > Annexes > Add an annex**.
3. Type the box's **address** (its IP address on your network, `192.168.1.42`, or its name,
   `solite-b5a42c`), the **code**, a **name** for the annex in Sowel (`Garage`), and the **parent
   zone** its rooms will go under.
4. **Attach**. The annex shows **Connecting**, then **Connected** within a few seconds. On the box,
   the link page now says it is attached to your Sowel.

The address is the box's own: a private address of your network (`10.x`, `172.16.x` to
`172.31.x`, `192.168.x`) or its name `solite-xxxxxx`, with `.local` or `.lan` if your network adds
one. Sowel refuses any other address.

### Boxes found on the network

When Sowel hears the Solite boxes of your network, the form lists them above the address field,
under **On the network**, with their name, address and version. Pick one and its address fills
the field; type the code and the name as usual. A box already attached here says **Already an
annex**; one that says it is attached to a Sowel says **Attached to a Sowel** (detach it on the
box first). Neither can be picked. A box stays in the list a minute after it was last heard.

Any device of your network can announce itself under a box's name. If the same name shows twice,
at two addresses, check on the box which address is its own before you type its code.

Sowel hears the boxes only when its process receives your network's multicast (mDNS). The
`docker-compose.yml` shipped with Sowel puts it on Docker's bridge network, where it does not: the
list stays empty and the form shows nothing more than before. Host networking gets it, with
changes to the compose file described in the
[deployment guide](../technical/deployment.md#finding-solite-boxes-on-the-network-spec-230). A
box shows in the list once its own software announces it on the network, which arrives with a
later version of Solite. Typing the address always works.

If something goes wrong, the form says what:

| Message                                            | What to do                                                  |
| -------------------------------------------------- | ----------------------------------------------------------- |
| Invalid pairing code                               | Check the code, or ask the box for a new one (5 minutes).   |
| The box has no account yet                         | Create the box's account on the box first.                  |
| The box is already attached to a Sowel             | Detach it on the box first.                                 |
| Too many attempts, retry in 1 minute               | Wait a minute.                                              |
| The box refuses this address                       | Use its IP address instead of a name.                       |
| The box refused the home's name or Sowel's address | Shorten the home's name (Settings), then try again.         |
| The box is in safe mode and refuses the pairing    | Update the box, or restart it, then attach it.              |
| No answer from the address                         | Check the address, that the box is on, and on your network. |
| No Solite box answers at the address               | Something else answers there: check the address.            |

A wrong code never logs you out of Sowel.

## The state of the link

| State       | Meaning                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------- |
| Connected   | Sowel and the box talk.                                                                       |
| Connecting  | Sowel is opening the link.                                                                    |
| Unreachable | The box does not answer: off, unplugged, or at another address. Sowel tries every 10 seconds. |
| Detached    | The box was detached on its side, or reset. Sowel stops trying.                               |

A box switched off shows **Unreachable** within a minute; switched on again, it turns
**Connected** by itself. The box takes four live connections at once, shared with its own open
pages: with four pages of the box open, Sowel waits for one to close.

**Connected, the box is in safe mode**: the link is up, but the box has stopped its automations,
after repeated failures. The card adds "Its automations are stopped. Open the box to see why."
The box refuses orders meanwhile, with its own reason. A box enters and leaves safe mode only by
restarting, so Sowel reads it each time the link opens. A box whose software is older than this
says nothing of its safe mode: Sowel shows it **Connected**, and only an order says it.

A **Detached** annex offers **Attach again**: ask the box for a new code and type it. The annex
stays the same, with its name and its parent zone.

## The annex in Sowel

Once attached, the box appears in your zone tree. The annex becomes a zone under the parent zone
you picked, with the name you gave it, and the box's rooms become its sub-zones, with their names,
icons and order. Each equipment of the box is an equipment of Sowel in its room, with the box's
name and type, and each device of the box is a device of Sowel (integration **Solite**).

![A room of the annex in Sowel](../screenshots/annex-zone-en.png)

From there the annex works as the rest of your home:

- its values are live: a light switched on the box shows on in Sowel within a second;
- the parent zone counts it: its lights, shutters, motion and temperatures add up with yours;
- its equipments go on the dashboard, in your recipes' settings and in your modes, and keep their
  history.

**The box owns it.** A room, an equipment or a device of the annex is marked **Annex: Garage**, its
edit buttons are hidden, and **Open the box** leads to the box's own pages, where it is changed. A
room renamed, an equipment added or one deleted on the box shows in Sowel within a few seconds;
a device renamed on the box follows within a few seconds too (a box whose software does not announce a rename yet: the name follows at the next reconnection). Sowel refuses any change
of these items, whoever asks: "Managed by the annex "Garage": change it on the box".

The Sowel settings of an annex's equipment (history choices, confirmation before an order, energy
profile) stay at their defaults for now.

Sowel keeps one main meter and one production meter for the house. A main or production meter of
the box shows in Sowel as an ordinary energy meter, and the annex's card says so.

**When the link drops**, nothing is deleted. After a minute without the box, its devices show
offline, and so do its equipments. When the box answers again, Sowel reads it once more: the
current values come back, and the live values go on. What happened during the gap is missing from
Sowel's history.

A box that restarted may not know a value yet, a relay's state for instance, until the device
reports. Sowel then drops the value it had rather than keep the last one, which may be wrong: the
value shows empty, and a light's card shows it off. The history keeps no point for it. The value comes back with the
device's next report.

The Integrations page shows a **Solite** line while an annex is attached: it counts the annexes'
devices and leads to this page. It has no settings.

## Ordering the annex { #ordering-the-annex }

An annex's equipment is ordered from Sowel like any other: from its card or its page, by a zone
order on a zone above it (**All lights on** on the parent zone switches your lights and the
annex's), by a Sowel recipe or by a mode. The order goes to the box, which applies its own rules,
and the new value comes back from the box within a second.

- The box can refuse an order: a wrong value, an order the equipment does not have, a device that
  did not answer, or the box in safe mode. The order then fails with the box's reason, which the
  card shows for a few seconds.
- **While the link is down**, an order fails at once with **Annex unreachable**, and the
  equipment's card says so. Nothing is kept for later: a light that switches minutes after the
  tap is worse than a failure you can see. Sowel's retry of an order when a device comes back
  online does not apply to an annex's orders.
- Orders to one annex go one at a time, in the order they came. One that waits more than 10
  seconds for its turn fails without being sent.

## What runs on the box { #what-runs-on-the-box }

The box runs its own recipes and has its own modes. They keep running when the link with Sowel
drops, and they are set on the box only. Sowel shows them, read-only:

- **On a room of the annex**, the **Behaviors** panel has a group **Runs on the box**, below
  Sowel's own recipes: each recipe of the box set on that room, with its name and its state:
  **Enabled**, **Disabled**, or **In error** with the box's reason. A recipe of the box that names
  no room shows on the annex's own zone. **Set on the box** opens the box, where the recipe is
  changed; there is no switch in Sowel.
- **On the annex's card**, in **Administration > Annexes**, **Active on the box: Night** names the
  box's modes that are on. Nothing shows when none is.

![What runs on the box, on a room of the annex](../screenshots/annex-runs-on-box-en.png)

A recipe added, switched off or deleted on the box, or a mode turned on there, shows in Sowel
within a few seconds. While the link is down, Sowel shows what it last read. Sowel hears of a
recipe in error as the box reports it: after a restart of Sowel, the error shows again at the
box's next report.

The box's modes are not in Sowel's **Modes** page, and Sowel's modes do not switch the box's: a
mode called "Night" on each side is two modes. A recipe of Sowel can still use the annex's
equipments; it runs on Sowel, as described above.

## Changing and removing

**Change** renames the annex, moves it under another zone, or gives it a new address (after a
change of IP, say). A new name renames the annex's zone, a new parent zone moves it. A new address
is tried at once.

**Remove** takes the annex out of Sowel and asks the box to forget this Sowel. Its rooms,
equipments and devices leave Sowel with it; recipes and dashboard tiles that used them stop
working. A box that does not answer is removed all the same; nothing changes on the box itself.

A zone with an annex under it cannot be deleted: move the annex first.

## Limits

- Up to 8 annexes.
- Sowel talks to the box in plain HTTP, on your local network only.
- The annex's token rides in Sowel's backup, as an integration's credentials do. A backup restored
  on another Sowel takes the link with it; do not run both at once.
