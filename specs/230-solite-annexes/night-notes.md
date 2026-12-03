# Spec 230: night notes

Spec 230 is built slice after slice on the branch `feat/230-solite-annexes`, during the nights
the maintainer authorised autonomous work, with a joint test the next day. Each slice appends its
section here: what was decided without the maintainer, what differs from the spec, and what is
left for the session with a real box. Nothing here is merged until the maintainer reads it.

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
