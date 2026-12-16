# Solite

Solite is a small device with a Zigbee radio that automates an outbuilding on its own: a garage,
a workshop, a studio at the end of the garden. Once you attach it to Sowel, Sowel knows it and
shows whether the link with it is up.

Solite stays the owner of what it runs. Its devices, rooms, equipments and recipes are made and
changed on Solite, and its recipes keep running when the link drops. Sowel changes nothing on it.

Only an **admin** can attach, change or remove a Solite.

![The Link with Solite page with one connected Solite](../screenshots/annexes-en.png)

## Attaching a Solite

1. On Solite: **Settings > Link with Sowel > Attach to Sowel**. Solite shows its address and a
   pairing code of 6 digits, valid 5 minutes.
2. In Sowel: **Administration > Solite > Attach a Solite**.
3. Type the Solite's **address** (its IP address on your network, `192.168.1.42`, or its name,
   `solite-b5a42c`), the **pairing code**, a **name** for it in Sowel (`Garage`), and the **parent
   zone** its rooms will go under.
4. **Attach**. The Solite shows **Connecting**, then **Connected** within a few seconds. On Solite,
   the **Link with Sowel** card now says it is attached to your Sowel.

The address is the Solite's own: a private address of your network (`10.x`, `172.16.x` to
`172.31.x`, `192.168.x`) or its name `solite-xxxxxx`, with `.local` or `.lan` if your network adds
one. Sowel refuses any other address.

### Solite found on the network

When Sowel hears the Solite of your network, the form lists them above the address field, under
**On the network**, with their name, address and version. Pick one and its address fills the
field; type the code and the name as usual. A Solite already attached here says **Already attached
here**; one that says it is attached to a Sowel says **Attached to a Sowel** (detach it on Solite
first). Neither can be picked. A Solite stays in the list a minute after it was last heard.

Any device of your network can announce itself under a Solite's name. If the same name shows
twice, at two addresses, check on Solite which address is its own before you type its code.

Sowel hears the Solite only when its process receives your network's multicast (mDNS). The
`docker-compose.yml` shipped with Sowel puts it on Docker's bridge network, where it does not: the
list stays empty and the form shows nothing more than before. Host networking gets it, with
changes to the compose file described in the
[deployment guide](../technical/deployment.md#finding-solite-on-the-network-spec-230). A
Solite shows in the list once its own software announces it on the network, which arrives with a
later version of Solite. Typing the address always works.

If something goes wrong, the form says what:

| Message                                           | What to do                                                 |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Invalid pairing code                              | Check the code, or ask Solite for a new one (5 minutes).   |
| Solite has no account yet                         | Create Solite's account on Solite first.                   |
| This Solite is already attached to a Sowel        | Detach it on Solite first.                                 |
| Too many attempts, retry in 1 minute              | Wait a minute.                                             |
| Solite refuses this address                       | Use its IP address instead of a name.                      |
| Solite refused the home's name or Sowel's address | Shorten the home's name (Settings), then try again.        |
| Solite is in safe mode and refuses the pairing    | Update Solite, or restart it, then attach it.              |
| No answer from the address                        | Check the address, that Solite is on, and on your network. |
| No Solite answers at the address                  | Something else answers there: check the address.           |

A wrong code never logs you out of Sowel.

## The state of the link

| State       | Meaning                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------- |
| Connected   | Sowel and Solite talk.                                                                       |
| Connecting  | Sowel is opening the link.                                                                   |
| Unreachable | Solite does not answer: off, unplugged, or at another address. Sowel tries every 10 seconds. |
| Detached    | Solite was detached on its side, or reset. Sowel stops trying.                               |

A Solite switched off shows **Unreachable** within a minute; switched on again, it turns
**Connected** by itself. Solite takes four live connections at once, shared with its own open
pages: with four pages of Solite open, Sowel waits for one to close.

**Connected, Solite is in safe mode**: the link is up, but Solite has stopped its automations,
after repeated failures. The card adds "Its automations are stopped. Open Solite to see why."
Solite refuses orders meanwhile, with its own reason. Solite enters and leaves safe mode only by
restarting, so Sowel reads it each time the link opens. A Solite whose software is older than this
says nothing of its safe mode: Sowel shows it **Connected**, and only an order says it.

A **Detached** Solite offers **Attach again**: ask Solite for a new code and type it. The Solite
stays the same in Sowel, with its name and its parent zone.

## Solite in Sowel

Once attached, Solite appears in your zone tree. It becomes a zone under the parent zone you
picked, with the name you gave it, and its rooms become sub-zones of that zone, with their names,
icons and order. Each equipment of Solite is an equipment of Sowel in its room, with Solite's
name and type, and each device of Solite is a device of Sowel (integration **Solite**).

![A room of a Solite in Sowel](../screenshots/annex-zone-en.png)

From there the Solite works as the rest of your home:

- its values are live: a light switched on Solite shows on in Sowel within a second;
- the parent zone counts it: its lights, shutters, motion and temperatures add up with yours;
- its equipments go on the dashboard, in your recipes' settings and in your modes, and keep their
  history.

**Solite owns it.** A room, an equipment or a device of a Solite is marked **Solite: Garage**, its
edit buttons are hidden, and **Open Solite** leads to Solite's own pages, where it is changed. A
room renamed, an equipment added or one deleted on Solite shows in Sowel within a few seconds;
a device renamed on Solite follows within a few seconds too (a Solite whose software does not
announce a rename yet: the name follows at the next reconnection). Sowel refuses any change of
these items, whoever asks: "Managed by the Solite "Garage": change it on Solite".

**Voice assistants.** The lights, plugs, shutters, awnings and gates of a Solite can be exposed to
voice assistants from Sowel, like your own equipments, even though their other fields are
read-only here. The choice belongs to Sowel, and the order reaches the Solite as a tap on its tile
would. See [Voice Assistants](voice-assistants.md).

The Sowel settings of a Solite's equipment (history choices, confirmation before an order, energy
profile) stay at their defaults for now.

