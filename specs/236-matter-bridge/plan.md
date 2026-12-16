# Implementation Plan — Spec 236

## Slices

### Slice A — Foundation

- [ ] A.1 — `@matter/main` 0.18.2 (exact pin); check `npm ci --omit=dev` and the Docker build still succeed (native deps, image size noted in the PR).
- [ ] A.2 — Types and events in `src/shared/types.ts`; `matter.port` / `matter.storageDir` in `src/config.ts`.
- [ ] A.3 — Migration `050_matter_exposures.sql`; table added to the backup's exported tables.
- [ ] A.4 — `matter-exposure-store.ts`: eligibility, voice-name rules, collisions (pure functions + SQLite).
- [ ] A.5 — `matter-codes.ts`: passcode/discriminator, QR SVG.

### Slice B — Bridge

- [ ] B.1 — `sowel-onoff-server.ts` with an injected order gateway.
- [ ] B.2 — `matter-bridge-manager.ts`: lifecycle, endpoints, event subscriptions, status, reset.
- [ ] B.3 — Wiring in `src/index.ts` (`runUnlessShadow`, shutdown).

### Slice C — API and WebSocket

- [ ] C.1 — `src/api/routes/matter.ts` + registration; `PUT /equipments/:id/matter`.
- [ ] C.2 — WS broadcast of `matter.status.changed` to admins.

### Slice D — UI

- [ ] D.1 — Matter page, nav entry, route.
- [ ] D.2 — Equipment Configuration row.
- [ ] D.3 — i18n EN/FR, "Matter" order source in Activity.

### Slice E — Deployment and docs

- [ ] E.1 — Dockerfile, entrypoint, compose (volume + commented host block), `.gitignore`, `.dockerignore`.
- [ ] E.2 — Docs delta (EN + FR), `mkdocs.yml`.

## Test Plan

MQTT is simulated by a fake integration plugin registered in the test harness: its `executeOrder(device, key, value)` records `{ topic: "zigbee2mqtt/<name>/set", payload: { [key]: value } }` the way the zigbee2mqtt plugin builds it, and the test pushes device data (`device.data.updated`) and device status the way the plugin does on `zigbee2mqtt/<name>` and `<name>/availability`. The bridge tests run a real matter.js `ServerNode` on a temporary storage directory and an ephemeral port, and invoke commands through `endpoint.act(agent => agent.onOff.on())` (no network controller needed).

| Module | Scenario | Expected |
| --- | --- | --- |
| sowel-onoff-server | Matter On | One order `state = true`; fake MQTT records `{"state":"ON"}`; attribute `onOff = true` |
| sowel-onoff-server | Matter Off | One order `state = false`; `{"state":"OFF"}`; attribute `false` |
| sowel-onoff-server | Double On | Two `{"state":"ON"}`, zero `OFF`, zero `TOGGLE`; lamp state stays on |
| sowel-onoff-server | Matter Toggle, lamp on | One `{"state":"OFF"}`; never the string `TOGGLE` |
| sowel-onoff-server | Matter Toggle, state unknown | One `{"state":"ON"}` |
| sowel-onoff-server | Order fails (`success: false`) | Command rejects with Failure status; attribute unchanged |
| matter-bridge-manager | State report from MQTT (wall button) | Attribute follows; **zero** orders recorded (no loop) |
| matter-bridge-manager | Same value reported twice | No attribute write the second time |
| matter-bridge-manager | Device offline then online | `reachable` false then true; zero orders |
| matter-bridge-manager | Start with persisted state on | Endpoint starts `onOff = true` without any order |
| matter-bridge-manager | Restart on the same storage | Same endpoint number for `eq-<id>`; still commissioned if it was; same passcode |
| matter-bridge-manager | Rename equipment / change voice name | Same endpoint, `nodeLabel` updated, no endpoint added |
| matter-bridge-manager | Hide, then delete equipment | Endpoint closed; row removed on delete (cascade) |
| matter-bridge-manager | Type changed to ineligible / equipment disabled | Endpoint closed, row kept |
| matter-bridge-manager | Shadow mode | `start()` never creates a node |
| matter-bridge-manager | Port in use | `state: "error"` with message; Sowel boot continues |
| matter-bridge-manager | Reset | `erase()` called, new passcode, exposures intact, state `waiting_pairing` |
| matter-exposure-store | Voice name empty / spaces | Stored as null; effective name = equipment name |
| matter-exposure-store | Voice name 33 bytes (`é` counted twice) | Refused (400) |
| matter-exposure-store | Default name over 32 bytes | Truncated on a character boundary, `truncated: true` |
| matter-exposure-store | Collision "Ma chambre" vs "ma Chambre" / "Lampes" vs "Lampés" | Refused (409) with the other equipment |
| matter-exposure-store | Ineligible type (`shutter`), annex equipment | Refused (422) |
| matter-codes | Generation | Passcode in range and not in the invalid list; discriminator 0..4095; stable across reads |
| routes/matter | Non-admin | 403 on every route |
| routes/matter | PUT enabled true/false | Setting stored, manager started/stopped |
| backup-manager | Export/restore | `matter_exposures` round-trips; `matter/` directory never in the archive |

The core scenario (Double On never yields `TOGGLE` / Toggle yields an explicit value) is checked failing once by breaking `toggle()` on purpose, then restored.

## Validation Plan

- `npm run validate`
- `bash scripts/check-specs-complete.sh`, `bash scripts/check-specs-index.sh folders`, `bash scripts/check-docs-parity.sh`, `bash scripts/check-docs-impact.sh`
- Docker image built on a developer machine (amd64), started with `network_mode: host` and the bridge on, against no real device: the node is discoverable (`dns-sd -B _matterc._udp` / `avahi-browse`), the QR decodes.
- Manual test on a real installation **only after the official release and the user's go**, per the procedure in `docs/user/voice-assistants.md`: pair in the Alexa app (accept the uncertified warning), "Alexa, allume / éteins …", double On, wall button, device unplugged → unreachable, Sowel restart → no duplicate, reset → re-pair.
