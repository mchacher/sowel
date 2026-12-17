# Architecture — Spec 236

## Flow diagram

```
                 Matter controller (Echo, on the LAN)
                    │  UDP 5540 (IPv6), mDNS 5353
                    ▼
┌──────────────── MatterBridgeManager (src/matter/) ────────────────┐
│ ServerNode ── AggregatorEndpoint ── eq-<id>  OnOffLight / PlugIn  │
│                                       │                           │
│   SowelOnOffServer.on/off/toggle ─────┘ (commands only)           │
│        │                                                          │
│        ▼  executeOrder(eqId, "state", true|false,                 │
│                        {kind:"external", channel:"matter"})       │
└────────┼──────────────────────────────────────────────▲───────────┘
         ▼                                              │ endpoint.set({onOff})
  EquipmentManager ─ resolveWireValue → "ON"/"OFF"      │ (state only, no command)
         ▼                                              │
  zigbee2mqtt plugin → zigbee2mqtt/<name>/set {"state":"ON"}
                                                        │
  zigbee2mqtt/<name> {"state":"ON"} → DeviceManager → equipment.data.changed
  zigbee2mqtt/<name>/availability → device status → equipment.status.changed
                                                        │
                                       reachable (BridgedDeviceBasicInformation)
```

Loop avoidance is structural: orders leave only from the command handlers (`on`, `off`, `toggle` of `SowelOnOffServer`; `handleMovement`, `handleStopMovement` of `SowelCoveringServer`); the Sowel→Matter direction only writes attributes through `endpoint.set()`, which matter.js does not route to command handlers. No "ignore next change" flag is needed.

## Components

### New: `src/matter/matter-bridge-manager.ts`

Owns the matter.js `ServerNode`. Responsibilities:

- `start()` / `stop()` driven by the `matter.enabled` setting (and never in shadow mode); creation per the `device-bridge-onoff` example (`ServerNode.create` with `network.port`, `commissioning.{passcode, discriminator}`, `productDescription.deviceType = AggregatorEndpoint.deviceType`, `basicInformation`).
- Builds one endpoint per active exposure: `OnOffLightDevice` / `OnOffPlugInUnitDevice` `.with(BridgedDeviceBasicInformationServer, SowelOnOffServer)`, or `WindowCoveringDevice.with(BridgedDeviceBasicInformationServer, SowelCoveringServer)` (cover type Rollershade / Awning / Unknown for the gate), id `eq-<uuid without dashes>`, `bridgedDeviceBasicInformation.{nodeLabel, productName, serialNumber = equipmentId, uniqueId = equipmentId, reachable}`, initial state from the equipment.
- Subscribes to `equipment.data.changed` (state readings of FR7), `equipment.status.changed`, `equipment.updated` (rename, type, enabled), `equipment.removed`, and the exposure store's changes; adds, updates or closes endpoints accordingly.
- Reads `server.lifecycle.isCommissioned`, `server.state.commissioning.pairingCodes.{qrPairingCode, manualPairingCode}`, `server.state.commissioning.fabrics`, and listens to `lifecycle.commissioned`, `lifecycle.decommissioned`, `lifecycle.online/offline`, `events.commissioning.fabricsChanged` to maintain a `MatterStatus`, emitted as `matter.status.changed`.
- `reset()`: `server.erase()`, new passcode/discriminator, start again.
- Every event handler is wrapped (never throws), per the EventBus rules.

### New: `src/matter/sowel-onoff-server.ts`

`class SowelOnOffServer extends OnOffServer` (pattern of `device-onoff-advanced`):

- `override async on()`: `await sendOrder(true)`, then `await super.on()`.
- `override async off()`: `await sendOrder(false)`, then `await super.off()`.
- `override async toggle()`: reads the Sowel equipment state, `sendOrder(!current)` (unknown → `true`), then sets `onOff` to the sent value. **Never `super.toggle()` towards Sowel, never the string `TOGGLE`.**
- `sendOrder` calls an injected `OrderGateway` (the manager), which calls `equipmentManager.executeOrder`. A `{ success: false }` throws a matter.js `StatusResponseError` with status `Failure`, so the attribute is not changed and the controller reports an error.
- The gateway and the equipment id reach the behavior through its state/options (no module-level singleton), so tests can build an endpoint with a fake gateway.

