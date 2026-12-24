# Architecture: Spec 244

## Flow

```
Miele cloud
  ├─ GET /v1/devices                 at start and at each reconnection
  ├─ GET /v1/devices/all/events      live stream (SSE)
  └─ GET /v1/devices/{id}/fillingLevels   start, every 30 min, end of cycle
        │
        ▼
sowel-plugin-miele: mapping (pure functions) → upsertFromDiscovery / updateDeviceData
        │
        ▼
Device → `washing_machine` equipment (spec 246) → zone row, panel, dashboard tile
```

No change in Sowel: the type, the categories and the display are spec 246. The plugin needs Sowel 1.102.1.

## Plugin repository: `luca95b/sowel-plugin-miele`

| File                  | Role                                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| `manifest.json`       | id `miele`, icon `WashingMachine`, `sowelVersion` `>=1.102.1`, `connection` |
| `src/index.ts`        | `createPlugin`: settings, OAuth, lifecycle, status detail, level timer      |
| `src/miele-client.ts` | Token refresh (one at a time), requests, event stream with reconnection     |
| `src/mapping.ts`      | Pure functions: status, phase, times, progress, energy difference           |

No runtime dependency: Node's `fetch` reads the event stream.

API base: `https://api.mcs3.miele.com/v1`. Login server: `auth.domestic.miele-iot.com`.

## Files changed in Sowel

| Domain   | File                            | Change                                                               |
| -------- | ------------------------------- | -------------------------------------------------------------------- |
| Specs    | `docs/specs-index.md`, `.fr.md` | Row 244                                                              |
| Registry | `plugins/registry.json`         | `miele` entry with `owner`, `sha256` and `connection`, in its own PR |
