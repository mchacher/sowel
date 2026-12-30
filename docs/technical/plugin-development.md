# Sowel plugin development guide

This guide explains how to create a third-party plugin for Sowel. A plugin is a self-contained integration that can be installed, enabled, disabled, and removed at runtime without restarting the Sowel engine.
{ .sowel-lead }

The `sowel-plugin-weather-forecast` plugin is used as the reference example throughout this document.

## Overview

A Sowel plugin is an ESM (ECMAScript Module) Node.js package that exports a `createPlugin` factory function. When loaded, Sowel injects a `PluginDeps` object providing access to core services (logging, event bus, device management, settings). The plugin uses these dependencies to discover devices, push data updates, and handle orders, exactly like built-in integrations.

Plugins live in the `plugins/` directory at the Sowel root. Each plugin has its own subdirectory containing a `manifest.json` and compiled JavaScript in `dist/`.

**Lifecycle:**

1. Sowel reads the `plugins` database table on startup
2. Sowel copies `plugins/<id>/dist/` to `plugins/<id>/.hot/<timestamp>/` and imports `index.js` from there (ESM)
3. The exported `createPlugin` factory receives `PluginDeps` and returns an `IntegrationPlugin` instance
4. Sowel registers the plugin with the `IntegrationRegistry`
5. If the plugin is configured (`isConfigured()` returns true), Sowel calls `plugin.start()`
6. On disable/uninstall, Sowel calls `plugin.stop()` and unregisters from the registry

## Plugin structure

```
sowel-plugin-my-device/
  manifest.json          # Plugin metadata (required)
  package.json           # Node.js package descriptor ("type": "module")
  tsconfig.json          # TypeScript config (module: "NodeNext")
  dist/
    index.js             # Compiled entry point (ESM)
    index.js.map         # Source map (optional)
  src/
    index.ts             # TypeScript source (not loaded by Sowel)
```

**Key rules:**

- The entry point is always `dist/index.js`, which the loader copies to a fresh `.hot/<timestamp>/` on **every** load, keeping the last two. A plugin that resolves sibling files from `import.meta.url` therefore resolves them inside a directory that will be pruned: read your own files from `deps.pluginDir`, which points at `plugins/<id>/`
- Use **ESM format** (`export { createPlugin }`): Sowel uses dynamic `import()` to load plugins
- Set `"type": "module"` in `package.json`
- Set `"module": "NodeNext"` and `"moduleResolution": "NodeNext"` in `tsconfig.json`
- The `src/` directory is for development only; Sowel never reads it
- Plugin-specific `node_modules/` are isolated from Sowel's dependencies

## Manifest schema

The `manifest.json` file describes the plugin to Sowel. It lives at the root of the plugin directory.

**Example** (from `sowel-plugin-weather-forecast`):

```json
{
  "id": "weather-forecast",
  "name": "Weather Forecast",
  "version": "0.2.0",
  "description": "Weather forecast via Open-Meteo API (free, no API key)",
  "icon": "CloudSun",
  "author": "mchacher",
  "sowelVersion": ">=0.10.0",
  "settings": [
    {
      "key": "polling_interval",
      "label": "Polling interval (minutes)",
      "type": "number",
      "required": false,
      "defaultValue": "30",
      "placeholder": "Min 15, default 30"
    }
  ]
}
```

### Field reference

