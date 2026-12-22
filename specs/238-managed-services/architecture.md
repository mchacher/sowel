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

The manifest types and `validateManifest(manifest)`: the allowlist of FR3. Used by the catalog at runtime and by `scripts/check-services-registry.ts` in CI, so both apply the same rules.

### New: `src/services/container-spec.ts`

`buildContainerSpec(manifest, instance, capabilities, host)` returns the Docker create options. Pure. It is where the guarantees live: named volumes only, the device only as chosen, `no-new-privileges`, `CapDrop: ["ALL"]`, memory limit, labels, network, ports published only when turned on, restart policy. Its tests are the security tests of the feature.

### New: `src/services/templates.ts`

Fills `{{inputs.x}}`, `{{secrets.x}}`, `{{requires.<capability>.<field>}}` and `{{instance.name}}` in environment values and config files. No logic, no loops: an unknown placeholder is an error.

### New: `src/services/service-manager.ts`

Owns instances: the SQLite rows, the per-instance operation queue, the install, reconfigure, update and uninstall pipelines (FR4, FR9, FR13), the state machine (FR8), reconcile, restart counting, rollback on a failed update, and the restore at boot (FR10). Emits `service.status.changed` and `service.operation.progress`. Gated off in shadow mode.

### New: `src/services/service-wiring.ts`

Capabilities and links (FR7): the values an instance provides, the `requires` of installed plugins (read from their manifests through `PackageManager`), writing a linked plugin's settings with the settings manager and restarting it through `IntegrationRegistry`, `combine: "comma-list"` for several instances, detach.

### Diagnosis (FR20): `ServiceWiring.diagnose(pluginId)`

Walks the links of a plugin's requirements, then the requirements of those instances, and returns the first instance that is not `running`, with its state, reason and the action that fixes it. `IntegrationRegistry`, where spec 216 normalises a plugin's `getStatusDetail()`, asks it first for a disconnected integration and puts the result in `statusDetail` with a structured `serviceIssue { instanceId, state, action }` beside it, so the UI renders the action and the link. A `service.status.changed` re-evaluates the integrations that depend on that instance, so the panel follows without waiting for the next sample.

### New: `src/services/service-backup.ts`

Hooks into `BackupManager`: at export, reads each instance's backup paths through `getArchive` into `services/<instance id>/`; at import, keeps them aside for the restore at boot. The 200 MB cap per instance.

### New: `src/services/serial-devices.ts`

Runs the helper, parses the `/dev/serial/by-id` listing, and recognises known coordinators (USB vendor and product to adapter type).

### New: `src/api/routes/services.ts` and `src/api/routes/service-ui-proxy.ts`

Admin-only routes (with `preHandler: requireAdmin` on each route, not a path test). The proxy is one route per path that carries an HTTP handler (`@fastify/reply-from`, new dependency) and a WebSocket handler on Sowel's own `@fastify/websocket`, which relays to the service. `@fastify/http-proxy`'s WebSocket mode cannot be used next to `@fastify/websocket`: both upgrade listeners take the socket and the connection closes, whatever its documentation says (spike of 2026-12-21). The relay builds the upstream request itself, so neither Sowel's cookie nor `Authorization` reaches the service (the proxy's default WebSocket header rewrite forwards the cookie), adds the service's interface token, and keeps the proxied sockets per session to close them when the session ends. The upstream is resolved per request from the instance.

### New: `services/registry.json` and `scripts/check-services-registry.ts`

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

Migration: next free number when implemented (050 is claimed by two open PRs at the time of writing).

```sql
CREATE TABLE managed_service_instances (
  id TEXT PRIMARY KEY,               -- UUID v4
  service_id TEXT NOT NULL,          -- catalog id
  name TEXT NOT NULL,                -- admin's name, unique
  container_name TEXT NOT NULL UNIQUE,
  catalog_version TEXT NOT NULL,
  image_digest TEXT NOT NULL,
  previous_digest TEXT,              -- kept for the rollback of a failed update
  inputs TEXT NOT NULL,              -- JSON
  secrets TEXT NOT NULL,             -- JSON, redacted from the API
  state TEXT NOT NULL,
  state_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE managed_service_links (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES managed_service_instances(id) ON DELETE CASCADE,
  consumer_kind TEXT NOT NULL,       -- 'plugin' | 'instance'
  consumer_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (instance_id, consumer_kind, consumer_id, capability)
);
```