### New: `src/matter/sowel-covering-server.ts`

`class SowelCoveringServer extends WindowCoveringServer.with(Lift, PositionAwareLift)` (or `Lift` only when the equipment has no position reading), pattern of `device-composed-wc-light`:

- `override async handleMovement(type, reversed, direction, targetPercent100ths)`: **never calls `super.handleMovement()`** (the default jumps the position to the target, as the matter.js doc warns). Maps to the order of spec FR6 through a `CoveringPolicy` chosen per equipment: `ShutterPolicy` (OPEN / CLOSE / position / refusal) or `ImpulseGatePolicy` (reads `gate_state`, sends one impulse or nothing, refuses `unknown`, other percentages and stop).
- `override async handleStopMovement()`: STOP when offered, else failure.
- The target attribute is set to the requested target; the current position only moves when Sowel reports it (FR7).
- Policies are plain classes with a `decide(command, state) → { order } | { noop } | { refuse }` method, unit-tested without a node.

### Value builder: `src/matter/order-values.ts`

The UI's rules, server-side: on/off value from `enumValues` (`EquipmentWidget`), cover value (`ShutterControl`), gate single action (`EquipmentWidget` gate tile), position conversion. One pure module, so the bridge sends exactly what a tap sends, for local and Solite equipments alike (a Solite order reaches the box with alias and value untouched, spec 230 slice C).

### New: `src/matter/matter-exposure-store.ts`

SQLite access to `matter_exposures`, plus the rules of FR3: eligibility, voice-name trimming, 32-byte UTF-8 limit, truncation of the default name on a character boundary, collision check on normalized effective names (NFD, strip diacritics, lowercase). Pure functions for the rules, so they are unit-tested without a node.

### New: `src/matter/matter-codes.ts`

Passcode and discriminator generation (excluding the invalid passcodes listed in the Matter specification: 00000000, 11111111 … 99999999, 12345678, 87654321), persisted in the matter.js storage context `sowel`. QR SVG generation with the existing `qrcode` dependency.

### New: `src/api/routes/matter.ts`

| Method | Path                            | Role  | Body / response                                                                                                                                                                     |
| ------ | ------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/matter`                | admin | `MatterStatus` (below)                                                                                                                                                              |
| PUT    | `/api/v1/matter`                | admin | `{ enabled: boolean }` → `MatterStatus`                                                                                                                                             |
| POST   | `/api/v1/matter/reset`          | admin | → `MatterStatus` (after erase and restart)                                                                                                                                          |
| GET    | `/api/v1/matter/exposures`      | admin | `MatterExposureView[]` (every eligible equipment, exposed or not)                                                                                                                   |
| PUT    | `/api/v1/equipments/:id/matter` | admin | `{ exposed: boolean, voiceName: string \| null }` → `MatterExposureView`; 400 too long, 409 name collision (`{ conflictEquipmentId, conflictName }`), 422 not eligible, 404 unknown |

```ts
interface MatterStatus {
  enabled: boolean;
  state: "disabled" | "starting" | "waiting_pairing" | "paired" | "error";
  error?: string;
  port: number;
  pairing?: { qrPairingCode: string; manualPairingCode: string; qrSvg: string }; // only when not commissioned
  fabrics: { fabricIndex: number; label: string; vendorId: number; vendorName?: string }[];
  exposedCount: number;
  shadowMode: boolean;
}