| Field          | Type                    | Required | Description                                                                                                                                                                                                                                  |
| -------------- | ----------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | string                  | Yes      | Unique plugin identifier. Lowercase with hyphens (e.g. `weather-forecast`). Must match the directory name under `plugins/`, and the `id` of the object `createPlugin` returns: a package whose plugin returns another id is refused at load. |
| `name`         | string                  | Yes      | Human-readable display name shown in the UI.                                                                                                                                                                                                 |
| `version`      | string                  | Yes      | SemVer version (e.g. `0.2.0`). **Must be updated with each release.** See [Versioning](#versioning).                                                                                                                                         |
| `description`  | string                  | Yes      | Short description (one sentence) shown in the plugin store and integrations page.                                                                                                                                                            |
| `icon`         | string                  | Yes      | Lucide icon name (e.g. `CloudSun`, `Camera`), shown on the Connections page. Closed set: the icons the official registry uses, listed in `ui/src/lib/plugin-icons.ts`; any other name shows `Cpu`.                                           |
| `repo`         | string                  | Yes      | GitHub `owner/repo`. Install throws `Package manifest missing 'repo'` without it, and a backup restore reinstalls from it.                                                                                                                   |
| `author`       | string                  | No       | Author name or organization.                                                                                                                                                                                                                 |
| `type`         | string                  | No       | `integration` (default) or `recipe`.                                                                                                                                                                                                         |
| `category`     | string                  | No       | Store category (spec 137). Recipes without one land in "Other" at the bottom of the store, with no error to explain it.                                                                                                                      |
| `sowelVersion` | string                  | No       | SemVer range of compatible Sowel versions (e.g. `>=0.10.0`). Outside the range, the store button is disabled and an update is neither offered nor installed. Sowel 1.109.0 and older do not check it for updates.                            |
| `settings`     | IntegrationSettingDef[] | No       | Array of setting definitions for the UI configuration form. See [Settings](#settings).                                                                                                                                                       |

### What the plugin needs beside it (`requires`, spec 238)

A plugin that works with a program Sowel can install declares it. An administrator then links a [managed service](../user/services.md), and Sowel fills the plugin's own settings and restarts the integration. The plugin reads the same settings as when they are typed: it needs no code.

```json
"requires": [
  {
    "capability": "mqtt-broker",
    "settings": { "url": "mqtt_url", "username": "mqtt_username", "password": "mqtt_password" }
  },
  {
    "capability": "zigbee2mqtt",
    "settings": { "base_topic": "base_topic" },
    "combine": "comma-list"
  }
]
```

| Field        | Description                                                                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capability` | `mqtt-broker` (`url`, `username`, `password`) or `zigbee2mqtt` (`base_topic`).                                                                       |
| `settings`   | Each field of the capability, and the key of the setting it fills. Every key must be declared in `settings`, otherwise the requirement is ignored.   |
| `combine`    | `single` (default) takes one service. `comma-list` takes several and writes their values separated by commas, without moving those already in place. |
| `optional`   | `true` when the plugin can do without it.                                                                                                            |

A Sowel older than this feature ignores the field: there is no need to raise `sowelVersion` for it.

### How it is presented (`connection`, spec 243)

This block holds what an administrator reads about an integration. Every field is optional; without the block, the name and description of the manifest are shown. For a plugin of the registry, write it in its entry of `plugins/registry.json`: it wins over the manifest, and correcting a text needs no release. A plugin installed from a personal source carries it in its manifest.

```json
"connection": {
  "name": { "en": "Acme heating", "fr": "Chauffage Acme" },
  "examples": { "en": "Radiators and thermostats", "fr": "Radiateurs et thermostats" },
  "group": "climate",
  "own": { "en": "Acme gateway", "fr": "Passerelle Acme" },
  "kind": "local",
  "keywords": ["radiator", "radiateur"],
  "settings": {
    "polling_interval": {
      "label": { "en": "Refresh every", "fr": "Relevé toutes les" },
      "unit": { "en": "seconds", "fr": "secondes" },
      "min": 60
    }
  }
}
```

| Field               | Description                                                                                                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `examples`  | What it brings, and a few examples.                                                                                                                                                             |
| `group`             | `devices`, `climate`, `energy`, `weather`, `car` or `security`. Anything else is listed under "Others".                                                                                         |
| `own`               | What one must have before starting.                                                                                                                                                             |
| `account`, `portal` | The account it signs in to, and the host where its credentials are created.                                                                                                                     |
| `keywords`          | Brands and words someone would search for.                                                                                                                                                      |
| `kind`              | How a device comes in: `pairing`, `push` (it sends to the broker by itself), `account` (it is in the maker's account), `local` or `none`.                                                       |
| `menu`              | For `push`: where the broker address is typed, on the device.                                                                                                                                   |
| `guide`             | `how` (one sentence) and `trouble` (what to try when nothing comes).                                                                                                                            |
| `featured`          | Offered in a house that has nothing yet. The maintainer decides.                                                                                                                                |
| `settings`          | Per setting key: `label`, `help`, `unit`, `min`, `max`, `pattern` (the whole value must match, 200 characters at most) and `advanced` (folded). Sowel refuses a new value outside these limits. |

Texts need both `en` and `fr`. A field that is not well formed is left out.

**Fields that do NOT exist in the manifest:** `entry`, `integrationId`, `license`, `repository`. Do not include these. Note `repo` above is required and is a different field from `repository`.

## PluginDeps API reference

When Sowel loads a plugin, it passes a `PluginDeps` object to the `createPlugin` factory function. The plugin reaches all Sowel core services through it.

```typescript
interface PluginDeps {
  logger: Logger;
  eventBus: EventBus;
  settingsManager: SettingsManager;
  deviceManager: DeviceManager;
  pluginDir: string;
  sharedAccess?: SharedAccessApi; // spec 181
}
```

### `logger`

A pino child logger pre-configured with `{ module: "plugin:<pluginId>" }`. Use it for all logging, and never use `console.log`.

```typescript
deps.logger.info({ deviceCount: 5 }, "Devices discovered");
deps.logger.debug({ response }, "API response received");
deps.logger.error({ err }, "Poll failed");
```

**Level guidelines:**

| Level   | Usage                                                             |
| ------- | ----------------------------------------------------------------- |
| `info`  | Significant events: connected, devices discovered, poll completed |
| `debug` | Operational details: API responses, intermediate steps            |
| `trace` | High-volume data: every message, every data point                 |
| `error` | Operation failed, always include `{ err }` with the Error object  |
| `warn`  | Unexpected but handled: retry, fallback, recoverable              |

### `eventBus`

The typed event emitter. Plugins typically emit integration lifecycle events:

```typescript
deps.eventBus.emit({ type: "system.integration.connected", integrationId: "my-plugin" });
deps.eventBus.emit({ type: "system.integration.disconnected", integrationId: "my-plugin" });
```

### `settingsManager`

Read and write settings stored in the SQLite `settings` table. Settings use a **full key** with the `integration.<pluginId>.` prefix.

```typescript
// Read a setting -- returns string | undefined
const interval = deps.settingsManager.get("integration.weather-forecast.polling_interval");

// Read a global Sowel setting (no prefix)
const lat = deps.settingsManager.get("home.latitude");

// Write a setting
deps.settingsManager.set("integration.weather-forecast.last_poll", Date.now().toString());
```

**Important:** `get()` takes the **full key** (e.g. `integration.weather-forecast.polling_interval`) and returns `string | undefined` (not null). Settings declared in your manifest's `settings` array are automatically namespaced by Sowel under `integration.<pluginId>.<key>`.

**Methods:**

| Method        | Signature                                    | Description                             |
| ------------- | -------------------------------------------- | --------------------------------------- |
| `get`         | `(key: string) => string \| undefined`       | Get a single setting by its full key    |
| `set`         | `(key: string, value: string) => void`       | Set a single setting                    |
| `getByPrefix` | `(prefix: string) => Record<string, string>` | Get all settings starting with a prefix |
| `setMany`     | `(entries: Record<string, string>) => void`  | Set multiple settings at once           |

### `deviceManager`

Manage devices discovered by your plugin. Three main methods are used:

| Method                | Signature                                                                                | Description                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `upsertFromDiscovery` | `(integrationId: string, source: string, discovered: DiscoveredDevice) => void`          | Create or update a device from discovery data                                                                       |
| `updateDeviceData`    | `(integrationId, sourceDeviceId, payload, sourceTimestamp?) => void`                     | Push new data values. Pass `sourceTimestamp` (epoch **seconds**) when the reading is not for now, see below.        |
| `updateDeviceStatus`  | `(integrationId: string, sourceDeviceId: string, status: "online" \| "offline") => void` | Reflect device availability (mandatory, see [Device availability contract](#device-availability-contract-spec-116)) |

See [Device Discovery](#device-discovery) and [Device Data Updates](#device-data-updates) for detailed usage.

`sourceTimestamp` is in **seconds** since the epoch, not milliseconds: InfluxDB is written with
precision `"s"` (`src/core/influx-client.ts`), so `Date.now()` lands thousands of years away. It
applies to every key of the payload, so send timestamped keys in their own call. A timestamped
value skips the history writer's deduplication, and a second write with the same alias and
timestamp overwrites the first: this is how a plugin keeps one point per period and updates it
while the period is open (`sowel-plugin-legrand-energy` for 30-minute energy windows,
`sowel-plugin-rain-gauge` for hourly rain).

**Rain follows this per-hour contract.** A `rain` data point (category `rain`), and any timestamped point of
the `rain` category, is the total of one clock hour, sent with `sourceTimestamp` = the start of that hour, and resent while the hour is open. The history
sums those hours per hour or per local day. A point for an hour that is already over (a late poll, a
corrected total, a backfill) is written straight to the hourly buckets, since the hourly downsample never
reads a past hour again: a plugin can backfill rain up to a year back (`sowel-plugin-netatmo-weather` does,
from Netatmo's own hourly totals). Do not publish a raw sample (rain over the last few minutes) as `rain`:
the history would take it for the hour's total.

The other rain keys are live values, not historized by default (`history-defaults.ts`), and each has one meaning
whatever the source:

| Key           | Meaning                                              | Used by                                                               |
| ------------- | ---------------------------------------------------- | --------------------------------------------------------------------- |
| `sum_rain_1`  | Rain over the rolling last hour                      | `rain_1h`, the weather panel                                          |
| `sum_rain_24` | Rain over the **rolling** last 24 hours              | `rain_24h` (which `auto-watering` skips on), "Rolling 24 h" in the UI |
| `rain_today`  | Rain since **local midnight**, back to 0 at midnight | "Rain today", the rain gauge tile's headline                          |

Map your source's fields to these meanings, not to their names: Netatmo's `sum_rain_24` is the rain since
midnight, so the Netatmo plugin publishes it as `rain_today` and sums its hourly totals into `sum_rain_24`
(#1037). Leave a key out rather than fill it with a different meaning: without `sum_rain_24`,
Sowel sums the hourly `rain` series of the last 24 hours into `rain_24h`. Without `sum_rain_1`, `rain_1h` is
only the rain since the top of the hour: publish a true rolling hour if your source has one.

!!! warning "A new data point does not reach existing equipments on its own"

    Adding a key to `DiscoveredDevice.data` creates the `device_data` row at the
    next discovery, but auto-binding only ever runs when an **equipment is
    created** or given another device. Every equipment already bound to that device keeps the bindings
    it had, so the new value is live on the device and invisible on the
    equipment.

    This is deliberate: rebuilding bindings automatically would put back the
    ones the owner deleted on purpose, and would silently change the shape of an
    equipment they configured by hand. The owner picks the new values up from
    the equipment's **Bindings** section, which reports what is missing and
    offers it as a checklist.

    When you publish a plugin release that adds data points, say
    so in the release notes, and expect existing installations to need one
    click per equipment. Renaming an existing key is worse than adding one: the
    old key's binding keeps pointing at a row nothing updates any more, so
    prefer adding alongside and deprecating.

## Device availability contract (spec 116)

**Mandatory.** Every plugin MUST keep `device.status` truthful: it is the single source of truth Sowel relies on to derive equipment availability (`online` / `degraded` / `offline`), to drive UI badges, and to exclude offline equipments from zone aggregations.

### What to call

- `deviceManager.updateDeviceStatus(integrationId, sourceDeviceId, "online")` when the device starts responding (LWT topic flips to `online`, polling succeeds again, bridge reconnects, etc.).
- `deviceManager.updateDeviceStatus(integrationId, sourceDeviceId, "offline")` when the device stops responding (LWT topic flips to `offline`, polling times out N times, plugin disconnects from its broker/cloud, bridge availability changes, etc.).

Both calls are idempotent: emitting the same status twice in a row is cheap and does not re-emit events. Set the status as soon as you observe the transition; Sowel debounces downstream propagation.

### Examples by transport

| Transport                        | Source of truth                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| MQTT (Tasmota, Shelly, somfyrts) | LWT topic (`tele/<root>/LWT` payload `Online`/`Offline`)                                                                       |
| Zigbee2MQTT                      | `<friendlyName>/availability` topic (retained, `online`/`offline`)                                                             |
| Cloud polling                    | After N consecutive HTTP failures, call `updateDeviceStatus(..., "offline")`. Reset to `"online"` on the next successful poll. |
| Socket.IO / WebSocket            | `disconnect` event → mark offline; `connect` event → mark online                                                               |
| Custom heartbeat                 | Internal timer: no heartbeat received past timeout → mark offline                                                              |

### Why this matters

Plugins that do not maintain `device.status` leave their devices stuck at `online` indefinitely, which makes equipments appear functional in the UI when they are not. This happened in v1.13: a Shelly Pro 3EM was powered off for 30+ minutes, and the Live Energy page kept displaying the last known value as if it was live, because the plugin had not yet been wired to the LWT topic.

An audit on a 96-device production instance (2026-05-24) found 24 devices stuck at `online` with `lastSeen` between 1 hour and 49 days: every one of those is a missed `updateDeviceStatus("offline")` call in the upstream plugin.

### Limitations Sowel core does NOT compensate for

Sowel core does **not** add a generic `device.lastSeen > timeout` watchdog on top of plugin-reported status. Battery-powered Zigbee endpoints (PIR, contact, water-leak) can legitimately stay silent for days without being offline, and any generic timeout produces too many false positives. The contract above is the only mechanism. Plugins that cannot meet it (fire-and-forget LoRa receivers, etc.) should consider implementing their own staleness logic and calling `updateDeviceStatus("offline")` on their own terms.

### `pluginDir`

Absolute path to the plugin's installed directory (e.g. `/app/plugins/weather-forecast`). Use this for reading local files or storing plugin-specific data.

```typescript
import { resolve } from "node:path";
const cachePath = resolve(deps.pluginDir, "cache.json");
```

**Note:** There is no `mqttConnector` in `PluginDeps`. If your plugin needs MQTT, use the `mqtt` npm package directly as a plugin dependency.

### `sharedAccess` (spec 181, optional)

This service is present on an engine with shared access, and bound to your plugin's id. It lets a
plugin, typically a booking system connector, create keys for the people it knows about, **without ever choosing what
they open**: the owner writes **profiles** (gates, dates, hours, code or not) and grants each to one
plugin. Test for it before use, and expect `SharedAccessDisabledError` while the owner has the
feature off.

```typescript
interface SharedAccessApi {
  /** The profiles granted to this plugin — names only, never the gates. */
  profiles(): Array<{ id: string; name: string; isDefault: boolean; complete: boolean }>;
  /** One stay, one key. Idempotent on externalId, which names a stay, never a person. */
  upsert(
    externalId: string,
    input: { profileId?: string; label: string; from: string | null; until: string },
  ): { id: string; code: string | null; invitationUrl: string | null };
  revoke(externalId: string): void;
  list(): Array<{
    externalId: string;
    state: string;
    code: string | null;
    invitationUrl: string | null;
  }>;
}
```

- `from` / `until` are a date **and** an hour on the house's clock (`"2026-10-03T16:00"`) or ISO.
  `until` is required (`NoEndError`): a plugin cannot make a key that never ends. The core ends it on
  its own, whether your plugin is running or not.
- Without `profileId`, the **default profile** is used, provided the owner granted it to your plugin
  (`UnknownProfileError` otherwise). While that profile lists no gate, you get
  `ProfileIncompleteError` and nothing is created: retry on your next pass and say so on your plugin's page.
- A replayed `upsert` changes nothing. A later one updates the label and the dates, never the gates,
  and never takes back what the owner widened.
- Another plugin's accesses and profiles do not exist for yours.
- **The owner's revocation wins over your feed.** An `upsert` on a stay the owner revoked throws
  `revoked` and changes nothing. If the owner deleted the access, Sowel keeps a tombstone for your
  `externalId` (for a year), so replaying that stay also throws `revoked` and creates nothing. Tell
  your users the key was withdrawn in Sowel; do not retry under a new `externalId`.

Every error is a `SharedAccessError` carrying a `code` (and the `statusCode` the owner's API
would use):

| `code`               | Class                       | When                                                                     |
| -------------------- | --------------------------- | ------------------------------------------------------------------------ |
| `disabled`           | `SharedAccessDisabledError` | The owner has the feature off. Nothing is created.                       |
| `unknown_profile`    | `UnknownProfileError`       | The profile (or the default one) is not granted to your plugin.          |
| `profile_incomplete` | `ProfileIncompleteError`    | The profile lists no gate yet. Nothing is created; retry later.          |
| `no_end`             | `NoEndError`                | `until` is missing: a plugin's key always ends.                          |
| `revoked` (409)      | `SharedAccessError`         | The owner revoked or deleted this stay's access. Nothing is (re)created. |

```typescript
if (deps.sharedAccess) {
  const invitation = deps.sharedAccess.upsert(`stay-${stay.id}`, {
    label: stay.guestName,
    from: `${stay.arrival}T16:00`,
    until: `${stay.departure}T11:00`,
  });
  // send invitation.code and invitation.invitationUrl through your own channel
}
```

## Plugin scoping (spec 111)

Since Sowel v1.11.0, the three mutable services in your `PluginDeps` are unconditionally wrapped in scoped Proxies. The `PluginDeps` shape and method signatures have not changed, so **you do not need to change your plugin code**, but the runtime enforces four invariants:

### 1. Settings are scoped to your plugin

```ts
// ✅ Allowed — your own integration prefix
const refreshToken = deps.settingsManager.get(`integration.${INTEGRATION_ID}.refresh_token`);
deps.settingsManager.set(`integration.${INTEGRATION_ID}.refresh_token`, "new-value");

// ✅ Allowed — explicit global keys (home location, timezone)
const lat = deps.settingsManager.get("home.latitude");

// ❌ Returns undefined + warn log — you cannot read another plugin's settings
const stolen = deps.settingsManager.get("integration.another-plugin.refresh_token");

// ❌ Throws — you cannot write to keys you do not own
deps.settingsManager.set("integration.another-plugin.x", "evil");

// ❌ Returns empty — broad reads are denied
deps.settingsManager.getAll();
deps.settingsManager.getByPrefix("integration.");
```

If your plugin legitimately needs to read another global setting, request its addition to `GLOBAL_READABLE_KEYS` in `src/plugins/scoped-deps.ts` via a PR against the Sowel core repo.

### 2. Events are limited to a small whitelist

You can only emit these types:

- `system.integration.connected` / `system.integration.disconnected`
- `system.alarm.raised` / `system.alarm.resolved`

Any other type is silently dropped with a `warn` log. Domain events (`device.data.updated`, `equipment.data.changed`, etc.) are emitted by Sowel's managers in reaction to your calls (`deviceManager.updateDeviceData`, etc.); you should never need to emit them directly.

If you set `integrationId` on a `system.integration.*` event, it must match your own plugin id. An event in another plugin's name is dropped.

### 3. Device mutations are forced to your ownership

```ts
// ✅ Allowed — your own integration id
deps.deviceManager.updateDeviceData(INTEGRATION_ID, sourceDeviceId, { state: "on" });
deps.deviceManager.upsertFromDiscovery(INTEGRATION_ID, "zigbee2mqtt", discovered);

// ❌ Throws — you cannot touch another integration's devices
deps.deviceManager.updateDeviceData("another-plugin", "x", { state: "on" });
deps.deviceManager.migrateIntegrationId("old-id", "another-plugin");

// ❌ Throws — admin actions are not available to plugins
deps.deviceManager.update(deviceId, { name: "renamed" });
deps.deviceManager.delete(deviceId);
```

Read methods (`getAll`, `getById`, `getDeviceData`, `getDeviceDataValue`, `logSummary`) pass through unchanged; reading another integration's devices is allowed (rare but legitimate, e.g. a pool plugin reading a weather equipment).

### 4. Errors in lifecycle methods are confined

A throw in `getStatus()`, `isConfigured()`, `getSettingsSchema()`, `getPollingInfo()`, `getStatusDetail()`, `getOAuthUrl()` is **logged with your plugin id** and replaced by a safe default (`undefined`, `"error"`, `false`, `[]`, `null`). The Sowel core keeps running.

A throw in `start()`, `stop()`, `executeOrder()`, `handleOAuthCallback()`, `refresh()` or `pairing.open()` / `close()` is still logged but **rethrown** because the caller (registry, recipe engine, the admin waiting for an answer) needs to react. The message is the reason a caller of the API gets: write it for a person.

You are free to throw inside any lifecycle method without worrying about taking down Sowel.

### Where the Proxy throws rather than degrades

These calls fail loudly, because a silent `undefined` would hide a real mistake:

| Call                                                                              | Throws when                                                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `settingsManager.setMany()`                                                       | **any** key in the batch is outside `integration.<your-id>.*`. The whole batch is refused, not just that key |
| `settingsManager.getMqttConfig()` / `getZ2mConfig()`                              | your plugin id is not `zigbee2mqtt`. These are not general helpers                                           |
| `deviceManager.markRemoved()` / `removeStaleDevices()` / `migrateIntegrationId()` | the device is not yours                                                                                      |

Two more effects of the wrapper:

- A call taking over a second logs `Slow plugin call` with your id, every time. A polling loop that blocks will fill the log.
- The object Sowel wraps is a fresh literal of the interface methods. Anything else your class exposes, and its identity, does not survive the wrapper. Omitting one of the six mandatory methods fails the load with `Cannot read properties of undefined (reading 'bind')`.

### What the Proxy does not protect against

The soft isolation does not block:

- Direct `import("better-sqlite3")` and reading `data/sowel.db`
- Reading `process.env`
- Infinite loops or memory leaks
- Prototype pollution (`Object.prototype.X = ...`)
- Arbitrary `fetch()` / outbound network calls
- `process.exit()`

These would require hard isolation via worker threads (a future Sowel spec). For now, plugin authors must follow the spirit of the contract: only access your own settings, only emit your own events, only mutate your own devices.

## IntegrationPlugin interface

The `createPlugin` factory must return an object implementing the `IntegrationPlugin` interface:

```typescript
interface IntegrationPlugin {
  readonly id: string; // Unique integration ID (must match manifest.id)
  readonly name: string; // Human-readable name
  readonly description: string; // Short description for the UI
  readonly icon: string; // Lucide icon name, from the set in ui/src/lib/plugin-icons.ts

  getStatus(): IntegrationStatus;
  isConfigured(): boolean;
  getSettingsSchema(): IntegrationSettingDef[];
  start(options?: { pollOffset?: number }): Promise<void>;
  stop(): Promise<void>;
  executeOrder(device: Device, orderKey: string, value: unknown): Promise<void>;
  refresh?(): Promise<void>;
  getPollingInfo?(): { lastPollAt: string; intervalMs: number } | null;
  getStatusDetail?(): string | null;
  readonly pairing?: PairingControl;
}

/** For an integration whose devices have to be let in, such as a radio network. */
interface PairingControl {
  open(seconds: number, network?: string): Promise<void>; // resolves once it is really open
  close(): Promise<void>;
  state(): { open: boolean; secondsLeft: number; joining: number; networks?: string[] };
}

type IntegrationStatus = "connected" | "disconnected" | "not_configured" | "error";
```

### Method reference

| Method                  | Required | Description                                                                                                                                                                                                              |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getStatus()`           | Yes      | Return the current connection status. Return `"not_configured"` if `isConfigured()` is false.                                                                                                                            |
| `isConfigured()`        | Yes      | Return true if all required settings are present. Sowel only calls `start()` when this is true.                                                                                                                          |
| `getSettingsSchema()`   | Yes      | Return the settings form definition (same as manifest `settings`).                                                                                                                                                       |
| `start(options?)`       | Yes      | Start the integration. `pollOffset` is provided by Sowel to stagger multiple polling plugins.                                                                                                                            |
| `stop()`                | Yes      | Stop gracefully: cancel timers, close connections.                                                                                                                                                                       |
| `executeOrder()`        | Yes      | Execute a command on a device. Throw an error if the plugin does not support orders.                                                                                                                                     |
| `refresh()`             | No       | Force an immediate data refresh (e.g. re-poll the cloud API). Called from the UI refresh button.                                                                                                                         |
| `getPollingInfo()`      | No       | Return last poll timestamp and interval. **Implement it if you poll**, see the warning below.                                                                                                                            |
| `getStatusDetail()`     | No       | One short sentence saying why you are not connected and what to check. Shown under the status.                                                                                                                           |
| `getOAuthUrl()`         | No       | Return the authorization URL. Implementing it is what makes the OAuth button appear. The core replaces any `state` parameter of the URL with its own single-use one and checks it on the callback: do not rely on yours. |
| `handleOAuthCallback()` | No       | Exchange the callback code for tokens.                                                                                                                                                                                   |

!!! tip "`pairing`: adding a device from Sowel"

    With it, **Add a device** on the integration's page opens the search itself. Without it, the page sends the user to the interface of the service that pairs. `open()` is called with 254 seconds at most and rejects with the reason when nobody was let in. `close()` is called when the panel closes, even while `open()` has not answered yet. `state()` is read every two seconds and must answer from memory: `joining` counts the devices seen but not described yet, and `networks` lists the networks to choose from when there are several, the default first. A device that has joined is announced with `upsertFromDiscovery()`, like any other. The plugin's manifest entry in the registry carries `connection.kind: "pairing"`.

!!! warning "Polling plugins: implement `getPollingInfo()`"

    Since spec 141, Sowel watches every order it dispatches and expects the equipment to report
    the ordered value within 30 s. For a polling plugin the value cannot move before the next
    poll, so without `getPollingInfo()` **every order you execute raises a system alarm and a
    push notification** about 30 s later. With it, the window stretches to twice your poll
    interval.

    The same mechanism can call `executeOrder()` again on its own, once, when a device comes
    back online within the hour. **Orders must be idempotent.**

## Creating a plugin step by step

### 1. Initialize the project

```bash
mkdir sowel-plugin-my-device
cd sowel-plugin-my-device
npm init -y
npm install -D typescript
```

Edit `package.json` and set `"type": "module"`:

```json
{
  "name": "sowel-plugin-my-device",
  "version": "0.1.0",
  "description": "Sowel plugin: My Device integration",
  "type": "module",
  "main": "dist/index.js",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch"
  },
  "devDependencies": {
    "typescript": "^5.5.0"
  }
}
```

### 2. Configure TypeScript

Create `tsconfig.json` with the `NodeNext` module format:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "declaration": true,
    "sourceMap": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

### 3. Define local type interfaces

Plugins do **not** import from Sowel source code. Instead, define local interfaces matching the `PluginDeps` shape. This keeps the plugin fully decoupled.

```typescript
// src/index.ts -- local type definitions

interface Logger {
  child(bindings: Record<string, unknown>): Logger;
  info(obj: Record<string, unknown>, msg: string): void;
  info(msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  warn(msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
  error(msg: string): void;
  debug(obj: Record<string, unknown>, msg: string): void;
  debug(msg: string): void;
}

interface EventBus {
  emit(event: unknown): void;
}

interface SettingsManager {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

interface DiscoveredDevice {
  ieeeAddress?: string;
  friendlyName: string;
  manufacturer?: string;
  model?: string;
  powerSource?: "battery" | "mains" | "dc" | "unknown";
  data: {
    key: string;
    type: string;
    category: string;
    unit?: string;
  }[];
  orders: {
    key: string;
    type: string;
    category?: OrderCategory;
    min?: number;
    max?: number;
    step?: number;
    enumValues?: string[];
    unit?: string;
    valueOn?: string | number | boolean;
    valueOff?: string | number | boolean;
  }[];
}

interface DeviceManager {
  upsertFromDiscovery(integrationId: string, source: string, discovered: DiscoveredDevice): void;
  updateDeviceData(
    integrationId: string,
    sourceDeviceId: string,
    payload: Record<string, unknown>,
    sourceTimestamp?: number,
  ): void;
}

interface Device {
  id: string;
  integrationId: string;
  sourceDeviceId: string;
  name: string;
  manufacturer?: string;
  model?: string;
}

interface PluginDeps {
  logger: Logger;
  eventBus: EventBus;
  settingsManager: SettingsManager;
  deviceManager: DeviceManager;
  pluginDir: string;
}

type IntegrationStatus = "connected" | "disconnected" | "not_configured" | "error";

interface IntegrationSettingDef {
  key: string;
  label: string;
  type: "text" | "password" | "number" | "boolean";
  required: boolean;
  placeholder?: string;
  defaultValue?: string;
}

interface IntegrationPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  getStatus(): IntegrationStatus;
  isConfigured(): boolean;
  getSettingsSchema(): IntegrationSettingDef[];
  start(options?: { pollOffset?: number }): Promise<void>;
  stop(): Promise<void>;
  executeOrder(device: Device, orderKey: string, value: unknown): Promise<void>;
  refresh?(): Promise<void>;
  getPollingInfo?(): { lastPollAt: string; intervalMs: number } | null;
  getStatusDetail?(): string | null;
}
```

### 4. Implement the plugin

Below the type definitions, implement your plugin class and export the factory:

```typescript
const PLUGIN_ID = "my-device";
const SETTINGS_PREFIX = `integration.${PLUGIN_ID}.`;
const SOURCE_DEVICE_ID = "My Device"; // Must match friendlyName in DiscoveredDevice

class MyDevicePlugin implements IntegrationPlugin {
  readonly id = PLUGIN_ID;
  readonly name = "My Device";
  readonly description = "Integration with My Device API";
  readonly icon = "Cpu";

  private logger: Logger;
  private settingsManager: SettingsManager;
  private deviceManager: DeviceManager;
  private eventBus: EventBus;

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPollAt: string | null = null;
  private pollIntervalMs = 300_000;
  private status: IntegrationStatus = "disconnected";

  constructor(deps: PluginDeps) {
    this.logger = deps.logger.child({ module: PLUGIN_ID });
    this.settingsManager = deps.settingsManager;
    this.deviceManager = deps.deviceManager;
    this.eventBus = deps.eventBus;
  }

  getStatus(): IntegrationStatus {
    if (!this.isConfigured()) return "not_configured";
    return this.status;
  }

  isConfigured(): boolean {
    return !!this.settingsManager.get(`${SETTINGS_PREFIX}api_url`);
  }

  getSettingsSchema(): IntegrationSettingDef[] {
    return [
      {
        key: "api_url",
        label: "API URL",
        type: "text",
        required: true,
        placeholder: "http://192.168.1.50/api",
      },
      {
        key: "polling_interval",
        label: "Polling interval (seconds)",
        type: "number",
        required: false,
        defaultValue: "300",
      },
    ];
  }

  getPollingInfo(): { lastPollAt: string; intervalMs: number } | null {
    return { lastPollAt: this.lastPollAt ?? "", intervalMs: this.pollIntervalMs };
  }

  async start(options?: { pollOffset?: number }): Promise<void> {
    if (!this.isConfigured()) {
      this.status = "not_configured";
      return;
    }

    // Read polling interval from settings
    const rawInterval = parseInt(
      this.settingsManager.get(`${SETTINGS_PREFIX}polling_interval`) ?? "300",
      10,
    );
    this.pollIntervalMs = Math.max(60_000, (isNaN(rawInterval) ? 300 : rawInterval) * 1000);

    await this.poll();
    this.schedulePoll(options?.pollOffset ?? 0);

    this.status = "connected";
    this.eventBus.emit({ type: "system.integration.connected", integrationId: this.id });
    this.logger.info({ pollIntervalMs: this.pollIntervalMs }, "Plugin started");
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.status = "disconnected";
    this.eventBus.emit({ type: "system.integration.disconnected", integrationId: this.id });
    this.logger.info("Plugin stopped");
  }

  async executeOrder(_device: Device, _orderKey: string, _value: unknown): Promise<void> {
    throw new Error("My Device plugin does not support orders");
  }

  async refresh(): Promise<void> {
    await this.poll();
  }

  // --- Polling ---

  private async poll(): Promise<void> {
    try {
      // 1. Fetch data from your API
      // const data = await this.fetchData();

      // 2. Upsert device definition
      this.deviceManager.upsertFromDiscovery(PLUGIN_ID, PLUGIN_ID, {
        friendlyName: SOURCE_DEVICE_ID,
        manufacturer: "My Company",
        model: "Sensor v2",
        data: [
          { key: "temperature", type: "number", category: "temperature", unit: "°C" },
          { key: "humidity", type: "number", category: "humidity", unit: "%" },
        ],
        orders: [],
      });

      // 3. Update device data values
      this.deviceManager.updateDeviceData(PLUGIN_ID, SOURCE_DEVICE_ID, {
        temperature: 21.5,
        humidity: 45,
      });

      this.lastPollAt = new Date().toISOString();
      this.logger.info("Poll complete");
    } catch (err) {
      this.logger.error({ err }, "Poll failed");
      throw err;
    }
  }

  private schedulePoll(offsetMs: number): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const delay = offsetMs > 0 ? offsetMs : this.pollIntervalMs;
    this.pollTimer = setTimeout(async () => {
      try {
        await this.poll();
      } catch {
        /* already logged */
      }
      this.schedulePoll(0);
    }, delay);
  }
}

// ============================================================
// Plugin factory -- this is the entry point Sowel calls
// ============================================================

export function createPlugin(deps: PluginDeps): IntegrationPlugin {
  return new MyDevicePlugin(deps);
}
```

### 5. Build

```bash
npx tsc
```

This produces `dist/index.js` (ESM) ready for Sowel to load.

### 6. Create the manifest

Create `manifest.json` at the plugin root:

```json
{
  "id": "my-device",
  "name": "My Device",
  "version": "0.1.0",
  "description": "Integration with My Device API",
  "icon": "Cpu",
  "author": "Your Name",
  "sowelVersion": ">=0.10.0",
  "settings": [
    {
      "key": "api_url",
      "label": "API URL",
      "type": "text",
      "required": true,
      "placeholder": "http://192.168.1.50/api"
    },
    {
      "key": "polling_interval",
      "label": "Polling interval (seconds)",
      "type": "number",
      "required": false,
      "defaultValue": "300"
    }
  ]
}
```

### 7. Test locally

Symlink the plugin directory into Sowel's `plugins/` directory:

```bash
# From the Sowel root
ln -s /path/to/sowel-plugin-my-device plugins/my-device
```

Then manually register it in the database (Sowel auto-loads from the `plugins` table):

```bash
# Using the Sowel API to install from a local path, or manually:
sqlite3 data/sowel.db "INSERT INTO plugins (id, version, enabled, installed_at, manifest) VALUES ('my-device', '0.1.0', 1, datetime('now'), readfile('plugins/my-device/manifest.json'));"
```

Start Sowel. It detects and loads the plugin automatically. Check the logs for your plugin's output:

```
[info] plugin:my-device -- Plugin started
```

## Device discovery

When your plugin detects devices (from an API, MQTT, or local scan), register them with `deviceManager.upsertFromDiscovery()`.

### Signature

```typescript
deviceManager.upsertFromDiscovery(
  integrationId: string,     // Your plugin ID (e.g. "weather-forecast")
  source: DeviceSource,      // Where the device came from: typically your plugin ID. An open union
                             // (issue #937): the listed values are the ones the core has labels for.
  discovered: DiscoveredDevice,
): void;
```

### DiscoveredDevice format

```typescript
interface DiscoveredDevice {
  ieeeAddress?: string; // Optional hardware address; 0x + 16 hex digits identifies the device across a rename
  friendlyName: string; // Unique device name -- used as sourceDeviceId for data updates
  manufacturer?: string; // Device manufacturer
  model?: string; // Device model
  powerSource?: "battery" | "mains" | "dc" | "unknown"; // Spec 143 -- omit when unknown; feeds the low-battery monitor
  data: {
    // Data points this device exposes
    key: string; // Data point key (e.g. "temperature", "j1_condition")
    type: string; // "number" | "boolean" | "text" | "enum"
    category: string; // What it means: see the category reference
    unit?: string; // Unit of measurement (e.g. "°C", "%", "km/h")
  }[];
  orders: {
    // Commands this device accepts
    key: string; // Order key (e.g. "set_monitoring")
    type: string; // Value type: "boolean" | "number" | "enum" | "text"
    category?: string; // Order category — how bindings resolve this order (spec 110)
    min?: number; // For numeric orders: minimum value
    max?: number; // For numeric orders: maximum value. A set_brightness order's min/max is
    //               the dimmer's scale in the UI; Zigbee's 0–254 only when none is declared (#933)
    step?: number; // For numeric orders: resolution, > 0 (e.g. 0.1 for a setpoint); setpoint steppers use it, else 0.5 (spec 236)
    enumValues?: string[]; // For enum orders: allowed values
    unit?: string; // Unit (e.g. "°C")
    valueOn?: string | number | boolean; // For boolean orders: wire value for true (e.g. "ON")
    valueOff?: string | number | boolean; // For boolean orders: wire value for false (e.g. "OFF")
  }[];
}
```

**Boolean orders and wire values.** If the device does not accept JSON booleans on the wire (Zigbee2MQTT `binary` exposes expect `"ON"`/`"OFF"`, some locks expect `"LOCK"`/`"UNLOCK"`), declare `valueOn`/`valueOff` at discovery time. The core order dispatcher then maps boolean-ish values (`true`/`false`, `"on"`/`"off"`, `"true"`/`"false"`, `1`/`0`, and the wire values themselves case-insensitively) onto the declared wire representation before calling your `executeOrder()`, which can stay a pass-through. Orders without `valueOn`/`valueOff` receive the caller's value untouched.

**Categories** (spec 268). The category says what a point means, and Sowel reads the point by the rules of that category. Type, unit, direction and values are listed in the [category reference](data-model/devices.md#data-categories). Sowel converts nothing: convert to the unit of the reference in your plugin. These rules are easy to miss:

- **A contact is `true` when it is closed.** `contact_door` and `contact_window` say that the contact is made, as Zigbee does. If your protocol says `true` for open, invert it.
- **A position of 100 is a fully open shutter, 0 is a fully closed one**, for `shutter_position` and for the order `set_shutter_position`, and the same for a door, a window or a pool cover. If your protocol counts how far it is closed, publish `100 - value` and convert the order back. An awning at 100 is extended, and its motor goes the other way: `OPEN` retracts it, to 0, and `CLOSE` extends it, to 100.
- **`energy` is an increment in Wh**: the energy since your previous report, never the meter's total. Sowel adds the reports up. Keep the last total you read and publish the difference. When a counter that can only rise goes down, it was reset: publish nothing and start again from the new total. Give the total itself the category `generic` if it is worth showing, or the keys `energy_forward` (imported) and `energy_reverse` (exported) under `energy`, the only two totals Sowel accepts there.
- **`power` and `energy` are signed on a grid meter**: positive when the house imports, negative when it exports. With two counters, publish the import's difference minus the export's. With one net counter that runs backwards when the house exports, a decrease is an export: publish it as a negative `energy`, and take only a fall no export could explain for a reset. A production meter publishes what it produces as positive.
- **A brightness in % needs its range**: declare `min: 0` and `max: 100` on the `set_brightness` order. Sowel reads the level on the order's scale, and on 0 to 254 when the order gives none, so 100 % would show as 39 %.

When it discovers a device, Sowel checks the declaration against the reference and only logs the differences, once per point: a warning when it ignores the point or reads it wrong, a `debug` line when the point is outside the reference and still works. Nothing is refused or changed.

**Pilot-wire modules** (spec 217). A module that carries the order of a French pilot wire publishes it as an `enum` data point of category `pilot_wire_mode` and an `enum` order of category `set_pilot_wire_mode`, whatever the key. Translate your protocol's values to `comfort`, `comfort_minus_1`, `comfort_minus_2`, `eco`, `frost_protection`, `off`, in the payloads, the orders and `enumValues`, and declare only the modes the module accepts. A plain relay on a pilot wire stays a relay: Sowel owns its ON = eco convention.

**Temperature and humidity** (spec 245). `temperature` and `humidity` mean the air inside a room, and nothing else: the zone averages every reading of these two categories, whatever its key. Declare anything else under its own category: `temperature_outdoor`, `temperature_water`, `temperature_soil`, `temperature_device` (a chip, an inverter), `humidity_outdoor`, `humidity_soil`. Use `temperature_other` or `humidity_other` when none fits. When your protocol does not say where the probe is, declare `temperature`: the owner can correct it on the equipment's page.

**On or off** (spec 264). Whatever the equipment (a lamp, a relay, a pump, a TV, an air conditioner), on or off is `on_off_state`, the order that switches it is `toggle_power`, and `power` is always a number of watts. Before Sowel 1.109.0, a relay was `light_state` and `light_toggle`, and some devices published a boolean `power`: Sowel still renames them when it discovers a device, so an older plugin keeps working. A plugin that publishes `on_off_state` must declare `"sowelVersion": ">=1.109.0"`, because an older Sowel does not know that name.

**One category per notion** (spec 271). A category says what a point is, and never repeats the equipment. The [contracts](data-model/contracts.md) say which categories each equipment type takes: check there that yours will be used. A plugin that publishes one of the current names below must declare `"sowelVersion": ">=1.110.0"`. Sowel still renames the former ones when it discovers a device, so an older plugin keeps working.

| Current             | What it is                                        | Before Sowel 1.110.0                     |
| ------------------- | ------------------------------------------------- | ---------------------------------------- |
| `temperature_water` | The water of a tank, a circuit or a pool          | `pool_water_temperature`                 |
| `setpoint`          | A target temperature, a room's or a pool's        | `pool_temperature_setpoint`              |
| `set_setpoint`      | The order that sets it                            | `set_pool_temperature_setpoint`          |
| `battery_level`     | The charge of a car or a home battery             | `ev_battery_level`, `home_battery_level` |
| `session_energy`    | The energy of a cycle or a charging session       | `cycle_energy`, `ev_session_energy`      |
| `wake`              | The order that wakes a car or a display           | `ev_wake`, `display_wake`                |
| `opening_state`     | Whether a gate, a cover, a door is open, in words | `gate_state`, `cover_state`              |
| `operation_mode`    | The mode of a pool heat pump, a thermostat's too  | `appliance_state` on a pool heat pump    |
| `water_flow`        | The flow through a valve                          | `generic`, under the key `flow`          |
| `generic`           | What Sowel does not read                          | `uv`, `solar_radiation`                  |

**Machines that run a cycle** (spec 246). A washing machine, a dryer or a dishwasher publishes `appliance_state`, `cycle_phase`, `cycle_progress` (%), `cycle_remaining_time` (min), `session_energy` (kWh) and `cycle_water` (L), both counted from the start of the cycle, and `appliance_door` (`open` / `closed`), whatever the keys. Translate your protocol's words to the closed lists and declare them in `enumValues`: `off`, `ready`, `running`, `paused`, `finished`, `interrupted`, `failure` for the state; `none`, `pre_wash`, `soak`, `wash`, `rinse`, `rinse_hold`, `drain`, `spin`, `anti_crease`, `steam`, `drying`, `other` for the phase. Never use `energy` for the cycle's own total, nor `contact_door` for its door: Sowel adds up the first and counts the second as an open door of the zone. What only your maker has (programs, spin speed, detergent levels) stays `generic`, and the panel lists it.

**Media players** (spec 256). A TV, a soundbar or an AV receiver publishes, by category and whatever the keys: `on_off_state` (a boolean, never `power`, which is watts), `media_input`, `media_volume`, `media_mute` and `media_channel` (a text ready to show, empty when not on live TV); and the orders `toggle_power`, `set_input`, `set_volume`, `toggle_mute` and `media_key`. Declare only what the device has.

- **Sources**: list in the `enumValues` of `set_input` the names a person reads (« HDMI 1 », « Netflix »), inputs and apps together, each name once, and report the current source with the same name. Follow its changes rather than reading it once after an order: a TV may still name the previous source for several seconds, so do not publish that one again meanwhile.
- **Volume**: declare `min`, `max`, `step` and `unit` on `set_volume`; 0 to 100 by 1 when you declare none. A maximum the owner sets in your settings is the `max`.
- **Keys**: `enumValues` of `media_key` holds those the device supports, among `up`, `down`, `left`, `right`, `ok`, `back`, `home`, `play`, `pause`, `rewind`, `fast_forward`, `channel_up`, `channel_down`, `volume_up`, `volume_down`, `digit_0` to `digit_9`. Sowel shows no other. An order is one press; Sowel sends it once and never late, so do not queue it either.
- **Off is not offline**: keep the device online in standby as long as you can turn it on, even when it stops answering. When a source is ordered while it is off, turn it on, wait for it, then open the source, and fail the order if it does not answer in time.

**Camera detections** (spec 250). Write a data point of category `camera_detection` once per detection, never as a state: each write notifies, even when the value is the same as before. Do not send the last known detection again at each poll or at start. The kinds Sowel words are `person` (or `human`), `animal`, `vehicle` and `movement` (or `motion`). List in `enumValues` those the camera can report: its page offers them to choose what notifies (spec 251), and offers all four when you list none.

**Moving cameras** (spec 261). A camera that turns or zooms declares an `enum` order of category `move_camera`, whatever its key. Its values are `up`, `down`, `left`, `right`, `zoom_in`, `zoom_out`; one order is one small step (pick a step that a few presses take across the camera's range), never a start without a stop. List in `enumValues` what the camera accepts: the page draws an arrow per direction, and the `+` / `−` send `zoom_in` / `zoom_out` only when both are listed (otherwise they zoom the picture in the browser). The core does not check the value against `enumValues`: refuse one you do not know. Sowel sends a move and an order on a saved position once, and never late, so do not queue them either. Saved positions are a `json` data point of category `camera_presets`, `[{ "id": "1", "name": "Gate" }]` in the order to show, and three `text` orders: `go_to_camera_preset` (value: an id), `save_camera_preset` (value: a name, 1 to 32 characters; save the current view, then publish the new list) and `delete_camera_preset` (value: an id; publish the new list). Make the names you publish distinct (two « Untitled » become « Untitled 1 », « Untitled 2 »). A camera that turns its own detection on and off apart from itself declares a `boolean` data point of category `camera_detection_enabled` and a `boolean` order of category `set_camera_detection_enabled`: the page shows a second switch that never hides the picture. Do not mix it up with `camera_detection` above: that one is an event, one detection that notifies, while `camera_detection_enabled` is a state, whether the camera looks for anything at all. Keep `camera_monitoring` for the camera itself (off hides the picture). All of them bind when the camera is created.

**Solar panels** (spec 125). A `solar_panel` equipment is one panel. When your device carries one panel (a micro-inverter), declare `power`, `energy`, `voltage`, `current` and `temperature_device` by category: Sowel binds one reading of each, whatever the keys. The device must report a numeric `power` and declare no order: with an order, it is not offered as a panel. If it reports both sides of the inverter, name the voltages and currents `dc_…` and `ac_…`: the panel shows the DC side. When one device carries several panels, prefix each panel's keys with its channel, `ch1_power`, `ch2_power`…, and call the shared temperature `inverter_temp`.

**Home battery** (spec 258). A home battery publishes its power as a `number` data point of category `battery_power`, in watts, **positive while charging, negative while discharging**: convert your maker's sign. Its state of charge is a `number` of category `battery_level`, in %. Do not use `power` (Sowel would take the device for a meter and ask the user its direction) nor `battery` (it would raise a low battery alarm). If you cannot read the power, publish the level alone: the user adds a meter for the power. A user who finds the sign reversed can flip it on the equipment's page, but that is no reason to publish it the wrong way. Publish the power **at least once a minute, even unchanged and even at rest**: a battery that only reports a change passes for silent, so Sowel stops counting its energy and the surplus arbiter stops the loads it started. It cannot tell a battery at rest from a plugin that died. When the maker's cloud or the battery does not answer, publish nothing: never repeat the last power you read. A value beyond 100 kW either way is ignored. On a `main_energy_meter`, the names `grid_hp`, `grid_hc`, `battery_to_house_hp`, `battery_to_house_hc`, `battery_from_grid_hp` and `battery_from_grid_hc` are taken by Sowel: a data point bound under one of them stays visible live but has no history.

**A home battery Sowel can command** (spec 273). Declare one `number` order of category `set_battery_power`, key `battery_setpoint`, in watts, with the sign of `battery_power`: positive to charge, negative to discharge, 0 to rest. Its `min` (0 or below) and `max` (0 or above) are what the battery accepts now: declare the order again when they change. Your plugin decides no power, and holds to three rules:

- **A setpoint is worth 60 s.** Sowel sends it again at least every 20 s, unchanged or not; the value already held renews it without a write. When nothing comes for 60 s, put the battery at rest and leave it alone. Do the same in `stop()` (when Sowel itself stops, the battery's plugin comes first, and all plugins share 4 s), and at the start after a crash when the battery still holds a setpoint of yours.
- **Answer for the write only**: resolve once the battery accepts the setpoint or a newer one has replaced it, reject when it refuses or does not answer. Sowel sends one every 2 s at most, never twice, and never late.
- **Publish what the battery says it was asked for**, as a `number` of category `battery_setpoint`, and its power every few seconds while a setpoint is held. That is how Sowel sees that the maker's app has taken over.

Only Sowel sends this order: a user, a recipe or a mode is refused.

**The cells of a home battery** (spec 275). If your maker gives them, publish the voltage of the lowest and of the highest cell, keys `cell_voltage_min` and `cell_voltage_max`, category `battery_cell_voltage`, in volts to the hundredth, in every report. Never `voltage`. Sowel eases then stops the discharge on the lowest one, which tells the truth when the level does not. Publish the rest (pack voltage and current, temperature of the cells, states of the electronics) as `generic`, all in the same report: Sowel keeps each report whole for a year.

**Hybrid inverters**. Publish **three devices**, the grid meter, the panels and the battery, each with its own `power` (`battery_power` for the battery) and its own `energy` where there is one. The user makes one equipment of each, and an equipment takes every power its device has: with everything on one device, the grid meter would also read the panels. The battery is the exception: a device that has a `battery_power` never gives it anything else.

The panels and the battery sit on the DC side, before the conversion, while the grid meter is AC. With the raw DC values, the conversion losses would count as consumption of the house. Publish values that add up to the inverter's AC output instead (`ac_output`, negative when it charges the battery from the grid; `dc_battery`, positive while charging):

- solar `power` = max(0, `ac_output` + `dc_battery`);
- `battery_power` = solar `power` − `ac_output`.

The house's consumption is then right at any hour, and `battery_power` may differ from the maker's app by the losses. The history reads the solar `energy` (Wh since the last report): compute it from this same solar power, not from the inverter's DC counter.

**Motion sensitivity** (spec 234). A motion sensor's sensitivity setting is an `enum` data point of category `motion_sensitivity` and an `enum` order of category `set_motion_sensitivity`. A battery device only listens right after it sent a message: when your protocol has no queue of its own, keep such a setting (never an actuator order) and send it again when the device next reports, until its state carries the value (the zigbee2mqtt plugin does so from 2.11.0).

**Inbound values are normalized once, at ingestion** (spec 150). `updateDeviceData` coerces what you push to the type you declared for that key at discovery, so a `boolean` data point declared as such stores `true` whether you pushed `true`, `"ON"` or `1`. A value it cannot coerce is stored raw with a warn-once. Polarity-ambiguous vocabularies (`OPEN`/`CLOSED`) are deliberately never guessed. Declare the real type at discovery and push whatever your transport gives you.

### Example (from weather-forecast)

```typescript
const WEATHER_DISCOVERED_DEVICE: DiscoveredDevice = {
  friendlyName: "Weather Forecast",
  manufacturer: "Open-Meteo",
  model: "Forecast API",
  data: [
    { key: "j1_condition", type: "enum", category: "weather_condition" },
    { key: "j1_temp_min", type: "number", category: "temperature_outdoor", unit: "°C" },
    { key: "j1_temp_max", type: "number", category: "temperature_outdoor", unit: "°C" },
    { key: "j1_rain_prob", type: "number", category: "rain", unit: "%" },
    { key: "j1_wind_gusts", type: "number", category: "wind", unit: "km/h" },
    // ... j2 through j5
  ],
  orders: [],
};

// Call during poll
this.deviceManager.upsertFromDiscovery(PLUGIN_ID, SOURCE_DEVICE_ID, WEATHER_DISCOVERED_DEVICE);
```

**Important:**

- `friendlyName` becomes the `source_device_id` in the database. It must match the `sourceDeviceId` argument used in `updateDeviceData()`.
- Call `upsertFromDiscovery()` on every poll cycle: it is idempotent (creates on first call, updates metadata on subsequent calls).
- Include all data points and orders in the `DiscoveredDevice` definition. Entries missing from a later discovery are dropped **unless an equipment is bound to them**. Bound entries are kept, so a transient discovery gap cannot silently unbind a user's equipment, and are shown as no longer announced after a day (spec 265), unless the value still arrives.
- `ieeeAddress` in the form `0x` + 16 hexadecimal digits (a Zigbee address) is the identity of the device: announced under a new `friendlyName` with the same address and the same `model`, while the former name is absent from `removeStaleDevices()`, it keeps its id, its data and its equipments (spec 265). Use this form only for an address that belongs to this one device. Two devices that share an address must differ by their `model`. Any other form (a MAC, a serial, a topic) is only shown.
- `removeStaleDevices()` and `markRemoved()` delete a device only when no equipment uses it. Otherwise the device stays `offline`, and `updateDeviceData()` and `updateDeviceStatus()` do nothing for it until `upsertFromDiscovery()` announces it again.
- A data point added in a later version reaches `device_data` but **not** the equipments already bound to that device: auto-binding runs only when an equipment is created or given another device. Owners pick the new values up from the equipment's Bindings section. Say so in your release notes. Renaming a key is worse than adding one, since the old binding keeps pointing at a row nothing updates any more: add alongside and deprecate.

## Device data updates

After device discovery, push data updates when new values arrive. Use `deviceManager.updateDeviceData()`.

### Signature

```typescript
deviceManager.updateDeviceData(
  integrationId: string,                // Your plugin ID (e.g. "weather-forecast")
  sourceDeviceId: string,               // Must match friendlyName from upsertFromDiscovery
  payload: Record<string, unknown>,     // Flat key-value map of data points
): void;
```

### Example (from weather-forecast)

```typescript
const payload: Record<string, unknown> = {
  j1_condition: "rainy",
  j1_temp_min: 8.2,
  j1_temp_max: 14.5,
  j1_rain_prob: 75,
  j1_wind_gusts: 42,
  // ... j2 through j5
};

this.deviceManager.updateDeviceData(PLUGIN_ID, SOURCE_DEVICE_ID, payload);
```

**Critical:** the `sourceDeviceId` parameter must exactly match the `friendlyName` used in `upsertFromDiscovery()`. This is how Sowel looks up the device in the database. In the weather-forecast plugin, both are set to `"Weather Forecast"`.

The payload is a **flat `Record<string, unknown>`**: keys are data point names, values are the raw values (number, boolean, string). Do not nest labels or units in it: those are defined once in `upsertFromDiscovery()`.

This triggers the reactive pipeline:

1. Device data is updated in SQLite
2. `device.data.updated` event is emitted
3. Equipment bindings are re-evaluated
4. Zone aggregations are updated
5. Scenario triggers are checked
6. UI receives a WebSocket push

## Order execution

When a user or scenario sends a command to a device managed by your plugin, Sowel calls `executeOrder()` on your plugin instance.

### Signature

```typescript
executeOrder(
  device: Device,   // The target device object
  orderKey: string, // The `key` of the order, as declared at discovery
  value: unknown,   // The value to set
): Promise<void>;
```

### Example

```typescript
async executeOrder(device: Device, orderKey: string, value: unknown): Promise<void> {
  switch (orderKey) {
    case "set_monitoring":
      await this.api.setMonitoring(device.sourceDeviceId, value as boolean);
      break;
    default:
      this.logger.warn({ orderKey }, "Unknown order key");
  }
}
```

**Order flow:**

1. User taps a button in the UI or a scenario action fires
2. Equipment dispatches order to the bound device
3. Sowel routes the order to the integration that owns the device
4. Plugin's `executeOrder()` is called with the full Device object, the order `key` declared at discovery, and the value
5. Plugin sends the command to the physical device
6. On next poll (or immediate refresh), the new state is reflected

**Important, for MQTT-based plugins:** resolve the full topic at runtime in `executeOrder()`, from the order key and the current `base_topic` setting. Nothing per-order is persisted, so a user changing the base topic does not leave stale topics behind.

**Answer within 65 s.** Give every network call a timeout, and reject when the order did not go through. After 65 s without an answer, Sowel reports the order as failed and does not send it again. When you reject earlier, Sowel calls `executeOrder()` a second time 2 s later, except for an order that must not be repeated: a gate impulse, a remote key, a camera's step or saved position.

If your plugin does not support orders (e.g. a read-only weather plugin), throw an error:

```typescript
async executeOrder(): Promise<void> {
  throw new Error("Weather Forecast plugin does not support orders");
}
```

## Settings

Plugins declare their settings in `manifest.json` and return the same schema from `getSettingsSchema()`. Sowel renders a configuration form in the UI automatically.

### Setting definition schema

```typescript
interface IntegrationSettingDef {
  key: string; // Setting key (without prefix). Stored as "integration.<pluginId>.<key>"
  label: string; // Display label in the UI
  type: string; // One of: "text", "password", "number", "boolean"
  required: boolean; // If true, must be filled before the plugin can start
  placeholder?: string; // Placeholder text in the input field
  defaultValue?: string; // Default value (always a string, even for numbers)
}
```

### Example (from netatmo-security)

```json
{
  "settings": [
    {
      "key": "client_id",
      "label": "Client ID",
      "type": "text",
      "required": true,
      "placeholder": "From dev.netatmo.com"
    },
    {
      "key": "client_secret",
      "label": "Client Secret",
      "type": "password",
      "required": true
    },
    {
      "key": "refresh_token",
      "label": "Refresh Token",
      "type": "password",
      "required": true,
      "placeholder": "With camera scopes"
    },
    {
      "key": "polling_interval",
      "label": "Polling interval (seconds)",
      "type": "number",
      "required": false,
      "defaultValue": "300",
      "placeholder": "Min 180, default 300"
    }
  ]
}
```

### Reading settings at runtime

Settings are stored with the full key `integration.<pluginId>.<key>`:

```typescript
const SETTINGS_PREFIX = `integration.${PLUGIN_ID}.`;

// Read a plugin-specific setting
const interval = this.settingsManager.get(`${SETTINGS_PREFIX}polling_interval`);
// Returns "300" (string) or undefined if not set

// Read a global Sowel setting (no prefix)
const lat = this.settingsManager.get("home.latitude");

// Write a setting
this.settingsManager.set(`${SETTINGS_PREFIX}last_token_refresh`, Date.now().toString());
```

**Important notes:**

- `get()` always returns `string | undefined`: parse numbers with `parseInt()` / `parseFloat()`
- The `defaultValue` in the settings schema is for UI display only; always handle undefined in code
- Use `"password"` type for secrets: the UI masks these values
- There are no `"select"`, `"string"`, or `"secret"` types. The valid types are: `"text"`, `"password"`, `"number"`, `"boolean"`

## Publishing and versioning

### Creating a release tarball

Plugins are installed from GitHub release tarballs. The tarball **must include** `dist/` (compiled JS) and **must exclude** `src/` and `node_modules/`.

```bash
# Build first
npm run build

# Create the release tarball
tar -czf sowel-plugin-my-device-0.1.0.tar.gz \
  manifest.json \
  package.json \
  dist/
```

If your plugin has production dependencies, **bundle them** into `dist/`: Sowel does not run `npm install` after extraction, so leaving out `node_modules/` without bundling gives a package that installs cleanly and then fails at dynamic import.

### Creating a GitHub release

```bash
gh release create v0.1.0 \
  sowel-plugin-my-device-0.1.0.tar.gz \
  --title "v0.1.0" \
  --notes "Initial release"
```

**Installation flow:** When a user clicks "Install" in the Sowel plugin store, Sowel:

1. Asks the GitHub API for the release tagged `v<version>`, with the version of the registry entry. A newer release is ignored until the registry names it. Without that release, the install fails with `Release <version> of <owner/repo> was not found on GitHub`
2. Requires a release asset named `sowel-*.tar.gz`. There is **no fallback**: without one the install fails with `Release <tag> has no pre-built tarball asset`
3. Verifies its SHA256 against the registry, then extracts to `plugins/<id>/`
4. Registers the plugin in the database and loads it

Sowel runs **no build step** (no `npm install`, no `tsc`): the tarball runs as it is.

Two consequences for what you ship:

- `dist/` must be built and included.
- Runtime dependencies must be bundled. Excluding `node_modules/` from the tarball without bundling produces an artifact that installs cleanly and then fails at dynamic import.

### Updating a plugin

When a newer version is available in `registry.json` compared to the installed version, Sowel shows an update indicator in the UI (sidebar badge, header pill, and an "Update" button on the plugin card).

**Update flow** (triggered by clicking "Update"):

1. Stops the running plugin
2. Downloads the release of the registry's version from GitHub (same logic as install)
3. Replaces the plugin files in `plugins/<id>/`
4. Updates the version and manifest in the database
5. Restarts the plugin if it was enabled

**What is preserved:** all plugin settings, discovered devices, equipment bindings, and historization configuration. The update only replaces the plugin code: it does not touch the database.

**What changes:** the plugin files in `plugins/<id>/` and the version recorded in the `plugins` table.

### Registering in the plugin store

To make your plugin appear in the Sowel plugin store, submit a PR to the Sowel repository adding an entry to `plugins/registry.json`:

```json
{
  "id": "my-device",
  "type": "integration",
  "name": "My Device",
  "description": "Integration with My Device API",
  "icon": "Cpu",
  "author": "Your Name",
  "repo": "yourname/sowel-plugin-my-device",
  "owner": "yourname",
  "version": "0.1.0",
  "sha256": "a3f9...e21c",
  "tags": ["sensor", "api"]
}
```

#### Registry entry schema

| Field                  | Type     | Required     | Description                                                                                                                             |
| ---------------------- | -------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | string   | Yes          | Must match the plugin's `manifest.json` id                                                                                              |
| `type`                 | string   | Yes          | `integration` or `recipe`: routes to PluginLoader or RecipeLoader at install time                                                       |
| `name`                 | string   | Yes          | Display name in the store                                                                                                               |
| `description`          | string   | Yes          | Short description                                                                                                                       |
| `icon`                 | string   | Yes          | Lucide icon name. A new name must be added to `ui/src/lib/plugin-icons.ts` in the same bump PR, or `plugin-icons.test.ts` fails         |
| `author`               | string   | Yes          | Author name (free-form display)                                                                                                         |
| `repo`                 | string   | Yes          | GitHub `owner/repo` path (used to fetch releases)                                                                                       |
| `owner`                | string   | Yes          | GitHub login that owns the repo. Used for the official-vs-community distinction (spec 089). Defaults to `repo.split("/")[0]` if absent. |
| `version`              | string   | Yes          | Version Sowel installs and offers as an update: it downloads the release tagged `v<version>`                                            |
| `sha256`               | string   | **Yes**      | SHA256 of the release tarball (64 hex chars). Required since spec 089: installs fail without it.                                        |
| `tags`                 | string[] | Yes          | Searchable tags (e.g. `["camera", "security"]`)                                                                                         |
| `connection`           | object   | No           | How it is presented, see [above](#how-it-is-presented-connection-spec-243)                                                              |
| `settings`, `requires` | array    | Integrations | Copied from the released manifest by the backfill script (spec 243), so the form is known before the install. Never typed by hand       |

#### Security: SHA256 integrity & community plugins (spec 089)

Since spec 089, the install flow verifies the tarball SHA256 against the registry entry before extracting. Two consequences for plugin authors:

**Every release requires a registry update**

For every new GitHub release, you must update `plugins/registry.json` with the new `version` **and** the new `sha256`. A mismatch (or a missing hash) refuses the install with a clear error in the UI.

There is a helper script in the Sowel repo to compute the hash for every entry:

```bash
# In the sowel repo, after pushing a new plugin release
node scripts/backfill-registry-sha256.mjs my-device

# Force re-hash of every entry (e.g. after a release was re-uploaded)
FORCE=1 node scripts/backfill-registry-sha256.mjs
```

Write the new `version` in the entry first: the script fetches the asset of the release `v<version>` and writes its SHA256 in place. Then open a PR like:

```
chore(registry): bump my-device to 0.2.0
```

**Official vs community plugins**

The Sowel code hard-codes a small `OFFICIAL_OWNERS` whitelist (currently `["mchacher"]`). Plugins from these owners install with no UI friction. **Any other owner** is treated as a community plugin: the UI shows a "Community" badge in the store and opens an explicit confirmation modal before install, warning the user that Sowel verifies the SHA256 but does not vouch for the code.

To become an official owner today, ping the Sowel maintainer: the whitelist is intentionally short and grows by review.

The modal wording leaves two things out. First, the install path **throws** `CommunityPluginConfirmationRequiredError` until the confirmation is passed through, which every non-official author meets on their first install. Second, three separate refusals come before it, each with its own error: a registry entry with no `sha256` at all fails before anything is downloaded (`RegistryEntryInvalidError`); a tarball whose hash does not match fails after the download (`ChecksumMismatchError`); a tarball containing a symlink that escapes the extraction directory is refused outright (`SymlinkInTarballError`).

#### Moving a plugin to another owner

A plugin becomes official when its repository is transferred to an official owner. Keep the same `id`: Sowel finds an installed package in the registry by its `id`, so existing installs keep receiving updates from the new repository. Sowel versions up to v1.101.0 looked it up by the repository recorded at install time, and refuse the update with `Package not found in registry`. A move to a different owner that is not official is refused: the user uninstalls the plugin and installs it again, which asks for confirmation.

After the transfer, change `repo` in the plugin's `manifest.json`, release a new version, then update `repo`, `owner`, `version` and `sha256` in the registry entry.

### Personal sources (spec 136)

Since spec 136 there is a third trust tier next to official and community: **personal sources**. An admin can register their own GitHub repository as a plugin source directly from the UI (Connections page, **Add**, "Personal sources" section; for a `sowel-recipe-*` repository, the same section of the Recipes page). No registry PR is needed, neither for the first publication nor for version bumps. This is the recommended loop while developing a plugin for your own instance.

| Tier      | Listed in               | Integrity anchor                     | Install friction                         |
| --------- | ----------------------- | ------------------------------------ | ---------------------------------------- |
| Official  | Central `registry.json` | Registry SHA256 + maintainer review  | None                                     |
| Community | Central `registry.json` | Registry SHA256 + registry PR review | One-time confirmation modal              |
| Personal  | Your own GitHub repo    | TOFU-pinned SHA256                   | Confirmation at install and every update |

**Requirements for a repo to work as a personal source:**

- Public GitHub repository (no token support yet).
- A GitHub release whose assets include a `sowel-plugin-<id>-<version>.tar.gz` (or `sowel-recipe-...`) tarball, the same artifact you would publish for the registry.
- The tarball's `manifest.json` must declare `repo` equal to the source repository (a mismatch refuses the install).
- The plugin `id` must not collide with any id in the central registry (shadowing an official plugin is refused).

**Trust model (TOFU, trust on first use):** there is no central hash for a personal source, so Sowel downloads the tarball, computes its SHA256, and shows it in a confirmation modal together with the release version. Once you confirm, the hash is pinned in the database. Any content change, including a new release, triggers a new confirmation showing the new fingerprint; backup restores download the release of the installed version and verify it against the pinned hash, so keep the releases you published, tagged with the version of the manifest. Removing a source keeps installed plugins running but blocks further installs and updates from it.

!!! warning "Personal plugins run unreviewed code"

    Nobody has reviewed the code of a personal plugin. It runs with the full privileges of the Sowel server process (spec 111 scoping is a soft boundary, not a sandbox). Only add repositories you own or fully trust.

When your plugin is ready to share with others, open a registry PR as described above: it then moves to the community tier.

#### Author release workflow (TL;DR)

1. In your plugin repo: `npm run build` then `tar -czf sowel-plugin-<id>-<version>.tar.gz manifest.json package.json dist/`
2. Compute the hash locally: `shasum -a 256 sowel-plugin-<id>-<version>.tar.gz`
3. `gh release create v<version> sowel-plugin-<id>-<version>.tar.gz --title "v<version>" --notes "..."`
4. In a fork of the Sowel repo, edit `plugins/registry.json`: bump `version` + replace `sha256`. Open a PR titled `chore(registry): bump <id> to <version>`. (Or bump `version` only, then run `node scripts/backfill-registry-sha256.mjs <id>` and let it fill in the hash.)
5. Once merged, the new version is live for all Sowel instances within ~1h (registry CDN cache).

#### Remote registry fetch

Since spec 059, Sowel fetches `plugins/registry.json` from `https://raw.githubusercontent.com/mchacher/sowel/main/plugins/registry.json` with a 1-hour cache, falling back to the local file shipped in the Docker image. This means:

- **Publishing a new plugin version** only requires updating `plugins/registry.json` on `main`, no Sowel release needed
- **Private forks** can point Sowel at their own registry by changing `REGISTRY_URL` in `package-manager.ts`
- **Plugins are re-downloaded automatically** on container startup if their directory is missing (e.g. after a backup restore, spec 058)

### Versioning

The version is set in two places, which serve different purposes:

1. **`manifest.json` (in the plugin repository)**: the `version` field here is read when the plugin is installed. It is stored in Sowel's database and displayed on the integration's page, under **Connections**.

2. **`plugins/registry.json` (in the Sowel repository)**: the `version` field here is the one a new install gets, and the one Sowel offers as an update on the **Connections** page.

**Rules:**

- Update `manifest.json` version with **every release**. This is how Sowel knows what version is installed.
- Update `plugins/registry.json` version in the Sowel repo when you publish a new release. This is how users see that an update is available: Sowel compares the installed version (from manifest) against the registry version and shows an update badge when they differ.
- Keep both versions in sync. If `manifest.json` says `0.2.0` but `registry.json` says `0.1.0`, the store will show an outdated version.
- The version in the release tag (e.g. `v0.2.0`) should match `manifest.json`.

### Release naming convention

- Git tag: `v0.2.0` (SemVer with `v` prefix)
- Tarball asset: `sowel-plugin-<id>-<version>.tar.gz`
- The `version` in the tarball's `manifest.json` must match the release tag

## Troubleshooting

**Plugin not detected:**

- Verify `plugins/<id>/manifest.json` exists and is valid JSON
- Check that the `id` field matches the directory name
- Check the `plugins` table in SQLite: the plugin must have a row with `enabled = 1`

**Plugin fails to load:**

- Ensure `dist/index.js` exists and exports a `createPlugin` function
- Check Sowel logs for `plugin:<id>` entries
- Verify the plugin uses ESM (`export function createPlugin` or `export { createPlugin }`)
- The loader also checks `mod.default?.createPlugin` as a fallback

**Plugin loads but does not start:**

- Verify `isConfigured()` returns true: Sowel skips `start()` when it returns false
- Check that all required settings are configured in the UI (Administration > Connections)

**Devices not appearing:**

- Verify `integrationId` in `upsertFromDiscovery()` matches your plugin's `id`
- Check that `friendlyName` is non-empty and unique
- Look for errors in the device manager logs

**Data updates not working:**

- Verify `sourceDeviceId` in `updateDeviceData()` exactly matches the `friendlyName` used in `upsertFromDiscovery()`
- Check that the data keys in the payload match the keys declared in the `DiscoveredDevice.data` array

**Orders not received:**

- Verify your plugin implements `executeOrder()` with the correct signature: `(device: Device, orderKey: string, value: unknown)`
- Check that the device's `orders` array declares the order key
- Look for order dispatch events in the logs

## Reference

- [Sowel Architecture](architecture.md): the parts of the engine
- [Weather Forecast Plugin](https://github.com/mchacher/sowel-plugin-weather-forecast): a complete working example
- [Netatmo Security Plugin](https://github.com/mchacher/sowel-plugin-netatmo-security): a plugin with OAuth and orders
