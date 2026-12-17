# Spec 236 — Local Matter bridge (Alexa and other Matter controllers)

## Context

Sowel users who own a voice assistant (Amazon Echo, and any other Matter controller) cannot drive their Sowel equipments by voice without a third piece of software (Home Assistant, Matterbridge) or a vendor cloud. Issue #525 asked for "Alexa compatibility" without a scope and was closed as not actionable; this spec gives it one.

Matter is a local, standard protocol that recent Echo devices speak natively. A Matter **bridge** is a single Matter node that exposes several devices behind an Aggregator endpoint. Sowel becomes that bridge: the user chooses which equipments it exposes, pairs it once in the Alexa app, and says "Alexa, allume ma chambre" or "Alexa, ferme le volet du salon". Everything stays on the LAN: no cloud account, no port open to the Internet.

First use case: a `light_onoff` equipment whose device is a Zigbee relay managed by the zigbee2mqtt plugin, also driven by a wireless wall button whose action-binding sends `TOGGLE`. The bridge must not disturb that button.

Library: [matter.js](https://github.com/matter-js/matter.js), package `@matter/main`, current stable **0.18.2** (Node ≥ 22.13, Sowel runs Node 24). The design follows the official examples `device-bridge-onoff` (Aggregator + `BridgedDeviceBasicInformationServer`), `device-onoff-advanced` (command interception by subclassing `OnOffServer`) and `device-composed-wc-light` (movement interception by subclassing the window-covering server's `handleMovement`).

## Goals

1. One Matter bridge per Sowel instance, off by default, switched on by an admin.
2. An admin exposes an equipment per equipment, hidden by default, with an optional voice name.
3. Every Matter command becomes an explicit Sowel order with a defined end state. **Matter never makes Sowel send `TOGGLE`**, and the same command twice leaves the equipment in the same state.
4. The real state of the equipment, whatever changed it (wall button, Sowel UI, recipe, Matter), is mirrored to Matter without a command loop.
5. An equipment whose devices are offline is reported unreachable to Matter.
6. A Matter page shows the pairing QR code and manual code, the pairing state, and a reset with confirmation.
7. Identifiers are stable: a restart, a rename or a voice-name change never creates a duplicate in the controller.
8. Equipments of an attached Solite box (spec 230) are exposable on the same terms as local ones.

## Scope — exposable equipment types

| Sowel type    | Matter device type                                                                     | Voice examples                                             |
| ------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `light_onoff` | On/Off Light (0x0100)                                                                  | "allume / éteins la chambre"                               |
| `switch`      | On/Off Plug-in Unit (0x010A)                                                           | "allume / éteins la cafetière"                             |
| `shutter`     | Window Covering (0x0202), Lift (+ PositionAwareLift when the equipment has a position) | "ouvre / ferme / arrête le volet", "règle le volet à 50 %" |
| `awning`      | Window Covering (0x0202), same as `shutter`, type Awning                               | "ouvre / ferme le store"                                   |
| `gate`        | Window Covering (0x0202), Lift + PositionAwareLift, open/closed only                   | "ouvre / ferme le portail"                                 |

Local equipments and Solite equipments alike.

## Non-Goals

- Other types (dimmable/colour lights, thermostats, heaters, sensors, doors, garage doors, pool covers): later specs, one family at a time.
- Opening a second commissioning window for another ecosystem (multi-admin) from Sowel. A controller that supports sharing can still do it on its own side.
- Matter over Thread or Bluetooth commissioning: the bridge is IP-only (on-network commissioning).
- Certification: the bridge uses the Matter test vendor ID; controllers show an "uncertified device" warning the user accepts once.
- A voice PIN or any confirmation step for the gate: Matter has none Sowel can impose (see FR6 and Risks).
- Any change to existing action-bindings (`TOGGLE`), to the UI's own order building, or to the gate's auto-close recipe.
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

- matter.js keeps its fabrics, keys and endpoint numbers in a dedicated directory: `SOWEL_MATTER_STORAGE`, default `<data dir>/matter` (in Docker `/app/data/matter`, on the `sowel-data` volume, so it survives every update whatever compose file the user runs). A default of `./matter` with a dedicated volume was rejected: an existing install's own compose has no such volume and the built-in update recreates the container, losing the pairing.
- It is a subdirectory, so the backup scan (top level of the data directory, files only) never reaches it (test). It is ignored by git and by the Docker build context.
- It is **not** in Sowel backups: it holds the bridge's cryptographic identity, and a restore on another machine would produce a clone answering on the same fabric. After a restore on new hardware, the user re-pairs (documented). The exposure choices (FR3) live in SQLite and **are** backed up.

### FR3 — Exposure per equipment

- Eligible: an enabled equipment of a type in the scope table, local or from a Solite box, that has the orders its type needs:
  - `light_onoff`, `switch`: the on/off order (categories `light_toggle` / `toggle_power`, alias `state`), resolved as `light-helpers.ts` resolves it.
  - `shutter`, `awning`: the move order (category `shutter_move`, else alias `state`), resolved as `ShutterControl` resolves it. A position order (`set_shutter_position`, else alias `position`) is optional.
  - `gate`: the trigger order (category `gate_trigger`) **and** a `gate_state` reading other than permanently `unknown` (a gate without a position sensor is not eligible: Sowel could not tell whether an impulse opens or closes it).
- Per eligible equipment: **Expose to voice assistants** (default off) and **Voice name** (optional).
- The voice name is trimmed; empty means "use the equipment name". The effective name must be at most 32 bytes in UTF-8 (Matter `NodeLabel` limit): a longer voice name is refused; a longer equipment name used by default is truncated on a character boundary, and the UI shows the truncated result.
- Two exposed equipments may not share the same effective name (case- and accent-insensitive). The second is refused, with the name of the equipment that already uses it.
- The voice name of a Solite equipment is stored in Sowel (`matter_exposures`), not on the box: the owners' guard of spec 230 is not involved.
- Exposing or hiding takes effect immediately (endpoint added to or closed on the aggregator).

### FR4 — Values sent

Matter commands produce the same `alias` and `value` the Sowel UI sends for the same intent, through `equipmentManager.executeOrder(equipmentId, alias, value, { kind: "external", channel: "matter" })`. That is what makes a Solite equipment work unchanged: its order goes to the box with the value as given, exactly as from the UI.

- On/off: alias of the on/off order; value = the order's `enumValues` entry matching `ON` / `OFF` (case-insensitive), else the strings `"ON"` / `"OFF"` (the rule of `EquipmentWidget`). For a zigbee2mqtt relay the core resolves it to `{"state":"ON"}` / `{"state":"OFF"}` on `zigbee2mqtt/<name>/set`.
- Cover move: alias of the move order; value = the `enumValues` entry matching `OPEN` / `CLOSE` / `STOP`, else those strings (the rule of `ShutterControl`). Spec 154's direction inversion stays where it is, in the core.
- Cover position: alias of the position order; value = Sowel percent, where Sowel's 100 is open and Matter's 0 is open: `sowel = 100 − round(matter100ths / 100)`.
- Gate: alias of the trigger order; value = what the UI's gate tile sends for its single action (the order's only `enumValues` entry, e.g. `pulse`, else `null`). A gate whose trigger has several values (open/close/stop) is driven by those values instead (`OPEN` / `CLOSE` matched case-insensitively) and needs no state rule; if it has neither, it is not eligible.
- The Activity feed shows these orders with the source "Matter".