interface MatterExposureView {
  equipmentId: string;
  equipmentName: string;
  zoneName: string;
  type: "light_onoff" | "switch" | "shutter" | "awning" | "gate";
  annexName?: string; // Solite box the equipment comes from
  warning?: "gate_unconfirmed_voice";
  exposed: boolean;
  voiceName: string | null;
  effectiveName: string;
  truncated: boolean;
  eligible: boolean;
  reachable: boolean;
  collisionWith?: string;
}
```

### Data model

`migrations/050_matter_exposures.sql`:

```sql
CREATE TABLE matter_exposures (
  equipment_id TEXT PRIMARY KEY REFERENCES equipments(id) ON DELETE CASCADE,
  exposed INTEGER NOT NULL DEFAULT 0,
  voice_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

A row exists only once an admin has touched the equipment's Matter row; no row = hidden. Added to the backup's table list. Setting `matter.enabled` in the `settings` table (default absent = `false`).

### Events

```ts
| { type: "matter.status.changed"; status: MatterStatusEvent }  // MatterStatus without `pairing`
| { type: "matter.exposure.changed"; equipmentId: string }
```

Broadcast to admin WebSocket clients (`matter.status.changed`), so the page moves from QR to "paired" live. The event never carries the pairing codes (the bus reaches every plugin): the UI re-reads `GET /api/v1/matter` when it receives it.

### Deployment

- `Dockerfile` / `docker-entrypoint.sh`: nothing Matter-specific; the storage defaults to `<data dir>/matter`, already created and chowned with `data`.
- `docker-compose.yml`: no Matter volume (the state sits under the data volume), and a commented host-network block pointing to the deployment doc (the shipped default stays on the bridge network; the bridge is off by default).
- `.gitignore` and `.dockerignore`: `matter/`.
- Self-update (spec 060) recreates the container through `docker compose up`, so `network_mode: host` and the volume carry over.

## Files changed

| Domain | File                                                                                      | Change                                                                       |
| ------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Deps   | `package.json`, `package-lock.json`                                                       | `@matter/main` 0.18.2 (exact pin)                                            |
| Types  | `src/shared/types.ts`                                                                     | `MatterStatus`, `MatterExposureView`, two `EngineEvent` members              |
| DB     | `migrations/050_matter_exposures.sql`                                                     | New table                                                                    |
| Core   | `src/config.ts`                                                                           | `matter.port`, `matter.storageDir` from env                                  |
| Matter | `src/matter/matter-bridge-manager.ts` (+ test)                                            | New                                                                          |
| Matter | `src/matter/sowel-onoff-server.ts` (+ test)                                               | New                                                                          |
| Matter | `src/matter/sowel-covering-server.ts` (+ test)                                            | New: shutters, awnings, gate                                                 |
| Matter | `src/matter/order-values.ts` (+ test)                                                     | New: UI value rules server-side                                              |
| Matter | `src/matter/matter-exposure-store.ts` (+ test)                                            | New                                                                          |
| Matter | `src/matter/matter-codes.ts` (+ test)                                                     | New                                                                          |
| Boot   | `src/index.ts`                                                                            | Wire the manager after EquipmentManager, `runUnlessShadow`, stop at shutdown |
| Backup | `src/backup/backup-manager.ts`                                                            | `matter_exposures` in the exported tables                                    |
| API    | `src/api/routes/matter.ts` (+ test), `src/api/server.ts`                                  | Routes, registration                                                         |
| WS     | `src/api/websocket.ts`                                                                    | Broadcast `matter.status.changed` to admins                                  |
| UI     | `ui/src/pages/MatterPage.tsx`                                                             | New page                                                                     |
| UI     | `ui/src/components/equipments/MatterExposurePanel.tsx`                                    | Row in the Configuration card                                                |
| UI     | `ui/src/pages/EquipmentDetailPage.tsx`                                                    | Mount the panel for eligible types                                           |
| UI     | `ui/src/App.tsx`, `ui/src/components/layout/admin-nav-items.ts`                           | Route `/matter`, Connections entry                                           |
| UI     | `ui/src/api.ts`, `ui/src/types.ts`, `ui/src/store/`                                       | Client, types, status store fed by WS                                        |
| UI     | `ui/src/i18n/locales/{en,fr}.json`                                                        | Labels, "Matter" order source                                                |
| Deploy | `Dockerfile`, `docker-entrypoint.sh`, `docker-compose.yml`, `.gitignore`, `.dockerignore` | Storage directory and volume                                                 |
| Docs   | see spec Docs Delta                                                                       | EN + FR                                                                      |
