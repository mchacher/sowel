# Architecture: Spec 238

## Choices and the alternatives set aside

| Question                     | Choice                                                                                     | Set aside, and why                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| How Sowel runs a service     | Docker Engine API through the socket (dockerode), as self-update does                      | **Editing the user's compose file** and running `docker compose up` from a helper: Sowel would write a file the user also edits, needs the compose path, and works only for compose installs. **Running the service inside Sowel's process or image**: what PR #1409 did for Matter; it costs every user the weight, and forces Sowel onto the host network. |
| Where a service is described | A manifest in Sowel's terms, inside `services/registry.json`, checked against an allowlist | **Raw compose fragments in the catalog**: any Docker option could slip in (privileged, host mounts, the socket).                                                                                                                                                                                                                                             |
| How images are pinned        | Multi-architecture index digest                                                            | **Tags**: a tag moves; the digest is what was reviewed.                                                                                                                                                                                                                                                                                                      |
| Trust                        | Official owners only (`OFFICIAL_OWNERS`)                                                   | Community tier: needs a permission screen, later spec.                                                                                                                                                                                                                                                                                                       |
| Docker access                | The socket, mounted as today                                                               | **Socket proxy** (#639): creating a container is host root whatever the filter.                                                                                                                                                                                                                                                                              |
| Service web interfaces       | Proxied by Sowel under an admin session                                                    | **Published ports**: Zigbee2MQTT's frontend has no password by default.                                                                                                                                                                                                                                                                                      |
| Plugin settings              | Filled by Sowel from the instance (wiring), in the plugin's existing keys                  | **A new settings channel for plugins**: every MQTT plugin would need a new release to read it; the existing keys already say everything.                                                                                                                                                                                                                     |

## Flow: installing Zigbee2MQTT

```
Admin: Install Zigbee2MQTT (name, dongle, base topic; broker = sowel-mosquitto)
  │
  ▼
POST /api/v1/services/instances ──► ServiceManager.install()   (202 + operation id)
  │                                    │  lock: instance + Docker operations (shared with UpdateManager)
  │                                    ▼
  │                                 ServiceCatalog.entry("zigbee2mqtt")  → manifest, validated (allowlist)
  │                                 ServiceWiring.resolveRequires()      → mqtt-broker values of sowel-mosquitto
  │                                 buildContainerSpec(manifest, inputs, secrets, capabilities, host)
  │                                    │  pure function: the security boundary, fully unit-tested
  │                                    ▼
  │                                 DockerHost: check → pull(digest) → volume → putArchive(config files)
  │                                             → create → start → wait health
  │                                    │  each step: service.operation.progress
  │                                    ▼
  │                                 ServiceWiring.link(instance, plugin zigbee2mqtt)
  │                                    → settings integration.zigbee2mqtt.{mqtt_url, …, base_topic}
  │                                    → IntegrationRegistry restart of the plugin
  ▼
WebSocket: service.operation.progress …, service.status.changed (running)
```

## Flow: watching

```
DockerHost.events (start, die, health_status, destroy; filtered on Sowel's labels + instance id)
  └─► ServiceManager.onDockerEvent → state machine → service.status.changed
timer 60 s + boot ──► ServiceManager.reconcile() → inspect every instance → same state machine
restart counter (5 in 10 min) ──► unhealthy + one admin notification
```

## Components

### New: `src/services/docker-host.ts`

The one place that talks to the Docker daemon. Extracted from `UpdateManager` (socket check, `findSelfContainer`, helper containers, bounded log tail), which then uses it, with no change of behavior. Adds:

- `self()`: Sowel's container, its networks, its published ports, its compose project (or none), its network mode.
- `pull(ref, digest, onProgress)`, `ensureVolume`, `createContainer(spec)`, `start`, `stop`, `remove`, `inspect`.
- `putFiles(container, files)` and `getArchive(container, path)` (config files, backups).
- `events(filter)`: the event stream, reconnected when it drops.
- `logs(container, { tail, follow })`.
- `runHelper(...)`: the short-lived helper pattern of spec 060, reused for the serial device listing.
- `operationLock`: one Docker operation at a time across self-update and services.

### New: `src/services/service-catalog.ts`

Fetches `services/registry.json` (remote with a 1 h cache, bundled copy as fallback, the registry pattern of specs 059 and 066), keeps entries whose owner is official and whose manifest passes `validateManifest`, and logs the others once.

### New: `src/services/manifest.ts`

The manifest types and `validateManifest(manifest)`: the allowlist of FR3. Used by the catalog at runtime and by `scripts/services/check.ts` in CI, so both apply the same rules.

### New: `src/services/container-spec.ts`

`buildContainerSpec(manifest, instance, capabilities, host)` returns the Docker create options. Pure. It is where the guarantees live: named volumes only, the device only as chosen, `no-new-privileges`, `CapDrop: ["ALL"]`, memory limit, labels, network, ports published only when turned on, restart policy. Its tests are the security tests of the feature.

### New: `src/services/templates.ts`

Fills `{{inputs.x}}`, `{{secrets.x}}`, `{{requires.<capability>.<field>}}` and `{{instance.name}}` in environment values and config files. No logic, no loops: an unknown placeholder is an error.

### New: `src/services/service-manager.ts`

Owns instances: the SQLite rows, the per-instance operation queue, the install, reconfigure, update and uninstall pipelines (FR4, FR9, FR13), the state machine (FR8), reconcile, restart counting, rollback on a failed update, and the restore at boot (FR10). Emits `service.status.changed` and `service.operation.progress`. Gated off in shadow mode.

### New: `src/services/service-wiring.ts`

Capabilities and links (FR7): the values an instance provides, the `requires` of installed plugins (read from their manifests through `PackageManager`), writing a linked plugin's settings with the settings manager and restarting it through `IntegrationRegistry`, `combine: "comma-list"` for several instances, detach. In a list, only what a link wrote is changed, in place: the Zigbee2MQTT plugin names the devices of the first topic without a prefix, so a topic that moves renames devices. When a Zigbee2MQTT moves to another broker, the plugin that used the same one follows; `differsFrom` names the services that use another.

### Diagnosis (FR20): `ServiceWiring.diagnose(pluginId)`

Walks the links of a plugin's requirements, then the requirements of those instances, and returns the first instance that is not `running`, with its state, reason and the action that fixes it. `IntegrationRegistry`, where spec 216 normalises a plugin's `getStatusDetail()`, asks it first for a disconnected integration and puts the result in `statusDetail` with a structured `serviceIssue { instanceId, state, action }` beside it, so the UI renders the action and the link. It is computed at each read, never stored; the UI reads again on `service.status.changed`.

### New: `src/services/service-data.ts`

Copies a service's data out of its container and back, one tar per backup path, in a folder only Sowel reads. Three uses: the copy an update makes before the new version runs (`data/service-snapshots/<id>/`), Sowel's backup (`services/<id>/<n>.tar` in the ZIP, 200 MB per instance, with a report of what was left out), and the restore (`data/service-restore/<id>/`, taken at the next boot). `BackupManager` asks the service manager for the data; it knows nothing of Docker.

### Never losing a Zigbee network

- **Update**: from the copy to the first healthy run of the new version, what to go back to is in the instance row (`rollback`). Sowel may stop at any point: the instance then refuses to start or update until the new version proves healthy, or until the admin recreates it, which goes back.
- **Restore**: a `.started` mark is written before the first volume is made and removed once the data is in. While it is there, what Docker holds is half done and is made again from the copy.
- **Same machine**: a service already there keeps its data, and the version its container runs (label `org.sowel.entry`).
- **Uninstall then install**: data kept by a service that cannot rebuild it is never reused silently. The install answers `kept_data` with the choices, and takes `keptData`: the container name it belonged to, or `new`.
- **Lost volume**: recreate answers `data_lost` until the admin asks for new data (`newData`).

### New: `src/services/serial-devices.ts`

Runs the helper, parses the `/dev/serial/by-id` listing, and recognises known coordinators (USB vendor and product to adapter type).

### New: `src/api/routes/services.ts` and `src/api/routes/service-ui-proxy.ts`

Admin-only routes (with `preHandler: requireAdmin` on each route, not a path test). The proxy is one route that carries an HTTP handler (Node's own HTTP client, `GET` only: Zigbee2MQTT's interface does everything else through its WebSocket) and a WebSocket handler on Sowel's own `@fastify/websocket`, which relays to the service. `@fastify/http-proxy`'s WebSocket mode cannot be used next to `@fastify/websocket`: both upgrade listeners take the socket and the connection closes, whatever its documentation says (spike of 2026-12-21). The relay builds the upstream request itself, so neither Sowel's cookie nor `Authorization` reaches the service (the proxy's default WebSocket header rewrite forwards the cookie), adds the service's interface token, and keeps the proxied sockets per session to close them when the session ends. The upstream is resolved per request from the instance.