### FR5 — On/off commands (never TOGGLE)

- Matter **On** → ON order; **Off** → OFF order. Two On in a row send two ON; the equipment stays on.
- Matter **Toggle** → read the equipment's current state in Sowel and send the explicit opposite. Unknown state → ON.
- If the order fails, the Matter command answers a failure status (the assistant says the device did not respond) and the Matter attribute is not changed.

### FR6 — Covers and gate

Shutter and awning:

- **Up or open** → OPEN; **Down or close** → CLOSE; **Stop motion** → STOP when the move order offers it, else a failure status.
- **Go to lift percentage**: with a position order → that position (FR4); without one → 0 % (open) is OPEN, 100 % (closed) is CLOSE, anything else is refused (failure status).
- With a position reading, Matter's current position follows it (FR7); without one, the position stays unknown (null).

Gate with explicit `OPEN` / `CLOSE` trigger values: handled like a shutter without a position order.

Gate driven by a single impulse (the common case: an impulse moves it, so the bridge decides from the state, never blindly):

- **Open** (or go to 0 %): `gate_state` `closed` → one impulse; `open` → nothing is sent, success; `unknown` (moving, or no fresh reading) → nothing is sent, failure status.
- **Close** (or go to 100 %): `open` → one impulse; `closed` → nothing, success; `unknown` → nothing, failure.
- Any other percentage, and **Stop**, are refused: an impulse could reverse the gate.
- Two "ouvre le portail" in a row send at most one impulse. After an impulse, from Matter or from any other source (tile, recipe: `equipment.order.executed` on the trigger alias), any further impulse is refused (failure status) for 60 s, whatever `gate_state` reports meanwhile: a reed contact flips to `open` when the gate leaves its stop, not when the travel ends.
- The equipment's `requireConfirmation` (spec 146) is a confirmation Matter cannot show. While it is set, **Open is refused** (failure status, no impulse) and Close still works; to open by voice, the admin unticks it knowingly. (Arbitrage A5 of the mockup; alternatives: always allow, or close only.)