Sowel keeps one main meter and one production meter for the house. A main or production meter of
Solite shows in Sowel as an ordinary energy meter, and the Solite's card says so.

**When the link drops**, nothing is deleted. After a minute without Solite, its devices show
offline, and so do its equipments. When Solite answers again, Sowel reads it once more: the
current values come back, and the live values go on. What happened during the gap is missing from
Sowel's history.

A Solite that restarted may not know a value yet, a relay's state for instance, until the device
reports. Sowel then drops the value it had rather than keep the last one, which may be wrong: the
value shows empty, and a light's card shows it off. The history keeps no point for it. The value
comes back with the device's next report.

The Integrations page shows a **Solite** line while a Solite is attached: it counts the devices of
the attached Solite and leads to this page (**See the link with Solite**). It has no settings.

## Ordering a Solite's equipments { #ordering-the-annex }

A Solite's equipment is ordered from Sowel like any other: from its card or its page, by a zone
order on a zone above it (**All lights on** on the parent zone switches your lights and the
Solite's), by a Sowel recipe or by a mode. The order goes to Solite, which applies its own rules,
and the new value comes back from Solite within a second.

- Solite can refuse an order: a wrong value, an order the equipment does not have, a device that
  did not answer, or Solite in safe mode. The order then fails with Solite's reason, which the
  card shows for a few seconds.
- **While the link is down**, an order fails at once with **Solite unreachable**, and the
  equipment's card says so. Nothing is kept for later: a light that switches minutes after the
  tap is worse than a failure you can see. Sowel's retry of an order when a device comes back
  online does not apply to a Solite's orders.
- Orders to one Solite go one at a time, in the order they came. One that waits more than 10
  seconds for its turn fails without being sent.

## What runs on Solite { #what-runs-on-the-box }

Solite runs its own recipes and has its own modes. They keep running when the link with Sowel
drops, and they are set on Solite only. Sowel shows them, read-only:

- **On a room of a Solite**, the **Behaviors** panel has a group **Runs on Solite**, below
  Sowel's own recipes: each recipe of Solite set on that room, with its name and its state:
  **Enabled**, **Disabled**, or **In error** with Solite's reason. While a recipe's timer runs
  (a motion light that turns off after a delay), the row counts down, as on Solite. A recipe of Solite that names
  no room shows on the Solite's own zone. **Set on Solite** opens Solite, where the recipe is
  changed; there is no switch in Sowel.
- **On the Solite's card**, in **Administration > Solite**, **Active on Solite: Night** names
  Solite's modes that are on. Nothing shows when none is.

![What runs on Solite, on a room of a Solite](../screenshots/annex-runs-on-box-en.png)

A recipe added, switched off or deleted on Solite, or a mode turned on there, shows in Sowel
within a few seconds. While the link is down, Sowel shows what it last read. Sowel hears of a
recipe in error as Solite reports it: after a restart of Sowel, the error shows again at
Solite's next report.

Solite's modes are not in Sowel's **Modes** page, and Sowel's modes do not switch Solite's: a
mode called "Night" on each side is two modes. A recipe of Sowel can still use the Solite's
equipments; it runs on Sowel, as described above.

## Updates { #updates }

Sowel shows what a Solite has to update, as it shows its own updates. It reads it from Solite when
the link opens and every hour, and at once when Solite announces a new release.

- **On the Solite's card**: « Update available: 0.13.0 » for its software, « 2 recipes to update »
  for its recipes, and **Update on Solite**, which opens Solite's Version page (or its Plugins page
  when only recipes are concerned).
- **In the menu**: a dot on **Solite** (and on **Administration**).
- **In the top bar**: the updates pill counts them, and its list shows each one with the badge
  **Solite** or **Solite recipe** and a link **On Solite**.

The update itself is made on Solite: Sowel installs nothing there. Sowel only knows what Solite
knows: Solite looks for its releases and its recipes' new versions on its own (its automatic check,
in Settings > Version on Solite). Only an admin sees these updates.

## Changing and removing

**Change** renames the Solite in Sowel, moves it under another zone, or gives it a new address
(after a change of IP, say). A new name renames the Solite's zone, a new parent zone moves it. A
new address is tried at once.

**Remove** takes the Solite out of Sowel and asks Solite to forget this Sowel. Its rooms,
equipments and devices leave Sowel with it; recipes and dashboard tiles that used them stop
working. A Solite that does not answer is removed all the same; nothing changes on Solite itself.

A zone with a Solite under it cannot be deleted: move the Solite first.

## Limits

- Up to 8 Solite.
- Sowel talks to Solite in plain HTTP, on your local network only.
- The Solite's token rides in Sowel's backup, as an integration's credentials do. A backup
  restored on another Sowel takes the link with it; do not run both at once.
