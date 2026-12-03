# Implementation Plan — Spec 230

Slices A to D are built (2026-12-03). All slices go on one branch, `feat/230-solite-annexes` (the
maintainer, 2026-12-03); each is built with `/sowel-feature` from this spec and shown to the
user. A slice checks its part of `architecture.md` against the code of its day before it starts.

## Slices

### Slice A — Attach a box

- [x] A.1 — Migration `annexes`; the `Annex` types and the `annex.*` events in `src/shared/types.ts`
- [x] A.2 — `AnnexClient`: pairing, health, the live socket and its silence timer, the request
      queue with its one retry on `Busy`, the reconnection every 10 s, the close codes
- [x] A.3 — `AnnexManager`: create by pairing (and the same box attached again), update, remove with
      the box's detach, the bound, the statuses; start and stop in `src/index.ts`
- [x] A.4 — The routes and their schemas; the address rule; the box's refusals translated
- [x] A.5 — The fake box for tests (`src/annexes/test/fake-box.ts`): a Fastify and `ws` server that
      answers with JSON recorded from Solite's host program, under a name the test chooses (so two of
      them are two boxes)
- [x] A.6 — UI: mockup validated (waived by the maintainer for the night of 2026-12-03), then the
      Annexes page, the store, the navigation entry, both locales
- [x] A.7 — Docs: `docs/user/annexes.md` (EN, FR), the API reference, the data model, the architecture

### Slice B — The annex mirrored

- [x] B.0 — Open point 3 settled (the core integration `solite`)
- [x] B.1 — Migration: `annex_id`, `annex_remote_id` on `zones` and `equipments`; `annexId` in the
      types and the answers
- [x] B.2 — The guard in the zone, equipment and device managers, the mirror's entry points (events
      returned, not emitted), and the 409 in the routes
- [x] B.3 — `AnnexMirror.reconcile`: devices, zones, equipments and bindings, one transaction, the
      events after the commit
- [x] B.4 — The triggers (connection, structure events, unknown key), the held events, the 30 s
      retry, the offline rule
- [x] B.5 — `PUT /annexes/:id`: the name and the parent zone move the grafted zone
- [x] B.6 — UI: mockup validated (waived by the maintainer for the night of 2026-12-03), then the "Annex" mark, edit controls hidden, "Open the box"
- [x] B.7 — Docs: zones, equipments, devices pages; the API reference (the 409, `annexId`)

### Slice C — Orders to an annex

- [x] C.1 — `AnnexOrderDispatcher` and the branch in `EquipmentManager.runOrder`, right after the
      "disabled" check; `validateOrderValue`
- [x] C.2 — The outcomes and their answers; the link-down refusal; the one retry on `Busy`
- [x] C.3 — Open point 2 settled (the order-confirmation tracker leaves annex orders alone)
- [x] C.4 — Docs: orders go to the box

### Slice D — What runs on the annex

- [x] D.1 — The three reads, their triggers and the 2 s wait; the automations kept in memory
- [x] D.2 — `GET /api/v1/annexes/:id/automations`
- [x] D.3 — UI (mockup waived by the maintainer for the night of 2026-12-03): "Runs on the box" on
      the zone page; the active modes on the annex's card
- [x] D.4 — Docs

### Slice E — Finding the boxes (optional)

- [x] E.1 — The decision to build it (open point 4): the maintainer said build it (2026-12-03),
      before Solite's 110b measure; the box side is not built
- [x] E.2 — The mDNS browser (dependency review), the route, the list in the form

## Test Plan

Every scenario below runs against the fake box (A.5) unless it says otherwise.

