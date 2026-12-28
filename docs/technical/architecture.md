# Architecture overview { #architecture-overview }

The parts of the engine, how a message goes through them, and where their code is.
{ .sowel-lead }

Sowel is one Node.js process with a web interface. It keeps its state in a SQLite file and its history in InfluxDB. Everything specific to a brand, a protocol or an automation lives outside the engine, in [plugins](architecture/plugins.md).

## Key concepts { #key-domain-concepts }

A device is what is on the network. An equipment is what is in the room.

```mermaid
flowchart LR
  accTitle: Devices, equipments and zones
  accDescr: A relay with two outputs gives two equipments, the kitchen light and the pantry light. A motion sensor and a thermometer together give one equipment, the kitchen sensor. The equipments belong to the zones Kitchen and Pantry, both inside the zone Ground floor.
  subgraph network["Devices, on the network"]
    relay["Relay"]:::outside
    motion["Motion"]:::outside
    thermo["Thermometer"]:::outside
  end
  subgraph room["Equipments, in the room"]
    pantry["Pantry light"]
    light["Kitchen light"]
    sensor["Kitchen sensor"]
  end
  subgraph home["Zones"]
    zpantry["Pantry"]:::quiet
    zkitchen["Kitchen"]:::quiet
    floor["Ground floor"]:::quiet
  end
  relay --> pantry
  relay --> light
  motion --> sensor
  thermo --> sensor
  pantry --> zpantry
  light --> zkitchen
  sensor --> zkitchen
  zpantry --> floor
  zkitchen --> floor
```

| Term          | What it is                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Device**    | Physical hardware, found by a plugin. It has raw data and orders. Nobody uses it directly.                                                                            |
| **Equipment** | What people see and control. It is bound to one or several devices, and can also have data that Sowel computes.                                                       |
| **Zone**      | A room, a floor, the home. Zones are nested, and each one sums up its equipments: motion if one sensor sees motion, the average temperature, the number of lights on. |
| **Recipe**    | An automation template with parameters: triggers, conditions, actions. A configured, running copy is an **instance**.                                                 |
| **Mode**      | A named state, such as "Night" or "Away", with an effect on each zone. A person, the calendar or a physical button turns it on.                                       |

The types, the tables and the rules of each one are in the [data model](data-model.md).

## The reactive pipeline { #reactive-pipeline }

Every report from a device goes through the same steps. Each step emits an event, and the next one listens for it.

```mermaid
flowchart TB
  accTitle: The reactive pipeline
  accDescr: A device reports to its plugin. The device manager stores the value and emits device.data.updated. The equipment manager updates the bound equipments and emits equipment.data.changed. The zone aggregator recomputes the zones and emits zone.data.changed. The recipe instances listen to equipments and zones and may send orders, which return to the equipment manager. The WebSocket, the history, the energy modules, the publishers and the activity feed listen to the same events.
  device["Device"]:::outside
  plugin["Integration plugin<br/>receives and parses"]
  devices["Device manager<br/>stores the device's data"]
  equipments["Equipment manager<br/>bindings and computed data"]:::key
  zones["Zone aggregator<br/>sums up each zone"]
  recipes["Recipe instances<br/>decide what to do"]
  others["Other listeners<br/>WebSocket, history,<br/>energy, activity"]:::quiet
  device -- "message or poll" --> plugin
  plugin --> devices
  devices -- "device.data.updated" --> equipments
  equipments -- "equipment.data.changed" --> zones
  equipments --> recipes
  equipments --> others
  zones -- "zone.data.changed" --> recipes
```

An order goes the other way. A recipe, a mode, a button and the API all use the same method, `EquipmentManager.executeOrder()`, so the same checks and the same follow-up apply to each of them.

```mermaid
flowchart LR
  accTitle: The path of an order
  accDescr: A person, a recipe, a mode or a button sends an order to the equipment manager. It resolves the value and dispatches it to the plugin, which sends it to the device. The device reports its new state, and the order confirmation tracker checks that the effect was seen.
  who["Sender<br/>person, recipe, mode"]:::quiet
  equipments["Equipment manager<br/>resolves the value"]:::key
  plugin["Integration plugin"]
  device["Device"]:::outside
  tracker["Confirmation tracker<br/>watches the effect"]
  who --> equipments --> plugin --> device
  device -- "new state" --> tracker
```