Sowel's session is a bearer token, which a new tab does not send. The page first asks `POST …/ui-session`, and gets a cookie limited to that interface's path (`HttpOnly`, `SameSite=Strict`, 12 h). The interface runs under Sowel's origin, so a script in it could read what Sowel's page stores: Sowel's own content security policy is kept on it (no inline script), the service's cookies and headers are dropped, and only official images pinned by digest are in the catalog.

### New: `services/registry.json` and `scripts/services/check.ts`

The catalog, and its CI check: owner, digest resolving to an index with amd64 and arm64, `validateManifest`. A new job in the PR workflow, like the registry bump integrity job.

### Changed: plugin manifests

`requires?: PluginRequirement[]` in the manifest type (`src/shared/plugin-api.ts`), read by `PackageManager`. Optional: no change for any existing plugin.

```ts
interface PluginRequirement {
  capability: string; // "mqtt-broker"
  settings: Record<string, string>; // capability field → plugin setting key
  combine?: "single" | "comma-list"; // how several linked instances fill one setting
  optional?: boolean;
}
```

## Data model

Migrations 051 (both tables), 052 (`written`) and 053 (`rollback`), one per slice so that a release between two slices stays valid.

```sql
CREATE TABLE managed_service_instances (
  id TEXT PRIMARY KEY,                    -- UUID v4
  service_id TEXT NOT NULL,               -- catalog id
  name TEXT NOT NULL UNIQUE,              -- admin's name
  container_name TEXT NOT NULL UNIQUE,
  entry TEXT NOT NULL,                    -- JSON, the catalog entry it runs: the catalog may move on
  previous_entry TEXT,                    -- JSON, its image is kept until the next update
  inputs TEXT NOT NULL DEFAULT '{}',      -- JSON
  secrets TEXT NOT NULL DEFAULT '{}',     -- JSON, never in an API answer
  external TEXT NOT NULL DEFAULT '{}',    -- JSON, capabilities met by hand
  host_ports TEXT NOT NULL DEFAULT '{}',  -- JSON, ports bound on 127.0.0.1
  desired TEXT NOT NULL DEFAULT 'running',-- the admin's choice, for when there is no container
  has_data INTEGER NOT NULL DEFAULT 0,    -- its volumes were made once
  rollback TEXT,                          -- JSON, an update not yet known to work
  state TEXT NOT NULL,
  state_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE managed_service_links (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES managed_service_instances(id) ON DELETE CASCADE,
  consumer_kind TEXT NOT NULL,            -- 'plugin' | 'instance'
  consumer_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  written TEXT NOT NULL DEFAULT '{}',     -- JSON, settings last given to a plugin
  created_at TEXT NOT NULL,
  UNIQUE (instance_id, consumer_kind, consumer_id, capability)
);
```

