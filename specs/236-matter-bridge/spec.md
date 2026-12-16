# Spec 236 — Local Matter bridge (Alexa and other Matter controllers)

## Context

Sowel users who own a voice assistant (Amazon Echo, and any other Matter controller) cannot drive their Sowel equipments by voice without a third piece of software (Home Assistant, Matterbridge) or a vendor cloud. Issue #525 asked for "Alexa compatibility" without a scope and was closed as not actionable; this spec gives it one.

Matter is a local, standard protocol that recent Echo devices speak natively. A Matter **bridge** is a single Matter node that exposes several devices behind an Aggregator endpoint. Sowel becomes that bridge: the user chooses which equipments it exposes, pairs it once in the Alexa app, and says "Alexa, allume ma chambre". Everything stays on the LAN: no cloud account, no port open to the Internet.

First use case: a `light_onoff` equipment whose device is a Zigbee relay managed by the zigbee2mqtt plugin, also driven by a wireless wall button whose button action-binding sends `TOGGLE`. The bridge must not disturb that button.

Library: [matter.js](https://github.com/matter-js/matter.js), package `@matter/main`, current stable **0.18.2** (Node ≥ 22.13, Sowel runs Node 24). The design follows the official examples `device-bridge-onoff` (Aggregator + `BridgedDeviceBasicInformationServer`) and `device-onoff-advanced` (command interception by subclassing `OnOffServer`).

## Goals

1. One Matter bridge per Sowel instance, off by default, switched on by an admin.
2. An admin exposes an equipment per equipment, hidden by default, with an optional voice name.
3. Matter On and Off become the explicit Sowel orders ON and OFF. **Matter never makes Sowel send `TOGGLE`.**
4. The real state of the equipment, whatever changed it (wall button, Sowel UI, recipe, Matter), is mirrored to Matter without a command loop.
5. An equipment whose devices are offline is reported unreachable to Matter.
6. A Matter page shows the pairing QR code and manual code, the pairing state, and a reset with confirmation.
7. Identifiers are stable: a restart, a rename or a voice-name change never creates a duplicate in the controller.

## Non-Goals

- Equipment types other than `light_onoff` and `switch` (dimmable/colour lights, shutters, thermostats, sensors): later specs, one family at a time.
- Annex equipments (spec 230): their orders belong to the box.
- Opening a second commissioning window for another ecosystem (multi-admin) from Sowel. A controller that supports sharing (Alexa "share with another app") can still do it on its own side.
- Matter over Thread or Bluetooth commissioning: the bridge is IP-only (on-network commissioning).
- Certification: the bridge uses the Matter test vendor ID; controllers show an "uncertified device" warning the user accepts once.
- Any change to the wireless button's existing `TOGGLE` action-binding, or to how the UI toggle builds its ON/OFF order.
- Firewall changes: documented, never performed by Sowel.

## Functional Requirements

### FR1 — Bridge lifecycle

- A global setting `matter.enabled` (default `false`) turns the bridge on or off. Changing it starts or stops the bridge without restarting Sowel.
- Port **5540** (the only port Alexa discovers). Overridable by the `SOWEL_MATTER_PORT` environment variable, for tests and development only.
- The bridge never starts in shadow mode (spec 124), whatever the setting.
- A failure to start (port taken, no usable network interface) is one `error` log, a `state: "error"` with its message on the Matter page, and never stops Sowel.
- On first start the bridge generates a random passcode (valid per the Matter specification, never the well-known `20202021`) and a random 12-bit discriminator, and keeps them in its storage. They stay until a reset.
- Basic information: vendor name `Sowel`, product name `Sowel bridge`, test vendor ID `0xFFF1`, product ID `0x8000`, serial number and unique ID derived from the instance id (`.instance-id`), so two Sowel instances never look alike.

### FR2 — Pairing data storage

- matter.js keeps its fabrics, keys and endpoint numbers in a dedicated directory: `SOWEL_MATTER_STORAGE`, default `./matter` (in Docker `/app/matter`, on its own `sowel-matter` volume).
- The directory is ignored by git and by the Docker build context.
- It is **not** in Sowel backups: it holds the bridge's cryptographic identity, and a restore on another machine would produce a clone answering on the same fabric. After a restore on new hardware, the user re-pairs (documented). The exposure choices (FR3) live in SQLite and **are** backed up.

### FR3 — Exposure per equipment

- Eligible: equipments of type `light_onoff` and `switch`, enabled, not from an annex, with an on/off order (categories `light_toggle` / `toggle_power`, alias `state`, resolved the way `light-helpers.ts` resolves it).
- Per eligible equipment: **Expose to voice assistants** (default off) and **Voice name** (optional).
- The voice name is trimmed; empty means "use the equipment name". The effective name must be at most 32 bytes in UTF-8 (Matter `NodeLabel` limit): a longer voice name is refused; a longer equipment name used by default is truncated on a character boundary, and the UI shows the truncated result.
- Two exposed equipments may not share the same effective name (case- and accent-insensitive). The second is refused, with the name of the equipment that already uses it. A voice assistant cannot tell two "Lampes" apart.
- Device type: `light_onoff` → **On/Off Light (0x0100)**; `switch` → **On/Off Plug-in Unit (0x010A)**.
- Exposing or hiding takes effect immediately (endpoint added to or closed on the aggregator); the controller sees the device appear or disappear.

### FR4 — Commands from Matter (never TOGGLE)

- Matter **On** → `equipmentManager.executeOrder(equipmentId, "state", true, { kind: "external", channel: "matter" })`, which the core resolves to the device's `valueOn` (`{"state":"ON"}` on `zigbee2mqtt/<name>/set` for a zigbee2mqtt relay).
- Matter **Off** → the same with `false` (`{"state":"OFF"}`).
- Matter **Toggle** (some controllers send it) → read the equipment's current state in Sowel and send the explicit opposite, ON or OFF. If the state is unknown, send ON.
- Two On in a row send two ON orders; the lamp stays on.
- If the order fails, the Matter command answers a failure status, so the assistant says the device did not respond; the Matter attribute is not changed.
- The Activity feed shows these orders with the source "Matter".

### FR5 — State from Sowel to Matter (no loop)

- On `equipment.data.changed` for the exposed equipment's `state`, the bridge writes the Matter `onOff` attribute. This writes state only and never calls the command handlers of FR4, so it sends no order.
- A value equal to the current attribute is not written again.
- At bridge start, each endpoint starts from the equipment's current value in Sowel (persisted last known value). An unknown value starts as off. A change made while Sowel was stopped shows up at the device's next report.

### FR6 — Reachability

- `equipment.status.changed` and the status at start drive `BridgedDeviceBasicInformation.reachable`: `offline` → unreachable; `online` and `degraded` → reachable. For a zigbee2mqtt device this follows Z2M's availability when it is enabled (spec 116).
- A disabled equipment is removed from the bridge until re-enabled.

### FR7 — Stable identifiers

- Each endpoint's id is `eq-<equipmentId>` (lowercase UUID, no dashes, to fit matter.js id rules). matter.js keeps the endpoint number of an id in its storage, so a restart gives the same number and the controller sees the same device.
- Renaming the equipment or changing its voice name only updates `nodeLabel` on the same endpoint. Controllers usually keep the name they learned at discovery: the user renames in the controller's app (documented).
- Deleting an equipment removes its exposure row and closes its endpoint.

### FR8 — Matter page (Administration > Connections)

- Admin only, entry "Matter" in the Connections group.
- Shows: on/off switch for the bridge; state (`disabled`, `starting`, `waiting for pairing`, `paired`, `error` + message); when not paired, the QR code (SVG built server-side, no external resource) and the manual pairing code, with a copy button; when paired, the controllers that paired it (fabric label, vendor when known, e.g. "Amazon"); the list of exposed equipments (name, zone, voice name, reachable), each linking to its equipment page; a network checklist (port 5540 UDP, mDNS UDP 5353, IPv6 link-local, same LAN as the controller, host network in Docker).
- **Reset pairing**: a confirmation sheet that says what is lost (every controller pairing; devices disappear from Alexa; a new QR code), then `erase()`, new passcode and discriminator, restart. Exposure choices are kept.

### FR9 — Equipment page

- In the equipment's Configuration card (admin), for eligible equipments only, a "Voice assistants (Matter)" row: the switch and the voice-name field with the effective name as placeholder. Refusals (too long, duplicate) show inline, before saving.
- When the bridge is off, the row stays visible, the switch can still be set, and a note links to the Matter page ("The Matter bridge is off").

## Acceptance Criteria

- [ ] With `matter.enabled` off (default), nothing listens on 5540 and no mDNS record is announced.
- [ ] With it on, the Matter page shows a QR code and an 11-digit manual code; the Alexa app pairs the bridge after the uncertified-device warning.
- [ ] Only equipments with "Expose" on appear in Alexa, under their effective name.
- [ ] "Alexa, allume ma chambre" publishes `{"state":"ON"}` on the device's `/set` topic; "éteins" publishes `{"state":"OFF"}`; no Matter action ever publishes `TOGGLE`.
- [ ] Two On in a row leave the lamp on.
- [ ] Pressing the wall button (TOGGLE binding) changes the state shown in Alexa, and sends no extra order.
- [ ] A device going offline in Z2M makes the Alexa device unreachable, and reachable again when it comes back.
- [ ] Restarting Sowel, renaming the equipment or changing its voice name creates no duplicate in Alexa.
- [ ] Reset asks for confirmation, then removes the pairing and shows a new code.
- [ ] A voice name over 32 bytes, or already used by another exposed equipment, is refused with a message.
- [ ] Shadow mode never starts the bridge.

## Edge Cases

- **Port 5540 taken** (another Matter bridge on the host): `state: "error"`, message names the port.
- **Docker bridge network**: the bridge starts but no controller finds it; the network checklist says why. Host networking is required (as for spec 230's mDNS).
- **mDNS coexistence**: spec 230's `multicast-dns` socket and matter.js's both bind UDP 5353 with address reuse; both must keep working.
- **IPv6 link-local only on the host**: supported (same LAN); documented as the first thing to check if pairing times out.
- **Equipment state unknown at start**: off, reachable per status; corrected at the next report.
- **Order fails** (plugin disconnected): Matter failure status; Activity shows the failed order.
- **Equipment type changed** to an ineligible type: endpoint closed, exposure row kept but inactive, shown as "not eligible" on the Matter page.
- **Equipment renamed while its default name now collides** with another exposed one: the exposure stays; the Matter page flags the collision and asks for a voice name (no silent rename).
- **Controller removes the bridge itself** (Alexa "remove device" on the bridge): `fabricsChanged` → state back to `waiting for pairing` when no fabric remains.
- **Restore of a backup on new hardware**: exposures restored, pairing not; the page shows a fresh code.

## Docs Delta

| Page (EN and FR) | Change |
| --- | --- |
| `docs/user/voice-assistants.md` + `.fr.md` (new) | What the bridge does; enable; expose an equipment; pair in the Alexa app (accept the uncertified warning); voice commands; renaming in the Alexa app; troubleshooting (not found, unreachable, re-pair after reset or restore). |
| `docs/user/equipments.md` + `.fr.md` | The "Voice assistants (Matter)" row of the Configuration card. |
| `docs/technical/deployment.md` + `.fr.md` | Matter networking: host network (extends the spec 230 section), `sowel-matter` volume, port 5540/UDP and 5353/UDP, IPv6 link-local, firewall rules to allow from the LAN only, never from the Internet or a guest network. |
| `docs/technical/architecture.md` + `.fr.md` | New "Matter bridge (spec 236)" section: flow, loop avoidance, identifiers, storage outside backups. |
| `docs/technical/api-reference.md` + `.fr.md` | `/api/v1/matter*`, `PUT /api/v1/equipments/:id/matter`, WS `matter.status.changed`. |
| `docs/technical/data-model.md` + `.fr.md` | Table `matter_exposures`, setting `matter.enabled`. |
| `mkdocs.yml` | Navigation entry for the new user page. |

Screenshots to take: the Matter page (unpaired with QR, paired), the equipment Configuration row.
