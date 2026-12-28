# Spec 230 — Solite annexes: a Solite box shown and operated from Sowel

**Status**: Draft 2026-12-01. All five slices (A to E) built 2026-12-03 on
`feat/230-solite-annexes` (see `night-notes.md`), not released, no pull request: awaiting the
maintainer's test with a real box.

## Context

Solite is a separate project: a small box (a Sonoff Dongle Max, an ESP32 with a Zigbee radio) that
automates an annex or a small home on its own. It serves a subset of Sowel's REST API and
WebSocket stream, with Sowel's names and JSON (`Device`, `Equipment`, `Zone`, `RecipeInstance`,
`EngineEvent`). Its true north says it "becomes an extension of the full Sowel when there is one".
This spec is Sowel's side of that link. The box's side is Solite's spec 110
(`specs/110-sowel-link/` in the Solite repository), which gathers the whole design.

The box's half of the pairing exists (Solite's spec 064): an administrator of the box asks it for
a 6-digit code valid 5 minutes; whoever posts that code to the box once gets a token (`swl_` and
64 hexadecimal characters, the shape of Sowel's own API tokens) that the box can revoke.

Sowel has nothing of it today: no client of another server's API, no notion of who owns a zone or
an equipment (`src/shared/types.ts`), no mention of Solite.

**The decisions (the user, 2026-12-01), taken to keep the link as simple as possible:**

1. **The box owns its annex.** Devices, equipments, rooms and recipes are made and changed on the
   box. Sowel shows them, orders them and uses them; it changes nothing on the box.
2. **Each side runs its own recipes.** The box's recipes run on the box and keep running when the
   link drops. Sowel's recipes may use the annex's equipments and run on Sowel. Sowel places
   nothing on the box.
3. **One grafted zone per box.** At the attach the user picks a parent zone; the box becomes a
   zone under it and its rooms sub-zones.
4. **Modes are not linked.** The box's modes are its own.
5. **Sowel shows what runs on the annex, read-only**: the box's recipes on the grafted zones'
   pages, its active modes on the annex's card.

One Sowel holds one or several boxes. A box is attached to one Sowel at most.

**Why a core feature and not a plugin.** A plugin's `PluginDeps` hold a `DeviceManager` and no
zone, equipment or recipe manager (`src/shared/plugin-api.ts`, `src/plugins/scoped-deps.ts`): a
plugin can bring the box's devices but not its rooms and equipments, and decision 1 needs those.

## Goals

1. An administrator attaches a box with its address and a code, and sees whether the link is up.
2. The box's rooms and equipments appear in Sowel's zone tree, with live values, and cannot be
   changed there.
3. Sowel orders the annex's equipments: by hand, by a zone order, by a recipe or a mode of Sowel.
4. Sowel shows which recipes run on the box and which of its modes are active.
5. The engine above the devices (bindings, zone aggregation, history, dashboards, recipes) is not
   changed: for it, an annex's devices are devices like the others.

## Non-Goals

- Changing anything on the box from Sowel: its zones, equipments, bindings, recipes, settings, the
  Zigbee pairing (decision 1).
- Placing or installing recipes on the box (decision 2).
- Sowel's modes switching the box's modes (decision 4).
- Energy for annex meters beyond what the mirror gives for free: the counter as the cursor, the
  gap filled from the box's half hours and the tariff pushed to the box are the Sowel issues
  listed by Solite's spec 086 (its "Sowel issues to open"), each its own work.
- TLS between Sowel and the box (the box serves plain HTTP on the local network), and an annex on
  another site.
- Editing, in Sowel, the Sowel-only settings of a mirrored equipment (see "Open points").

## Functional Requirements

Each requirement names its slice.

### FR1 — An annex (slice A)

An annex is one attached box.

```ts
type AnnexStatus = "connecting" | "connected" | "unreachable" | "detached";

interface Annex {
  id: string; // UUID v4, Sowel's
  name: string; // chosen in Sowel at the attach ("Garage"); the grafted zone's name
  boxName: string; // the box's own name on the network, "solite-<6 hex>": its identity
  address: string; // "http://192.168.1.42"
  version: string | null; // the box's version, from the pairing then from its health route
  parentZoneId: string; // the zone the user picked
  zoneId: string | null; // the grafted zone; null until the first mirror (slice B)
  status: AnnexStatus;
  statusDetail: string | null; // why it is not connected, in plain words
  boxMode: "normal" | "safe"; // from the box's health at the last connection; in memory (end-to-end fixes)
  attachedAt: string; // ISO 8601
}
```

- Kept in a table `annexes`, with the box's token. The token is never in an API answer, an event
  or a log line. It is in Sowel's backup with the rest of the database, as an integration's
  credentials are.
- At most 8 annexes (`MAX_ANNEXES`; each holds a socket and a mirror; the bound is written beside
  the code). A 9th is refused: 409 `Annex limit reached (8)`.
- Events, on the `system` topic: `annex.created`, `annex.updated`, `annex.removed` (`{ annex }` or
  `{ annexId }`), `annex.status.changed` (`{ annexId, status, statusDetail }`).

### FR2 — Attaching a box (slice A)

`POST /api/v1/annexes` (admin) `{ address, code, name, parentZoneId }`.

- `address`: what the box accepts. Its `Host` rule takes a private IPv4 address or its own name
  (`solite-<6 hex>`, with or without a suffix), so: `http://`, then one of those, then an optional
  port (the box listens on 80; Solite's host program on a development machine listens on a
  loopback address and a port of its own, also accepted). A bare `192.168.1.42` is taken as
  `http://192.168.1.42`. No `https`, no path, no credentials, no query. Anything else: 400
  `Invalid address`.
- `code`: 6 digits. `name`: 1 to 64 characters. `parentZoneId`: an existing zone that is not
  itself an annex's.
- Sowel posts to the box `POST /api/v1/system/sowel/pair` `{ code, name, url? }` and receives
  `{ token, name, version }`. The `name` sent is the home's name in Sowel, or `Sowel`, cut to the
  box's 64 characters; `url` is Sowel's own address when it knows one of 128 characters or fewer.
- 201 with the `Annex`, status `connecting`. The connection (FR3) starts at once.
- **The same box attached again**: when the box's `name` is an existing annex's `boxName`, that
  annex takes the new token and address and its mirror is kept (200, not a second annex). The
  `name` and `parentZoneId` of the request are ignored then.
- The box's refusals, translated so that Sowel's interface never mistakes them for its own session
  ending (a 401 from Sowel's API logs the user out):

| The box answers                                                                                                      | Sowel answers                                                                                   |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 401 `Invalid pairing code`                                                                                           | 400 `Invalid pairing code`                                                                      |
| 403 `Setup required`                                                                                                 | 409 `The box has no account yet`                                                                |
| 409 `Already attached to Sowel`                                                                                      | 409 `The box is already attached to a Sowel`                                                    |
| 429                                                                                                                  | 429 `Too many attempts, retry in 1 minute`                                                      |
| 403 for the `Host` it was called with                                                                                | 502 `The box refuses this address: use its IP address`                                          |
| 400 `Invalid name or url` (review fix 9)                                                                             | 502 `The box refused Sowel's name or address`                                                   |
| 411, 413, 415 (review fix 9)                                                                                         | 502 `The box refused the pairing request (HTTP <n>)`                                            |
| 503 `Safe mode: the engine is stopped` (review fix 9; an older box only, one with Solite PR #183 pairs in safe mode) | 503 `The box is in safe mode and refuses the pairing: update it, or restart it, then attach it` |
| No answer in 5 s, connection refused                                                                                 | 502 `No answer from <address>`                                                                  |
| The box's name gives no IPv4 address in 5 s (#1374; this time is apart from the 5 s above)                           | 502 `The name <host> was not found: try the box's IP address`                                   |
| Anything else (not JSON, 404, another 400)                                                                           | 502 `No Solite box answers at <address>`                                                        |

`PUT /api/v1/annexes/:id` (admin) `{ address?, name?, parentZoneId? }`: a new address is tried at
once; a new name renames the grafted zone and a new parent moves it, once it exists (slice B).
`GET /api/v1/annexes` and `GET /api/v1/annexes/:id` (any session): the annexes.

### FR3 — The connection (slice A)

One client per annex, Sowel to the box. A box is IPv4 only and does not answer an IPv6 question:
its name is resolved in IPv4 only, before each request and each connection, and Sowel calls the IP
address found (#1374). A name not found leaves the annex `unreachable`, with the text of FR2.

- **Live**: `GET <address>/ws`, the token in the `Authorization: Bearer` header. After the box's
  `connected` message, Sowel subscribes to the topics it needs (`system` in slice A; `devices`,
  `zones`, `equipments` in B; `recipes`, `modes` in D). The box sends arrays of `EngineEvent`, as
  Sowel's own stream does.
- **Requests**: one at a time per annex, each with a 10 s timeout. The box takes 4 requests and 2
  orders at once, shared with its own pages, and answers 503 `Busy` beyond: a request answered
  `Busy` is sent again once, after 1 s.
- **Connected** means: the socket is open (the box closes it with 4001 for a token it does not
  know, so an open socket proves the token) and `GET /api/v1/health` with the token answered with
  a `version`. That route never answers 401: for a token the box does not know it answers 200
  without `version`. With the token it also says the box's `mode`, `normal` or `safe` (Solite PR
  #183; an older box sends none, read as `normal`): the annex's `boxMode`, shown on its card.
  The box enters safe mode only through a reboot, so the health of each connection is enough.
- **Alive**: the box sends a WebSocket ping every 30 s and drops a client silent for 60 s; the
  `ws` client answers the pings by itself. Sowel takes 45 s without any frame from the box (a
  ping or a message) as a lost link and closes the socket.
- **Lost** (the socket closes, a request times out or its connection fails): status
  `unreachable`, `statusDetail` says why, and Sowel tries again every 10 s, without end. Amended
  at the review (fix 1): a request queued before a loss fails unsent at its turn and never
  touches the next link. Close 4003 after the upgrade (the box's `Host` or `Origin` rule, review
  fix 2): `unreachable`, `The box refuses this address: use its IP address`, tried again as a
  loss (the admin will give the box's IP address).
- **Refused** (the socket closed with 4001, or a 401 on any route but the health): the box
  revoked the token (a detach or a factory reset on its side). Status `detached`, `No longer
attached: attach it again from the box, or remove it`. Sowel stops trying until the box is
  attached again (FR2).
- **No seat**: the box has 4 live seats, for its own pages and for Sowel. A 5th client is refused
  (the socket closed with 1013 by the box, an HTTP 503 before the upgrade by Solite's host
  program): `unreachable`, tried again as a loss. The firmware sends 1013 also to a client that
  read its events too slowly (its queue overflowed), so the close's detail is `The box has no
live connection free, or sent too many events; retrying` (review fix 2); the HTTP 503 keeps
  `The box has no live connection free`.
- Every handler of the client catches its errors: a box that sends anything at all never brings
  Sowel down.

### FR4 — Removing an annex (slice A)

`DELETE /api/v1/annexes/:id` (admin), 204.

- Sowel asks the box to revoke its token (`DELETE /api/v1/system/sowel`), best effort: a box that
  does not answer is removed all the same.
- The annex's mirror is deleted: its equipments, its zones (the grafted zone included), its
  devices. What in Sowel pointed at them (a dashboard tile, a recipe instance's parameter, a mode's
  impact) behaves as it does today when an equipment is deleted. The history already written
  stays in InfluxDB.
- The interface asks for a confirmation: "Its rooms, equipments and devices leave Sowel. Recipes
  and dashboard tiles that use them stop working. Nothing changes on the box."

### FR5 — The mirror: devices (slice B)

Each device of the box is a Sowel device, through the `DeviceManager` as an integration's is.

- `integrationId` `solite`, `source` `solite`, `sourceDeviceId` `<annexId>/<the box's device id>`
  (the `friendlyName` of the `DiscoveredDevice` given to `upsertFromDiscovery`, which is what that
  method keys on). Its data and orders are the box's (`key`, `type`, `category`, `unit`, enum
  values, on and off values), its manufacturer, model and power source too.
- **Its name is the box's**, set by the mirror at each reconcile (FR8) through a mirror-only
  entry point: `upsertFromDiscovery` alone would name it by its source id and keep that name. The
  box sends `device.updated` when a device is renamed (Sowel's own API emits nothing; added at
  the review, fix 11), which reads the box again as any structure event does; a box without that
  event reaches Sowel at the next reconcile.
- A data event of the box (`device.data.updated`: `deviceId`, `key`, `value`, `timestamp`) becomes
  `updateDeviceData("solite", sourceDeviceId, { [key]: value })`. Amended at slice B: no
  `sourceTimestamp`, which Sowel's history and energy writers read as an aligned historical window
  (a Netatmo half hour), not as a live value's time; the box's batch is 200 ms. A status event becomes
  `updateDeviceStatus`. From there Sowel's pipeline runs unchanged: bindings, equipment data, zone
  aggregation, history, battery alerts.
- A device the box no longer has is removed as an integration removes one (through the mirror's
  writer, which returns the `device.removed` event instead of emitting it).
- A core integration `solite` is registered in the `IntegrationRegistry` (name `Solite`, no
  settings; connected when at least one annex is) so that these devices belong to a known
  integration. Its `executeOrder` refuses: orders go to the box's equipments (FR11). See open
  point 3.

### FR6 — The mirror: zones (slice B)

- The box's root zone becomes the **grafted zone**: a Sowel zone under `parentZoneId`, named by
  the annex's `name`. The box's root zone is always called `Maison`, so its own name is not used.
  The box's other zones become the grafted zone's descendants, with their name, icon, description
  and order.
- Sowel gives each its own id and keeps the box's: two new columns on `zones`, `annex_id` and
  `annex_remote_id`, and `Zone.annexId?: string` in the API so that the interface knows whose a
  zone is.
- Sowel's zone aggregation covers them as any zone: the parent zone picked by the user counts the
  annex's motion, lights and temperatures with its own.

### FR7 — The mirror: equipments (slice B)

- Each equipment of the box becomes a Sowel equipment in the mirrored zone: its `name`, `type`,
  `icon`, `description`, `enabled`, and the type's optional fields the box sends and Sowel's
  `Equipment` has. Same two columns on `equipments`, and `Equipment.annexId?: string`.
- Its bindings are rebuilt on the mirrored devices: for each data binding of the box
  (`deviceId`, `key`, `alias`), the Sowel binding of the same alias on the mirrored device's data
  of the same key; the same for order bindings. A binding of the box that names no device (a
  gate's or a pool cover's derived state) is skipped: Sowel derives its own. `historize` is left
  to the category's default.
- The equipment's data, status and staleness are then Sowel's own computation from the mirrored
  device data, as for a local equipment.

### FR8 — Reading the box again (slice B)

One procedure, the **reconcile**, for the attach, every reconnection and every change.

1. Read `GET /api/v1/devices`, `/zones`, `/equipments`, in that order. If one fails, or the zones
   have no root, stop: nothing is changed, and the reconcile is tried again after 30 s while the
   socket stays open.
2. In one database transaction: devices added, changed, removed; zones (parents first) added,
   changed, removed; equipments and their bindings added, changed, removed. What the box no longer
   has is deleted from Sowel.
3. After the commit, Sowel's usual events are emitted for what changed, so the engine and the
   interface follow. Nothing is emitted for a transaction that failed.

- **When**: after the socket opens (the events that arrive during the reads are held, then
  applied); when the box sends an event that says its structure changed (`device.discovered`,
  `device.removed`, `zone.created`, `zone.updated`, `zone.removed`, `equipment.created`,
  `equipment.updated`, `equipment.removed`), after 2 s without another; when a data event names a
  device or a key Sowel does not know.
- One reconcile at a time per annex; a trigger during one schedules exactly one more.
- A reconcile that changes nothing writes nothing and emits nothing.

### FR9 — Read-only in Sowel (slice B)

What an annex brings cannot be changed in Sowel.

- Refused with 409 `Managed by the annex "<name>": change it on the box`: renaming, moving,
  editing or deleting a mirrored zone, equipment or device; adding or removing a binding on a
  mirrored equipment; binding a mirrored device into another equipment; creating a zone or an
  equipment inside a mirrored zone, or moving one into it; deleting the parent zone while an annex
  is grafted under it (the annex is moved first, FR2).
- The one exception is the annex itself: its `name` and its parent zone, through `PUT
/api/v1/annexes/:id`.
- The rule holds for every caller but the mirror itself, not only for the HTTP routes.
- Allowed, because they change nothing of the annex: putting a mirrored equipment on the
  dashboard, choosing it in a Sowel recipe's parameters or a mode's impact, reading its history.
- The interface shows whose it is ("Annex: Garage"), hides the edit controls, and offers "Open
  the box" (the box's own interface at `address`).

### FR10 — Live data and link loss (slice B)

- While connected, a value changed on the box is in Sowel within the box's batch (200 ms) plus
  Sowel's own.
- When an annex has been `unreachable` for 60 s, its devices are marked `offline`, so its
  equipments are, by Sowel's own derivation. When it turns `detached`, they are marked `offline`
  at once. Nothing is deleted.
- On return, the reconcile brings the current values and statuses, then the stream goes on. The
  events of the gap are missing from Sowel's history; the current state is right.
- A `null` value from the box (a relay's state it lost in a restart), in `/devices` or in a data
  event, clears Sowel's value: it reads unknown, as a key never reported, with one event and no
  history point (added after the end-to-end pass of 2026-12-05).
- A `detached` annex keeps its mirror, offline, until it is attached again or removed.

### FR11 — Orders (slice C)

An order on a mirrored equipment goes to the box's equipment, not to its devices.

- In `EquipmentManager.runOrder`, right after the "not found" and "disabled" checks and before
  everything else (the ventilation's decomposition, the lookup of order bindings, the check of the
  value's shape, `invertDirection`, the resolution of the value), an equipment that has an
  `annexId` is forwarded: `POST <address>/api/v1/equipments/<the box's equipment id>/orders/<alias>`
  `{ value }`, the alias and the value as Sowel received them. The box validates and applies its
  own rules; Sowel applies none.
- `validateOrderValue` (the check a timed action makes before it stores a value) accepts any value
  for a mirrored equipment, for the same reason.
- Every caller comes through `runOrder`: the equipment route, zone orders, recipes, modes, timed
  actions.
- The box's answer becomes Sowel's outcome: accepted → `equipment.order.executed`; refused (400
  for a bad value, 404 for an alias, 502 when no device took it, 503 `Safe mode: the engine is
stopped`) → `equipment.order.failed` with the box's text, and the route answers as it does for a
  local failure.
- One order at a time per annex, in the order they came. Amended at slice C: an order whose turn
  has not come within 10 s fails unsent (`Annex busy: the order was not sent`); once sent it
  waits 15 s for the box's answer (the box answers an order within its own deadline of 12 s plus
  0.5 s, Solite `orders/queue.rs` and `api/orders.rs`, and the firmware runs every request that
  is not a GET on one script thread, one at a time, `http_server.rs`; 13 s until the review fix
  3), and no answer by then fails it with its fate unknown (`No answer from the annex: the order
may still be carried out`) without dropping the link. A connection that could not be made (refused, no route, no name, the connect timed out) is not that case: nothing left Sowel, the order fails `Annex unreachable` and the link is lost (review fix 4). A connection cut once the order was written (a reset) counts as sent: its fate unknown, the link kept. A 503 whose text is `Busy` is sent again once, after 500 ms, unless the link was lost
  meanwhile; any other 503 is a failure.
- **Link down**: the order fails at once, `Annex unreachable`. It is not kept for later: a light
  switched minutes after the tap is worse than a failure shown.
- The new value comes back by the stream, as for any device.

### FR12 — What runs on the annex (slice D)

Read-only; the settings stay on the box.

- At each reconcile Sowel also reads `GET /api/v1/recipes`, `/recipe-instances` and `/modes`.
  It reads them again, after 2 s without another such event, when the box sends
  `recipe.instance.created`, `.removed`, `.started`, `.stopped` or `.error`, or any `mode.*` event.
  Amended by #1373 (2026-12-06): `recipe.instance.state.changed` reads the instances again too
  (2 s wait as well). The box's event carries no state, and the countdown of a running recipe
  (`state.timerExpiresAt`) is only in `GET /recipe-instances`. A recipe sends it when its timer
  starts or ends, and the wait turns a burst into one read. The wait is bounded: a trigger is read
  at most 10 s after it, however many follow (a busy box is still read). (Before: it triggered nothing, except
  for an instance in error.)
- They are kept in memory, per annex; nothing is written to the database.
- `GET /api/v1/annexes/:id/automations` (any session):

```ts
interface AnnexAutomations {
  recipeInstances: {
    id: string; // the box's
    recipeId: string;
    recipeName: string; // from the box's recipe, in the user's language when the box has it
    icon?: string; // the box recipe's icon (added at slice D, for the row's tile)
    zoneId: string | null; // Sowel's mirrored zone, from the instance's first zone parameter
    enabled: boolean;
    error: string | null;
    timerExpiresAt?: string; // #1373: the running timer's deadline, absent when none or disabled
  }[];
  modes: { id: string; name: string; active: boolean }[];
}
```

- **On a mirrored zone's page**, with Sowel's own recipes of the zone: a group "Runs on Solite"
  lists the instances of that zone (those without a zone, on the grafted zone), each with its
  name and state (enabled, disabled, in error) and a link "Set on Solite". No toggle, no edit. A running timer counts down on the row (#1373).
- **On the annex's card**: "Active on Solite: Night" (its active modes), or nothing when none is.
- The box's modes are not in Sowel's Modes page (two "Night" would mislead).

### FR13 — Finding the boxes on the network (slice E, optional)

Depends on Solite's increment 110b (the box announces `_solite._tcp`), itself decided on a measure
of the box's memory. Built on Sowel's side before 110b (2026-12-03), against a fake announce.

- `GET /api/v1/annexes/discovered` (admin): the boxes seen on the network in the last minute,
  `{ boxName, address, version, attached, boxAttached }[]`; the attach form lists them above the
  address field. `attached`: an annex of this Sowel has that `boxName`. `boxAttached` (added at
  slice E): what the box's TXT says, attached to a Sowel (this one or another), null when it does
  not say. A box attached here or elsewhere is listed but cannot be picked.
- **The announce Sowel reads** (for Solite's 110b): service `_solite._tcp`, the box's HTTP port in
  the SRV record (80 on the box), an A record with its IPv4 address, and TXT keys, all optional and
  case-insensitive:

  | Key        | Value                                                                   | Missing                                                                     |
  | ---------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------- |
  | `name`     | The box's name, `solite-<6 hex>`: its identity, the pairing's `boxName` | The instance's name (`solite-b5a42c` in `solite-b5a42c._solite._tcp.local`) |
  | `version`  | The box's version, `0.12.0`                                             | `version: null`                                                             |
  | `attached` | `1` or `0` (`true`/`false`, `yes`/`no`; a bare key is `1`)              | `boxAttached: null`                                                         |

  The address is `http://<IPv4 of the A record>`, plus `:port` when the SRV port is not 80. A box
  with only IPv6, only a public IPv4 address or only a loopback one, or with port 0, is not listed
  (the address rule refuses the first two; a real box never announces the others). Names lose
  their control and format characters. One name announced at two addresses is listed twice: any
  host of the LAN can claim a box's name, and the admin checks the address on the box. The box
  should update its TXT when it is attached or detached, and send a goodbye (TTL 0) when
  it leaves the network; without one, it leaves the list a minute after it was last heard.

- Sowel asks the network when it starts and when the list is read (at most every 10 s); the form
  reads the list every 3 s while it is open. Not in « Attach again », which keeps the annex's
  address.
- In shadow mode Sowel does not listen: the list is empty.
- A socket that cannot open (no multicast, the port refused) logs once at warn; the list is then
  empty and Sowel runs on.
- It works only when Sowel's process receives multicast. The shipped `docker-compose.yml`
  publishes ports on a bridge network, where it does not: the list is then empty and the form
  says nothing about it; the address field always works.
- A new dependency (an mDNS browser, `multicast-dns`) goes through
  `docs/technical/dependency-management.md`; its review is in `architecture.md`.
- This slice can be dropped without touching the others.

## UI

The interface says **Solite** (French « Solite », masculine: « un Solite », « Connecté »,
« Détaché »), never "annex", "box", « annexe » or « boîtier » (issues #1371, #1372). The code,
the tables and the API keep `annex`.

- **Administration > Solite** (admin; in the Connexions group; route `/solite`, was `/annexes`),
  a page "Link with Solite" (French « Lien avec Solite »). It mirrors the card "Link with Sowel"
  (« Lien avec Sowel ») and its "Attach to Sowel" (« Rattacher à Sowel ») on Solite's side. One
  card per attached Solite: its name, its network name and version, its address, a status dot
  with its words (Connected, Connecting, Unreachable, Detached; French Connecté, Connexion en
  cours, Injoignable, Détaché) and the detail, "Open Solite" (« Ouvrir Solite »), "Change"
  (name, address, parent zone), "Remove". A detached one offers "Attach again" (a code).
- **"Attach a Solite"** (« Rattacher un Solite »): the address, the pairing code (« Code
  d'appairage »), the name, the parent zone. A help line: "On Solite: Settings, Link with Sowel,
  Attach to Sowel. A code lasts 5 minutes."
- **Mirrored zones, equipments and devices**: the mark "Solite: <name>" (« Solite : <nom> »), no
  edit controls, "Open Solite". A refused change reads "Managed by the Solite "<name>": change it
  on Solite" (« Géré par le Solite « <nom> » : se modifie sur Solite »). An equipment of an
  unreachable Solite is offline as any offline equipment, and its card says why ("Solite
  unreachable", « Solite injoignable »).
- **What runs on Solite**: the group "Runs on Solite" (« Tourne sur Solite »), the link "Set on
  Solite" (« Régler sur Solite »), and on the card "Active on Solite: Night".
- Texts in English and French, sentence case, no middle dot and no em dash (issue #1343).
- Mockups are validated with the user before slice A's and slice B's interface is built.

## Acceptance Criteria

Slice A:

- [x] With a box's address and a fresh code, the annex is created and turns Connected; the box's
      own page says it is attached to this Sowel.
- [x] A wrong code says "Invalid pairing code" and the user stays logged in.
- [x] The box switched off: Unreachable within 60 s. Switched on again: Connected within 60 s,
      without a click.
- [x] Detached from the box: Detached, and Sowel stops trying. Attached again with a new code:
      the same annex, Connected.
- [x] Removed from Sowel: the box says it is no longer attached.
- [ ] Two annexes at once, each with its own status (a real box and Solite's host program, or two
      real boxes: two host programs have the same name and are one box for Sowel).

Slice B (checked against Solite's host program, 2026-12-03 night; a real box at the joint test):

- [x] The box's rooms are under the chosen zone and its equipments in them, with the box's names
      and types; a value changed on the box changes in Sowel within 2 s.
- [x] A room renamed on the box is renamed in Sowel; an equipment made on the box appears; one
      deleted there disappears, within 5 s.
- [x] The parent zone's aggregated values count the annex's.
- [x] Renaming, moving, binding or deleting a mirrored item in Sowel is refused with the 409 text,
      by the interface (no control) and by the API.
- [x] The link cut: the annex's equipments offline after a minute; restored: current values back.
- [x] A Sowel database with no annex behaves exactly as before the migration.

Slice C (checked against Solite's host program, 2026-12-03 night; a real box at the joint test):

- [x] A light of the annex switched from its card in Sowel; its state follows.
- [x] A zone order on the parent zone switches Sowel's lights and the annex's. (Checked at slice
      D with the `simulator` plugin: `allLightsOn` / `allLightsOff` on « Dehors » switched a
      simulated light of Sowel and the annex's lamp on the box together.)
- [x] A recipe of Sowel with a motion sensor of the main home and a light of the annex works.
      (Checked at slice D: `state-trigger-light` on « Dehors », triggered by a simulated motion
      sensor of Sowel, switched the annex's lamp on the box 0.5 s after the motion. `motion-light`
      itself cannot pair them: it takes only lights directly in its zone, and an annex's room
      takes no Sowel sensor.)
- [x] The link cut: the order fails at once with "Annex unreachable"; nothing is sent on return.

Slice D (checked against Solite's host program, 2026-12-03 night; a real box at the joint test):

- [x] A recipe running on the box is listed on its zone's page in Sowel with its state; disabled
      on the box, it shows disabled within 5 s. (Host program: 2.2 s on the page.)
- [x] The box's active mode is on the annex's card and follows a change. (Host program: 2.4 s.)

Slice E, if built:

- [ ] With Sowel on the host's network, a box of the network is listed in the attach form and
      attached without typing its address; with the shipped compose file the form works by
      address as before. (Half seen 2026-12-03 night, Sowel native on the Mac: a fake announce
      (`dns-sd`) was listed, and Solite's host program, announced at `127.0.0.1`, was attached
      from the list in the browser without typing the address. Left: a real box's own announce
      (110b is not built), and Sowel in the shipped compose file.)

Every slice: `npm run validate` green, the docs checks green.

## Edge Cases

- **A box reset to factory and attached again**: the same `boxName`, so the same annex; its
  content is new, so the reconcile empties the old mirror and builds the new one. Sowel recipes
  that used the old equipments lose them, as after a deletion.
- **A backup restored on the box**: the box sends structure events; Sowel reconciles.
- **The box's address changes**: Unreachable; the administrator corrects the address. The token
  stays valid.
- **Two boxes with a room of the same name**: no clash, each is under its own grafted zone, and
  each grafted zone has the name given in Sowel.
- **A device renamed on the box**: `device.updated`, read again within 2 s (review fix 11); a box
  without that event: the name follows at the next reconcile (FR5).
- **Four pages of the box open**: no live seat for Sowel; `unreachable` with its reason, tried
  again every 10 s (FR3).
- **A second main meter**: Sowel allows one `main_energy_meter` and one production meter.
  Amended at slice B: an annex's `main_energy_meter` or `energy_production_meter` is always
  mirrored as `energy_meter` (otherwise an annex's plug would become the house's grid meter for
  the self-consumption, tariff and arbiter code, and take the slot of Sowel's own). To confirm
  with the energy work (Solite's spec 086); the annex's card does not say it yet.
- **An equipment type or a data category Sowel does not know** (a box newer than Sowel): the
  equipment is mirrored with its bindings; nothing fails. Amended at slice B: Sowel has no
  `generic` equipment type, so an unknown type is mirrored as `sensor`; an unknown data category is
  kept as the box sends it (the column is free text, as plugins already use it).
- **A reconcile interrupted** (the link drops between two reads): nothing is changed; the next
  connection starts again.
- **A box that floods events**: the stream is the box's own batches; Sowel applies data events as
  an integration's and reconciles at most once every 2 s.
- **Sowel restarts**: annexes start `connecting`; their mirror is in the database, shown with the
  last values as any device's until the stream is back.
- **Sowel's backup restored on another Sowel**: the tokens come with it; the boxes accept that
  Sowel as the same one. Two Sowels with the same token at once take two of the box's live seats
  and both mirror it. Not supported.
- **A standard user**: sees and orders the annex's equipments as any equipment; the Annexes page
  is the administrators'.

## Docs Delta

| Page (EN and FR)                                             | Change                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| `docs/user/annexes.md` + `.fr.md` (new), `mkdocs.yml`        | What an annex is, attaching, what is read-only, link loss, removing |
| `docs/user/zones.md` + `.fr.md`                              | A zone brought by an annex                                          |
| `docs/user/equipments.md` + `.fr.md`, `docs/user/devices.md` | The "Annex" mark; orders go to the box                              |
| `docs/technical/api-reference.md` + `.fr.md`                 | `/api/v1/annexes` routes, the `annex.*` events, `annexId`, the 409  |
| `docs/technical/data-model.md`, `docs/technical/data-model/` | The `annexes` table; `annex_id`, `annex_remote_id`                  |
| `docs/technical/architecture.md` + `.fr.md`                  | `src/annexes/`, the mirror, the order path                          |
| `docs/release-notes.md` + `.fr.md`                           | One entry per slice released                                        |

Screenshots to take: the Annexes page, a mirrored zone's page.

## Open points

To settle with the user before or at the build of the slice named.

1. **Sowel-only settings of a mirrored equipment** (B): `historize` per binding, the confirmation
   before an order, the energy profile and family. Slice B leaves them at their defaults and
   read-only. Opening some of them later needs a rule for what the reconcile overwrites.
2. **The order-confirmation tracker** (spec 141) and the delivery retries (C): they replay an
   order when an integration comes back. FR11 says an annex order is never replayed. Check that
   the tracker leaves annex orders alone. Settled at slice C: the tracker ignores an annex's
   equipments entirely (never held, replayed, nor watched for confirmation).
3. **The core integration `solite`** (B, to settle before it is built): registering one keeps the
   annex's devices under a known integration, and puts a "Solite" line in the Integrations page
   with no settings. The alternative is devices whose integration is not registered. Proposal:
   register it, and make its line point to the Annexes page.
4. **Slice E**: build it at all, given the bridge network of the shipped compose file. Settled
   2026-12-03: the maintainer said build it; built on the branch, with the list empty and silent on
   the bridge network.
5. **The box's minimum version**: slice A works with any box that has Solite's spec 064; the
   box's 110a (the box stays editable while attached, the token's rights narrowed) is what makes
   B useful. Proposal: no version check in Sowel. Amended by #1377 (2026-12-06): Sowel still
   checks nothing itself, but shows what Solite knows: its software update (`GET /system/version`,
   `system.update.available`) and its recipe updates (`GET /plugins`), on the card, the menu and
   the top bar's updates list, each linking to Solite, where it is installed.
6. **The `ws` client and the box's origin rule**: the box accepts a client that sends no `Origin`
   header. Confirm at slice A that the client sends none.
