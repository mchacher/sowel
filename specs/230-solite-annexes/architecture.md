# Architecture — Spec 230

Checked against `origin/main` `cb595679` on 2026-12-01. Each slice checks its part again when it
is built.

## Flow diagram

```
                       Solite box (owner)
        REST: /devices /zones /equipments          /ws: EngineEvent[]
        orders: /equipments/:id/orders/:alias       (data, status, structure)
                 ▲                                          │
                 │ one request at a time                    ▼
        ┌────────┴──────────────────────────────────────────────────┐
        │ AnnexClient (one per annex)        src/annexes/           │
        │   token, reconnect, silence timer, order queue            │
        └────────┬──────────────────────────────┬───────────────────┘
                 │ snapshot                     │ events
                 ▼                              ▼
        ┌──────────────────┐         data / status ──► DeviceManager.updateDeviceData
        │ AnnexMirror      │                                 │
        │  reconcile:      │         structure ──► reconcile  │ device.data.updated
        │  devices ► DeviceManager                            ▼
        │  zones   ► ZoneManager      ───────►  EquipmentManager ► ZoneAggregator ► recipes,
        │  equipments ► EquipmentManager                (unchanged pipeline)       history, UI
        └──────────────────┘

  order on a mirrored equipment:
  route / zone order / recipe / mode ► EquipmentManager.runOrder ► (annexId?) ► AnnexClient
                                                                  ► equipment.order.executed|failed
```

The idea that keeps it small: **the annex enters Sowel at the device level**. Its devices are fed
through the `DeviceManager` exactly as an integration feeds its own, and its equipments are
ordinary rows with ordinary bindings on those devices. Everything above (equipment data, status,
staleness, zone aggregation, history, dashboards, recipes) is today's code, untouched. Only two
things are new in the engine: who may change a row (FR9), and where an order goes (FR11).

## Components

### New: `src/annexes/annex-manager.ts`

The `annexes` table and its rules (FR1, FR2, FR4): create by pairing, find by `boxName`, update,
remove, the bound of 8, the status and its events. Owns one `AnnexClient` and one `AnnexMirror`
per annex; starts them at boot for every annex, stops them at shutdown (the shutdown-completeness
test covers it).

### New: `src/annexes/annex-client.ts`

The HTTP and WebSocket client of one box (FR3). Node's global `fetch` with an `AbortController`
timeout; the `ws` package as a client (today a type-only import in `src/api/websocket.ts` and a
client in tests). A promise queue gives "one request at a time"; orders use the same queue.
Exposes `pair`, `health`, `getDevices`, `getZones`, `getEquipments`, `sendOrder`, `detach`,
`getRecipes`, `getRecipeInstances`, `getModes`, and an event callback. One retry of a `Busy`
answer. Maps the close codes (4001, 4003, 1013), an HTTP 503 on the upgrade and an HTTP 401 to
statuses; a request is bound to the link it was queued on. A socket it closed itself starts one reconnection, not two. Never throws out of a
handler.

### New: `src/annexes/annex-mirror.ts`

The reconcile (FR5 to FR8, FR10): from a snapshot to the rows, in one transaction; the id maps
(the box's id ↔ Sowel's) read from `annex_remote_id`; the debounce and the "one at a time, one
more scheduled" rule; the 30 s retry of a failed reconcile; the 60 s timer that marks the devices
offline; the held events during a snapshot.

It calls the managers through mirror-only entry points. Those do two things the public methods do
not: they pass the owners' guard, and they **return their events instead of emitting them**, so
that the mirror emits them after the commit and never for a transaction rolled back (today
`DeviceManager.markRemoved` emits `device.removed` at once and `upsertFromDiscovery` opens its own
transaction). The device's name is set through one of them (`upsertFromDiscovery` keeps an
existing name).

### New: `src/annexes/solite-integration.ts`

The core `IntegrationPlugin` named `solite` (FR5, open point 3): no settings, status from the
annexes, `executeOrder` refuses. Registered in `src/index.ts`, not through the plugin loader.

### New: `src/api/routes/annexes.ts`

`GET`, `POST /api/v1/annexes`, `GET`, `PUT`, `DELETE /api/v1/annexes/:id` (A);
`GET /api/v1/annexes/:id/automations` (D); `GET /api/v1/annexes/discovered` (E). Writes are
admin-only (the routes are absent from the standard write allow-list in
`src/auth/auth-middleware.ts`).

### New: `src/annexes/annex-discovery.ts` (FR13, slice E)

