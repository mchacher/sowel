# Spec 230: night notes

Spec 230 is built slice after slice on the branch `feat/230-solite-annexes`, during the nights
the maintainer authorised autonomous work, with a joint test the next day. Each slice appends its
section here: what was decided without the maintainer, what differs from the spec, and what is
left for the session with a real box. Nothing here is merged until the maintainer reads it.

## Morning summary (for Marc, 2026-12-03, updated 2026-12-05, after the end-to-end fixes)

All five slices are built on `feat/230-solite-annexes` and pushed. Nothing is merged, no pull
request is open, nothing is released. `npm run validate` and the docs checks are green. Every
slice was checked against Solite's host program on the Mac; nothing has met a real box yet. The
review findings of 2026-12-05 are fixed on the same branch (the section « Review fixes » at the
end): the Sowel side only; the box side is the other agent's, in mini-sowel.

### What to test together, with a real box

1. Attach the box by its IP address, then by its name (`solite-xxxxxx.local` or `.lan`), from
   Sowel run natively and from Sowel in Docker (bridge network: a `.local` name may not resolve).
2. The box's own pages say « attached to <home name> » with the link back to Sowel.
3. Switch the box off at the plug (no clean close): Unreachable within 60 s, then Connected again
   without a click; the annex's devices offline after a minute, back with current values. Do it
   once during a reconcile (right after a room renamed on the box): Connected again within about
   10 s of the box's return, not a minute later (review fix 1).
4. Two annexes at once, each with its own status: the real box plus the host program.
5. The mirror on the real box: its rooms under the chosen zone, its equipments with live values
   within 2 s, a room renamed and an equipment created or deleted on the box followed within 5 s,
   every edit refused in Sowel.
6. Orders: a light of the annex from its card, from a zone order on the parent zone together
   with a light of the house, from a Sowel recipe triggered by a sensor of the house.
7. What runs on the box: its recipes on the zone page with their state, a recipe disabled on the
   box, one in error if one can be made, the active modes on the annex's card.
