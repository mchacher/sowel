# Architecture Overview

This document describes Sowel's technical architecture: the tech stack, project structure, reactive pipeline, key domain concepts, and design system.

---

## Tech Stack

### Backend

| Technology                   | Role                                         |
| ---------------------------- | -------------------------------------------- |
| **Node.js 24+**              | Runtime                                      |
| **TypeScript** (strict mode) | Language                                     |
| **Fastify**                  | HTTP framework                               |
| **SQLite** (better-sqlite3)  | Primary database (synchronous API, WAL mode) |
| **InfluxDB 2.x**             | Time-series storage (history, energy)        |
| **ws**                       | WebSocket server                             |
| **mqtt.js**                  | MQTT client for device integrations          |
| **pino**                     | Structured JSON logging                      |

### Frontend

| Technology         | Role                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| **React 19**       | UI framework                                                                                                                   |
| **TypeScript**     | Language                                                                                                                       |
| **Vite**           | Build tool and dev server                                                                                                      |
| **Tailwind CSS 4** | Styling (utility classes only). v4 is config-less: there is no `tailwind.config.js`, tokens live in `design-system/tokens.css` |
| **Zustand**        | State management                                                                                                               |
| **Lucide React**   | Icon library (stroke 1.5px)                                                                                                    |

### Infrastructure

| Technology                  | Role                             |
| --------------------------- | -------------------------------- |
| **Docker + docker-compose** | Containerized deployment         |
| **Docker restart policy**   | Process supervision (production) |

---

## Key Domain Concepts

| Term          | Role                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Device**    | Physical hardware, auto-discovered from integrations. Exposes raw Data and Orders.                                                      |
| **Equipment** | User-facing functional unit. Binds to one or more Devices. Can have computed Data and dispatched Orders.                                |
| **Zone**      | Spatial grouping (nestable tree). Auto-aggregates Equipment Data (motion=OR, temperature=AVG, lightsOn=COUNT, etc.).                    |
| **Recipe**    | Automation template with typed parameter slots: trigger(s) -> condition(s) -> action(s). A configured, running copy is an **instance**. |
| **Mode**      | Named state (e.g. "Night", "Away") with zone-level impacts. Can be activated manually, by calendar, or by button press.                 |

**Guiding principle**: A Device is what's on the network. An Equipment is what's in the room.

---

## Reactive Pipeline

The core data flow is fully event-driven. Every integration message propagates through the entire stack:

```
Integration message (MQTT, cloud API poll, etc.)
  -> Integration Plugin (receives + parses)
    -> Device Manager (updates DeviceData)
      -> Event Bus: "device.data.updated"
        -> Equipment Manager (re-evaluates bindings + computed Data)
          -> Event Bus: "equipment.data.changed"
            -> Zone Manager (re-evaluates aggregations)
              -> Event Bus: "zone.data.changed"
                -> Recipe Engine (evaluates triggers -> conditions -> actions)
                  -> Actions may emit Orders -> Integration Plugin -> device
            -> MQTT Publish Service (outbound to external brokers, with optional on-change filter)
            -> Notification Publish Service (Telegram, etc.)
            -> WebSocket pushes to UI clients
```

### Event Bus

The Event Bus is a typed `EventEmitter` using TypeScript discriminated unions (`EngineEvent` type). It is the backbone connecting all managers. Key rules:

- All handlers must be non-blocking and must never throw.
- Events are batched (200ms interval) before being sent to WebSocket clients.
- Zone aggregates are recomputed on equipment data, status (offline sensors drop out) and zone changes; `zone.data.changed` is emitted only for zones whose aggregate really changed. The first computation at boot is silent. `EquipmentStatusTracker` rechecks only the equipments bound to a reporting device, plus a full pass on equipment changes and every minute.
- High-frequency data events (`device.data.updated`, `equipment.data.changed`, `zone.data.changed`) are deduplicated per batch -- only the latest value per key is sent.

### Event Types

| Event                             | Payload                                                        | When                                  |
| --------------------------------- | -------------------------------------------------------------- | ------------------------------------- |
| `device.discovered`               | `device: Device`                                               | New device, or one renamed (spec 265) |
| `device.removed`                  | `deviceId, deviceName`                                         | Device deleted                        |
| `device.status_changed`           | `deviceId, deviceName, status`                                 | Online/offline                        |
| `device.data.updated`             | `deviceId, deviceName, dataId, key, value, previous`           | Property change                       |
| `equipment.data.changed`          | `equipmentId, alias, value, previous`                          | Bound data changed                    |
| `equipment.home_battery.changed`  | `equipmentId`                                                  | Battery reading lost, false, or back  |
| `equipment.order.started`         | `equipmentId, orderAlias, source?`                             | Order validated, about to be sent     |
| `equipment.order.executed`        | `equipmentId, orderAlias, value, source?, partOf?, composite?` | Order dispatched                      |
| `zone.data.changed`               | `zoneId, aggregatedData`                                       | Aggregated data changed (whole set)   |
| `system.started`                  | --                                                             | Engine boot complete                  |
| `system.integration.connected`    | `integrationId`                                                | Integration connected                 |
| `system.integration.disconnected` | `integrationId`                                                | Integration disconnected              |
| `settings.changed`                | `keys`                                                         | Settings updated                      |
| `mode.activated`                  | mode details                                                   | Mode activated                        |
| `mode.deactivated`                | mode details                                                   | Mode deactivated                      |
| `recipe.instance.state.changed`   | instance details                                               | Recipe state changed                  |
| `activity.added`                  | `item: ActivityItem`                                           | New activity item buffered (spec 101) |

---

## Project Structure

```
sowel/
├── src/
│   ├── index.ts                 # Entry point
│   ├── config.ts                # Env config loading
│   ├── core/                    # event-bus, database (SQLite), influx, logger, settings-manager,
│   │                            # timezone, version-checker, update-manager, shutdown
│   ├── integrations/            # IntegrationRegistry only — the runtime registry plugins
│   │                            # register into. No integration lives here (spec 053)
│   ├── plugins/                 # PluginLoader + scoped-deps (soft isolation, spec 111)
│   ├── packages/                # PackageManager: GitHub distribution, registry, personal sources
│   ├── devices/                 # Device manager, auto-discovery, category inference
│   ├── equipments/              # Equipment manager, bindings, computed engine, order dispatcher,
│   │                            # order confirmation tracker (spec 141)
│   ├── energy/                  # Energy aggregator, tariff classifier, capacity arbiter
│   ├── zones/                   # Zone manager, auto-aggregation engine, sunlight
│   ├── modes/                   # Mode manager, calendar manager
│   ├── recipes/                 # RecipeLoader + engine. Recipes themselves are packages
│   ├── weather/                 # Weather aggregation, forecast models, PV forecast
│   ├── activity/                # Activity buffer + store (spec 147)
│   ├── backup/                  # BackupManager (export/restore, local backups)
│   ├── buttons/                 # Button action bindings (physical button -> mode/order)
│   ├── charts/                  # Saved chart configurations
│   ├── history/                 # InfluxDB history writer and query helpers
│   ├── mqtt-publishers/         # Outbound MQTT publishing (broker, publisher, on-change filter)
│   ├── notifications/           # Notification channels (Telegram, ntfy, web push)
│   ├── auth/                    # JWT + API tokens, MFA, middleware, user manager, first-run setup
│   ├── shared-access/           # Shared access (spec 181): codes and links opening a gate, public page
│   ├── annexes/                 # Annexes (spec 230): Solite boxes attached to this Sowel
│   ├── services/                # Managed services (spec 238): Mosquitto and Zigbee2MQTT installed and run by Sowel
│   ├── api/                     # Fastify server, WebSocket handler, route files
│   │   ├── server.ts            # Server setup and route registration
│   │   ├── websocket.ts         # WebSocket handler with topic subscriptions
│   │   └── routes/              # One file per domain (auth, devices, zones, etc.)
│   ├── test-helpers/            # Shared test fixtures
│   └── shared/                  # types.ts (all interfaces), constants.ts, plugin-api.ts
├── ui/                          # React frontend (separate Vite project)
│   └── src/
│       ├── store/               # Zustand stores (devices, equipments, zones, WebSocket)
│       ├── components/          # By domain: dashboard/, devices/, equipments/, energy/, recipes/
│       ├── pages/               # Dashboard, Devices, Equipments, Zones, Energy, Settings
│       └── i18n/                # Internationalization (en.json, fr.json)
├── plugins/                     # Installed plugin directory + registry.json
├── migrations/                  # SQLite migration SQL files
├── specs/                       # Feature specifications (XXX-name/)
└── scripts/                     # Maintenance & diagnostic scripts
    ├── energy/                  # InfluxDB energy backfill, diagnostic, admin
    └── logs/                    # Log retrieval via API
```

---

## Plugin Architecture V2 (current)

Since spec 053, **all integrations and recipes are plugins** distributed via GitHub. Nothing is built-in anymore — a fresh Sowel install has zero plugins and downloads them on demand from a registry.

### Core services

| Service                 | File                                       | Role                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PackageManager**      | `src/packages/package-manager.ts`          | Downloads, installs, updates, and removes packages (integrations + recipes). Fetches manifests from GitHub releases. Maintains DB state in `plugins` table.                                                            |
| **PluginLoader**        | `src/plugins/plugin-loader.ts`             | Integration-specific loader. Imports the plugin JS entry (`dist/index.js`), calls `createPlugin`, registers with `IntegrationRegistry`. Auto-downloads plugin files on startup if missing (e.g. after backup restore). |
| **RecipeLoader**        | `src/recipes/recipe-loader.ts`             | Recipe-specific loader. Same model as PluginLoader but for recipe packages.                                                                                                                                            |
| **IntegrationRegistry** | `src/integrations/integration-registry.ts` | Runtime registry of connected integrations. Handles start/stop with staggering (to avoid simultaneous cloud API calls).                                                                                                |

### Distribution model

Plugins live in separate GitHub repos (e.g. `mchacher/sowel-plugin-zigbee2mqtt`). Each release ships a prebuilt tarball. The **registry** — a list of available packages — is fetched from:

- **Remote**: `https://raw.githubusercontent.com/mchacher/sowel/main/plugins/registry.json` (cache TTL 1h), read at once through the GitHub API when Connections or Recipes opens (at most every 10 min) or on « Refresh » (spec 249)
- **Fallback**: local `plugins/registry.json` shipped in the Docker image

Installation flow:

1. User clicks "Install" in Admin → Plugins UI
2. PackageManager calls GitHub releases API for the plugin's repo
3. Downloads the latest release tarball + manifest
4. Extracts to `plugins/<id>/` on the `sowel-plugins` volume
5. Inserts a row in the `plugins` SQLite table
6. PluginLoader imports the entry and registers the integration

The `plugins/registry.json` on `main` is the source of truth for the official plugin list. Any user can point to their own fork.

### Trust tiers (specs 089 + 136)

Three trust tiers govern where a package may come from and what integrity anchor protects it:

| Tier          | Source of truth                     | Integrity anchor                     | Install friction                            |
| ------------- | ----------------------------------- | ------------------------------------ | ------------------------------------------- |
| **Official**  | Central registry, whitelisted owner | Registry SHA256 + maintainer review  | None                                        |
| **Community** | Central registry, third-party owner | Registry SHA256 + registry PR review | One-time confirmation modal                 |
| **Personal**  | Admin-added GitHub repo (spec 136)  | TOFU-pinned SHA256                   | Confirmation at install and at every update |

**Personal sources** (spec 136) let an admin register their own public GitHub repos as plugin sources, bypassing the central registry entirely. `PersonalSourceManager` (`src/packages/personal-sources.ts`) owns the `plugin_sources` table and a cached view of each repo's latest release. Trust is on-first-use: the install downloads the tarball, shows its SHA256 in a confirmation modal, then pins the hash in `plugins.pinned_sha256`. Updates whose tarball differs from the pinned hash require a fresh confirmation; backup restores re-verify downloads against the pinned hash. All spec 089 tarball hardening (hash verification, tar flags, escaping-symlink refusal) applies identically, plus personal-only checks: the manifest `repo` must match the source, the plugin id must not shadow a registry id, and `sowelVersion` compatibility is enforced. Installed packages carry `plugins.source` (`registry` or `personal`); version checks for personal packages read the source repo's releases, never the registry.

### Plugin manifest format

Each plugin ships a `manifest.json` with `id`, `type` (`integration` or `recipe`), `name`, `description`, `icon` (Lucide name), `author`, `repo`, `version`, `tags`. See [plugin-development.md](plugin-development.md) for the full spec.

### Integration lifecycle

1. **Load** — `PluginLoader.loadAll()` scans the `plugins` table, imports each enabled entry, calls `createPlugin(deps)`, registers with `IntegrationRegistry`.
2. **Start** — `IntegrationRegistry.startAll()` starts plugins one after another, awaiting each. The 10 s stagger is a `pollOffset` handed to polling plugins, not a delay between starts. Each plugin's `start()` connects, discovers devices, begins polling. `start()` returning does **not** mean the plugin is reachable: MQTT connects and cloud logins complete asynchronously afterwards.
3. **Connected** — the registry samples every plugin's `getStatus()` and emits `system.integration.connected` / `system.integration.disconnected` on each transition. This is the engine's own signal, independent of what a plugin chooses to emit, and it is what makes an integration's recovery observable (see [Order delivery](#order-delivery-when-an-integration-is-unreachable) below).
4. **Runtime** — Plugin pushes data via `deviceManager.updateDeviceData()`. Orders go out via `plugin.executeOrder()`.
5. **Stop** — `stop()` cancels timers, closes connections.
6. **Update** — Unload → `PackageManager.updateFiles()` → reload.
7. **Uninstall** — Unload → `PackageManager.removeFiles()`.

Settings for integrations are stored in SQLite `settings` under `integration.<id>.<key>`, configured from the UI.

#### Order delivery when an integration is unreachable

An order dispatched at a disconnected integration never reaches the wire. Rather than being dropped with a log line, it is held by the order confirmation tracker (spec 141) and re-dispatched **once** when that integration connects, within a short window: a schedule-driven command replayed long after its slot would be worse than the one that was lost. The caller still gets the same error it always did. Gate impulses (spec 188), the keys of a remote (`media_key`), a volume (`set_volume`, spec 256), a camera's steps (`move_camera`) and the orders on its saved positions (spec 261) are never sent again.

Recipe instances are the reason this used to matter on every restart: they start at the very end of boot, behind a bounded wait on the integrations reporting connected, because an instance evaluates and dispatches as soon as it starts. The wait is capped so one unreachable cloud integration cannot hold every automation, and whatever still slips through is caught by the hold-and-replay above. The API and the recipe list do not wait; only running-instance state does.

#### Where an order's effect is observed

`executeOrder` succeeding means the order reached the integration, not that the device acted, so the tracker watches for the ordered value to appear and alarms when it does not. Which reading it watches is resolved in this order: a data binding carrying the order's alias **on the very device the order was sent to**; failing that, the binding on another device, when its type could report the ordered value; failing that, the ordered device's own data under the order key, which is where a cloud thermostat publishes a state nobody bound. When none of the three exists, the order is still tracked and replayed, but it stays out of the alarm surface, because an alarm nothing can resolve is noise.