### FR7 — State from Sowel to Matter (no loop)

- On `equipment.data.changed` for the equipment's state reading (on/off `state`; cover `shutter_position`; gate `gate_state`), the bridge writes the Matter attribute (`onOff`; `currentPositionLiftPercent100ths` and `targetPositionLiftPercent100ths`; gate open → 0, closed → 10000, unknown → null). This writes state only and never calls a command handler, so it sends no order.
- A value equal to the current attribute is not written again.
- At bridge start, each endpoint starts from the equipment's current value in Sowel (persisted last known value). An unknown value starts as off / null. A change made while Sowel was stopped shows up at the device's next report.

### FR8 — Reachability

- `equipment.status.changed` and the status at start drive `BridgedDeviceBasicInformation.reachable`: `offline` → unreachable; `online` and `degraded` → reachable. For a zigbee2mqtt device this follows Z2M's availability when enabled (spec 116); for a Solite equipment, the box's link (devices marked offline after 60 s unreachable, spec 230).
- A disabled equipment is removed from the bridge until re-enabled.

### FR9 — Stable identifiers

- Each endpoint's id is `eq-<equipmentId>` (UUID without dashes, to fit matter.js id rules). matter.js keeps the endpoint number of an id in its storage, so a restart gives the same number and the controller sees the same device.
- Renaming the equipment or changing its voice name only updates `nodeLabel` on the same endpoint. Controllers usually keep the name they learned at discovery: the user renames in the controller's app (documented).
- Deleting an equipment (including a Solite equipment removed by a reconcile or a detach) removes its exposure row and closes its endpoint.

### FR10 — Matter page (Administration > Connections)

- Admin only, entry "Matter" in the Connections group.
- Shows: on/off switch for the bridge; state (`disabled`, `starting`, `waiting for pairing`, `paired`, `error` + message); when not paired, the QR code (SVG built server-side, no external resource) and the manual pairing code, with a copy button; when paired, the controllers that paired it (fabric label, vendor when known, e.g. "Amazon"); the read-only list of exposed equipments (name, zone, Solite box if any, voice name, reachable), each linking to its equipment page; a network checklist.
- **Reset pairing**: a confirmation sheet that says what is lost, then `erase()`, new passcode and discriminator, restart. Exposure choices are kept.

### FR11 — Equipment page

- In the equipment's Configuration card (admin), for eligible equipments only, a "Voice assistants (Matter)" row: the switch and the voice-name field with the effective name as placeholder. Refusals (too long, duplicate) show inline, before saving.
- An equipment that is exposed but stopped being eligible keeps the row, so it can be hidden: the switch can only be turned off, with a line saying it is no longer eligible, and no name field. An ineligible equipment that is not exposed has no row.
- When the bridge is off, the row stays visible, the switch can still be set, and a note links to the Matter page.
- For a gate, the row states what the voice may do: "The assistant can only close this gate while confirmation before action is on", or, once it is off, "Anyone heard by the assistant can open this gate, with no confirmation."
- For a Solite equipment, the row is shown although the equipment's own fields are read-only (the setting belongs to Sowel).

## Acceptance Criteria