| Slice | Module             | Scenario                                                                                                      | Expected                                                                                                           |
| ----- | ------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A     | routes             | `POST /annexes`, good code                                                                                    | 201, status `connecting`, then `connected`; no token in the answer                                                 |
| A     | routes             | `address`: `192.168.1.42`, `http://10.0.0.5:8080`, `http://solite-b5a42c.lan`                                 | Accepted, the first stored as `http://192.168.1.42`                                                                |
| A     | routes             | `address`: `https://…`, a public IP, `http://example.org`, a path, credentials                                | 400 `Invalid address`; the box is not called                                                                       |
| A     | routes             | `code` of 5 digits; no `name`; a `parentZoneId` unknown or an annex's                                         | 400                                                                                                                |
| A     | routes             | The box answers 401, 403 setup, 409, 429, 403 host, nothing, HTML, 400                                        | 400, 409, 409, 429, 502, 502, 502, 502 with FR2's texts; never 401                                                 |
| A     | routes             | A home name of 80 characters                                                                                  | The box receives its first 64                                                                                      |
| A     | routes             | A standard user posts, puts, deletes; reads                                                                   | 403; 200                                                                                                           |
| A     | routes             | `PUT /annexes/:id` with a new address                                                                         | The old socket closed, the new address tried at once                                                               |
| A     | routes             | A 9th annex                                                                                                   | 409 `Annex limit reached (8)`                                                                                      |
| A     | manager            | The same `boxName` attached again                                                                             | 200, one annex, new token, mirror kept                                                                             |
| A     | manager            | Two fake boxes with two names                                                                                 | Two annexes, each with its own status                                                                              |
| A     | client             | The socket closes                                                                                             | `unreachable`; one attempt every 10 s (fake timers), never two at once                                             |
| A     | client             | No frame from the box for 45 s                                                                                | The socket is closed, then retried                                                                                 |
| A     | client             | Close 4001; a 401 on `/devices`                                                                               | `detached`, no retry                                                                                               |
| A     | client             | The health answers 200 without `version`                                                                      | Not `connected`                                                                                                    |
| A     | client             | Close 1013; an HTTP 503 on the upgrade                                                                        | `unreachable`, `The box has no live connection free`, retried                                                      |
| A     | client             | Three calls made together                                                                                     | Sent one after the other                                                                                           |
| A     | client             | A read answered 503 `Busy`, then 200                                                                          | One retry after 1 s, the answer returned                                                                           |
| A     | client             | The box sends invalid JSON, an unknown event, a 2 MB frame                                                    | Logged, ignored, Sowel stays up                                                                                    |
| A     | manager            | Remove, the box answers; remove, the box is off                                                               | 204 both; the box's detach was called in the first                                                                 |
| A     | logging            | Any log line and any event of the slice                                                                       | No token                                                                                                           |
| A     | shutdown           | Sowel stops with two annexes                                                                                  | Sockets and timers closed (shutdown-completeness test)                                                             |
| B     | mirror             | A box with 3 rooms, 8 equipments, 8 devices                                                                   | The grafted zone with the annex's name and 3 sub-zones, 8 equipments with bindings, 8 devices with the box's names |
| B     | mirror             | The same snapshot twice                                                                                       | No write, no event                                                                                                 |
| B     | mirror             | A room renamed, an equipment added, a device removed on the box                                               | The same in Sowel after one reconcile                                                                              |
| B     | mirror             | A device renamed on the box (no event), then a reconnection                                                   | The new name after the reconcile                                                                                   |
| B     | mirror             | `/equipments` fails after `/devices` and `/zones`                                                             | Nothing changed, no event; tried again after 30 s                                                                  |
| B     | mirror             | The transaction fails on the last equipment                                                                   | Nothing changed, no event emitted                                                                                  |
| B     | mirror             | A gate with its derived `state` binding                                                                       | The binding skipped; Sowel's own derived state present                                                             |
| B     | mirror             | An unknown equipment type                                                                                     | Mirrored as `sensor` (Sowel has no `generic` type)                                                                 |
| B     | mirror             | The box's `main_energy_meter`, with or without Sowel's                                                        | Mirrored as `energy_meter`; Sowel's own slot stays free                                                            |
| B     | mirror             | A data event for a known key                                                                                  | `equipment.data.changed` and `zone.data.changed` as for a local device (no `sourceTimestamp`)                      |
| B     | mirror             | A motion on the annex, the parent zone's aggregation                                                          | The parent zone's `motion` is true                                                                                 |
| B     | mirror             | A data event for an unknown key                                                                               | A reconcile, then the value                                                                                        |
| B     | mirror             | Ten structure events in one second                                                                            | One reconcile                                                                                                      |
| B     | mirror             | Events during the snapshot                                                                                    | Applied after it, none lost                                                                                        |
| B     | mirror             | `unreachable` for 30 s; for 61 s; then back with new values                                                   | Devices unchanged; devices offline; online with the new values                                                     |
| B     | mirror             | `detached`                                                                                                    | Devices offline at once, the mirror kept                                                                           |
| B     | guard              | Each refused change of FR9, by the route and by the manager                                                   | 409 with the text; the row unchanged                                                                               |
| B     | guard              | A dashboard tile, a recipe parameter, a mode impact on a mirrored item                                        | Accepted                                                                                                           |
| B     | routes             | `PUT /annexes/:id` with a new name; a new parent zone                                                         | The grafted zone renamed; moved                                                                                    |
| B     | manager            | Remove the annex                                                                                              | Its equipments, zones and devices gone; local rows untouched                                                       |
| B     | existing behaviour | The whole suite with no annex                                                                                 | Unchanged                                                                                                          |
| C     | equipment manager  | An order on a mirrored equipment                                                                              | The box got alias and value as received; `equipment.order.executed`                                                |
| C     | equipment manager  | A shutter with `invertDirection`, a ventilation `speed`, an alias with no order binding in Sowel, on an annex | Forwarded unchanged; no local check, resolution or decomposition                                                   |
| C     | equipment manager  | `validateOrderValue` on a mirrored equipment                                                                  | Accepts                                                                                                            |
| C     | equipment manager  | The box answers 400, 404, 502, 503 safe mode                                                                  | `equipment.order.failed` with the box's text; the route's answer; no retry                                         |
| C     | equipment manager  | The box answers 503 `Busy` once                                                                               | Sent again after 500 ms, executed                                                                                  |
| C     | equipment manager  | The link is down                                                                                              | Fails at once, `Annex unreachable`; nothing sent on return                                                         |
| C     | equipment manager  | Five orders together                                                                                          | Sent one at a time, in order                                                                                       |
| C     | zone orders        | A zone with local and annex lights                                                                            | Both ordered                                                                                                       |
| C     | recipes            | A recipe's `dispatchOrder` on an annex equipment                                                              | Forwarded                                                                                                          |
| C     | existing behaviour | Orders on local equipments                                                                                    | Unchanged                                                                                                          |
| D     | manager            | Two instances on the box, one in a room, one without a zone                                                   | The first on its mirrored zone, the second on the grafted zone                                                     |
| D     | manager            | `recipe.instance.stopped`, `mode.activated` from the box                                                      | The automations read again, once, after 2 s                                                                        |
| D     | manager            | Fifty `recipe.instance.state.changed` from the box                                                            | No read                                                                                                            |
| D     | routes             | `GET /annexes/:id/automations` while unreachable                                                              | The last known, the annex's status says the rest                                                                   |
| E     | discovery          | An announce (PTR, SRV, TXT, A); port 80, port 8091                                                            | Listed, `http://<ip>`, `http://<ip>:8091`, name, version, `boxAttached`                                            |
| E     | discovery          | Records in separate packets, any order; no TXT; TXT without `name`; TXT variants                              | Joined; the instance's name, `version` null, `boxAttached` null; keys case-insensitive                             |
| E     | discovery          | IPv6 only; a public IPv4 only; public and private                                                             | Not listed; not listed; the private one                                                                            |
| E     | discovery          | Heard 59 s ago; 61 s ago; a goodbye                                                                           | Listed; gone; gone at once                                                                                         |
| E     | discovery          | An annex with the same `boxName`                                                                              | `attached: true`                                                                                                   |
| E     | discovery          | The socket cannot open; a bind error                                                                          | One warn, `[]`, Sowel runs on                                                                                      |
| E     | discovery          | `stop()`; never started (shadow mode)                                                                         | The socket closed, `[]`; `[]`                                                                                      |
| E     | routes             | `GET /annexes/discovered` as admin, as standard, without discovery                                            | 200 the list; 403; `[]`                                                                                            |
| E     | UI                 | The form with boxes; with none; a box attached here or elsewhere; « Attach again »                            | Listed, a pick fills the address; nothing shown; not pickable, with why; not listed                                |

## Validation Plan

- `npm run validate`
- Docs and spec checks (`check-docs-parity.sh`, `check-docs-impact.sh`, `check-specs-index.sh`)
- Manual, each slice: against Solite's host program on the Mac (in the Solite repository,
  `cargo run -p solite-host -- --sim scenarios/garage.json --serve --speed 10`), then against a
  real box. Two annexes at once: the host program and a real box (two host programs have the same
  name, `solite`, and are one box for Sowel)
- The acceptance criteria of the slice, seen by the user