The middle rule exists because an alias is not a vocabulary. On a submetered appliance `power` is both the boolean sent to the device and the wattage read from a clamp, and comparing the two can only ever be false (issue #901).

### Current official plugin ecosystem

| Plugin                  | Repo                                          | Type        |
| ----------------------- | --------------------------------------------- | ----------- |
| `zigbee2mqtt`           | `mchacher/sowel-plugin-zigbee2mqtt`           | integration |
| `lora2mqtt`             | `mchacher/sowel-plugin-lora2mqtt`             | integration |
| `panasonic_cc`          | `mchacher/sowel-plugin-panasonic-cc`          | integration |
| `mcz_maestro`           | `mchacher/sowel-plugin-mcz-maestro`           | integration |
| `legrand_control`       | `mchacher/sowel-plugin-legrand-control`       | integration |
| `legrand_energy`        | `mchacher/sowel-plugin-legrand-energy`        | integration |
| `netatmo_weather`       | `mchacher/sowel-plugin-netatmo-weather`       | integration |
| `weather-forecast`      | `mchacher/sowel-plugin-weather-forecast`      | integration |
| `smartthings`           | `mchacher/sowel-plugin-smartthings`           | integration |
| `motion-light`          | `mchacher/sowel-recipe-motion-light`          | recipe      |
| `motion-light-dimmable` | `mchacher/sowel-recipe-motion-light-dimmable` | recipe      |
| `switch-light`          | `mchacher/sowel-recipe-switch-light`          | recipe      |
| `presence-heater`       | `mchacher/sowel-recipe-presence-heater`       | recipe      |
| `heater-schedule`       | `mchacher/sowel-recipe-heater-schedule`       | recipe      |
| `presence-thermostat`   | `mchacher/sowel-recipe-presence-thermostat`   | recipe      |
| `state-watch`           | `mchacher/sowel-recipe-state-watch`           | recipe      |
| `state-trigger-light`   | `mchacher/sowel-recipe-state-trigger-light`   | recipe      |

The live list is in `plugins/registry.json` at the repo root.

---

## Database Architecture

### SQLite

- **Library**: `better-sqlite3` with intentionally synchronous API (fast, no callback overhead).
- **WAL mode**: `PRAGMA journal_mode=WAL` for concurrent read/write.
- **`PRAGMA synchronous=NORMAL`** (issue #694): pinned rather than inherited.
  The effective value was already NORMAL, but only because better-sqlite3
  compiles `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1` and SQLite applies it to a
  database already in WAL mode at open; a brand-new file is created in `delete`
  mode, takes FULL, and switching it to WAL afterwards does not re-apply the WAL
  default, so a fresh install ran its first process lifetime at FULL. Setting it
  explicitly makes the choice ours instead of a dependency's compile flag, and
  `database.test.ts` pins it. **The trade-off NORMAL accepts**: a power loss or
  an OS crash can lose transactions committed since the last checkpoint (up to
  ~4 MB of WAL at the default `wal_autocheckpoint`, so potentially minutes of
  writes, though Linux writeback makes the realistic loss far smaller). It
  cannot corrupt the database, recovery is prefix-consistent, and a process
  crash or container restart loses nothing — but a VM hard-stop is a guest power
  loss, not a restart. Note this governs _when_ SQLite fsyncs, never how many
  pages it writes: it is not a write-amplification fix.
- **Migrations**: SQL files in `migrations/` run automatically on startup.
- **Transactions**: Used for batch operations.
- **IDs**: UUID v4 via `crypto.randomUUID()`.
- **Dates**: ISO 8601 format throughout.

### InfluxDB

Energy and history data flows through a multi-bucket pipeline:

```
sowel (raw)              -- 7-day retention  -- raw data points
  | task: sowel-energy-sum-hourly (every: 1h, lookback: -7h)
sowel-energy-hourly      -- 2-year retention -- hourly sums
  | task: sowel-energy-sum-daily (every: 1d, lookback: -2d)
sowel-energy-daily       -- 10-year retention -- daily sums
```

Additional downsampled buckets (`sowel-hourly`, `sowel-daily`) exist for non-energy time-series data.

Rain is summed from `sowel-hourly` (the daily bucket only stores means), which keeps 90 days. To look rain up further back (spec 186), a dedicated bucket keeps the same hourly points for a year:

```
sowel-hourly             -- 90-day retention -- hourly means (rain: mm per hour)
  | task: sowel-rain-copy-hourly (every: 1h, offset: 5m, last 24 hours, copied unchanged)
  | + backfill of everything sowel-hourly holds on every start (idempotent)
sowel-rain-hourly        -- 1-year retention -- hourly rain means, same tags and timestamps
```

A rain query reads both buckets, keeps one point per hour, then sums per hour or per local day at query time. It stores hours, not days, so nothing stored depends on the time zone: changing `TZ` or the home location re-cuts the days on the next read. If `sowel-rain-hourly` cannot be read, the query falls back to `sowel-hourly` alone.

A rain hour that arrives once it is over (a plugin's late poll or backfill, `sourceTimestamp` before the current hour) is written by the history writer straight to `sowel-hourly` and `sowel-rain-hourly`, each within its retention, stamped at the hour end like the downsample (#1036); past the raw retention it skips the raw bucket.

InfluxDB is optional -- a failed connection is logged and the engine keeps running, with history and energy aggregation degraded. When it does connect, Sowel auto-creates buckets, downsampling tasks, and energy aggregation tasks.

#### A held-back value is written later

The history writer drops samples that add nothing: a value within its category's deadband, or one arriving less than 30 s after the last write (`history.minWriteInterval`). A value turned down by that interval is kept, not dropped: it is written when the 30 s are up, stamped with the time it arrived, unless a newer value is written first or it falls within the deadband by then. Without this, the last value of a burst (a shutter reporting 97 % then 0 % 25 s later) was lost when nothing came after it, and the history showed the shutter open for hours (#1382). Held values are written on shutdown too.

#### Energy deltas are accumulated, never sampled

An `energy` binding carries an **additive delta** (Wh since the previous tick), not a measurement. The deduplication that protects the other categories (deadband, 30 s min-write interval) would silently destroy energy: meters differ wildly in cadence -- a Shelly EM emits one tick a minute, a Tuya PJ-1203A emits ~30, of which a single one carries the 10 Wh counter jump.

So `HistoryWriter` accumulates live `energy` ticks per minute and writes one point aligned on the minute start, HP/HC split included. `SelfConsumptionWriter` accumulates the paired Grid + Solar minute the same way and derives `autoconso` / `injection` / household from the summed minute. Solar includes the `production` deltas that `PowerSubmeterIntegrator` writes for a power-only submeter flagged `localProduction` (spec 195: a panel wired behind it, seen by the grid meter but not by the production meter); a minute holding such a delta but no grid tick carries it into the next written minute instead of dropping it.

#### One authority per series

The two writers close their per-minute buckets on different triggers -- `HistoryWriter` per binding, `SelfConsumptionWriter` on the first tick of the next minute from either meter. Sharing a series between them would therefore be a last-write-wins race decided by which meter happens to tick first, so ownership of the grid meter's `energy` / `energy_hp` / `energy_hc` is exclusive:

- **With an `energy_production_meter` configured**, `SelfConsumptionWriter` is their sole writer (household semantic), and `HistoryWriter` skips exactly those three aliases on the `main_energy_meter`. It keeps writing everything else: power, voltage, `energy_forward` / `energy_reverse`, every sub-meter, and the solar meter's own energy.
- **Solo grid (no production meter)**, `SelfConsumptionWriter` is inert and `HistoryWriter` writes the raw accumulated grid energy as usual.
- **With a home battery** (spec 258), `SelfConsumptionWriter` owns them too, production meter or not. It also takes over the production meter's `autoconso` / `injection` when the meter reports them itself.

Ownership follows the equipment cache, so adding or removing the production meter or the battery at runtime hands the series over without a restart. Both writers read the same predicate, `ownsGridSeries` (`src/energy/household-inputs.ts`).

Two consequences worth knowing:

- Every minute that saw a grid tick is written. A minute with no solar tick is not a hole: it is a pure grid import (`autoconso = 0`). Only a solar-only minute is dropped -- injection is undefined without the grid side.
- Ticks carrying an explicit `sourceTimestamp` (plugins that post aligned historical windows, e.g. 30-min Netatmo/Legrand windows) are already aggregated, so `HistoryWriter` writes them through unchanged and the HP/HC split is classified over 30 minutes rather than the 60 s of a live bucket.

#### With a home battery (spec 258)

`HomeBatteryIntegrator` turns the battery's power (positive while charging) into `charged` and `discharged`, one point of each a minute on the battery. The power is linear between two readings, cut at each minute and at each change of sign. The last reading is held while it is within its freshness budget; past it, or two minutes after the device that gives the power went offline, the minutes have no point. The same goes for a power that the other meters contradict: `HomeBatteryWatch` (`src/energy/home-battery-watch.ts`) checks it at each report of the battery and of the grid meter, arbiter on or off, and the equipment manager puts the verdict on the binding, where every reader finds it through `readHomeBattery`. With a production meter that is silent or stuck there is no proof: a frozen battery power is then only `suspect`, and the arbiter alone ignores it. 0 W is no exception, and a power beyond 100 kW is no reading (`isHomeBatteryReadingFresh`): it is ignored, with one warning, and the last good reading stands. When the clock jumps by more than 30 minutes, the integration starts again from the next reading.

`SelfConsumptionWriter` then reads three inputs, and `splitHomeFlows` (`src/shared/home-flows.ts`) shares the minute: the house takes the sun first, then the battery, then the grid; the battery takes the sun left over, then the grid. No other code shares measured energy or power between sources: the EV sessions and the Live page call the same function.

| Equipment  | Alias                     | Meaning with a battery                                          |
| ---------- | ------------------------- | --------------------------------------------------------------- |
| Grid meter | `energy`, `energy_hp/hc`  | What the house used, the battery's charge and discharge removed |
| Grid meter | `grid_hp`, `grid_hc`      | What was bought, by tariff                                      |
| Grid meter | `battery_to_house_hp/hc`  | What the battery gave the house, by tariff                      |
| Grid meter | `battery_from_grid_hp/hc` | What was bought to charge the battery, by tariff                |
| Production | `autoconso`, `injection`  | The sun used directly by the house; the export                  |
| Battery    | `charged`, `discharged`   | Energy in and out                                               |

The shares are on the grid meter so that deleting the battery changes no past figure. The six series are always stored together, zeros included, and read only as a full set: without a battery, a meter's own counter named `grid_hp` is stored as any other and never touches the bill. In every minute, the house's energy, less the sun it used and what the battery gave, plus what was bought for the battery, equals `grid_hp + grid_hc`. The shares are split by tariff like the import, so a day or a month read as one point prices the battery's saving exactly: what neither the grid nor the battery explains is the sun.

- A minute closes 60 s after its end, so the battery's delta counts in its own minute. Without a battery it closes on the first tick of the next one, as before.
- A live grid delta that covers several minutes (a cloud meter polled every 5 minutes) takes the sun and the battery of the minutes it skipped, up to 30 minutes back.
- An aligned 30-minute window takes the battery's minutes of that window, kept in memory for 48 hours. A restart loses them: the windows of the hours before it are then counted without the battery.
- The repair scripts of `scripts/energy/` that rewrite the household series refuse to run in a home with a battery.

**Reading the figures.** The stored shares are priced as they are, nothing is shared again.

- `gridSide` (`src/shared/grid-side.ts`) gives what a point bought: `grid_hp` and `grid_hc` when it has them, the consumption less the sun otherwise. A day or a month can hold minutes from before the battery was declared: their import is what the energy balance leaves over the measured one, shared by tariff in proportion of the consumption.
- `pricePoints` (`src/energy/pricing.ts`) keeps `cost_hp` and `cost_hc` as the price of what the house used, and adds the price of the import (`cost_grid_*`), of what the battery gave (`cost_battery_to_house`) and of its charge from the grid (`cost_battery_from_grid`).
- `splitBatteryPoint` (`src/energy/bilan.ts`) splits a point in three: **paid** is the price of the import, **the battery** saved what it gave less its charge from the grid, and **the sun** is the remainder of what the house used. The three add up to it.

Example, an hour at 0.25 €/kWh: the house uses 3 kWh, 1 from the sun, 1.5 from the battery, 0.5 bought. It is worth €0.75: €0.125 paid, €0.375 saved by the battery, and the remainder, €0.25, by the sun. The night before, at 0.16 €/kWh, the house used 0.3 kWh and the battery took 2 kWh from the grid: €0.048 used, €0.368 paid, so the battery saved −€0.32, and the sun nothing. The battery's saving is therefore read over a day or more.

---

## Energy Capacity Arbiter (spec 140)

One core component (`src/energy/capacity-arbiter.ts`) is the single reader of
the grid meter for arbitration purposes and allocates the solar surplus
between declared flexible loads. Key invariants:

- **Reservation accounting**: `availableW = exportW + Σ effectiveWatts(grants)`
  on the SIGNED meter reading — an export collapse caused by its own grants is
  never a deficit; an import is. Effective watts are three-tiered: fresh live
  draw (the load's own power binding), else a learned nominal (trimmed median
  of past runs, sub-threshold samples excluded), else the declared profile.
- **Home battery** (spec 258): with an enabled `home_battery`, the meter alone
  hides both surplus and deficit, so every decision reads
  `balance = battery − grid` instead of the export
  (`src/energy/arbiter-balance.ts`). The battery's id sits in the priority list
  for its rank only: a load above it counts the whole balance, a load below it
  only what the battery leaves, and a discharge is a deficit for both. A silent
  battery degrades the arbiter like a silent meter. Without a battery the three
  figures are the export, and nothing changes.
- **User-owned priority**: one ordered list (settings) read top-down to grant,
  bottom-up to revoke. Claims may self-demote (`slack`) but can never step up.
- **Handover** (spec 270): a pending claim short of surplus may have loads ranked
  below it stopped, once what they free has covered its shortfall for
  `engageHoldS`. The fewest needed are stopped, once. The freed watts are then
  kept: no claim served after it is granted, and no budget raised, until it starts, or until the
  stopped loads' `releaseDelayS` plus `releaseHoldS`. A handover that ends
  without a start blocks the next one for that load for 30 minutes. One
  handover at a time, in memory only; a claim ranked above the one served takes
  it over.
- **Modulating claims** (spec 185): a claim may declare a range
  (`minW`, `maxW`, `stepW`). It engages and releases at `minW`; once granted,
  a budget pass after the grant pass assigns it a budget that follows the
  surplus — raised only once the target has held 1.5 steps above for
  `modulationRaiseHoldS` after the previous change settled
  (`modulationSettleS`), lowered at the next evaluation once half a step below
  (a half-step hysteresis each way; a second decrease
  inside the settle window needs the export to have worsened by a step, since
  the meter EMA still shows the first). On a deficit, modulating budgets are
  lowered (lowest priority first) before any load is shed; a pending claim
  counts what lower-priority modulating grants hold above their minimum. A
  claim without `modulation` takes the binary path unchanged.
- **The arbiter issues no orders** in phase 1: recipes act through
  `ctx.helpers.energy.claimCapacity()` callbacks; grants are runtime-only and
  rebuilt after a restart. Manual orders and wall-switch state divergences
  suspend arbitration per equipment (TTL, "resume control now" in the UI). A
  suspension answers an **event**, not a standing condition (#958): a load left
  running outside arbitration earns one, and the same unchanged state never
  arms another — otherwise the TTL expired into an identical suspension a
  minute later, for ever, and the load could never be adopted back. A pending claim
  does not exempt a load: the protection is deferred by one TTL, never removed,
  or a recipe claiming all day would leave a load somebody switched on open to
  being revoked out from under them. Past its one suspension the load is
  journaled `unclaimed-run`, which is what keeps the timeline and the daily
  metrics from reading it as idle.
- **Everything is journaled** (bounded ring, `GET /api/v1/energy/arbiter`) and
  surfaced on Energy → Live (allocation bar, day timeline, decision journal).
  Default off: `energy.arbiter.enabled = false` means zero behavior change.

### Daily metrics (spec 158)

The decision journal and the surplus series are purged after 7 days, which made
any retrospective study of the arbiter impossible past a week. An hour-aligned
rollup (`src/energy/arbiter-metrics-rollup.ts`) recomputes **today and
yesterday** on every tick into `arbiter_daily_load_metrics` and
`arbiter_daily_home_metrics`, kept 400 days. Today's row is partial by
construction (the window is clamped to `now`) and the first tick after midnight
completes it; recomputing yesterday every tick is what makes a restart across a
day boundary a non-event.

- **It never touches the arbiter.** Everything it needs is elsewhere: the two
  persisted stores, the equipments' energy profiles, and a few settings values.
  `capacity-arbiter.ts` is not modified, so arbitration cannot be destabilised
  by a change to the metrics.
- **One definition of state**: spans are derived with `sustainedAfter()`, the
  same function the timeline paints with. A metric that disagreed with the
  ribbon on screen would be worse than no metric.
- **The headline figure is the short cycle**: a grant revoked inside
  `minOnS + releaseHoldS`, i.e. a load that started on a surplus that did not
  hold. That is the number every later tuning change is judged against.
- Two export figures, kept apart because they answer different questions:
  `waitingExportWh` (a load was claiming the surplus and did not get it — the
  arbiter's own miss, 3 % on the reference installation) and
  `idleClaimableExportWh` (a **deferrable** load was not running while the
  surplus covered its need — nobody asked, so it is the scheduling opportunity
  a planner would harvest, 46 %). Comfort loads are excluded from the idle
  figure: an idle heat pump means the house is comfortable. Merged into one
  number the figure read 75 % "missed" and made a healthy arbiter look broken.
  Both are **estimates** (5-minute sampling, profiles read at rollup time) and
  the API flags them in `estimates`.
- With a home battery (spec 258), each surplus sample also stores the battery's
  power (`arbiter_surplus_log.battery_w`, NULL without one). What was charging
  the battery is not counted as missed by a load ranked below it, and the
  samples read the balance: `exportWh` holds what was stored as well as what was
  exported.
- Reads are capped at 20 000 decision rows per day and a truncation is logged,
  never silent. A whole tick is written in one transaction: one commit and one
  fsync per hour rather than fourteen, which is what keeps the write wear
  negligible on a flash-booted box.

Read through `GET /api/v1/energy/arbiter/metrics` or
`scripts/energy/arbiter-metrics.ts`, which opens SQLite directly and therefore
works against a restored backup with no running instance.

Full design, review log and rationale: `specs/140-energy-capacity-arbiter/`.

### Arbiter gain meter (spec 200)

`ArbiterGainMeter` (`src/energy/arbiter-gain-meter.ts`) measures what the arbiter earns, for the Energy Costs page. Every 60 s it reads the arbiter's **public state**, as the UI does, and never writes to it: like the daily metrics, the measure cannot disturb arbitration.

- With the arbiter enabled and its meter fresh, it takes the loads in state `granted` and their effective watts (live draw when fresh), their sum `D` (a load without its own meter is counted at its learned or declared watts while granted, which overstates one that stops by itself), and the import `I = max(0, −availableSurplusW)`. The solar power they use is `max(0, D − I)`, split pro rata of their watts: the managed loads are **served last by the sun**, as EV sessions are, so the figure never claims solar the house itself used. With a home battery (spec 258), `availableSurplusW` is the balance `battery − grid`: a discharge counts in `I` like an import, and no battery energy is booked as sun.
- The energy is that power over the elapsed time, capped at 120 s so a stalled process never books a gap. It is booked in Wh, peak and off-peak, by the schedule of that minute (the `TariffClassifier` gives the HP/HC proportions of the window), and priced when it is read, with the prices in force on its day (spec 202). What was booked in euros before migration 044 stays in `avoided_eur` and is added as booked.
- It accumulates in memory per local day and load, is flushed to `arbiter_daily_gain` every 15 minutes in one transaction and on shutdown, and a read adds the part not flushed yet. A crash loses at most 15 minutes.
- The first day it ran with the arbiter enabled is stored once in `energy.arbiterGain.since`; a period before it reads "not measured yet".

`GET /api/v1/energy/bilan` builds the rest of the page from the same loaders as `/energy/history` and `/energy/by-usage` (`loadEnergyPoints`, `loadUsagePartition` in `src/energy/energy-history.ts`), so its bill is the Consumption page's € total. A history point prices its whole consumption, solar included, while the totals price the grid side only: without a battery, one point therefore splits exactly into what was paid (its cost times the grid share) and what solar avoided (its cost times the self-consumed share); with one, the import and the battery are measured and the sun is the remainder ([Reading the figures](#with-a-home-battery-spec-258)). The arithmetic is pure, in `src/energy/bilan.ts`.

### Pricing by tariff version (spec 202)

Every euro Sowel shows is computed at read time from the dated price versions (table `tariff_versions`, `TariffVersionStore` in `src/energy/tariff-version-store.ts`), never stored. A version is valid from its start date, a local day, until the next one; the first has no start date and is open backwards, so every past point has a price. `src/energy/pricing.ts` is the one place that says which prices apply to which energy; it is pure and takes the versions as an argument.

- **Points** (`/energy/history`, `/energy/bilan`): each point at the version in force on the local date of its start.
- **Totals**: the grid-side Wh are summed per version, each version is priced once, the versions are added. With a single version this is the single-price computation of spec 123, to the cent (the tests keep that formula as their reference).
- **Year view**: a month crossed by a price change is priced from its daily points, per version; a change on the 1st of a month crosses none, and no daily read is made.
- **By usage**: each series point by point, at the main meter's blended price of the same bucket.
- **Arbiter gain** and **EV sessions**: stored in Wh, peak and off-peak, and priced when read (the row's day, the session's start day).

The peak / off-peak split itself stays a write-time value (`TariffClassifier`): months and years are read from daily points, which have no time of day. Since spec 204 the schedule can be seasonal: `schedulesOn(config, date)` gives the summer schedules on a local day between `summer.from` and `summer.to` (inclusive, `MM-DD` compared as strings), `schedules` otherwise; a window takes the schedule of its start day. The classifier, the recipe snapshot (`getTariff()`) and the default contract all read the schedule through it. A schedule change is not retroactive. Two approximations are accepted: daily points are UTC days, so in month and year views the first hour or two of the night of a change are priced with the previous version; an EV session that crosses a change is priced whole with the version of its start.

At startup, when the table is empty and the legacy setting `energy.tariff` holds a price, the first version is created from it (`origin: "migration"`). The setting's `prices` are not read after that. The current contract (supplier, type, subscribed power) is the setting `energy.contract`; it prices nothing and is what a price source will match its rows on. `origin` is free text (`migration`, `manual`, later `<writer>:<id>`) that pricing never reads, so another writer can be added without touching it.

### Electricity price file (spec 203)

`tariffs/electricity-prices.json`, in this repository, holds the prices suppliers publish, per contract type, subscribed power and period; it starts with EDF Tarif Bleu, rebuilt every night from the CRE open data by the `Tariffs` workflow into a pull request a maintainer merges (see [Contributing](contributing.md#electricity-price-file)). `src/energy/price-file/price-file.ts` is the one definition of a valid file (`parsePriceFile`), used by the CI check and by every instance.

`PriceFileSync` (`src/energy/price-file/price-file-sync.ts`) is the only part with I/O. One minute after startup, then once a day, and on « Check now », it downloads the file from `main` (a constant URL, 10 s timeout) when the contract follows it: a supplier of the file, `autoUpdate` on, a power set. For the contract's rows whose start date no version uses (`newPrices`):

- **added by itself**: a row published since the file was last read for this contract (the latest start date seen then is kept in `energy.priceFile.seen`), that starts after every existing version, on an instance that already has a dated version, and moves the peak price by less than 30 % against the price before it (two new periods in one read chain). The version is created with `origin: "file:<supplier>"` and announced through a `system.alarm.resolved` event (an item in the activity feed and a push, no standing alarm);
- **held**: everything else, kept in the status for the user to add or set aside: every price the file already held when it was first read for the contract (the retroactive fill), a row published late that starts before a version entered meanwhile, a jump of 30 % or more. When prices start to wait, one notification is sent (`price-file.pending`, the same resolved-only form), remembered in `energy.priceFile.pendingNotified` so that a restart does not repeat it.

A version that exists is never modified or deleted by a read, and a read that fails (offline, an invalid file, a newer `format`) changes nothing: it is logged at `warn`, reported in the status and tried again the next day. The dates of the last read are the setting `energy.priceFile.status`; the prices set aside are `energy.priceFile.dismissed` (keys `<supplier>|<type>|<kva>|<startDate>`), which also receives a file-origin version the user deletes, under that version's own power. In shadow mode the timers are not started, like every other outbound poll; « Check now » still reads the file, which is how a shadow is used to try the retroactive fill on a copy of production.

## EV charge sessions (spec 191)

`EvSessionTracker` (`src/energy/ev-sessions/`) turns every plug-in on an `ev_charger` into a persisted session, from the charger's `vehicle` leaving `disconnected` to its return. A **metered charger** (spec 193: an `ev_charger` with no `vehicle` point, bound to an energy meter) has its session follow its `power`: it opens at the first reading of 500 W or more, and the tick closes it after 30 minutes under 500 W, dated at the last active reading. The car reports received during those 30 minutes are held and folded at close against that end, or into the session if it resumes. It listens to live `equipment.data.changed` only, never to InfluxDB, so a session works without InfluxDB and outlives the raw bucket's retention.

- **Accounting by 5-minute windows.** The car's draw is the charger's `power`, held between readings (15 minutes at most after the charger's last report), or its `energy` deltas for a charger without power. The grid side is the main meter's **live signed delta** (the same input as `SelfConsumptionWriter`). A delta measures the time since the previous one and arrives about a minute after it, so `HouseGridLedger` (`house-grid.ts`) spreads it over that time in one-minute buckets. A closed window waits for a delta covering its end (3 minutes at most) and is then priced: the car is charged `min(draw, import during its own part of the window)`, served last by the sun, and sessions sharing a window share its import pro rata of their draw (`poolImport`). A window the meter did not cover entirely (a silence inside it, or no delta after its end), or a home without a main meter, counts all grid (never invented solar); a car that cannot take its share of the import hands it to the others. The grid part is split by the `TariffClassifier` and priced at that moment, so the cost is frozen. The session's energy is the charger's meter; the windows give the shares, scaled on read. A session whose meter moved without any measured window is priced all grid over its span.
- **With a home battery (spec 258).** `BatteryLedger` (`battery-ledger.ts`) keeps the grid, the production meter and the battery minute by minute and puts each minute through `splitHomeFlows`. The car then takes from what the grid gave the **house** (the import that charges the battery is left out), then from what the battery gave it, then from the sun. The battery's minutes come from `HomeBatteryIntegrator`, which stops once the reading is no longer fresh, and a window waits 60 s after its end for them. A minute the battery did not fully report (`coveredS` on the integrator's event) counts as the battery's only what the car drew and neither the grid nor the production explains. A window with no battery at any moment is priced exactly as above.
- **Attribution.** Every vehicle report (`plugged`, `charging_state`, `battery_level`, `at_home`) folds into one evidence record per vehicle, by the car's `reported_at` (never for `at_home`, which comes from its own poll). It counts when made during the session, and also:
  - a `plugged`, `charging` or battery level made up to 15 minutes before the start (issue #1105: the car dates its report from the real start, the session may open later). This slack is fixed per car when the session opens and cut by any session that holds that car just before: this charger's previous one always, another charger's when it was given that car by hand or saw it charging before the slack. A car first seen on another charger within the slack may be the one that just plugged in here (a metered charger opens on its first 500 W, minutes after the plug-in), so its report counts for both sessions and they stay to attribute rather than guess. The latest level before the start is the session's starting level;
  - a battery level up to 15 minutes after the end raises the highest level.
    When a session opens or is restored, each car's current state is read the same way, and a car whose last known location is away is marked so: it must be seen home during the session to match (a car charging elsewhere never takes a session at home).
    Two hours after the end, one vehicle seen charging or with its battery up by 2 points or more, and not seen away, gets the session (a car's own unplug report is no evidence against it: the car stamps it before the charger reports it); several or none leave it "to attribute". A person's choice (`PUT /api/v1/ev-sessions/:id/attribution`, any role) is final; a session given by hand while open still follows its car's battery to the end.
- **Two chargers (spec 193).** A car charges on one charger at a time: before deciding, the cars that an overlapping session on another charger claims (by hand, or what its own evidence gives — its single match or its usual vehicle, decided yet or not, never "the only vehicle") are dropped from the candidates; two sessions claiming one car drop it from each other, in any order. Several matching cars are then told apart by measures (spec 194): a car whose own `charge_power` keeps disagreeing with the charger's readings within 2 minutes of its report (logged for 3 h to compare late reports; no sample while the charger reads under 500 W, at a start, a stop or a pause) is charging elsewhere and no candidate; the one car whose power agrees, every other one having samples that do not, gets the session (`power-match`); two sessions claiming the same car with the same strength (both sure, or both guesses) both stay to attribute, while a choice by hand or a sure claim takes it from a guess; else the one car whose battery rise × learned energy per point fits the session's energy, every other one being clearly off (`energy-match`; the energy per point is learned only from sessions attributed by hand, as a single match, by power or as the only vehicle). Only then a charger's **usual vehicle** (`equipments.usual_vehicle_id`) breaks the tie (reason `usual-vehicle`); it never takes a session no car matches. A single match that only stands because a usual-vehicle guess took the other car elsewhere reads `usual-vehicle` too. `currentForVehicle` (spec 192) uses the same rule.
- **Cost per 100 km** is the home price per kWh times the measured consumption: wall energy per battery point, learned from home sessions, times the battery used per km on legs during which the car did not charge. Charging elsewhere therefore never distorts it.

Every change is saved whole; a 30 s tick closes due windows, prices those whose grid readings are in, and decides sessions whose grace period is over. A stop prices the windows still waiting (all grid where the meter has not covered them yet) and loses the open sessions' window in progress; a crash also loses the waiting ones (at most the last few minutes). A restored session holds its charger's last power reading again, within its hold limit. A closed session stays followed until its grace ends, a manual one included (its final battery level). Full design: `specs/191-ev-charge-sessions/`, amended by specs 192 and 193 and issues #1105 and #1107.

## Authentication & Authorization

- **Passwords**: bcrypt (cost 12).
- **JWT**: HS256 via `jsonwebtoken`. Access token TTL: 15 min. Refresh token TTL: 30 days.
- **API tokens**: `swl_` prefix, SHA-256 hash stored, generated via `crypto.randomBytes(32)`. Legacy prefixes `wch_` and `cbl_` also accepted.
- **Auth-by-default** (spec 105): a global Fastify `onRequest` hook enforces authentication on every `/api/v1/*` route. The list of public routes is the `PUBLIC_ROUTES` constant in `src/auth/auth-middleware.ts` (`/health`, `/auth/status`, `/auth/setup`, `/auth/login`, `/auth/refresh`, `/auth/mfa/verify`) plus OAuth callback paths. Any new route is protected unless explicitly added to that whitelist.
- **Roles**: `admin` > `standard` > `viewer` (hierarchical permissions).
- **First-run setup**: `POST /api/v1/auth/setup` creates the first admin user.
- **Session revocation** (issue #1305): `verifyAccessToken` re-reads the account on every HTTP request, so a disabled or deleted account is refused and the stored role applies, not the one signed into the token. A password change deletes every refresh token of the account, bumps `users.token_version`, carried in every access token as the `tv` claim, so that access tokens issued earlier are refused, and hands the caller a fresh pair. A role change, a disable or an admin MFA reset deletes the user's refresh tokens. A WebSocket is authenticated at connect time, so every revocation also closes the user's open sockets with close code 1008 (issue #1307), JWT and API token alike; the client reconnects and gets the account as it is now, or 4001 when its token is refused.

### Two-factor authentication (spec 151)

Optional per-user TOTP (RFC 6238, `otplib`) second factor, opt-in from My account → Security. `MfaService` (`src/auth/mfa-service.ts`) owns enrollment, verification, single-use backup codes (10, SHA-256 hashed, regenerable), and trusted devices.

- **Login flow**: `AuthService.login()` returns an `MfaChallenge` (`{ mfaRequired: true, mfaToken }`) instead of full tokens when the account has confirmed MFA and no valid trusted-device token was presented. `POST /auth/mfa/verify` (public) exchanges a TOTP/backup code for full tokens.
- **Token purpose isolation**: `JwtPayload` carries `purpose: "access" | "mfa_pending"`. `AuthService.verifyAccessToken()` — used by the global auth hook on every protected route — rejects any `mfa_pending` token outright, so a replayed `mfaToken` can never grant partial API access before the second factor is checked.
- **Trusted devices**: an opaque token (SHA-256 hashed server-side) lets a later login skip the MFA step. Duration is a per-user preference, `UserPreferences.mfaTrustedDeviceDays` (1-90, default 30), clamped in `PUT /me/preferences`. Changing the account password revokes all trusted devices for that account.
- **Brute-force limit**: beyond the per-IP rate limit, `MfaService` counts failed codes per user (TOTP and backup codes together, in memory): 10 failures in 15 minutes answer `429` with `Retry-After` until the window passes, even for a correct code; a success resets the count. Password login is deliberately not locked, since an anonymous caller could then lock the owner out. A restart resets the count.
- **Recovery**: no email/SMS fallback. An admin can force-disable another user's MFA (`DELETE /users/:id/mfa`); a self-locked-out admin uses the break-glass CLI, `scripts/auth/reset-mfa.mjs <username>` (via `docker exec`).
- **Data model**: `user_mfa_totp`, `user_mfa_backup_codes`, `mfa_trusted_devices` tables (migration `022_mfa_totp.sql`) — no columns added to `users`.

See `specs/151-mfa-totp/` for the full design.

### WebSocket authentication (spec 105)

The `/ws` endpoint requires authentication. Browser clients pass the token via the `Sec-WebSocket-Protocol: bearer.<token>` subprotocol (the WebSocket API does not allow custom headers). Non-browser clients (scripts, integrations) may use `Authorization: Bearer <token>` instead. Anonymous connections are refused with close code 4001. Connections with an `Origin` header not in the CORS whitelist are refused with 4003. A socket whose user's sessions are revoked is closed with 1008.

### Security headers (spec 105)

The Fastify server registers `@fastify/helmet` with a Content-Security-Policy that allows only same-origin scripts, inline styles (for Tailwind), and WebSocket connections. `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and conditional HSTS (only when the request arrived over HTTPS) are emitted.

### CORS defaults

`CORS_ORIGINS` defaults to `http://localhost:3000,http://localhost:5173`. Setting it to `*` is permitted but emits a startup warning, doubled when `API_HOST` is not loopback.

---

## Shared Access (spec 181)

`src/shared-access/` lets someone who is not a Sowel user open a `gate` equipment for a while, with
a code or a link. It is opt-in (`sharedAccess.enabled`, off by default); while it is off, every
surface answers like an unknown route.

- **One manager, three callers.** `SharedAccessManager` holds every rule for the owner's admin
  routes (`/api/v1/shared-access/*`), the anonymous routes the visitor's page calls
  (`/api/v1/shared-access/public/*`, also served as `/access/api/*`) and the per-plugin
  `deps.sharedAccess` (spec 181 R9). None of them touches `SharedAccessStore` (SQLite, migrations
  `035` and `036`) directly.
- **Decide, then press.** A press is decided first (revoked, held, validity, gate listed and armed,
  ceilings), then queued per gate (`gate-queue.ts`: double press, 15 s order timeout, at most 5
  waiting) and sent through `EquipmentManager.executeOrder` with the `OrderSource`
  `{ kind: "shared_access" }`, so inversion, value resolution, delivery confirmation and Activity
  attribution come with it.
- **The public surface.** `guest-page.ts` serves the visitor's page from strings at `/access/`: not
  the SPA, strict CSP, `no-store`, no cookie. Only failures count against a global anti-guessing
  budget (`guessing.ts`); the rate of tries per visitor is the reverse proxy's job.
- **Secrets.** Codes are kept in clear on purpose (they are read out over the telephone). Link
  tokens are derived from the per-house `sharedAccess.linkSecret`, which the settings API never
  returns; phone tokens are random. Only the hashes of link and phone tokens are stored.

Details: [spec 181](https://github.com/mchacher/sowel/tree/main/specs/181-shared-access),
[user guide](../user/shared-access.md), [API](api-reference.md#shared-access-spec-181).

---

## Annexes (spec 230)

`src/annexes/` attaches Solite boxes to this Sowel. A Solite box automates an outbuilding on its
own and serves a subset of Sowel's API; Sowel is its client. The UI calls it **Solite** (page
**Administration > Solite**, route `/solite`); the code, the tables and the API keep the name
`annex`.

- **`AnnexManager`** holds the `annexes` table (migration `048`) and its rules: the attach by
  pairing (`annex-pairing.ts`, the box's refusals translated so that none is a 401), the same box
  attached again (same `boxName`: same annex, new token), the bound of 8, the removal with the
  box's detach, and the link status in memory with its `annex.*` events. Started after the server
  listens, skipped in shadow mode (a copy of production must not take a live seat on the boxes,
  nor revoke production's token on a removal), stopped at shutdown.
- **`AnnexClient`**, one per annex: the `ws` socket to the box's `/ws` (token in the
  `Authorization` header, no `Origin`), the health with the token that confirms the link, one
  request at a time with a 10 s timeout and one retry of a 503 `Busy`, a lost link after 45 s
  without a frame, a new attempt every 10 s, and `detached` (no retry) on a close 4001 or a 401.
- **The address rule** (`annex-address.ts`) is the box's own `Host` rule: a private IPv4 address,
  `localhost` or `solite-<6 hex>`, over plain `http`. A name is resolved in IPv4 only
  (`annex-lookup.ts`), as a box does not answer an IPv6 question, and Sowel calls the IP address
  found.
- **`AnnexMirror`** (`annex-mirror.ts`, slice B) keeps the box's devices, rooms and equipments as
  Sowel rows. One procedure, the reconcile, reads `/devices`, `/zones` and `/equipments`, then
  writes the difference in one transaction and emits the managers' usual events after the commit
  (none when nothing changed). It runs when the link comes up, 2 s after the last structure event
  of the box, and for a data event that names a device or key Sowel does not know; a failed read
  changes nothing and is tried again 30 s later. The box's root zone is the grafted zone (named
  by the annex, under its parent zone); the box's ids are kept in `annex_remote_id`. Data and
  status events go through `DeviceManager.updateDeviceData` / `updateDeviceStatus` like an
  integration's, so equipment data, status, zone aggregation, history and recipes are unchanged
  code. After 60 s unreachable (at once when detached) the annex's devices are marked offline.
- **The owners' guard**: the zone, equipment and device managers refuse any change of a row an
  annex brought (409 `Managed by the annex "<name>": change it on the box`, text in
  `src/shared/annex-ownership.ts`), for every caller; the mirror writes through `mirror*` entry
  points that return their events instead of emitting them. Plugins are denied those entry points
  by their scoped `DeviceManager`.
- **`solite`**, a core integration (`solite-integration.ts`) that holds the annexes' devices: no
  settings, connected when an annex is, `executeOrder` refuses (orders go to the box's
  equipments, below).
- **Orders** (slice C): `EquipmentManager.runOrder` sends an order on an equipment that has an
  `annexId` to an `AnnexOrderDispatcher` (the `AnnexManager`, given at start so that
  `src/equipments/` does not import `src/annexes/`), right after the "not found" and "disabled"
  checks: no VMC decomposition, binding lookup, shape check, inversion or value resolution in
  Sowel. The box gets `POST /api/v1/equipments/<its id>/orders/<alias>` `{ value }` with the alias
  and value as received; its answer becomes `equipment.order.executed` or `equipment.order.failed`
  through the usual `emitOrderOutcome`. Every caller comes through there (the route, zone orders,
  recipes, modes, timed actions). The order rides the client's request queue (one at a time, in
  order); a 503 `Busy` is sent again once after 500 ms; it fails unsent if its turn has not come
  in 10 s, and waits 15 s for the box's answer (the box's own order deadline is 12 s, behind the
  firmware's one script thread); no answer by then fails it with its fate unknown, and keeps the
  link; a connection that could not be made (refused, no route) fails it `Annex unreachable` and drops the link; one cut once the order was written counts as sent (its fate unknown). Link down: it fails at once with
  `Annex unreachable` (a 503 from the route), and an order queued on a link that is lost (or due
  for its Busy retry) is never sent on the next one. The order-confirmation tracker (spec 141) ignores an
  annex's orders: never held, replayed or watched.
- **What runs on the box** (slice D): `AnnexAutomationsReader` (`annex-automations.ts`) reads the
  box's `/recipe-instances`, `/recipes` and `/modes` after each reconcile (the mirror's
  `onReconciled` hook), and 2 s after the last `recipe.instance.created`, `.removed`, `.started`,
  `.stopped`, `.error` or `mode.*` event the box streams (topics `recipes` and `modes`, routed by
  `AnnexManager.handleBoxEvents`); `recipe.instance.state.changed` reads the instances only for an instance in error (one that does not run sends no `.stopped` when disabled). A trigger reads
  only what it concerns (a mode event the modes, an instance event the instances, and the recipes
  only when an instance names one not read yet), and the reads go one after the other through the
  client's queue, so an order waits behind one read at most. Kept in memory per annex, the last
  known while the link is down; `recipe.instance.error` gives an instance its error until it
  starts or stops again. Served by `GET /api/v1/annexes/:id/automations` (zones resolved through
  `annex_remote_id`, names in the asked language), with `annex.automations.changed` when the
  answer changes. Nothing is written to the database, and Sowel's modes and recipes never see the
  box's.
- **Boxes on the network** (slice E): `AnnexDiscovery` (`annex-discovery.ts`) browses mDNS
  `_solite._tcp` with `multicast-dns` (one UDP socket on port 5353, shared with the system's
  responder): a question at start and, at most every 10 s, when `GET /api/v1/annexes/discovered`
  is read (and the `A` of a box heard without its address). It joins the PTR, SRV, TXT and A
  records whatever packets they come in, keeps a box a minute after it was last heard (a goodbye
  drops it at once, at most 64 kept), and answers `http://<private IPv4>[:port]`; the TXT keys it
  reads are `name`, `version` and `attached`, all optional. A socket that fails (port refused, no
  multicast) logs once at warn and the list stays empty. Not started in shadow mode; stopped at
  shutdown. In Docker's bridge network it hears nothing: the list is empty, the form unchanged.

Details: [spec 230](https://github.com/mchacher/sowel/tree/main/specs/230-solite-annexes),
[user guide](../user/annexes.md), [API](api-reference.md#annexes-spec-230).

---

## Managed services (spec 238)

`src/services/` installs and runs the programs a home needs beside Sowel (Mosquitto, Zigbee2MQTT), through the Docker socket. The UI is **Administration > Connections** (spec 243), route `/connections`; the former `/integrations`, `/plugins` and `/services` lead there. Its code knows no integration and no service by name: a test scans it.

- **`ServiceCatalog`** reads `services/registry.json` from `main`, with a cache and the copy shipped in the image as fallback. An entry is data only: an image pinned by digest, inputs, ports, volumes, files, environment, health, backup, and the capabilities it provides and requires. `manifest.ts` validates it against an allowlist (no privileged container, no host path, official owners only); an entry it refuses is left out.
- **`DockerHost`** is the only module that talks to Docker, for the services and for self-update. It touches nothing without Sowel's own labels.
- **`ServiceManager`** holds the instances (table `managed_service_instances`) and runs their operations one at a time: install, reconfigure, update, recreate, uninstall. `container-spec.ts` turns an instance into a container, with `no-new-privileges` and no capability beyond the manifest's. `service-state.ts` derives the state from what Docker reports: Docker's events, and a check at boot and every 60 s.
- **An update** copies the data, starts the new digest and waits for its health. Otherwise the previous digest and the data come back. The copy is kept until the new version is known to work, across a restart of Sowel.
- **`ServiceWiring`** links instances to the plugins whose manifest `requires` a capability, and writes the plugin's settings (`integration.<id>.*`). A list such as the base topics changes in place, since its order is part of the devices' identity. It also tells an integration which service keeps it from connecting.
- **`SetupRunner`** (spec 243) carries out one form: download the integration, install the services in order, link them, save the settings, start the integration. It checks everything first, runs one job at a time, in memory, and calls the two classes above. A failure keeps what is done; the same request goes on from there. `services/capabilities.json`, bundled and never fetched, says how each capability is named, filled in and tried: a field added to `services/registry.json` instead would make installed versions refuse the entry.
- **Backup**: `BackupManager` asks the services for their data (`services/<instance id>/` in the archive). A restore leaves it aside for the next boot, where each missing instance is made again.
- **Web interfaces** go through `/services/<instance id>/ui/` (`service-ui-proxy.ts`), HTTP and WebSocket, for an administrator's session only. Sowel's cookie and `Authorization` are removed before forwarding, and the relay closes with the session.
- **Shadow mode** lists the instances and changes nothing.

The socket gives control of the machine: whoever controls Sowel controls the host. The services rely on it, as self-update already did.

Details: [spec 238](https://github.com/mchacher/sowel/tree/main/specs/238-managed-services), [user guide](../user/services.md), [API](api-reference.md#managed-services-spec-238), [operations](deployment.md#managed-services-spec-238).

---

## Frontend Architecture

### State Management

- **Zustand** stores per domain: devices, equipments, zones, modes, recipes, etc.
- Stores are updated in real-time by **WebSocket** events.
- WebSocket auto-reconnects with state recovery (incremental or full).

### Styling

- **Tailwind CSS utility classes only** -- no custom CSS files.
- **Mobile-first** responsive design (breakpoints: 640px, 1024px).
- **Dark mode** via Tailwind `class` strategy -- essential for nighttime dashboard use.

### Internationalization

- English and French supported.
- Locale files: `ui/src/i18n/locales/en.json`, `ui/src/i18n/locales/fr.json`.
- Recipe translations travel with the recipe class (see `i18n` field), not in platform locale files.

### Code splitting (#1187)

- The first load carries the public pages, the layout, Dashboard and Home. Every other page is a lazy chunk (`lazyPage` in `ui/src/lib/lazy-page.ts`), fetched on first visit. A direct load shows a spinner inside the layout; a client-side navigation keeps the previous page on screen until the chunk arrives (React Router navigates in a transition).
- A tab opened before an update may ask for a chunk the server no longer has; `lazyPage` then reloads the page once (at most once per 10 s), after which the page's error boundary applies. When the server does not answer at all (offline, backend restarting), it does not reload: it retries the chunk when the browser is back online or every 5 s.
- The routed page sits in its own error boundary, reset on navigation, so a page that fails leaves the top bar and navigation usable.
- `hls.js` loads when a camera live view starts; plugin icons resolve through the closed set of `ui/src/lib/plugin-icons.ts`. A lint rule rejects a namespace import of `lucide-react` and a static import of `hls.js`.
- The service worker precaches every chunk, lazy ones included, under Workbox's 2 MiB per-file cap; an installed PWA opens any page offline.
- CI checks the size of the first load after the build (`npm run check:bundle` in `ui/`: entry chunk ≤ 1,300,000 bytes, entry plus preloaded chunks ≤ 1,400,000 bytes).

---

## Design System

| Property           | Value                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| **Body font**      | Inter                                                                                                                         |
| **Monospace font** | JetBrains Mono for logs, JSON, ids, versions and code only; numbers are Inter with `tabular-nums`                             |
| **Primary color**  | `#1A4F6E` (ocean blue), hover `#144159`, light `#EEF5F8`; `bg-primary-fill` carries text, `bg-primary` (the ink) never        |
| **Colour roles**   | Amber `#F2C035` = on or running only; others in `design-system/tokens.md` §1.2                                                |
| **Spacing base**   | 4px                                                                                                                           |
| **Border radius**  | 6px controls (`rounded-sm`), 10px cards (`rounded-md`), 16px modals and sheets (`rounded-lg`), full                           |
| **Cards**          | `card` class: no border, soft shadow in light, lighter tone in dark; a group inside a card is a well (`bg-background`)        |
| **Type scale**     | `text-micro` 11, `caption` 12, `small` 13, `body` 14, `lead` 16, `title` 20, `display` 28, `value` 40 px; lint rejects others |
| **Controls**       | Fields and secondary buttons keep `border border-border` and a focus ring; `shadow-lg` is for modals, sheets, popovers        |
| **Icons**          | Lucide React, stroke 1.5px                                                                                                    |

---

## Backup & Restore

Backups capture the full system state as a single ZIP archive and restore it atomically.

### Service

`BackupManager` in `src/backup/backup-manager.ts` is the central service. It is called by:

- **HTTP routes** `GET/POST /api/v1/backup` (manual export/import)
- **UpdateManager** (automatic pre-update backup — see self-update section)
- **Local backup routes** `GET /api/v1/backup/local`, `POST /api/v1/backup/restore-local`

### Archive format

A backup ZIP contains:

| Entry                     | Content                                                                                                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sowel-backup.json`       | SQLite export as JSON, structured per table (version 2 format)                                                                                                                                        |
| `influx-raw.lp`           | Raw InfluxDB data as line protocol (last 7 days)                                                                                                                                                      |
| `influx-hourly.lp`        | Downsampled hourly data (last 90 days)                                                                                                                                                                |
| `influx-daily.lp`         | Downsampled daily data (last 5 years)                                                                                                                                                                 |
| `influx-energy-hourly.lp` | Energy hourly sums (last 2 years)                                                                                                                                                                     |
| `influx-energy-daily.lp`  | Energy daily sums (last 10 years)                                                                                                                                                                     |
| `influx-rain-hourly.lp`   | Hourly rain (last year)                                                                                                                                                                               |
| `data/*`                  | All non-DB files from `data/` (token secrets, etc.), dynamically scanned against the restore whitelist, excluding `.db`, `.pid`, `.log` files and the `.instance-id` / `.shadow-target` local markers |

The SQLite JSON export covers a curated list of tables (`BACKUP_TABLES` constant in `backup-manager.ts`) in dependency order (parents first for restore).

The list holds every table that cannot be rebuilt, MFA (`user_mfa_totp`, `user_mfa_backup_codes`; the TOTP secret is stored in clear, so there is no key to carry), push subscriptions, personal plugin sources, EV charge sessions and the weather extremes included. `BACKUP_EXCLUDED_TABLES` names the rest with a reason (logs, runtime counters, trusted MFA devices, `timed_actions` which could fire a stale order after a late restore), and a test fails when a migration adds a table found in neither. On restore, a table added to the list after an archive was made is left alone when the archive does not carry it (an older archive must not wipe MFA), and rows of tables the archive does not carry whose parent it lacks are deleted before the foreign-key check rather than failing the restore.

Sessions (`refresh_tokens`) are left out of that list and the restore empties the table, so everyone signs in again after a restore and a session revoked since the backup stays revoked (issue #1309). An archive taken before that change still carries the table: the restore accepts it and inserts none of its rows.

The `.instance-id` marker is excluded on purpose, in both directions: it describes the deployment currently running, and an archive that carried it would hand a restoring instance the identity of the machine the data came from, disarming the #401 restored-data guardrail. See the "Restoring a backup from another deployment" section of [deployment.md](deployment.md).

On restore, `data/` entries face an extension whitelist (spec 089 C2): anything that is not a known data or image extension is refused, so an archive cannot smuggle a script or a native module into the data directory. A leading-dot filename counts as its own extension, which is how `.jwt-secret` and `.influx-token` are named in that whitelist and how any other dotfile is refused. A name with no extension at all is refused too (issue #829).

The export scan applies the same whitelist, so an archive can never contain an entry its own restore would drop. That property is what the spec 089 risk note rests on, and without it a file could be archived and then silently vanish on restore. Anything left out is named in the export log, and a restore reports `filesSkipped` alongside `filesRestored` so a partial restore is visible rather than quiet.

### Local backups (data/backups/)

Separate from manual export, `BackupManager.exportToFile()` writes backups to `data/backups/sowel-backup-<name>.zip` on the persistent volume. Used by:

- **UpdateManager** before any self-update: `data/backups/sowel-backup-pre-v<version>-<timestamp>.zip`
- **Rotation** via `rotateLocalBackups(keep)` — keeps only the N most recent files

The UI (Admin → Backup) lists local backups and offers one-click restore via `POST /api/v1/backup/restore-local { filename }`.

### Restore flow

1. Validate ZIP structure and JSON schema
2. Disable FK constraints (outside transaction — SQLite limitation)
3. Delete all rows in reverse dependency order (children first)
4. Insert new rows in parent-first order
5. Run `PRAGMA foreign_key_check` — abort transaction if violations
6. Ensure InfluxDB buckets exist (`influxClient.ensureBuckets()` and `ensureEnergyBuckets()`)
7. POST each `.lp` file to InfluxDB `/api/v2/write` in batches of 5000 lines
8. Restore dynamic data files
9. Respond with `restartRequired: true` — user must restart sowel to reload state

See spec 060 for the latest backup design and `src/backup/backup-manager.ts` for the implementation.

---

## Self-Update (spec 060)

Sowel can update itself from the UI when running under `docker compose`. The design survives the "process kills itself" paradox via a helper container pattern (similar to Watchtower).

### Detection

`VersionChecker` in `src/core/version-checker.ts` polls `https://api.github.com/repos/mchacher/sowel/releases/latest` every 1 hour (also at T+10s after boot). When a newer semver is found, it emits `system.update.available` on the EventBus, which is broadcast to UI clients via WebSocket. The UI displays a badge in real time. A manual "Check now" button hits `POST /api/v1/system/version/check` which forces an immediate poll. It answers 429 when called again within 10 s, and 503 with the reason when GitHub gave no answer, so the UI never reads a failed check as "Up to date".

`GET /api/v1/system/version` returns `{ current, latest, updateAvailable, releaseUrl, dockerAvailable, composeManaged }`. `composeManaged` is derived from the running container's labels (`com.docker.compose.*`); if absent, self-update is disabled with a tooltip.

### Upgrade flow

`UpdateManager` in `src/core/update-manager.ts` orchestrates the upgrade:

1. **Pre-update backup** via `backupManager.exportToFile()` → `data/backups/sowel-backup-pre-v<X>-<ts>.zip`
2. **Rotate backups** (keep 3 most recent)
3. **Detect compose context** from current container labels: `com.docker.compose.project.working_dir`, `com.docker.compose.project`, `com.docker.compose.service`
4. **Spawn helper container** via dockerode:
   - Image: `docker:25-cli` (has `docker compose` built-in)
   - Mounts: `/var/run/docker.sock` + the compose working dir as `/workdir`
   - Cmd: `sh -c "sleep 5 && docker compose pull <service> && docker compose up -d <service>"`
   - `AutoRemove: false`, deliberately, so `docker logs sowel-updater` survives the run
5. **Return from API immediately** — the helper survives sowel's death
6. **UI shows overlay** ("Updating...") during the swap, for every role, and polls `/health` every 3s (and on each WebSocket reconnect)
7. **When another process answers** → `window.location.reload()`. Another process is a newer boot (estimated from `uptime`, with the request's send and receive times so a slow answer cannot pass for one) or a different version (`ui/src/lib/update-swap.ts`). A reconnect to the same process never reloads

Why a helper? Calling `dockerode.stop()` on the current container from within the current process kills the Node runtime via SIGTERM before the remove/create/start sequence can run. The helper is a separate process in a separate container that survives the swap.

**Requirements on the host**:

- `/var/run/docker.sock` mounted into the sowel container
- The compose working dir must be accessible from the host filesystem (any bind mount path works — Sowel reads it from container labels)
- `docker compose up` must use a standard `docker-compose.yml` / `compose.yml` filename (non-standard file names need `-f`, not currently handled)

---

## CI/CD & Releases (spec 055)

### GitHub Actions workflow

`.github/workflows/release.yml` triggers on pushed tags matching `v*`. It runs:

1. **verify-release-notes job**: fails the workflow before any layer is built if the tagged commit has no release-notes anchor (spec 108)
2. **ci job**: typecheck, lint, tests (backend + UI)
3. **docker jobs**: build `linux/amd64` and `linux/arm64` with Buildx in parallel, each pushing its own tag (`:<version>`, and `:<version>-arm64` plus `:latest-arm64` for the arm64 job)
4. **promote-manifest job**: merges the two into one multi-architecture `:<version>`, then points `:latest` at it
5. **release job**: creates the GitHub Release with auto-generated notes
6. **arm64-required job**: fails the run when the release was withheld, so an arm64 failure is not merely a grey job on a green run
7. **prune-ghcr job**: keeps the 30 newest GHCR versions after a successful release, never touching the floating `:latest` tags

The Docker build is **multi-architecture**: amd64 and arm64 are built in parallel jobs and merged into a single manifest, so `docker pull` resolves the right one.

The ordering of the last three steps is a correctness requirement, not a convenience. `UpdateChecker` polls the GitHub Release rather than the GHCR manifest, so a Release published while `:<version>` is still amd64-only would announce an update to every Raspberry Pi and then fail their `docker pull`. Both `promote-manifest` and `release` are therefore gated on the arm64 build succeeding, and `:latest` is published only by `promote-manifest`, never by the amd64 job. An arm64 failure leaves `:<version>` pushed as amd64-only and withholds both `:latest` and the Release, so nothing announces a version half the fleet cannot pull. Recover with **Re-run all jobs** on that run, never by dispatching the workflow on the tag: the dispatch path resolves the version from `test_tag`, so it builds test images and publishes nothing under the tag's own version.

### Release script

`scripts/release.sh <version>`:

1. Validates semver format and clean working tree
2. **Asserts** `package.json` and `ui/package.json` are already at that version, and exits otherwise. It does not bump them: a normal PR does, and merges before the tag
3. Tags `vX.Y.Z` and pushes the tag to origin
4. GitHub Actions takes over from there

It runs no validation of its own, and it does not commit. Branch protection means the version bump and release notes land through a PR first.

A Claude Code skill wraps this at `.claude/skills/sowel-release/SKILL.md`.

### Docker image (`Dockerfile`)

Multi-stage build:

1. **backend-build** — Node 24, `tsc` backend
2. **ui-build** — Node 24, Vite UI build
3. **runtime** — Debian Trixie (for Python 3.13), Node 24 installed via NodeSource, Python 3.13 + venv for plugins that need it (e.g. Panasonic CC), `better-sqlite3` rebuilt for the platform

Runtime image is ~950 MB uncompressed (~210 MB content). The Python 3.13 requirement dates from the Panasonic CC plugin needing f-string syntax unavailable in Python 3.11.

---

## Activity Buffer (spec 101)

`src/activity/activity-buffer.ts` keeps the last **7 days** of zone-scoped engine events (capped at 2000 items in memory), persisted to the `activity_log` table and reloaded on boot. It powers the **Activity** panel in the zone view ([user guide](../user/zones.md#activity-feed)).

### Event flow

1. The buffer subscribes to a curated set of `EngineEvent`s: `equipment.order.executed`, `equipment.data.changed` (filtered by binding category to `motion`, `water_leak`, `smoke`), `recipe.instance.started/stopped/error`, `mode.activated/deactivated`, `sunlight.changed`, `system.alarm.raised`, `system.alarm.resolved`. A resolution is filed in the zone its event carries, falling back to the zone of the raise the buffer saw (global when it has neither, e.g. an alarm raised before a restart).
   An order made of steps (a VMC `speed` change, spec 153, switched as relay orders) reaches it as steps carrying `partOf`, which it skips, then one `composite` order, which it records: one line per speed change. The order confirmation tracker and the capacity arbiter do the opposite, since only the steps were dispatched (issue #1122).
2. For each event it resolves equipment / recipe names and the relevant `zoneId` via the equipment, recipe, zone and sunlight managers, then builds an `ActivityItem`.
3. It pushes the item to the ring buffer (capping by count, purging stale entries past the TTL) and emits an `activity.added` event on the bus.
4. The WebSocket layer broadcasts that event to clients subscribed to the `activity` topic. Clients also bootstrap from `GET /api/v1/activity` on mount.

### Source attribution

`executeOrder()` accepts an optional 4th `source` argument of type `OrderSource`. The recipe SDK exposes a per-instance `ctx.dispatchOrder()` closure that pre-binds the recipe's source, so internal helpers never have to thread `source` themselves. Modes, button bindings and API routes pass source inline. External recipe plugins keep working without attribution (graceful degradation).

### Memory footprint

At ~400 bytes per item, 2000 items = ~800 KB — under 0.3 % of a typical Sowel container's RSS. Unlike the logs ring buffer, the feed **survives a restart**: it is backed by SQLite (spec 147).

---

## Logging

### Strategy

Pino structured JSON logging with multistream output (see `src/core/logger.ts`):

- **Ring buffer** — in-memory circular buffer for UI log viewer (always captures debug level)
- **stdout** — raw JSON in production (captured by Docker logs), pino-pretty in development
- **File transport** — in production only, via `pino-roll` to `data/logs/sowel.<yyyy-MM-dd>.N.log`, daily rotation, keep 14 files (retention also applies to files left by previous containers)

### Log file location

`/app/data/logs/sowel.<yyyy-MM-dd>.N.log` inside the container (on the `sowel-data` volume). One calendar day maps to one predictable file, even across container restarts and self-updates. **Survives container recreation** — essential for post-incident investigation after a self-update.

Example retrieval:

```bash
docker exec sowel sh -c 'cat /app/data/logs/sowel.2026-04-11.1.log | grep -E "2026-04-11T07:" | grep error'
```

Before v1.39, files were named `sowel.N.log` with a rotation number picked per process: several restarts a day interleaved time ranges across files, and one file could span months. When investigating an incident older than the format switch, grep ALL `sowel.*.log` files rather than trusting one. Legacy numbered files are invisible to the new retention, so the engine purges them automatically at boot once they are older than 14 days; no manual action is needed.

### Log level guidance

| Level   | Purpose                                                    |
| ------- | ---------------------------------------------------------- |
| `fatal` | Process crash imminent                                     |
| `error` | Operation failed, engine continues (always with `{ err }`) |
| `warn`  | Self-recovering degradation (reconnect, stale data)        |
| `info`  | Significant business events, one per operation             |
| `debug` | Developer troubleshooting detail                           |
| `trace` | High-volume hot path (every event, every MQTT message)     |

Conventions:

- Every module creates a child logger with `{ module: "module-name" }`
- Structured context as first argument object: `logger.info({ deviceId, status }, "Device status changed")`
- Passwords/tokens/secrets are auto-redacted by pino config
- **Never use `console.*`** — bypasses ring buffer, file rotation, and redaction

### Retrieval helpers

- **From UI** — Admin → Logs page (reads the ring buffer)
- **Via API** — `GET /api/v1/logs?module=X&level=Y&limit=N` (ring buffer only, lost on restart)
- **From file** — `docker exec` into `/app/data/logs/sowel.*.log` (persistent)
- **Helper script** — `scripts/logs/fetch-logs.py <module> <level> <limit>` with `SOWEL_URL` + `SOWEL_PASSWORD` env vars

---

## Timezone handling (spec 061) { #timezone-handling }

Sowel backend logic depends heavily on local time: calendar cron slots (`croner`), energy HP/HC tariff classification, energy day boundaries, sunrise/sunset display, notifications. All use native `Date` methods that depend on `process.env.TZ`.

### Detection strategy

At startup, `src/core/timezone.ts` determines the timezone with this priority:

1. **`TZ` env var** — if set in `docker-compose.yml` or the host env, Sowel respects it (explicit override wins)
2. **`home.latitude` / `home.longitude`** — if configured in Administration → Property, Sowel passes them to `tz-lookup` to derive the IANA timezone name (e.g. `Europe/Paris`)
3. **Fallback to UTC** — with a loud WARN log inviting the user to configure a home location

`process.env.TZ` is set **before `createLogger()`** in `src/index.ts`. This is critical — pino's first `new Date()` call caches the TZ in V8, and `process.env.TZ` changes after that have no effect on already-loaded `Date.prototype` methods. See the boot sequence in `src/index.ts`.

### Restart required after location change

Node caches the TZ on first use. If the user changes `home.latitude` / `home.longitude` in Administration → Property at runtime:

1. The settings route logs a warn and emits `system.restart_required` on the EventBus
2. The UI receives the event via WebSocket and displays `RestartToast` with a "Restart now" button
3. Clicking the button calls `POST /api/v1/system/restart` which spawns a `docker:25-cli` helper container (same pattern as spec 060 self-update) that runs `docker compose up -d --force-recreate sowel` (without `--force-recreate` compose sees no diff and silently does nothing)
4. The helper survives Sowel's death and recreates the container, which picks up the new env and re-runs `detectTimezone()` with the new coordinates
5. The existing `UpdateOverlay` reloads the UI once the recreated process answers `/health`: the version is unchanged, the boot time is not

### Exposing the TZ in the UI

- `GET /api/v1/system/timezone` returns `{ tz, source, offsetHours }` to any authenticated user
- `ui/src/store/useTimezone.ts` caches the result in a Zustand store, fetched once at app mount from `AppLayout.tsx`
- The Administration → Property page displays the TZ read-only with its source label (auto / env / fallback)
- The `CurrentTimePill` in the header banner displays the **home** time (not the browser local time), computed via `Intl.DateTimeFormat(undefined, { timeZone: tz, ... })` — useful when accessing Sowel from a device in a different timezone

See spec 061 at [github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location](https://github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location).

---

## Environment Variables

All settings are optional with sensible defaults -- Sowel runs zero-config out of the box. Override via `.env` if needed:

| Variable                | Default                         | Notes                                                                                    |
| ----------------------- | ------------------------------- | ---------------------------------------------------------------------------------------- |
| `SQLITE_PATH`           | `./data/sowel.db`               | SQLite database path                                                                     |
| `API_PORT`              | `3000`                          | HTTP server port                                                                         |
| `API_HOST`              | `0.0.0.0`                       | Bind address                                                                             |
| `JWT_SECRET`            | auto-generated                  | Persisted in `data/.jwt-secret` on first launch                                          |
| `JWT_ACCESS_TTL`        | `900`                           | Access token TTL in seconds (15 min)                                                     |
| `JWT_REFRESH_TTL`       | `2592000`                       | Refresh token TTL in seconds (30 days)                                                   |
| `LOG_LEVEL`             | `info`                          | Pino log level                                                                           |
| `CORS_ORIGINS`          | `localhost:3000,localhost:5173` | Comma-separated allowed origins. `*` is permitted but warns at startup                   |
| `SOWEL_TRUSTED_PROXIES` | (empty)                         | Proxy addresses (IPs or CIDRs) whose `X-Forwarded-For` is believed. See deployment guide |
| `INFLUX_URL`            | `http://localhost:8086`         | InfluxDB 2.x URL                                                                         |
| `INFLUX_TOKEN`          | shared default constant         | Matches `docker-compose.yml`. `data/.influx-token` is read if present, never written     |
| `INFLUX_ORG`            | `sowel`                         | InfluxDB organization                                                                    |
| `INFLUX_BUCKET`         | `sowel`                         | InfluxDB primary bucket                                                                  |
| `TZ`                    | system default (UTC in Docker)  | IANA timezone. Set explicitly in docker-compose to fix time-based logic.                 |

Integration settings (MQTT, cloud credentials, polling intervals) are configured from the UI, not from `.env`.