- [x] With `matter.enabled` off (default), nothing listens on 5540 and no mDNS record is announced.
- [ ] With it on, the Matter page shows a QR code and an 11-digit manual code; the Alexa app pairs the bridge after the uncertified-device warning.
- [ ] Only equipments with "Expose" on appear in Alexa, under their effective name.
- [x] "Alexa, allume ma chambre" publishes `{"state":"ON"}` on the device's `/set` topic; "éteins" publishes `{"state":"OFF"}`; no Matter action ever sends `TOGGLE`.
- [x] Two On in a row leave the lamp on.
- [x] Pressing the wall button (TOGGLE binding) changes the state shown in Alexa, and sends no extra order.
- [x] A shutter opens, closes, stops and goes to 50 % (with a position order); without a position order, 50 % is refused and open/close work.
- [x] "Ouvre le portail" on a closed gate sends one impulse; on an open gate, none; while moving, none and the assistant reports an error; with confirmation before action on, none (refused) while "ferme" still works.
- [x] A Solite light, switch and shutter answer the same commands, their orders reaching the box with the same alias and value as from the UI.
- [x] A device going offline makes the Alexa device unreachable, and reachable again when it comes back.
- [x] Restarting Sowel, renaming the equipment or changing its voice name creates no duplicate in Alexa.
- [x] Reset asks for confirmation, then removes the pairing and shows a new code.
- [x] A voice name over 32 bytes, or already used by another exposed equipment, is refused with a message.
- [x] Shadow mode never starts the bridge.

Criteria ticked above are covered by automated tests against a real matter.js node (no controller). The two unticked ones, and the Alexa side of the others, are checked by the manual test on a real installation after the release (plan.md, Validation Plan).

## Edge Cases