8. Discovery: only once the box announces itself (Solite's 110b, not built). Until then, Sowel in
   the shipped compose file must show the form exactly as before.
9. The look of everything new (no mockup was made, on your instruction): the Annexes page, the
   « Annex » mark, « Runs on the box », the list « On the network » in the form, on a phone too.
10. Attach the real box by a name its `Host` rule refuses (review fix 2): the annex says « The
    box refuses this address: use its IP address », and turns Connected once the address is its
    IP. Open four pages of the box: « The box has no live connection free, or sent too many
    events; retrying », then Connected when one closes.
11. A device renamed on the box: in Sowel within 2 s, without a reconnection (review fix 11,
    needs the box's `device.updated`).
12. Remove an annex while the box is off, then while it is detached on its side: the card goes
    within 5 s in both cases, and the box's log shows no 401 for the second (review fixes 7, 8).
13. The box in safe mode (a crash loop, or forced): the card says « Connected, the box is in safe
    mode » with its help line; after a normal reboot, « Connected » again. Needs Solite PR #183.
14. A lamp on, then the box switched off and on: if the relay does not report on boot, the lamp
    shows off in Sowel (its value cleared), not on, until it reports.

### Decisions to confirm (most important first)

1. Slice B, 5: an annex's main or production meter is mirrored as a plain energy meter, so it
   never takes the house's grid or production slot. The annex's card says so.
2. Slice C, left open: a timed action on an annex's equipment whose deadline passed while Sowel
   was down fails its revert at boot (the link is not up yet) and raises the alarm. Wait for the
   link before an annex revert, or accept it?
3. Slice C, 3, amended at the review (fix 3): an order waits 15 s for the box (its own deadline
   is 12 s, behind the firmware's one script thread), and no answer then keeps the link; an order
   not sent within 10 s fails as « not sent »; an order whose connection fails before any byte
   is « Annex unreachable » and drops the link (fix 4).
4. Slice B, 1: the core integration `solite` holds the annexes' devices; a plugin can no longer
   be called `solite`.
5. Slice B, 2: the Sowel-only settings of a mirrored equipment (history, confirmation, energy
   profile...) stay at their defaults and are refused.
6. Slice E, the announce contract for 110b (TXT `name`, `version`, `attached`), written below under
   « For the box's 110b ».
7. Slice E, 7 and 8: loopback announces are ignored for safety, which means the host program
   cannot be discovered on the Mac (a one-line change brings it back for a test).
8. Slice A, 5: the address Sowel gives the box for its link back is the browser's origin at the
   attach (Sowel has no setting for its own LAN address).
9. Shadow mode (A 10 and 16, E 4): no link to the boxes, no discovery, a removal does not revoke
   the box's token.
10. Slice D, 7: the box's recipe names follow the interface's language.
11. Slice A, 6: the detach on removal waits 5 s at most, on a fetch of its own (review fix 7);
    a detached annex is removed without calling the box (fix 8).
12. Review fix 6: a GET or DELETE whose connection the box cut before any byte (its LRU socket
    purge against Node's kept-alive connection) is sent once more, on a fresh connection; never
    an order. `Connection: close` was the other option: `fetch` drops that header (a forbidden
    header name) and `undici` is not a dependency, so the retry it is.
13. Review fix 5: a health without `version` waits 2 s for the box's 4001 before it is
    « The box did not confirm the link ».
14. Review fix 9: the pairing's new refusals and their texts (FR2's table).
15. End-to-end fix 1: a `null` value from the box clears Sowel's (unknown), on the reconcile and
    on the live path, for the annexes' devices only.
16. End-to-end fix 2: `boxMode` keeps the last read while the link is down (the card shows it only
    while connected).

### Known gaps

- `ws` 8.21.3 has a high advisory (GHSA-37g9-w4hg-h9qr, unbounded pong replies), fixed in 8.22.3.
  It is on `main` too, from before this branch, and the annex client uses `ws`: a bump to do on
  its own.
- An instance enabled on the box whose start fails shows « Enabled » in Sowel (the box sends no
  error event for it).
- The box's room page cannot be linked from Sowel (the API does not carry the box's zone ids).
- At first load each annex row asks for the annexes once (N requests, harmless).
- After a quiet minute, the form's list of boxes appears about 3 s after the form opens.
- `multicast-dns` has a crash path it does not guard (accepted, see slice E, 10).
- No release notes yet: they come with the release.
- A box older than the one that sends `device.updated`: a rename still waits for the next
  reconnection (review fix 11).
- The retry of a purged keep-alive connection (review fix 6) covers a GET and the detach, not an
  order: an order sent on a connection the box purged at that instant fails « Annex unreachable »
  and drops the link; the tap is done again.
- A light whose state is unknown shows off on its card: Sowel's light card has no « unknown »
  look (end-to-end fix 1); the same holds for any integration's null.
- A device the box reports `offline` with a `null` value after its restart goes online then
  offline again in Sowel at the reconcile (two `device.status_changed`): `updateDeviceData` marks
  a device that sends data online, before the box's status is applied. A changed value did the
  same before; a `null` makes it reachable at each restart (reviewer, end-to-end fixes).
- A box older than Solite PR #183 says nothing of its safe mode: Sowel shows it Connected, and
  only an order says it (end-to-end fix 2).
- An order whose connection the box cut (a reset) is « No answer from the annex: the order may still be carried out » and keeps the link, even when the box never read it: the next tap says if it did. A box switched off gives a refused or unroutable connection, which is « Annex unreachable ».

## Slice A: attach a box (2026-12-03 night)

### Decisions taken without the maintainer

1. **Mockup gate waived** for this slice, on the maintainer's instruction. The Annexes page is
   built from the Administration patterns already there (the Integrations card, the shared-access
   dialog and buttons, reused from `components/shared-access/ui.tsx`).
2. **Open point 5, no version check**: Sowel attaches any box that answers the pairing.
3. **Open point 6, the `Origin` header**: the `ws` client sends none (checked by a test against
   the fake box and live against Solite's host program, which accepted the socket).
4. **`ws` declared as a direct dependency** at the version already installed (`^8.21.3`,
   transitive through `@fastify/websocket` until now): the backend now imports it at run time.
   The lockfile only gains the line in the root's dependencies.
5. **Sowel's `url` sent to the box** is the `Origin` of the browser that attaches (when it is a
   plain `http(s)://host[:port]` of 128 characters or fewer). Sowel has no setting for its own LAN
   address; the shared-access public URL is an Internet address for guests, not the right one.
6. **The detach on removal waits 5 s** at most (the spec gives 10 s to every request; an admin
   waiting 10 s on « Remove » for a box that is off seemed too long). The pairing also has 5 s,
   as the spec says.
7. **Attaching a box when 8 annexes exist**: the bound can only be checked after the pairing
   (the box's name, which may be an existing annex's, comes in its answer). When it is a new box,
   Sowel gives the token back at once (`DELETE /system/sowel` with it) and answers 409, so the box
   is not left believing it is attached.
8. **The attach is serialised** (one pairing at a time per Sowel), so two attaches at once cannot
   both pass the bound or both create the same box.
9. **A zone that is an annex's parent cannot be deleted** (409 `The annex "<name>" is attached
under this zone: give it another parent zone first.`). Without it the foreign key of
   `annexes.parent_zone_id` made the delete fail with a raw SQLite error (a 500). The text is not
   FR9's (« Managed by the annex ») because the parent zone is not the annex's.
10. **`annexManager.start()` is skipped in shadow mode** (`runUnlessShadow`): a copy of production
    must not take a live seat on the boxes with production's tokens.
11. **A health that answers without `version`** while the socket is open: Sowel counts it as not
    connected, closes the socket and tries again (status `unreachable`, `The box did not confirm
the link`). A revoked token closes the socket with 4001 anyway, which turns `detached`.
12. **Frames over 1 MiB** close the socket (the `ws` client's `maxPayload`, close 1009) and the
    link starts over; the box's batches are far smaller.
13. **The same box attached again** keeps the annex's `attachedAt` (the first attach date); the
    box's own `attachedAt` is the new one.
14. **The fake box** is a plain `node:http` server with a `ws` server on it (the plan said Fastify;
    nothing of Fastify was needed). Its JSON is recorded from the host program 0.12.0.
15. **Address rule**: also accepts one trailing slash (`http://192.168.1.42/`, a copied address)
    and refuses the legacy IPv4 forms that `URL` rewrites (`192.168.1` would become `192.168.0.1`).

16. **A removal on a shadow instance does not ask the box to revoke the token** (review finding):
    the token is production's, and revoking it would detach production. The row is removed in the
    shadow's database only.
17. **Removals go through the same queue as attaches**, and the row is deleted before the box is
    asked to revoke the token: an update or an attach-again during the box's detach cannot bring
    a removed annex's client back (review finding).
18. **A 401 on the `/ws` upgrade counts as revoked** (detached, no retry), as FR3 says for any route
    but the health. The box answers 4001 after the upgrade instead; a 401 is for a proxy or a later
    box.
19. **The parent zone is checked again after the pairing**; if it was deleted meanwhile, or the
    insert fails for any reason, the box's new token is given back before the refusal.
20. **The client counts its links** (a generation bumped at every stop): a request, a health or a
    timer of an earlier link that settles late changes nothing of the current one.

### Differences from the spec

- None in behaviour. The fake box is `node:http` rather than Fastify (decision 14).
- The box's 429 text is `Rate limit exceeded, retry in 1 minute`; Sowel translates any 429 to the
  spec's text, as the table says.

### What the host program showed (for slices B to D)

- `POST /api/v1/system/sowel/pairing-code` needs `Content-Type: application/json` and a body
  (`{}` works); without them it answers 415. While the box is attached, it answers 409
  `Already attached to Sowel` and gives no code.
- On the Mac (loopback) the box's name is `solite` and its `Host` rule takes only
  `127.0.0.1:<port>` and `localhost:<port>`.
- While attached, a pairing with a wrong code answers 409, not 401: the « wrong code » case can only
  be seen on a detached box.
- The box's detach (its page, or `DELETE /api/v1/system/sowel`) closes Sowel's socket with 4001 at
  once: Sowel shows Detached within a second.
- The `connected` message carries `"version":"0.1.0"`, not the box's version: the version comes
  from the health.
- A fifth live client gets HTTP 503 `{"error":"Busy"}` before the upgrade.
- A frozen box (`kill -STOP` on the host program: no FIN, no ping) turned Unreachable after 43 s,
  then Connected 1 s after `kill -CONT`.
- `--data <dir>` keeps the host program's files (account, `sowel.json`) out of the Solite tree.
- The box's login and setup share one limit of 10 a minute: scripts must reuse a session.

### Left for the session with a real box

- The acceptance criterion « two annexes at once »: two host programs are one box for Sowel (same
  name `solite`); needs the real box plus the host program.
- A real box's address by name (`solite-xxxxxx.local` or `.lan`) from Sowel, and from Sowel in
  Docker (bridge network: `.local` names may not resolve; the IP always works).
- The box switched off at the plug (no FIN): Unreachable within 60 s on the real network.
- The box's own pages say « attached to <home name> » with the link back to Sowel (`url`).
- The Annexes page on a phone (only desktop captures were taken).

## Slice B: the annex mirrored (2026-12-03 night)

### Decisions taken without the maintainer

1. **Open point 3, the core integration `solite`**: registered in `src/index.ts`
   (`src/annexes/solite-integration.ts`), no settings, `connected` when an annex is,
   `executeOrder` refuses. With no annex it is `not_configured` (otherwise every boot without an
   annex waited 30 s for it before starting the recipes, review finding). Its line in the
   Integrations page shows only while an annex is attached (`core: true`), has no actions, and
   opens the Annexes page. A plugin can no longer have the id `solite` (refused at load), and the
   scoped `DeviceManager` of every plugin refuses `integrationId: "solite"`.
2. **Open point 1, the Sowel-only settings** of a mirrored equipment stay at their defaults and are
   refused (409), `historize` included. The equipment page hides its whole configuration card. Of
   the type's optional fields, the mirror copies the three that describe the thing (`family`, for
   a switch; `invertDirection`; `plugInHybrid`); the others (energy profile, confirmation, order
   outcome, timed command, metering parent, separate supply, local production, usual vehicle,
   solar profile) stay at Sowel's defaults.
3. **No `sourceTimestamp`** on the box's live values (FR5 amended): in Sowel it marks an aligned
   historical window, which the history writer stamps and skips the dedup for, and the
   self-consumption writer counts as a 30-minute window. The box's batch is 200 ms.
4. **An unknown equipment type is mirrored as `sensor`** (FR7 edge case amended): Sowel has no
   `generic` equipment type (`generic` is a data category). Unknown data categories are kept as the
   box sends them; the column is free text and plugins already do so.
5. **An annex's `main_energy_meter` or `energy_production_meter` is always mirrored as
   `energy_meter`** (edge case amended, review finding): taking Sowel's one slot would make a plug
   of the garage the house's grid meter for the self-consumption, tariff and arbiter code, and keep
   Sowel's own main meter from being created. The annex's card does not say so yet. To confirm
   with Marc and with Solite's spec 086.
6. **The mirror's writes go through one-shot writers.** Each manager hands out its writer once
   (`takeMirrorWriter()`, to the mirror built in `src/index.ts`); the writer's methods are `#private`
   on the manager, so a recipe holding the manager cannot reach them, and a second call throws.
   Everything else passes the owners' guard. It stays a soft barrier, as spec 111 says of plugins.
7. **The grafted zone's place among Sowel's zones is Sowel's**: the reconcile never writes its
   `displayOrder`, and `PUT /zones/reorder` accepts it among Sowel's siblings. The box's rooms keep
   the box's order and cannot be reordered in Sowel. The grafted zone takes the box root's icon and
   description, and the annex's name.
8. **Device names**: the box sends no event for a renamed device, and Sowel has no
   `device.updated` event; the name changes at the next reconcile, and the interface shows it at its
   next read of the devices.
9. **`Device.annexId`** is added to the API (derived from `source_device_id`, no column), so the
   interface marks an annex's devices as it marks its zones and equipments.
10. **A device the mirror marked offline** (link lost for 60 s) is put back `online` when the box
    says `unknown` on return (a box that just restarted has not heard a quiet sensor yet); the box's
    own `online` and `offline` always win (review finding).
11. **A data event for an unknown device or key** is held and reads the box at once (not after
    2 s); if the key is still unknown after that read it is dropped and not read again for, until
    the next structure event.
12. **Held events** are capped at 10 000 per annex (the oldest dropped, logged once); a link loss
    drops them, since the next connection reads the box again.
13. **Mockup gate waived**: the mark « Annex: Garage » (« Annexe : Garage ») is a small grey pill
    under the title with « Open the box » beside it, as a link; the status word follows the name when
    the annex is not connected. In the zone tree, the grafted zone says « Solite annex ». Edit,
    delete, add-a-sub-zone, reorder, add-an-equipment buttons and the equipment configuration card
    are hidden for an annex's rows; the zone and equipment forms and the device picker leave the
    annex's zones and devices out. The 409 text is translated wherever an API error is shown.

### Differences from the spec

- FR5: no `sourceTimestamp` (decision 3); devices removed through the mirror's writer, not
  `markRemoved` (which emits at once).
- FR7 and edge cases: `sensor`, not `generic` (decision 4); the main meter rule (decision 5).
- The plan's test row « 3 rooms, 6 equipments, 8 devices » became 8 equipments: the recorded box
  has 8 (6 from `annex-types.json`, 2 sensors from `garage.json`).

### Tests

`src/annexes/annex-mirror.test.ts` (25 tests) covers every B row of the plan against the fake box,
which now answers a recorded annex (`src/annexes/test/recorded-annex.json`: 8 devices, the root and
3 rooms, 8 equipments, recorded from the host program 0.12.0) and can change its snapshot, fail a
read and push events. Broken on purpose: the rooms' parent mapping forced to the grafted zone, the
first test failed; restored.

### What the host program showed (end to end, Sowel from the worktree on port 3021)

- Attached under a new zone « Dehors »: the grafted zone « Garage » with « Atelier », « Garage » and
  « Cave » (inside « Garage »), 6 equipments with the box's names and types, 6 devices.
- A light switched on the box: in Sowel 0.39 s after the order was sent to the box.
- A room renamed, an equipment created then deleted on the box: in Sowel after 2.2 s each.
- The parent zone « Dehors » counts the annex (`lightsTotal` 1, `shuttersTotal` 1); a light switched
  on the box changed its `lightsOn` within 0.1 s.
- Every FR9 refusal by the API: 409 with the text (zone rename, grafted zone rename, zone delete,
  zone created in a room, equipment rename, delete, created in a room, binding added and removed,
  equipment made of an annex's device, history flag, device rename and delete). `PUT /annexes/:id`
  renamed the grafted zone.
- Host program killed: Unreachable at once; devices offline exactly 60 s later, equipments offline
  with them. Restarted: Connected 8 s later; every value and status equal to the box's.
- The Integrations page listed `solite`, connected, 6 devices. The annex removed: the mirror gone,
  the box no longer attached.
- Screenshots (EN, FR, desktop and 390 px) of a mirrored zone, equipment, device, the Annexes page
  and the zone tree: `scratchpad/230-b/shots/` of the session; the zone page in
  `docs/screenshots/annex-zone-{en,fr}.png`.
- Host program quirks: `--pair` and `--serve` are exclusive; devices join while serving after
  `POST /api/v1/integrations/solite/permit-join {"time":254}` (admin session); rooms and equipments
  are made through its API like Sowel's (`POST /zones`, `POST /equipments` with `deviceIds`). Its
  `/devices` answers each device's current `value`s and `status`; its root zone id is
  `00000000-0000-0000-0000-000000000001`.

### Left for the session with a real box

- The joint check of the acceptance criteria on a real box, and the look of the mark (no mockup).
- An equipment card of an unreachable annex does not say « Annex unreachable » yet (the mark on its
  page does).
- The annex's card does not say that its main meter is mirrored as an energy meter.

### For slices C and D

- **Ids**: an annex's equipment keeps the box's id in `equipments.annex_remote_id`;
  `AnnexMirror.boxEquipmentId(equipmentId)` gives `{ annexId, remoteId }` (null for a local
  equipment). Zones likewise (`zones.annex_remote_id`; the grafted zone is `annexes.zone_id`, its
  remote id the box's root). A device is `integration_id = 'solite'`, `source_device_id =
'<annexId>/<box device id>'`.
- **Orders (C)**: `Equipment.annexId` says whether to forward; the client is
  `annexManager.getClient(annexId).request("POST", ...)`. The `solite` integration's `executeOrder`
  refuses today, so an order on an annex equipment fails until C branches `runOrder`.
- **Reads (D)**: add the topics to `ANNEX_TOPICS` (`annex-manager.ts`); the mirror ignores every
  event type but the structure ones and `device.data.updated` / `device.status_changed`, so D can
  route `recipe.*` and `mode.*` from `AnnexManager.handleBoxEvents`. The reconcile is
  `AnnexMirror.reconcileNow(annexId)`; D's reads can follow it there.
- **Fake box**: `box.snapshot` (devices, zones tree, equipments) to change at will,
  `box.failing.add(path)`, `box.pushEvents([...])`, `box.count("GET /api/v1/devices")`,
  `recordedAnnex()` and `RECORDED_IDS`. It has no order route yet.

## Slice C: orders to an annex (2026-12-03 night)

### Decisions taken without the maintainer

1. **Where the order goes**: `EquipmentManager.runOrder` sends an equipment with an `annexId` to an
   `AnnexOrderDispatcher` (interface in `src/shared/types.ts`, the `AnnexManager` implements it,
   set in `src/index.ts` with `setAnnexOrderDispatcher`), right after "not found" and "disabled".
   The box gets the alias and the value exactly as received. Without a dispatcher (a test, or
   any future wiring gap) the order fails `Annex unreachable`; it never falls through to the
   devices.
2. **The route's answers** follow the local ones: the box's refusal is `{ success: false }`, so a
   502 with the box's text (as a plugin's failure); `Annex unreachable` is a thrown 503, as an
   order to a disconnected integration is. Both emit `equipment.order.failed` first. A 401 from
   the box (token revoked) is `Annex unreachable`.
3. **Timeouts (FR11 amended)**: Solite answers an order only once its radio did, within its own
   12 s deadline plus 0.5 s. A 10 s timeout would cut its answer and, by slice A's rule, drop the
   link. So: an order fails unsent if its turn in the queue has not come in 10 s (`Annex busy:
the order was not sent`, a 502); once sent it waits 13 s; no answer by then is `No answer from
the annex: the order may still be carried out` (a 502), and **the link is kept** (the silence
   timer and the pings watch it; review finding). Reads keep slice A's 10 s and its rule.
4. **Never sent on the next link**: the client counts its links (bumped when lost, revoked or
   stopped). An order queued on a link that is gone fails unsent at its turn, and so does its
   Busy retry (review finding: the retry used to skip the check). Link not connected when the
   order comes (including `connecting`): it fails at once.
5. **Open point 2**: the order-confirmation tracker (spec 141) ignores an annex's equipments
   entirely: never held when failed, never replayed on an integration or a device coming back,
   never watched for confirmation (so no "order not confirmed" alarm, and no spec 188 outcome
   line, for an annex's gate or cover). The box sends the new value back by the stream. Other
   paths checked: buttons, modes, recipes and shared access do not retry; timed actions never
   resend (spec 174 rule 4).
6. **Zone orders** are unchanged: they pick the alias from the mirrored order bindings' categories
   and send the zone's value (`ON`, `OFF`, `OPEN`...) as is; the box resolves it. An unreachable
   annex's equipment counts in `errors`.
7. **The card says why** (`ui/src/components/annexes/useAnnexOrders.ts`): an annex's equipment row
   shows its minimal row (no controls) with "Annex unreachable" / "Annex detached" while its annex
   is not connected, since its orders would fail at once; a failed order shows its reason for 6 s
   on the zone page row, the Equipments page card and the equipment page. Texts: the box's safe
   mode, the unsent order and the no-answer case are worded; any other 502 is "Refused by the
   box: <its text>"; other statuses keep Sowel's usual wording.
8. **The annex card names the retyped meters** (the slice B gap): the mirror keeps, per annex, the
   names of the box's main or production meters mirrored as `energy_meter`; `Annex.retypedMeters`
   carries them (memory only, read again at every connection, `annex.updated` when it changes).
9. **AnnexMark**: the name and ", unreachable" were two flex items, so the gap parted the comma
   from the name; now one text run.

### Left for the maintainer to decide

- **A timed action on an annex's equipment whose deadline passed while Sowel was down** (review
  finding, not fixed): `timedActionManager.start()` fires overdue reverts before the annexes'
  links exist, so the revert fails `Annex unreachable`, the "timed action revert failed" alarm is
  raised, and the light stays as it was. A local equipment gets its revert back through the #702
  replay; FR11 forbids that for an annex. Options: wait for the annex's link (a few seconds) before
  an annex revert, or accept it. Same for a deadline falling in the second before the link is
  confirmed after a reconnection.
- Two UI requests at first load: each annex row and mark calls `useAnnexes.refresh()` while the
  store is not loaded (N rows, N `GET /annexes`). Harmless, not deduplicated.

### Tests

`src/annexes/annex-orders.test.ts` (22 tests, fake box with an order route: configurable answers,
a log of received orders, an echo of the new value through the stream) covers every C row of the
plan, through real managers: the route, `validateOrderValue`, refusals 400 / 404 / 502 / safe mode
(and no retry), Busy once then executed after about 500 ms, Busy twice, link down (at once, 503,
nothing sent on return even with the `solite` integration connecting again and the real tracker
running), an order queued when the link drops, a Busy retry after the link dropped, no answer in
time (link kept), five orders one at a time in order, the queue limit, a zone order on the parent
zone (local and annex lights), a recipe's `dispatchOrder`, a mode's impact, a timed action armed
then reverted, local orders unchanged. `order-confirmation-tracker.test.ts` gains two (an annex's
failed order not held, an executed one not replayed on a device coming back online). Broken on
purpose: the `runOrder` branch disabled, 16 of the 20 tests then failed; the tracker guard
removed, 3 failed; the Busy retry check removed, its test failed. All restored.

### What the host program showed (Sowel from the worktree on port 3021, host program 0.12.0)

- The lamp switched from Sowel's API: 200 in 0.13 to 0.19 s, the box's state changed, and Sowel's
  equipment state followed in 0.01 to 0.06 s. An object value: 502 `Invalid value for state` (the
  box's text); an unknown alias: 502 `Order alias not found: nope`.
- From the zone page in the browser (Playwright): the lamp's toggle switched the box's lamp, and
  the row turned on.
- A zone order `allLightsOff` / `allLightsOn` on the parent zone « Dehors »: the annex's lamp
  switched; a Sowel-local light (a device row of an integration not running on the test Sowel)
  went through the local path and failed `Integration not found: zigbee2mqtt`, so
  `{ executed: 1, errors: 1 }`. A local light switching for real is left for the joint test.
- A Sowel recipe: `schedule-on-off` (installed from the registry) switched the annex's lamp at its
  slot start. `motion-light` accepted the annex's lamp with the lamp's own room as its zone (it
  refuses a light not directly in the zone); no motion sensor of the main home existed on the test
  Sowel, so the acceptance criterion with one is left for the joint test.
- A mode « Nuit » with an impact on the lamp: activated, the box's lamp off 0.17 s later.
- Host program killed: Unreachable at once; the order 503 `Annex unreachable` in 2 ms; a zone order
  `{ executed: 0, errors: 2 }`; a tap in the UI showed « Annexe injoignable ». Restarted:
  Connected 4 s later; 10 s after, the box's lamp still off: nothing was sent on return.
- Screenshots (EN and FR): `scratchpad/230-c-shots/` of the session: the zone page with « Annex
  unreachable », the equipment page after a failed tap, the zone page after a tap from the UI, the
  Annexes page with the meter line.
- Sowel run from a scratch folder as working directory (with a copy of `package.json`), so that the
  recipe packages installed from the registry went there and not into the worktree's `plugins/`.

### For slice D

- `ANNEX_TOPICS` (`annex-manager.ts`) still lists `system`, `devices`, `zones`, `equipments`.
- `Annex` now has `retypedMeters`; the annex card is in `ui/src/pages/AnnexesPage.tsx` (`AnnexCard`),
  where the « Active on the box: Night » line goes.
- The client's queue is shared by reads and orders: D's reads of recipes and modes after a
  reconcile will delay an order by their time (each up to 10 s), within the 10 s queue limit.

## Slice D: what runs on the annex (2026-12-03 night)

### Decisions taken without the maintainer

1. **Mockup gate waived**, on the maintainer's instruction. The group « Runs on the box »
   (« Tourne sur le boîtier ») sits in the zone page's Behaviors panel, under Sowel's own recipes,
   with the row of Sowel's recipes (icon tile, name, a second line) and no switch: the second
   line is « Enabled », « Disabled » or « In error: <the box's reason> », and on the right a link
   « Set on the box » (« Régler sur le boîtier »; the icon alone on a phone, so the name keeps the
   row). A disabled row fades, its link does not. The Behaviors count includes the box's rows.
2. **The link goes to the box's address** (its home page), as « Open the box » does. The box's
   room page is `#/zone/<its id>`, but the API does not carry the box's zone ids; to add if wanted.
3. **`error` comes only from the stream.** The box's `/recipe-instances` has no error field: an
   instance's error is the box's last `recipe.instance.error` for it, kept in memory. `.started`
   and `.removed` clear it; `.stopped` clears it unless the error came in the same batch; an error
   given before the previous read is cleared when that read and the next see the instance's
   `enabled` change (a person enabled or disabled it on the box). After a restart of Sowel it is
   null until the box reports again.
4. **FR12 amended: `state.changed` of an instance in error reads the instances** (review
   finding). Checked in Solite's code (`recipes/mod.rs` `set_enabled`): disabling an instance
   that does not run sends no `.stopped`, only a state change, so without it an instance in error
   disabled on the box stayed « In error ». Every other `state.changed` still reads nothing.
   Known gap: an instance enabled on the box whose start fails sends only a state change too (no
   error event), so Sowel shows it « Enabled ».
5. **A trigger reads only what it concerns**: a mode event `/modes`; an instance event
   `/recipe-instances`, plus `/recipes` only when an instance names a recipe not read yet; a
   reconcile all three. The reads go one after the other (each waits for its answer before the
   next is queued), so an order waits behind one read at most (tested with a 450 ms queue limit
   and 300 ms reads; broken on purpose by queueing the three at once, the test failed).
6. **A failed read** keeps the last known, re-queues only the parts not read, and is tried again
   after 30 s (warn once, then debug until it works). A 404 is a box that does not serve the
   route: an empty list, not asked again until the next trigger.
7. **Recipe names in the interface's language**: the UI sends `?lang=` (its i18n language); without
   it the user's preferred language; else the box's own name. The answer is per request, so the
   event `annex.automations.changed` (`{ annexId }`, `system` topic, every session) carries no
   payload and the interface reads the route again.
8. **`icon`** (the box recipe's Lucide name) added to `AnnexRecipeInstance`, for the row's tile;
   the spec's interface amended.
9. **An instance without a zone** (or naming a zone Sowel does not mirror) has `zoneId: null`; the
   interface lists it on the grafted zone. An instance on the box's root zone has the grafted
   zone's id.
10. **French plural** on the card: « Actif sur le boîtier : Nuit », « Actifs sur le boîtier :
    Nuit, Absent ».
11. **The interface reads again** what runs on the boxes when the socket comes back or the app
    returns to the foreground (`resyncAllStores`), and the annexes' list with it; overlapping
    reads keep the latest asked.

### Differences from the spec

- FR12: the `state.changed` exception (decision 4), the 404 rule (decision 6), `icon` (decision 8).

### Tests

`src/annexes/annex-automations.test.ts` (23 tests, fake box with `/recipes`,
`/recipe-instances` and `/modes` recorded from the host program 0.12.0 in
`test/recorded-automations.json`) covers every D row of the plan: the reads after the reconcile,
one at a time; an instance in a room, one on the box's root, one without a zone; `.stopped` and
`mode.activated` read once after the wait; fifty `state.changed` read nothing (broken on purpose
by adding `state.changed` to the triggers: that test failed); the route while unreachable (the
last known) and 404; an order during the reads still goes; the errors (shown, cleared on start,
cleared when disabled after, kept when the box disabled it with a reason, kept when stopped in the
same batch); a failed read retried for its part only; a 404 route; the link lost during a read;
an annex removed during a slow read. UI: `AnnexRecipesSection.test.tsx`,
`lib/annex-automations.test.ts`, `pages/AnnexesPage.test.tsx` (the card's line, its plural, and
that it follows a change).

### What the host program showed (Sowel from the worktree on port 3021, host program 0.12.0 with `--recipe-script motion-light.js --recipe-script schedule-on-off.js`)

- The box's events: enable sends `recipe.instance.started` then `.state.changed`; disable of a
  running instance `.stopped`; `mode.activated` / `mode.deactivated` with `{ modeId, modeName }`.
- `GET /annexes/:id/automations` answered the box's two instances on Atelier's mirrored zone, with
  their French names (« Lumière sur mouvement », « Programmation horaire ») and icons, and the
  modes Absent and Nuit.
- An instance created on the box: in Sowel's answer 2.56 s later; disabled on the box 2.55 s;
  enabled again 2.56 s; deleted 2.54 s. A box mode activated: 2.55 s; another turned off: 2.56 s.
  Sowel's own Modes page kept only Sowel's « Nuit ».
- In the browser (Playwright): the zone page showed the row « Disabled » 2.2 s after the box's
  disable; the Annexes page showed « Active on the box: Absent, Nuit » 2.4 s after the box's
  activation of Nuit.
- Screenshots EN and FR, desktop and 390 px, of the zone page and the Annexes page:
  `scratchpad/230-d/shots/` of the session; the zone page in
  `docs/screenshots/annex-runs-on-box-{en,fr}.png`.

### Slice C's two open criteria, closed with the `simulator` plugin

- The registry's `simulator` 0.4.1 installed on the test Sowel (`POST /plugins/install` with the
  registry's sha256), into the scratch working directory: 100 devices within seconds, offline.
- A light of Sowel (« Lampe allée », a simulated dimmer bound as `light_onoff`) and a motion
  sensor (« Détecteur allée ») created in « Dehors », the annex's parent zone.
- `allLightsOn` then `allLightsOff` on « Dehors »: the simulated light and the annex's lamp (on
  the box) switched together each time (`executed: 2`; the `errors: 1` is slice C's leftover
  light on a `zigbee2mqtt` device with no integration running).
- `motion-light` cannot take a light of the annex with a sensor of the main home: it takes only
  lights directly in its zone, and an annex's room takes no Sowel sensor (FR9). Done with
  `state-trigger-light` 0.2.3 (registry): zone « Dehors », trigger the simulated sensor (its
  occupancy bound a second time as `state`, which the recipe watches), the annex's lamp as light
  (it takes the zone's descendants). `sim.motion` on the sensor: the annex's lamp on, on the box,
  0.51 s later; the recipe's journal « State trigger fired — 1 light(s) on for 2min ».
- Both criteria ticked in `spec.md` with that note.

### Review (sowel-reviewer) and what was done

- Blocking: an error never cleared once the instance was disabled (decision 3 and 4): fixed and
  tested.
- `data-model.md` lacked the event: added. No resync on reconnect: added. A box without a route
  retried forever and re-read every part: fixed (decision 6). A late timer recreated a removed
  annex's state: fixed. Overlapping UI reads: latest wins. French plural: added. The link faded
  on a disabled row: no more. Inherited keys in the names lookup: `Object.hasOwn`. An error then
  `.stopped` in one batch: kept. `icon` added to the spec. The missing tests: added.

### Left for the session with a real box

- The look of the group and the card's line (no mockup).
- A recipe in error on a real box (only the fake box made one).
- An instance enabled on the box whose start fails shows « Enabled » (decision 4).

### For slice E

- The attach form is `AttachDialog` in `ui/src/pages/AnnexesPage.tsx` (opened by the `dialog`
  state `{ kind: "add" }`; also used for « Attach again » with `annex` set); its address field is free text checked by `normalizeAnnexAddress`
  (`src/annexes/annex-address.ts`), which accepts `solite-<6 hex>[.local|.lan|.home|.home.arpa]`.
- `AnnexManager` has no discovery: `getAll()` gives the attached annexes with `boxName`, to mark
  a discovered box `attached`. Routes are in `src/api/routes/annexes.ts`: Fastify gives the static
  `/api/v1/annexes/discovered` precedence over `/:id` in any order. It must be admin-only: the
  file's hook makes only non-GET requests admin-only, so this GET needs `requireAdmin` itself.
- `ANNEX_TOPICS` now lists `recipes` and `modes`; the reader is `AnnexAutomationsReader`
  (`src/annexes/annex-automations.ts`), wired in `src/index.ts` next to the mirror.

## Slice E: finding the boxes on the network (2026-12-03 night)

### Decisions taken without the maintainer

1. **Open point 4**: built, as the maintainer asked, before Solite's 110b (the box does not
   announce yet). Tested against fake announces made with macOS `dns-sd`.
2. **The library is `multicast-dns` 7.2.5** (`^7.2.5`, MIT, pure JS, three small dependencies,
   `@types/multicast-dns` in dev). `bonjour-service` was the alternative: maintained more
   recently, but it adds publishing and its own record cache for no gain. Review in
   `architecture.md`; `npm audit` finds nothing in the four new packages (the 6 findings it
   reports were there before, see the gaps). Checked to load under `node dist/index.js`, not only
   under vitest: the socket opened on UDP 5353 next to macOS's own responder and Chrome.
3. **Sowel asks only when it needs to**: one question at start, then at most every 10 s while the
   list is read (the form reads it every 3 s while open). No periodic traffic when nobody looks;
   the price is that the form opened after a quiet minute shows the boxes about 3 s later.
4. **Shadow mode does not listen** (`runUnlessShadow`): the list is empty. Seen live: a database
   copied from slice D started in takeover-pending shadow mode and logged `Skipping
annexDiscovery.start()`.
5. **`boxAttached` added** to the answer (the box's TXT `attached`), beside the spec's `attached`
   (an annex here has that name). In the form, a box attached here says « Already an annex » /
   « Déjà une annexe », one whose TXT says attached says « Attached to a Sowel » / « Rattaché à un
   Sowel »; neither can be picked (the pairing would fail with « already attached »). The wording
   does not say « another Sowel »: an annex removed here while its box was off leaves the box
   attached to this one.
6. **Not in « Attach again »**: that dialog keeps the annex's address; only « Add an annex » lists.
7. **Untrusted announces** (review): any LAN host can announce. Names lose control and format
   characters (bidi, zero-width); a name announced at two addresses is listed twice (the user
   doc says to check the address on the box); loopback addresses and port 0 are not listed; the
   host table is least-recently-heard with room always kept for the boxes' own hosts, so a busy
   LAN cannot push a box's address out.
8. **Consequence of 7 for testing on the Mac**: Solite's host program listens on `127.0.0.1` only
   and its `Host` rule takes only loopback there, so it can be discovered only through an announce
   at `127.0.0.1`, which Sowel now ignores. The UI attach from the list below was done before that
   change. To test with the host program again, comment out `!isLoopback(a)` in `toBox`.
9. **`boxName` is not required to match `solite-<6 hex>`**: the host program's name is `solite`,
   and the pairing takes the name as the box gives it.
10. **A crash path accepted** (review): `multicast-dns`'s own `listening` handler and 5 s
    interface timer call `setMulticastTTL` and `os.networkInterfaces()` outside any try Sowel can
    reach. Neither throws on Linux, macOS or in Docker; written in `architecture.md`.

### For the box's 110b

The announce Sowel reads (also in spec FR13):

- Service `_solite._tcp`, instance name free (the box's name is the natural one).
- SRV: the box's HTTP port (80) and its host name; A: its IPv4 address on the LAN. No IPv6
  needed; an IPv6-only, public or loopback address is not listed.
- TXT, all optional, keys case-insensitive: `name=solite-<6 hex>` (the same name the pairing
  answers as the box's name: Sowel matches on it to say « Already an annex »; missing, the
  instance name is used), `version=0.12.0`, `attached=1` or `attached=0`.
- Update the TXT when the box is attached or detached (Sowel shows it within 10 s while the form
  is open), and send a goodbye (TTL 0) when the announce stops; without one, the box leaves
  Sowel's list a minute after it was last heard.
- Answer a PTR question for `_solite._tcp.local` with the SRV, TXT and A in the same response
  (Sowel joins records across packets, but one response is quickest).

### For the box (review fixes, 2026-12-05)

- **`device.updated`** (fix 11): Sowel's mirror now takes it as a structure event and reads the
  box again (`/devices`, `/zones`, `/equipments`) 2 s after the last one, whatever the payload.
  Sowel has no such event of its own (`EngineEvent` has `device.discovered` `{ device }`,
  `device.removed` `{ deviceId, deviceName }`, `device.status_changed`, `device.data.updated`;
  a rename in Sowel emits nothing), so the shape is the box's choice. The one to prefer, for
  symmetry with the box's `device.discovered`, `zone.updated` `{ zone }` and `equipment.updated`
  `{ equipment }`: `{ "type": "device.updated", "device": <Device as GET /devices/:id gives it,
without data and orders> }`, on the `devices` topic. A `{ deviceId, name }` payload works too
  (Sowel reads the box again either way); to check against the box agent's choice.
- **Close 4003** (fix 2) is shown as « The box refuses this address: use its IP address » and
  tried again every 10 s; **1013** as « The box has no live connection free, or sent too many
  events; retrying »; the HTTP 503 before the upgrade keeps « The box has no live connection
  free ».
- **Orders** (fix 3): Sowel waits 15 s for the answer. If the firmware's script thread can hold
  an order longer than 12.5 s plus the queue's wait, say so: Sowel's wait follows.

### Tests

`src/annexes/annex-discovery.test.ts` (30 tests, a fake socket fed with decoded packets): TXT
variants (buffers, strings, case, a bare key, `=` inside a value, missing keys), port 80 and
8091, records in separate packets in any order, no TXT, TXT without `name`, IPv6 only, public
IPv4 only, public and private, loopback and port 0, two instances of one name, the one-minute
expiry (fake timers: 59 s listed, 61 s gone), a box heard again, a goodbye, an address goodbye, a
newer address, `attached` marking (case-insensitive), the question throttle and the A question,
the 64 bound, a flood of 500 other hosts, format characters, the socket failing to open or
erroring (one warn, `[]`, closed), warnings at debug, `stop()`, never started. Routes
(`annexes.test.ts`, 3 more): admin gets the list, standard gets 403 and the list is not read,
`[]` without discovery. UI (`DiscoveredBoxes.test.tsx`, 7): listed and a pick fills the address
(code and name still empty, Attach disabled), nothing shown when empty or when the read fails,
attached here or elsewhere not pickable, French, not in « Attach again », the 3 s polling stops
when the form closes. Broken on purpose: the expiry window multiplied by 10, the expiry test
failed; restored.

### What the Mac showed (Sowel from the worktree, `node dist/index.js`, port 3021)

- `dns-sd -R solite-abc123 _solite._tcp local 8091 name=solite-abc123 version=0.12.0 attached=0`:
  listed at once from its unsolicited announce, `http://192.168.0.123:8091` (the Mac's LAN
  address), version 0.12.0.
- Expiry: after 70 s with no read, the list was empty (and the read asked again); 1.5 s later
  the box was back. Three rounds of « quiet 65 s, then read every 3 s »: empty, then listed on the
  second read each time. `dns-sd` stopped: gone 1.5 s later (its goodbye).
- Solite's host program (0.12.0, `--serve 8091`, data copied from slice D) announced with
  `dns-sd -P solite-host _solite._tcp local 8091 solite-host.local 127.0.0.1 name=solite ...`:
  listed as `solite`, `http://127.0.0.1:8091`, « Already an annex » while slice D's annex existed;
  after removing that annex (the box detached), attached from the list in the browser
  (Playwright): the entry clicked, the address filled `http://127.0.0.1:8091` without typing, the
  code and « Garage » typed, Attach: the annex Connected, the box attached with Sowel's URL. Done
  before decision 7; a loopback announce is no longer listed (checked after the change).
- The LAN address a `dns-sd -R` announce gives (`http://192.168.0.123:8091`) does not reach the
  host program (it listens on loopback only; with that `Host` it answers 403). A real box listens
  on its LAN address and its `Host` rule takes it, so this is a host-program limit.
- Screenshots EN and FR, desktop and 390 px, of the form with two boxes (one « Already an annex »,
  one picked): `scratchpad/230-e/shots/attach-form-{en,fr}-{desktop,390}.png` of the session,
  and the attach in progress, `attach-e2e-en.png`.
- The local rate limit (300 requests a minute) cut some Playwright runs: the form's reads got
  429 while four pages loaded in a minute. Nothing to change for a real user.

### Review (sowel-reviewer) and what was done

- Should fix, done: the deployment advice (`network_mode: host` alone) broke InfluxDB (its name
  no longer resolves): the deployment guide now gives the three compose changes (host network,
  `INFLUX_URL=http://localhost:8086`, InfluxDB published on `127.0.0.1:8086`) and says Docker
  Desktop's host mode does not see the LAN's multicast; the user guide points there.
- Should fix, done: every A record of the LAN was kept and a full table refused new hosts, so a
  busy LAN could hide a box: least-recently-heard eviction, never a box's host.
- Suggestions, done: one name at two addresses listed twice; loopback and port 0 left out; bidi
  and zero-width characters stripped; the label unescape dropped (`dns-packet` does not escape);
  the crash path written as accepted; an A goodbye drops that address; tests for a newer address
  and for the polling stopping; « Attached to a Sowel » rather than « another Sowel »; a doubled
  word in the user guide.

### Left for the session with a real box

- A real box's announce (needs 110b), its TXT updated on attach and detach, its goodbye.
- Sowel in the shipped compose file: the form as before, no list, one log line at most.
- Sowel with host networking on Linux (the compose changes of the deployment guide).

## Review fixes (2026-12-05)

The maintainer asked for every finding of the reviews to be fixed, on both sides; this is the
Sowel side. Each item: what changed, and the test that covers it. Every test is in the files
named; the fake box gained what the real firmware does (item 13).

1. **Reads queued before a link loss ran after it, and dropped the new link.** `request()` now
   captures the link epoch at enqueue; at its turn, a request of a gone link fails
   `AnnexLinkChangedError` without a fetch and never touches the current link; the in-flight
   checks (`lost()`, `markRevoked()`) use the epoch too (`generation` stays for the
   confirmation). Tests (`annex-client.test.ts`): « the box hangs mid-reconcile with six reads
   queued, back later » (the box frozen as a `kill -STOP`, scaled: the first read times out, the
   five behind fail unsent at once, one loss, Connected right after the thaw, and no second loss)
   and « a read queued on a link that was lost fails unsent and leaves the next link alone ».
   Broken on purpose (the epoch check at the turn removed): the first failed; restored.
2. **The firmware's close codes after the 101.** 4003 (`Forbidden host`, `Origin not allowed`):
   `The box refuses this address: use its IP address`, tried again as a loss. 1013 (no seat, or
   the event queue overflowed): `The box has no live connection free, or sent too many events;
retrying`. The HTTP 503 before the upgrade (the host program) keeps `The box has no live
connection free`. UI: both details translated (EN, FR). Tests: « close 1013 (no seat, or too
   many events) and an HTTP 503 on the upgrade », « close 4003 after the 101 », « close 4001 after
   the 101 »; `annex-text.test.ts` for the UI.
3. **`ORDER_TIMEOUT_MS` 13 s → 15 s** (the firmware's one script thread for every non-GET, plus
   its 12.5 s worker wait). Spec FR11, decision C 3 above, architecture and API reference (EN, FR)
   say 15 s. Test: the timings pin in `annex-client.test.ts`.
4. **An order whose connection fails is `Annex unreachable`, not « no answer ».**
   `AnnexUnreachableError` carries `reached` (true: a timeout or a cut answer after the request
   left; false: `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `EHOSTDOWN`, `ENOTFOUND`,
   `EAI_AGAIN`, `UND_ERR_CONNECT_TIMEOUT` as the `cause.code` of Node's `fetch failed`; checked on Node 24: refused gives `ECONNREFUSED`, a socket cut before any byte `ECONNRESET`, cut after the headers `UND_ERR_SOCKET`, the `AbortSignal.timeout` a `TimeoutError` without a cause). A reset (`ECONNRESET`, `EPIPE`, `UND_ERR_SOCKET`) is not reached for a GET or a DELETE (sent once more, fix 6) but reached for an order: undici raises it once the request was written, so the box may have it (the reviewer's point; the finding's « socket hang up before any byte » is read that way). A not-reached order fails `AnnexUnreachableError` (the route's 503 `Annex unreachable`) and the link is lost; a reached one keeps `No answer from the annex: the order may still be carried out` and the link. Tests: « an order sent to a box that is off » and « an order whose connection the box cut after it was written » (`annex-client.test.ts`), « an order whose connection is refused is Annex unreachable » and « an order the box cut after it was written is 'no answer' » through the managers (`annex-orders.test.ts`).
5. **Health without `version` against a 4001 on its way.** The confirmation waits
   `CONFIRM_GRACE_MS` (2 s) for a close before it drops the socket; a 4001 meanwhile wins
   (detached). Tests: « a health without `version` is not a connection: unreachable once the grace
   passed », « followed by a 4001 within the grace: detached, never unreachable ».
6. **Keep-alive against the box's LRU socket purge.** A GET, HEAD or DELETE whose connection was
   cut before any byte (`ECONNRESET`, `EPIPE`, `UND_ERR_SOCKET`) is sent once more at once, on a
   fresh connection (`undici` drops the dead one); never a POST. `Connection: close` was
   considered: `fetch` drops that header (a forbidden header name of the Fetch standard) and
   `undici` is not a direct dependency of Sowel, so it would need one more package for a header.
   Written at the top of `annex-client.ts`. Test: « a GET on a kept-alive connection the box
   purged is sent once more, on a fresh one » (and twice in a row is a loss).
7. **The detach on removal waited behind the client's queue.** `giveBack` uses `annexFetch` directly with `DETACH_TIMEOUT_MS` (5 s) and `once` (no `Busy` retry, no retry of a cut connection, so 5 s is the bound; the reviewer's point), never a client; `AnnexClient.detach()` is gone.
   Test (`annex-manager.test.ts`): « removal with hanging reads queued: the detach goes out on
   its own » (three reads the box never answers, 2 s each; the removal returns under 1 s and the
   box got the DELETE). Broken on purpose (the detach sent through the stopped client's queue):
   « expected 2005 to be less than 1000 »; restored.
8. **Removing a detached annex called the box with a revoked token** (401 `Invalid or expired
token`, logged as « token given back »). Status `detached` at the removal: the box is not
   called, one debug line. A 401 on a detach that is sent is logged at debug too, a 2xx at info,
   anything else at warn. Tests: « removing a detached annex does not call the box », « a box in
   safe mode refuses the detach: removed all the same ».
9. **The pairing's other refusals, in words** (FR2's table updated, API reference and user guide
   EN and FR, UI EN and FR): 400 `Invalid name or url` → 502 `The box refused Sowel's name or
address` (the UI adds « shorten the home's name »); 411, 413, 415 → 502 `The box refused the
pairing request (HTTP <n>)`; 503 `Safe mode: the engine is stopped` → 503 `The box is in safe
mode: restart it, then attach it`. Tests (`annexes.test.ts`, routes): the refusals table gains
   three rows, « the box in safe mode: 503 », « ten wrong codes, then the box's 429 »;
   `annex-text.test.ts` for the UI.
10. **`applyValues` compared the box's raw value with Sowel's normalized one**, so a number sent
    as a string (or an enum word) was pushed again at every reconcile. It now normalizes the
    box's value as `updateDeviceData` does (spec 150: the row's type, enum values, on and off
    values) before the comparison. Test (`annex-mirror.test.ts`): « does not push a value again
    when the box words it otherwise than Sowel stores it » (power `"1257"` as a string: no event
    over two reconciles, stored 1257; `"1300"`: one event, stored 1300).
11. **`device.updated` in `STRUCTURE_EVENTS`.** Sowel has no `device.updated` event (its
    `EngineEvent` has `device.discovered`, `device.removed`, `device.status_changed`,
    `device.data.updated`, `device.heartbeat`; a rename emits nothing), so the name is the box's,
    taken as it is; the shape to prefer is written above under « For the box (review fixes) ».
    Test: « follows a device renamed on the box within the debounce, on its `device.updated`
    event » (one read of `/devices`, no reconnection).
12. **The shutdown-completeness test missed `let annexManager`.** Its regex takes `const`, `let`
    and a bare assignment (`^\s*(?:const |let )?(\w+) = new (\w+)\(`). Checked: the test passes,
    and fails « not torn down in shutdown(): annexManager » when the `annexManager.stop()` line is
    deleted from `index.ts` (a commented line would still match the body's regex, so the check was
    made by deletion); restored.
13. **The fake box** (`test/fake-box.ts`): `closeAfterUpgrade` (a close code right after the 101,
    with an optional delay), `pingIntervalMs`, `fragmentFrames` (three fragmented text frames),
    `chunkedLists` (the list routes in three chunks, no content-length), `BOX_ORDER_ANSWERS` with
    Solite's texts (`Invalid value for <alias>`, `Equipment is disabled`, `Order alias not found:
<alias>`, 502 `device did not answer`, `Busy`, the safe mode), `safeMode` (503 on the pairing,
    the detach and every non-GET), the pairing's `invalid-name-or-url`, `unsupported-media`,
    `too-large`, 429 after `MAX_WRONG_CODES` (10) wrong codes, `freeze()` / `thaw()`, `holdPaths`,
    `resetNext`. Tests: « takes the box's pings as signs of life, a fragmented batch as one
    message, a chunked list as one answer » (`annex-client.test.ts`), the order refusals table
    with the real texts and « a box in safe mode refuses every order » (`annex-orders.test.ts`),
    and the ones of items 1 to 9.

### Not changed

- Nothing of the findings turned out wrong. Item 4's « socket hang up before any byte » is read
  as the reviewer did: for an order, a reset counts as reached (item 4 above).
- Item 6's `Connection: close` was not done, for the reason in 6.

### Review (sowel-reviewer) and what was done

No blocking finding. Should fix, done: a reset classified « nothing left Sowel » for an order
(item 4, split as above); the detach's 5 s was per send, up to 11 s with the retries (`once`,
item 7). Suggestions, done: the user guide no longer pins a Solite version for `device.updated`;
a read's retry is not sent when its link ended meanwhile (`beforeSend` on every request, as the
order's). Checked by the reviewer: the mirror's normalization takes the same arguments as
`updateDeviceData`, every item has its test, imports, logging and UI texts follow CLAUDE.md.

### Checks

`npm run validate`, `check-specs-complete.sh`, `check-specs-index.sh folders`,
`check-docs-parity.sh`, `check-docs-impact.sh`: green before the commit.

## End-to-end pass, Sowel d5048d59 with Solite fix/sowel-link-review (2026-12-05)

Sowel from the worktree (`node dist/index.js`, port 3021, scratch data and working directory)
against Solite's host program built from `fix/sowel-link-review` at 43d930a (PR #183 of the solite
repo), `--sim scenarios/garage.json --serve 8091 --speed 10` with the two script recipes, a fresh
`--data` folder. Three devices paired on the box (permit-join), two rooms (Atelier, Cave) and three
equipments (a lamp, a climate sensor, a motion sensor) made through its API. The checks were
scripted (Python and `ws`); times are measured by polling every 0.05 to 0.5 s.

| #   | Scenario                                                                    | Result                                                                                                                                                                               | Time                           |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| 1   | Wrong code on a detached box                                                | 400 `Invalid pairing code`; the right code still attaches (201)                                                                                                                      | 0.0 s                          |
| 1   | Attach with a fresh code                                                    | Connected                                                                                                                                                                            | 0.2 s                          |
| 1   | Host killed / restarted                                                     | Unreachable (`Connection lost (code 1006)`) / Connected with no action                                                                                                               | 0.0 s / 9.9 s                  |
| 1   | Detach from the box (`DELETE /system/sowel`)                                | Detached, still Detached 15 s later, no attempt in the log                                                                                                                           | 0.1 s                          |
| 1   | Attach again with a new code                                                | 200, the same annex id, Connected                                                                                                                                                    | 0.2 s                          |
| 1   | Removed from Sowel                                                          | 204; the box says `attached: false`                                                                                                                                                  | 0.01 s                         |
| 2   | Attach under « Dehors »                                                     | Garage > Atelier, Cave; 3 equipments, 3 devices                                                                                                                                      | 0.1 s                          |
| 2   | Lamp switched on the box                                                    | Sowel's state follows                                                                                                                                                                | 0.12 s                         |
| 2   | Room renamed / equipment created / equipment deleted on the box             | followed                                                                                                                                                                             | 2.2 s each                     |
| 2   | FR9: equipment rename, zone delete in Sowel                                 | 409 `Managed by the annex "Garage": change it on the box`                                                                                                                            |                                |
| 2   | Host killed                                                                 | devices offline                                                                                                                                                                      | 60.1 s                         |
| 2   | Host restarted                                                              | Connected, devices online, climate and motion values equal to the box's (lamp: see below)                                                                                            | 9.7 s                          |
| 3   | Order OFF, ON, OFF on the annex's lamp                                      | 200; the box's lamp changed; Sowel's state followed                                                                                                                                  | 0.14 to 0.17 s; 0.03 to 0.19 s |
| 3   | Order with the host killed                                                  | 503 `Annex unreachable`; 5 s after the return the box's lamp untouched                                                                                                               | 0.003 s                        |
| 4   | Recipe instance created on the box                                          | in `GET /annexes/:id/automations`                                                                                                                                                    | 2.1 s                          |
| 4   | Instance disabled / box mode « Nuit » activated                             | disabled / active                                                                                                                                                                    | 2.2 s / 2.2 s                  |
| 5   | Device renamed on the box (`PUT /devices/:id`)                              | Sowel's device renamed, no status change (no reconnection)                                                                                                                           | 2.2 s                          |
| 6   | Four page clients on the box, Sowel connected                               | all four seated; a fifth: HTTP 503 `Busy`                                                                                                                                            |                                |
| 6   | Host restarted, four page clients seated before Sowel's retry               | Sowel Connected on its own seat; a fifth page: 503 `Busy`; Sowel still Connected                                                                                                     | 8.4 s after the pages          |
| 7   | Forced safe mode (`--force-safe-mode safe`), link in place                  | Connected                                                                                                                                                                            | 9.9 s                          |
| 7a  | Annex removed in safe mode                                                  | 204; the box answered the detach (« Annex token given back to the box »), `attached: false`, still after a restart in safe mode                                                      | 0.01 s                         |
| 7b  | Attach again in safe mode with a new code                                   | 201, Connected, mirrored                                                                                                                                                             | 0.1 s                          |
| 7d  | Order in safe mode                                                          | 502 `Safe mode: the engine is stopped` (the box's text, as `annex-orders.test.ts` pins it); the link stays Connected                                                                 | 0.004 s                        |
| 7c  | Detach from the box in safe mode                                            | Sowel Detached                                                                                                                                                                       | 0.1 s                          |
| 8   | Rooms renamed, `kill -STOP` 2.05 s later (reconcile in flight), 25 s frozen | Unreachable at 10.1 s (`No answer`, « Annex not read: nothing changed, tried again later »); after `kill -CONT` Connected, reconciled (the renames in), and no second loss over 45 s | 0.1 s after the thaw           |
| 9   | Remove while frozen with reads pending                                      | 204; the annex and its mirror gone; after the thaw the box says `attached: false` (it took the queued DELETE)                                                                        | 5.01 s                         |
| 10  | Welcome to a client with Sowel's token                                      | `"version":"0.12.0"`, the host program's version (was `0.1.0`); the annex's `version` 0.12.0                                                                                         |                                |
| 10  | That second Sowel socket                                                    | replaced Sowel's own: Sowel Unreachable (`code 1001`), then Connected on its retry                                                                                                   | 7.4 s                          |

### What failed

Nothing on either side's code. Two first runs failed because of the test itself, and four points
are worth a look:

- **The attach is in the box's RAM for 2 s.** The first run of scenario 1 killed the host 0.2 s
  after the attach: the box restarted without `sowel.json`, refused Sowel's token (401) and Sowel
  showed Detached. That is the box's definition delay (D40, 2 s, « a stop writes at once »); the
  host program's SIGTERM does not flush. A real box switched off within 2 s of an attach would do
  the same. The scripts wait 3 s after an attach or a detach before a kill.
- **The relay's state is not kept across a kill.** After each host restart the box's lamp reads
  `null` (no `device-values.json` was written in the run), while Sowel keeps the last value it had
  (ON): the mirror skips a `null` value on purpose (`applyValues`). Sowel and the box disagree
  until the relay reports. For the real box: does the relay report its state on boot, and should
  Sowel take the box's `null` as « unknown »?
- **Safe mode is invisible from Sowel.** The box's health answers `{"status":"ok"}` in safe mode,
  and Sowel stays Connected; only an order says it (502 with the box's text). Sowel's pairing text
  for the box's 503 in safe mode (« restart it, then attach it ») no longer applies to this firmware,
  which pairs in safe mode; it stays for older ones.
- **Scenario 6 needs a fresh box session after each host restart** (the box's sessions are in RAM):
  pages with the old token took their seat, then closed 4001.

### Left for the session with a real box

- The 2 s attach window and the relay state on boot (the two points above), on the real flash.
- The four page clients with the box's own pages in a browser, not `ws` clients.
- Safe mode entered by the box itself (a crash loop), not forced, with the link in place.
- A freeze the real way (Wi-Fi cut, not `kill -STOP`): the 43 s ping silence of slice A against
  the 10 s read timeout seen here.

## Fixes after the end-to-end pass (2026-12-05)

Two points of the pass above, fixed on the Sowel side; the box side (`mode` in the health) is
Solite's PR #183.

### 1. A `null` value from the box reads unknown

After a restart the box has lost a relay's state and sends its value as `null`. The reconcile
skipped a `null` on purpose (`applyValues`), so Sowel kept the lamp on while the box did not know.

- **How Sowel stores and shows « no value ».** A key never reported is a `device_data` row whose
  `value` is SQL `NULL`. A `null` sent through `DeviceManager.updateDeviceData` (any integration,
  unchanged) is stored as the JSON text `null`, with one `device.data.updated` and one
  `equipment.data.changed` carrying `value: null`. Both read back as `null` everywhere
  (`getDeviceDataValue`, the equipment's bindings, the API). The history writer skips a `null`
  (`handleEquipmentDataChanged`), so no point is written. The interface shows no value: a sensor
  shows nothing, a light shows off (`relayStateOn` is true only for `true` or `ON`).
- **The change**, in `annex-mirror.ts` only, so other integrations are untouched: the reconcile
  sends a `null` for a key whose stored value is not already `null` (SQL or JSON), once; a value
  absent from the box's data (`undefined`) is still skipped. The live path already passed a
  `null` through; it now drops a data event with no `value` at all instead of handing
  `undefined` to the device manager.
- Test (`annex-mirror.test.ts`, « link loss »): the lamp on and a temperature read, the box
  restarted with both `null` → both unknown in Sowel, the lamp's equipment state `null`, exactly
  one `device.data.updated` with `null` for the lamp, no new history point (a real
  `HistoryWriter` over a stub Influx); a second reconcile changes nothing; the values back → normal;
  a live `null` clears the lamp too.

### 2. The box's safe mode on its card

- `GET /api/v1/health` with the token now carries `mode` (`normal` or `safe`; none from an older
  box, read as `normal`). The client reads it with the version at each connection
  (`AnnexClient.health()` returns `{ version, mode }`; `onStatus` gets the mode). No polling: a
  box enters and leaves safe mode only through a reboot.
- `Annex.boxMode: "normal" | "safe"`, in memory in the manager (not in the table), in
  `GET /annexes` and in `annex.updated`, emitted when a connection reads a different mode. Not in
  `annex.status.changed`, which keeps its shape. The last read stands while the link is down.
- The card: « Connected, the box is in safe mode » (FR « Connectée, le boîtier est en mode sans
  échec »), in the attention colour, with « Its automations are stopped. Open the box to see why. »
  An order refused in safe mode keeps the box's text, as before.
- The pairing's 503 safe-mode text is now « The box is in safe mode and refuses the pairing:
  update it, or restart it, then attach it » (EN and FR, the interface, FR2's table, the user
  page, the API reference): only an older box refuses the pairing in safe mode.
- Fake box: `healthMode` (`"normal"`, `"safe"`, or `null` for none). Tests: safe → the annex says
  it and `annex.updated` carries it; back to normal after a reconnection; `mode` absent → normal,
  one event for the change and none for a connection with the same mode. UI tests: the two lines
  while connected in safe mode, nothing for a normal box or one not connected.

## End-to-end check of the fixes (2026-12-05)

Sowel from the worktree at 50add4fa (`node dist/index.js`, port 3021, the scratch data of the
pass above) against Solite's host program built from `fix/sowel-link-review` at 5b075af, same
scenario and scripts. No InfluxDB ran on the Mac.

| #   | Check                                                            | Result                                                                                                  | Time         |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------ |
| 0   | Health with Sowel's token                                        | `{"status":"ok","version":"0.12.0","mode":"normal"}`                                                    |              |
| 1a  | Attach (fresh code), host killed 0.2 s after the answer, restart | the box still `attached: true`; Sowel Connected, no detail (was Detached before 5b075af)                | 9.9 s        |
| 1b  | Detach on the box (204), host killed 0.2 s after, restart        | the box `attached: false`; Sowel still Detached 15 s after the restart                                  |              |
| 2   | Host restarted with `--force-safe-mode safe`, link in place      | health `mode: "safe"`; Sowel Connected; `GET /annexes` and `/annexes/:id` say `boxMode: "safe"`         | 9.9 s        |
| 2   | Host restarted normally                                          | health `mode: "normal"`; Sowel Connected, `boxMode: "normal"`; two « Annex box mode changed » log lines | 9.9 s        |
| 3   | Lamp ON from Sowel                                               | 200; Sowel and the box `true`                                                                           | 0.11 s       |
| 3   | Host killed and restarted (the box has lost the relay's state)   | the box's lamp `null`; Sowel's lamp `null` at the reconnection, its device data `state: null`           | at reconnect |
| 3   | Lamp ON from Sowel after the restart                             | 200; Sowel and the box `true` again                                                                     | 0.11 s       |

Nothing failed. Not checked here: the history point. The lamp's `state` is not historized
(`light_state` is off by default and an annex's equipment keeps the defaults), and no InfluxDB
ran; the history writer's skip of a `null` is covered by `annex-mirror.test.ts`. The attach in
safe mode was not checked again (it worked in the pass above, scenario 7b).