Both tables join `BACKUP_TABLES`. Secrets stay in SQLite in clear, as plugin passwords already do in `settings`.

## Types (`src/shared/types.ts`)

`ServiceManifest`, `ServiceCatalogEntry`, `ServiceInstance`, `ServiceInstanceView` (secrets out), `ServiceState`, `ServiceOperationStep`, `CapabilityValues`, `ServiceAvailability`. Events:

```ts
| { type: "service.status.changed"; instanceId: string; state: ServiceState; reason?: string }
| { type: "service.operation.progress"; instanceId: string; operation: "install" | "update" | "reconfigure" | "uninstall" | "restore"; step: ServiceOperationStep; status: "running" | "done" | "failed"; message?: string }
```

`service` joins the admin-only event prefixes of the WebSocket.

## API

| Method and path                                                            | Role                                                                                                        |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/services/availability`                                        | Docker available, reason, host network supported, architecture                                              |
| `GET /api/v1/services/catalog`                                             | Catalog entries, with installable or not and why                                                            |
| `GET /api/v1/services/instances`                                           | Installed instances (views)                                                                                 |
| `POST /api/v1/services/instances`                                          | Install: `{ serviceId, name, inputs, requires, start? }` (`start` defaults to true), 202 with the operation |
| `GET /api/v1/services/instances/:id`                                       | One instance, its links and capabilities                                                                    |
| `PUT /api/v1/services/instances/:id`                                       | Reconfigure                                                                                                 |
| `POST /api/v1/services/instances/:id/{start,stop,restart,update,recreate}` | Actions                                                                                                     |
| `DELETE /api/v1/services/instances/:id`                                    | Uninstall: `{ deleteData, confirmName }`                                                                    |
| `GET /api/v1/services/instances/:id/logs`                                  | Tail, follow (streamed), download                                                                           |
| `POST /api/v1/services/instances/:id/secrets/reveal`                       | Reveal the secrets, audited                                                                                 |
| `GET /api/v1/services/host/serial-devices`                                 | Serial devices of the host                                                                                  |
| `POST /api/v1/services/:serviceId/manual`                                  | The manual path: compose snippet and files for given inputs                                                 |
| `PUT /api/v1/plugins/:id/requirements/:capability`                         | Link to an instance, or detach                                                                              |
| `/services/:instanceId/ui/*`                                               | Proxied web interface (HTTP and WebSocket)                                                                  |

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
| Backup                | `src/backup/backup-manager.ts`                                                                                                                                                                              | New tables; `services/` entries through `service-backup`                   |
| API                   | `src/api/routes/services.ts`, `service-ui-proxy.ts`, `server.ts`, `websocket.ts`                                                                                                                            | Routes, proxy, admin-only events                                           |
| DB                    | `migrations/0NN_managed_services.sql`                                                                                                                                                                       | Two tables                                                                 |
| Types                 | `src/shared/types.ts`                                                                                                                                                                                       | Types and events                                                           |
| UI                    | `ui/src/pages/ServicesPage.tsx`, `ServiceInstancePage.tsx`, `ui/src/components/services/*`, `ui/src/store/useServices.ts`, `ui/src/api/services.ts`, admin navigation, plugin panel, updates panel, locales | New page, instance page, install form, uninstall sheet, requirements panel |
| Catalog               | `services/registry.json`, `scripts/check-services-registry.ts`, `.github/workflows/*`                                                                                                                       | Catalog and its CI job                                                     |
| Plugins (other repos) | `sowel-plugin-zigbee2mqtt`, `sowel-plugin-lora2mqtt` manifests                                                                                                                                              | `requires` block, minor release, registry bump                             |
| Docs                  | see the spec's Docs Delta                                                                                                                                                                                   |                                                                            |