Both tables join `BACKUP_TABLES`. Secrets stay in SQLite in clear, as plugin passwords already do in `settings`.

## Types (`src/shared/types.ts`)

`ServiceManifest`, `ServiceCatalogEntry`, `ServiceInstance`, `ServiceInstanceView` (secrets out), `ServiceState`, `ServiceOperationStep`, `CapabilityValues`, `ServiceAvailability`. Events:

```ts
| { type: "service.status.changed"; instanceId: string; state: ServiceState; reason: string | null }
| { type: "service.removed"; instanceId: string }
| { type: "service.operation.progress"; instanceId: string; operation: "install" | "update" | "reconfigure" | "uninstall" | "restore"; step: ServiceOperationStep; status: "running" | "done" | "failed"; message?: string }
```

`service` joins the admin-only event prefixes of the WebSocket.

## API

| Method and path                                                            | Role                                                                                                                             |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/services/availability`                                        | Docker available, reason, host network supported, architecture                                                                   |
| `GET /api/v1/services/catalog`                                             | Catalog entries, with installable or not and why                                                                                 |
| `GET /api/v1/services/instances`                                           | Installed instances (views)                                                                                                      |
| `POST /api/v1/services/instances`                                          | Install: `{ serviceId, name, inputs, requires, start?, keptData?, plugins? }` (`start` defaults to true), 202 with the operation |
| `GET /api/v1/services/instances/:id`                                       | One instance, its links and capabilities                                                                                         |
| `PUT /api/v1/services/instances/:id`                                       | Reconfigure                                                                                                                      |
| `POST /api/v1/services/instances/:id/{start,stop,restart,update,recreate}` | Actions                                                                                                                          |
| `DELETE /api/v1/services/instances/:id`                                    | Uninstall: `{ deleteData, confirmName }`                                                                                         |
| `GET /api/v1/services/instances/:id/logs`                                  | Last 500 lines, read again by the page to follow; `?all=true` to download                                                        |
| `POST /api/v1/services/instances/:id/secrets/reveal`                       | Reveal the secrets, audited                                                                                                      |
| `GET /api/v1/services/host/serial-devices`                                 | Serial devices of the host                                                                                                       |
| `POST /api/v1/services/:serviceId/manual`                                  | The manual path: compose snippet and files for given inputs                                                                      |
| `PUT /api/v1/plugins/:id/requirements/:capability`                         | Link to an instance, or detach                                                                                                   |
| `GET /api/v1/plugins/:id/requirements`                                     | What a plugin needs, and what meets it                                                                                           |
| `POST /api/v1/services/instances/:id/ui-session`                           | Opens the web interface: sets its cookie                                                                                         |
| `/services/:instanceId/ui/*`                                               | Proxied web interface (HTTP and WebSocket)                                                                                       |

## Boot order

After `PackageManager` and `PluginLoader` have loaded the installed plugins (wiring reads their manifests), before `IntegrationRegistry.startAll()`: reconcile, then restore any instance a restored backup brought back. Not in shadow mode. `UpdateManager.refreshComposeContext()` and the service manager share the `DockerHost` started just before.

## Files changed

| Domain                | File                                                                                                                                                                                                        | Change                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Services              | `src/services/*`                                                                                                                                                                                            | New (above)                                                                |
| Core                  | `src/core/update-manager.ts`                                                                                                                                                                                | Uses `DockerHost`; takes the shared operation lock                         |
| Core                  | `src/index.ts`                                                                                                                                                                                              | Builds and starts the service manager; shutdown closes the event stream    |
| Packages              | `src/packages/package-manager.ts`, `src/shared/plugin-api.ts`                                                                                                                                               | Manifest `requires`                                                        |
| Integrations          | `src/integrations/integration-registry.ts`, `src/api/routes/integrations.ts`                                                                                                                                | Status detail from the service chain, `serviceIssue` (FR20)                |
| Backup                | `src/backup/backup-manager.ts`                                                                                                                                                                              | New tables; `services/` entries through `service-data`                     |
| API                   | `src/api/routes/services.ts`, `service-ui-proxy.ts`, `server.ts`, `websocket.ts`                                                                                                                            | Routes, proxy, admin-only events                                           |
| DB                    | `migrations/051` to `053`                                                                                                                                                                                   | Two tables                                                                 |
| Types                 | `src/shared/types.ts`                                                                                                                                                                                       | Types and events                                                           |
| UI                    | `ui/src/pages/ServicesPage.tsx`, `ServiceInstancePage.tsx`, `ui/src/components/services/*`, `ui/src/store/useServices.ts`, `ui/src/api/services.ts`, admin navigation, plugin panel, updates panel, locales | New page, instance page, install form, uninstall sheet, requirements panel |
| Catalog               | `services/registry.json`, `scripts/services/check.ts`, `.github/workflows/*`                                                                                                                                | Catalog and its CI job                                                     |
| Plugins (other repos) | `sowel-plugin-zigbee2mqtt`, `sowel-plugin-lora2mqtt` manifests                                                                                                                                              | `requires` block, minor release, registry bump                             |
| Docs                  | see the spec's Docs Delta                                                                                                                                                                                   |                                                                            |