- **Port 5540 taken** (another Matter bridge on the host): `state: "error"`, message names the port.
- **Docker bridge network**: the bridge starts but no controller finds it; the network checklist says why. Host networking is required (as for spec 230's mDNS).
- **mDNS coexistence**: spec 230's `multicast-dns` socket and matter.js's both bind UDP 5353 with address reuse; both must keep working.
- **IPv6 link-local only on the host**: supported (same LAN); documented as the first thing to check if pairing times out.
- **Equipment state unknown at start**: off / null, reachable per status; corrected at the next report.
- **Order fails** (plugin disconnected, Solite box unreachable, gate impulse lost): Matter failure status where the failure is known at once; Activity shows the failed order. A gate impulse sent but not followed by a state change (spec 188 outcome) leaves Matter at the state Sowel reads.
- **Gate opened by Matter and the auto-close recipe**: the order is a Sowel order (`external`, `matter`), so a recipe that closes gates Sowel opened treats it like a tile press.
- **Equipment type changed** to an ineligible type, or a gate that loses its sensor: endpoint closed, exposure row kept but inactive, shown as "not eligible".
- **Equipment renamed while its default name now collides** with another exposed one: the exposure stays; the Matter page flags the collision and asks for a voice name (no silent rename).
- **Solite box detached**: its equipments are removed, so their exposures and endpoints go; re-attaching brings new equipments to expose again.
- **Controller removes the bridge itself**: `fabricsChanged` → state back to `waiting for pairing` when no fabric remains.
- **Restore of a backup on new hardware**: exposures restored, pairing not; the page shows a fresh code.

## Risks

- **Gate by voice**: Matter window coverings have no voice PIN in Alexa. Anyone the Echo hears (a visitor, a TV) can open the gate. Mitigations: off by default, explicit per-gate choice with a warning, arbitrage A5 (open allowed or close only).
- **Host networking**: Sowel's container moves to `network_mode: host` (existing pattern of spec 230); the host firewall must allow UDP 5540 and 5353 from the LAN only.
- **Image size**: `@matter/main` adds weight to the image; measured and stated in the PR.

## Docs Delta

| Page (EN and FR)                                 | Change                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/user/voice-assistants.md` + `.fr.md` (new) | What the bridge does; enable; expose an equipment (lights, plugs, shutters, awnings, gate, Solite); pair in the Alexa app (accept the uncertified warning); voice commands; the gate's open/close rule and its risk; renaming in the Alexa app; troubleshooting (not found, unreachable, re-pair after reset or restore). |
| `docs/user/equipments.md` + `.fr.md`             | The "Voice assistants (Matter)" row of the Configuration card.                                                                                                                                                                                                                                                            |
| `docs/user/annexes.md` + `.fr.md`                | Solite equipments can be exposed to voice assistants from Sowel.                                                                                                                                                                                                                                                          |
| `docs/technical/deployment.md` + `.fr.md`        | Matter networking: host network (extends the spec 230 section), the pairing state under the data directory, port 5540/UDP and 5353/UDP, IPv6 link-local, firewall rules to allow from the LAN only, never from the Internet or a guest network.                                                                           |
| `docs/technical/architecture.md` + `.fr.md`      | New "Matter bridge (spec 236)" section: flow, value rules, gate rule, loop avoidance, identifiers, storage outside backups.                                                                                                                                                                                               |
| `docs/technical/api-reference.md` + `.fr.md`     | `/api/v1/matter*`, `PUT /api/v1/equipments/:id/matter`, WS `matter.status.changed`.                                                                                                                                                                                                                                       |
| `docs/technical/data-model.md` + `.fr.md`        | Table `matter_exposures`, setting `matter.enabled`.                                                                                                                                                                                                                                                                       |
| `mkdocs.yml`                                     | Navigation entry for the new user page.                                                                                                                                                                                                                                                                                   |

Screenshots to take: the Matter page (unpaired with QR, paired), the equipment Configuration row (light, gate with its warning).

## Implementation notes

Where the build departs from the text above (matter.js 0.18.2 verified against the installed sources):

- **Cover orders leave from the command overrides, not from `handleMovement`.** `WindowCoveringServer` starts `handleMovement` as an un-awaited worker, so an error there cannot become the command's failure status. `sowel-covering-server.ts` overrides `upOrOpen`, `downOrClose`, `stopMotion` and `goToLiftPercentage`, sends the order first, and only then calls the library. `handleMovement` is overridden to settle `operationalStatus` to Stopped and never moves the reported position.
- **Lock before the library's synchronous write.** After awaiting an order, the command handlers take the endpoint's transaction lock (`transaction.addResources` then `begin`) before calling `super`, because the library's own write can otherwise fail with "Cannot lock ... synchronously" when a state mirror holds the lock.
- **Pairing codes** are kept in `<storage>/sowel-codes.json` (mode 0600), not in a matter.js storage context: options passed on each start override what the node persisted, and a reset must be able to draw new codes while `erase()` keeps the old ones.
- **Gate impulse value.** An impulse gate sends `null`, what the dashboard tile sends; the core resolves it to the gate's only enum value. A gate with several values sends the explicit OPEN or CLOSE.
- **PositionAwareLift** is used when the cover has a position reading or a position order (a superset of "has a position").
- **`gate_unconfirmed_voice`** is reported only while the gate has no `requireConfirmation`.
- **Pairing window.** The commissioning window of an unpaired node closes after 48 hours, so a 12-hour refresh re-opens it while the bridge waits for pairing.
- **Dependencies and loading.** `@matter/nodejs` is an explicit dependency next to `@matter/main` (both pinned to 0.18.2); matter.js is loaded lazily, after `@matter/nodejs/config` has switched off its process-signal, unhandled-error, argv, env and config-file handling, and its log output goes to Sowel's logger.
- **UI texts load with their screen.** The `matter.*` texts live in `ui/src/i18n/locales/matter.{en,fr}.json` and are added to i18n by the Matter store's chunk, and the store reaches the WebSocket handler through hooks it registers, so neither weighs on the first load (#1187 entry budget). The locale tests read every table through `ui/src/i18n/all-locales.ts`.
- **Gate impulse guard (60 s).** The core's pending `gate_state = unknown` is set after the order is dispatched, only for the alias `command`, and any binding update clears it (an RSSI report is enough); a reed contact also flips the derived state as soon as the gate leaves its stop. The state therefore cannot tell when the travel is over. `ImpulseGuard` (`covering-policy.ts`, one per gate, held by `EquipmentOrderGateway`) serializes decide-and-send and, after an impulse, refuses any further impulse command (Failure status) for `GATE_IMPULSE_LOCK_MS` (60 s), whatever the state does. The gateway arms it from `equipment.order.executed` on the gate's trigger alias too, so an impulse from the dashboard or a recipe counts. A command that decides "already there" (no impulse) is never refused.
- **Commissioning log silenced.** matter.js's `CommissioningServer.initiateCommissioning()` prints the passcode, discriminator, manual pairing code and an ASCII QR code at NOTICE on every start of an unpaired node and on each 12 h window refresh, which would copy the pairing secret into Sowel's log files. The node is created on a root endpoint whose commissioning behavior overrides it with a no-op (`quietRootEndpoint`, `matter-runtime.ts`); the method has no other effect. The codes stay on the Matter page, for administrators.