See [Order delivery](architecture/plugins.md#order-delivery-when-an-integration-is-unreachable) for what happens when the integration does not answer.

### Event bus { #event-bus }

The bus (`src/core/event-bus.ts`) is a typed `EventEmitter`. Its events form one TypeScript discriminated union, `EngineEvent`.

- A handler never blocks and never throws.
- `zone.data.changed` is emitted only for a zone whose summary really changed. A zone is recomputed when the data or the status of an equipment changes (an offline sensor drops out of the average), and when the zones change. The first computation at boot is silent.
- `EquipmentStatusTracker` rechecks only the equipments bound to a device that reports, and all of them after an equipment change and every minute.
- WebSocket clients get the events in batches, every 200 ms. In a batch, only the last value of each `device.data.updated`, `equipment.data.changed` and `zone.data.changed` is sent.

### Main events { #event-types }

| Event                             | Payload                                                        | When                                       |
| --------------------------------- | -------------------------------------------------------------- | ------------------------------------------ |
| `device.discovered`               | `device: Device`                                               | A new device, or one renamed (spec 265)    |
| `device.removed`                  | `deviceId, deviceName`                                         | A device is deleted                        |
| `device.status_changed`           | `deviceId, deviceName, status`                                 | Online or offline                          |
| `device.data.updated`             | `deviceId, deviceName, dataId, key, value, previous`           | A device reported a value                  |
| `equipment.data.changed`          | `equipmentId, alias, value, previous`                          | A bound value changed                      |
| `equipment.home_battery.changed`  | `equipmentId`                                                  | A battery reading is lost, false or back   |
| `equipment.order.started`         | `equipmentId, orderAlias, source?`                             | An order is valid and about to be sent     |
| `equipment.order.executed`        | `equipmentId, orderAlias, value, source?, partOf?, composite?` | An order was dispatched                    |
| `zone.data.changed`               | `zoneId, aggregatedData`                                       | A zone's summary changed (sent as a whole) |
| `system.started`                  | none                                                           | The engine has finished booting            |
| `system.integration.connected`    | `integrationId`                                                | An integration is reachable                |
| `system.integration.disconnected` | `integrationId`                                                | An integration is no longer reachable      |
| `settings.changed`                | `keys`                                                         | Settings were updated                      |
| `mode.activated`                  | `modeId, modeName`                                             | A mode is turned on                        |
| `mode.deactivated`                | `modeId, modeName`                                             | A mode is turned off                       |
| `recipe.instance.state.changed`   | `instanceId, recipeId`                                         | An instance changed state                  |
| `activity.added`                  | `item: ActivityItem`                                           | A new line in the activity feed (spec 101) |

The [data model](data-model.md#5-event-bus-events) lists the others.

## Tech stack { #tech-stack }

### Backend { #backend }

| Technology                   | Role                                                      |
| ---------------------------- | --------------------------------------------------------- |
| **Node.js 24+**              | Runtime                                                   |
| **TypeScript** (strict mode) | Language                                                  |
| **Fastify**                  | HTTP server                                               |
| **SQLite** (better-sqlite3)  | Main database, through a synchronous API, WAL mode        |
| **InfluxDB 2.x**             | Time series: history and energy                           |
| **ws**                       | WebSocket server                                          |
| **mqtt.js**                  | MQTT client of the publishers. Each plugin brings its own |
| **pino**                     | Structured JSON logs                                      |

### Interface { #frontend }

| Technology         | Role                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| **React 19**       | UI framework                                                                                         |
| **TypeScript**     | Language                                                                                             |
| **Vite 8**         | Build tool and dev server                                                                            |
| **Tailwind CSS 4** | Utility classes only. There is no `tailwind.config.js`: the tokens are in `design-system/tokens.css` |
| **Zustand**        | State management                                                                                     |
| **Lucide React**   | Icons, 1.5 px stroke                                                                                 |

### Infrastructure { #infrastructure }

| Technology                  | Role                                |
| --------------------------- | ----------------------------------- |
| **Docker + docker-compose** | Deployment                          |
| **Docker restart policy**   | Restarts the process, in production |

## Project structure { #project-structure }

```text
sowel/
├── src/
│   ├── index.ts                 # Entry point
│   ├── config.ts                # Env config loading
│   ├── core/                    # event-bus, database (SQLite), influx, logger, settings-manager,
│   │                            # timezone, version-checker, update-manager, shutdown
│   ├── integrations/            # IntegrationRegistry only: plugins register into it.
│   │                            # No integration lives here (spec 053)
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

## Where each subject is { #subjects }

| Page                                                              | Subjects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Plugins and packages](architecture/plugins.md)**               | [Plugins and packages](architecture/plugins.md#plugin-architecture-v2-current){ #plugin-architecture-v2-current .sowel-moved }, [The four services](architecture/plugins.md#core-services){ #core-services .sowel-moved }, [Distribution](architecture/plugins.md#distribution-model){ #distribution-model .sowel-moved }, [Trust tiers](architecture/plugins.md#trust-tiers-specs-089-136){ #trust-tiers-specs-089-136 .sowel-moved }, [Manifest](architecture/plugins.md#plugin-manifest-format){ #plugin-manifest-format .sowel-moved }, [Lifecycle of an integration](architecture/plugins.md#integration-lifecycle){ #integration-lifecycle .sowel-moved }, [Order delivery when an integration is unreachable](architecture/plugins.md#order-delivery-when-an-integration-is-unreachable){ #order-delivery-when-an-integration-is-unreachable .sowel-moved }, [Where an order's effect is observed](architecture/plugins.md#where-an-orders-effect-is-observed){ #where-an-orders-effect-is-observed .sowel-moved }, [Official packages](architecture/plugins.md#current-official-plugin-ecosystem){ #current-official-plugin-ecosystem .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **[Storage](architecture/storage.md)**                            | [Storage](architecture/storage.md#database-architecture){ #database-architecture .sowel-moved }, [SQLite](architecture/storage.md#sqlite){ #sqlite .sowel-moved }, [InfluxDB](architecture/storage.md#influxdb){ #influxdb .sowel-moved }, [A held-back value is written later](architecture/storage.md#a-held-back-value-is-written-later){ #a-held-back-value-is-written-later .sowel-moved }, [Energy deltas are accumulated, never sampled](architecture/storage.md#energy-deltas-are-accumulated-never-sampled){ #energy-deltas-are-accumulated-never-sampled .sowel-moved }, [One writer per series](architecture/storage.md#one-authority-per-series){ #one-authority-per-series .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **[Energy](architecture/energy.md)**                              | [With a home battery](architecture/energy.md#with-a-home-battery-spec-258){ #with-a-home-battery-spec-258 .sowel-moved }, [Surplus arbiter](architecture/energy.md#energy-capacity-arbiter-spec-140){ #energy-capacity-arbiter-spec-140 .sowel-moved }, [Daily metrics of the arbiter](architecture/energy.md#daily-metrics-spec-158){ #daily-metrics-spec-158 .sowel-moved }, [Gain meter of the arbiter](architecture/energy.md#arbiter-gain-meter-spec-200){ #arbiter-gain-meter-spec-200 .sowel-moved }, [Pricing by tariff version](architecture/energy.md#pricing-by-tariff-version-spec-202){ #pricing-by-tariff-version-spec-202 .sowel-moved }, [Electricity price file](architecture/energy.md#electricity-price-file-spec-203){ #electricity-price-file-spec-203 .sowel-moved }, [Charge sessions of electric vehicles](architecture/energy.md#ev-charge-sessions-spec-191){ #ev-charge-sessions-spec-191 .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **[Access and security](architecture/security.md)**               | [Access and security](architecture/security.md#authentication-authorization){ #authentication-authorization .sowel-moved }, [Two-factor authentication](architecture/security.md#two-factor-authentication-spec-151){ #two-factor-authentication-spec-151 .sowel-moved }, [WebSocket](architecture/security.md#websocket-authentication-spec-105){ #websocket-authentication-spec-105 .sowel-moved }, [Headers](architecture/security.md#security-headers-spec-105){ #security-headers-spec-105 .sowel-moved }, [Allowed origins](architecture/security.md#cors-defaults){ #cors-defaults .sowel-moved }, [Shared access](architecture/security.md#shared-access-spec-181){ #shared-access-spec-181 .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **[Solite boxes and services](architecture/annexes-services.md)** | [Annexes](architecture/annexes-services.md#annexes-spec-230){ #annexes-spec-230 .sowel-moved }, [Managed services](architecture/annexes-services.md#managed-services-spec-238){ #managed-services-spec-238 .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **[Interface](architecture/frontend.md)**                         | [Interface](architecture/frontend.md#frontend-architecture){ #frontend-architecture .sowel-moved }, [State](architecture/frontend.md#state-management){ #state-management .sowel-moved }, [Styling](architecture/frontend.md#styling){ #styling .sowel-moved }, [Languages](architecture/frontend.md#internationalization){ #internationalization .sowel-moved }, [Code splitting](architecture/frontend.md#code-splitting-1187){ #code-splitting-1187 .sowel-moved }, [Design system](architecture/frontend.md#design-system){ #design-system .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **[Operations](architecture/operations.md)**                      | [Backup and restore](architecture/operations.md#backup-restore){ #backup-restore .sowel-moved }, [What makes backups](architecture/operations.md#backup-restore){ #service .sowel-moved }, [What the archive holds](architecture/operations.md#archive-format){ #archive-format .sowel-moved }, [Local backups](architecture/operations.md#local-backups-databackups){ #local-backups-databackups .sowel-moved }, [How a restore goes](architecture/operations.md#restore-flow){ #restore-flow .sowel-moved }, [Self-update](architecture/operations.md#self-update-spec-060){ #self-update-spec-060 .sowel-moved }, [Finding a new version](architecture/operations.md#detection){ #detection .sowel-moved }, [Replacing the container](architecture/operations.md#upgrade-flow){ #upgrade-flow .sowel-moved }, [Releases](architecture/operations.md#cicd-releases-spec-055){ #cicd-releases-spec-055 .sowel-moved }, [What the workflow does](architecture/operations.md#github-actions-workflow){ #github-actions-workflow .sowel-moved }, [Release script](architecture/operations.md#release-script){ #release-script .sowel-moved }, [Docker image](architecture/operations.md#docker-image-dockerfile){ #docker-image-dockerfile .sowel-moved }, [Activity feed](architecture/operations.md#activity-buffer-spec-101){ #activity-buffer-spec-101 .sowel-moved }, [From an event to a line](architecture/operations.md#event-flow){ #event-flow .sowel-moved }, [Who did it](architecture/operations.md#source-attribution){ #source-attribution .sowel-moved }, [Memory](architecture/operations.md#memory-footprint){ #memory-footprint .sowel-moved }, [Logs](architecture/operations.md#logging){ #logging .sowel-moved }, [Where they go](architecture/operations.md#strategy){ #strategy .sowel-moved }, [Files](architecture/operations.md#log-file-location){ #log-file-location .sowel-moved }, [Levels](architecture/operations.md#log-level-guidance){ #log-level-guidance .sowel-moved }, [Reading them](architecture/operations.md#retrieval-helpers){ #retrieval-helpers .sowel-moved }, [Time zone](architecture/operations.md#timezone-handling){ #timezone-handling .sowel-moved }, [How it is chosen](architecture/operations.md#detection-strategy){ #detection-strategy .sowel-moved }, [A new location needs a restart](architecture/operations.md#restart-required-after-location-change){ #restart-required-after-location-change .sowel-moved }, [In the interface](architecture/operations.md#exposing-the-tz-in-the-ui){ #exposing-the-tz-in-the-ui .sowel-moved }, [Environment variables](architecture/operations.md#environment-variables){ #environment-variables .sowel-moved } |
