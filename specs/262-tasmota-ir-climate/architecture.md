# Architecture — Spec 262

Everything is in `sowel-plugin-tasmota`. No change to the core: no table, event, endpoint or UI.

## Flow diagram

```
remote ──IR──> bridge ── tele/<topic>/RESULT {IrReceived:{IRHVAC}} ─┐
                                                                    ├─> known state ─> settings
order ─> base state + one field ─> cmnd/<topic>/IRHVAC              │        └─> updateDeviceData
              bridge ── stat/<topic>/RESULT {IRHVAC} ───────────────┘
```

## State kept per bridge

| State   | Content                                            | Lifetime                                                                  |
| ------- | -------------------------------------------------- | ------------------------------------------------------------------------- |
| `known` | Last `IRHVAC` object received, last mode not `Off` | Saved in `integration.tasmota.ir_state.<topic>`, written only on a change |
| `sent`  | Last object sent and not answered yet              | Memory only                                                               |

The base of a command is `sent` if there is one, else `known`. `sent` is dropped when an answer matches it, when the bridge answers with an error, when the remote is used, or after 5 s. An answer to an earlier command updates `known` and leaves `sent` alone.

`Clock`, `SensorTemp` and `iFeel` are not sent back: they describe a moment, not a setting. Every other field is.

## Discovery

- `STATUS11` joins `STATUS` and `STATUS13` in the discovery buffer, so that the relay count can read `StatusSTS`.
- The relay and shutter definition of each device is kept in memory. Recognising an air conditioner calls `upsertFromDiscovery` again with that definition plus the thermostat keys, never with the thermostat keys alone: a partial announcement would delete the unbound ones (spec 109).
- The IR state is read and stored before the « unknown device » branch, so that a first message is not lost.

## Files changed (`sowel-plugin-tasmota`)

| File                    | Change                                                                          |
| ----------------------- | ------------------------------------------------------------------------------- |
| `src/ir-climate.ts`     | New, pure: read an `IRHVAC` object, keys exposed, readings, next object to send |
| `src/tasmota-parser.ts` | Relay count from `StatusSTS`                                                    |
| `src/tasmota-plugin.ts` | `tele/+/RESULT`, state per bridge, vendor kept, orders, discovery buffer        |
| `src/index.ts`          | Settings with `set`, `ir_forget`                                                |
| `manifest.json`         | `ir_forget`, version                                                            |
| `README.md`             | See the docs delta of the spec                                                  |

## Files changed (`sowel`)

| File                                       | Change                                          |
| ------------------------------------------ | ----------------------------------------------- |
| `docs/specs-index.md`, `specs-index.fr.md` | Row 262                                         |
| `plugins/registry.json`                    | Bump after the plugin release, in a separate PR |