`AnnexDiscovery` opens one `multicast-dns` socket (UDP 5353, `reuseAddr`, shared with the system's
responder) at start, outside shadow mode, and closes it at shutdown. It asks `_solite._tcp.local`
(PTR) at start and when the list is read, at most every 10 s, adding an `A` question for a box
heard without its address. It joins the PTR, SRV, TXT and A records of any response, in any
packet order, and keeps an instance a minute after its last record (a TTL 0 drops it, or one
address of a host, at once; 64 instances and 128 hosts at most, the hosts in least-recently-heard
order, and a full table drops the oldest host no instance points at, so the LAN's other A records
cannot push a box's out). `list()` answers `DiscoveredBox[]`: the address is
`http://<first private, non-loopback IPv4 of the SRV target>`, plus `:port` when not 80 (port 1 to
65535), checked by `normalizeAnnexAddress`; `boxName` is the TXT `name`, else the instance's
label, without control or format characters (bidi, zero-width); one entry per name and address,
so a host claiming a box's name at another address shows as a second entry; `attached` when an
annex's `boxName` equals it (case-insensitive). Accepted risk: the library's own `listening`
handler and 5 s interface timer call `setMulticastTTL` and `os.networkInterfaces()` outside any
try Sowel can reach; a throw there would reach the crash handler. Neither throws on Linux, macOS or
in Docker. An `error` event (bind refused) or a throw while
opening logs one warn, closes the socket and leaves the list empty for the process's life;
`warning` events (an interface that cannot join the group) are debug. The route
`GET /api/v1/annexes/discovered` gates on `requireAdmin` itself (the file's hook only gates
non-GET).

**Dependency review** (`docs/technical/dependency-management.md` names no place for a new
dependency's review; it is kept here):

|             | `multicast-dns` 7.2.5 (chosen)                                                                                              | `bonjour-service` 1.4.4                              |
| ----------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| What        | mDNS socket, encode and decode (mafintosh)                                                                                  | Bonjour publish and browse on top of `multicast-dns` |
| Maintenance | Stable, last release 2022-05; the base of `bonjour-service`, `bonjour` and others                                           | Active, releases through 2026-07                     |
| Transitive  | `dns-packet` 5.6.1, `thunky` 1.1.0, `@leichtgewicht/ip-codec` 2.0.5 (4 packages, pure JS, no install script)                | The same plus itself and `fast-deep-equal`           |
| Size        | 22 kB, `dns-packet` 61 kB                                                                                                   | 74 kB more                                           |
| Licence     | MIT, all four                                                                                                               | MIT                                                  |
| Types       | `@types/multicast-dns` 7.2.4 (dev)                                                                                          | Bundled                                              |
| ESM         | CommonJS, default import (`import makeMdns from "multicast-dns"`) under `esModuleInterop`; loads under `node dist/index.js` | CommonJS too                                         |

`multicast-dns` is chosen: browsing one service needs one question and a join of four record
types, which is short and testable as a pure function of decoded packets, while `bonjour-service`
adds publishing Sowel does not need and its own record cache, whose expiry is not the spec's
minute. Pinned as the repo does (`^7.2.5`, the lockfile fixes the tree). `npm audit` reports
nothing for the four packages. Pure JavaScript: no native build, nothing to check against the
Node version (the engines trap does not apply).

### Changed: the owners' guard (FR9)

`ZoneManager`, `EquipmentManager` and `DeviceManager` refuse a change of a row that has an
`annex_id` (for a device: `integration_id = 'solite'`) unless the caller is the mirror, which uses
its own entry points. The routes turn the refusal into the 409. One helper holds the rule and its
text.

### Changed: `EquipmentManager.runOrder` (FR11)

Today `runOrder` (`src/equipments/equipment-manager.ts`, line 1151) does, in this order: not
found, disabled, the ventilation's `speed` decomposition, the lookup of the alias's order bindings
(404 if none), `orderValueShapeError`, `invertDirection`, `resolveOrderValue`, the dispatch to
each binding.

The new branch comes **right after "disabled"**, before the decomposition: an equipment with an
`annexId` goes to an `AnnexOrderDispatcher` given to the manager at start (an interface, so
`src/equipments/` does not import `src/annexes/`), and nothing below runs for it. The outcome
goes through the existing `emitOrderOutcome`. `validateOrderValue` (line 1136) returns at once
for such an equipment.

### UI

`ui/src/pages/AnnexesPage.tsx` with its card and its sheet, `ui/src/store/useAnnexes.ts` (fed by
the `annex.*` events), the entry in the Administration navigation, an `AnnexMark` component used
by the zone, equipment and device pages, the hiding of edit controls when `annexId` is set, the
"Runs on the box" group on the zone page (D), the boxes heard on the network above the address
field of « Add an annex » (`ui/src/components/annexes/DiscoveredBoxes.tsx`, E, read every 3 s
while the form is open), `ui/src/api.ts`, `ui/src/types.ts`, both locales.

## Data model

Migration (the next free number when the slice is built; `047` is the last today):

```sql
-- Slice A
CREATE TABLE annexes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  box_name TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  token TEXT NOT NULL,
  version TEXT,
  parent_zone_id TEXT NOT NULL REFERENCES zones(id),
  zone_id TEXT REFERENCES zones(id) ON DELETE SET NULL,
  attached_at TEXT NOT NULL
);

-- Slice B
ALTER TABLE zones ADD COLUMN annex_id TEXT REFERENCES annexes(id);
ALTER TABLE zones ADD COLUMN annex_remote_id TEXT;
ALTER TABLE equipments ADD COLUMN annex_id TEXT REFERENCES annexes(id);
ALTER TABLE equipments ADD COLUMN annex_remote_id TEXT;
CREATE UNIQUE INDEX idx_zones_annex_remote ON zones(annex_id, annex_remote_id) WHERE annex_id IS NOT NULL;
CREATE UNIQUE INDEX idx_equipments_annex_remote ON equipments(annex_id, annex_remote_id) WHERE annex_id IS NOT NULL;
```

- Devices need no column: their `integration_id` is `solite` and their `source_device_id` is
  `<annexId>/<box device id>` (the existing unique index on the pair holds).
- The status, its detail and the automations of slice D live in memory, not in the table.
- `src/shared/types.ts`: `Annex`, `AnnexStatus`, `AnnexAutomations`; `Zone.annexId?`,
  `Equipment.annexId?`; the four `annex.*` events in `EngineEvent`; `"solite"` among the known
  `DeviceSource` values.

## Files changed

| Domain     | File                                                                     | Change                                                   | Slice |
| ---------- | ------------------------------------------------------------------------ | -------------------------------------------------------- | ----- |
| Annexes    | `src/annexes/annex-manager.ts`, `annex-client.ts`                        | New                                                      | A     |
| Annexes    | `src/annexes/annex-mirror.ts`, `solite-integration.ts`                   | New                                                      | B     |
| API        | `src/api/routes/annexes.ts`, `src/api/server.ts`, `src/api/schemas.ts`   | New routes, their schemas                                | A, D  |
| Core       | `src/index.ts`                                                           | Wiring, start and stop                                   | A     |
| Types      | `src/shared/types.ts`                                                    | The types and events above                               | A, B  |
| DB         | `migrations/NNN_annexes.sql`, `migrations/NNN_annex_mirror.sql`          | The table; the four columns                              | A, B  |
| Zones      | `src/zones/zone-manager.ts`, `src/api/routes/zones.ts`                   | The guard, the mirror's entry points, `annexId`          | B     |
| Equipments | `src/equipments/equipment-manager.ts`, `src/api/routes/equipments.ts`    | The guard, the entry points, `annexId`; the order branch | B, C  |
| Devices    | `src/devices/device-manager.ts`, `src/api/routes/devices.ts`             | The guard on `solite` devices, the entry points          | B     |
| UI         | `ui/src/pages/AnnexesPage.tsx`, `ui/src/store/useAnnexes.ts`, navigation | New                                                      | A     |
| UI         | Zone, equipment and device pages; `AnnexMark`                            | The mark, no edit controls, "Open the box"               | B     |
| UI         | Zone page                                                                | "Runs on the box"; active modes on the annex's card      | D     |
| Annexes    | `src/annexes/annex-discovery.ts`; `package.json` (`multicast-dns`)       | New: the boxes heard on the network                      | E     |
| UI         | `ui/src/components/annexes/DiscoveredBoxes.tsx`, the attach form         | The list above the address field                         | E     |
| Docs       | See the spec's Docs Delta                                                |                                                          | each  |

## Not chosen

- **A plugin** (`sowel-plugin-solite`): can bring devices, cannot bring zones and equipments
  (`PluginDeps`). The user would rebuild each equipment by hand in Sowel.
- **Equipments mirrored without devices** (the box's `equipment.data.changed` written straight
  into Sowel's equipments): equipment data in Sowel is a join on `device_data`; a second source
  of values would touch the equipment manager, the status derivation, the history writer and the
  zone aggregator. The device-level mirror touches none of them.
- **Orders through Sowel's own order bindings** down to the box's devices: the box has no device
  order route, and its per-equipment rules would be bypassed.
- **Event-by-event updates of the structure**: one reconcile for every case is less code and
  cannot drift.
- **A growing wait between two connection attempts**: one fixed 10 s is enough on a local network.
- **Counts and a last-seen time on the annex**: nothing decides on them.
- **Sowel as the master, recipes placed on the box**: the first design (2026-11-28), dropped on
  2026-12-01.
