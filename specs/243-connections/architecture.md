# Architecture: Spec 243

## What exists and is kept

- `managed_service_links` already links **one plugin** to **one instance** per capability, and `ServiceWiring` already fills that plugin's settings, moves it when its service moves (`follow`) and says when its requirement is met. The choice per integration needs no new table and no migration.
- An address elsewhere already lives in the plugin's settings and in `managed_service_instances.external`.
- Every official MQTT plugin declares `requires: mqtt-broker` in its published manifest. Only `supla_mqtt` (community) does not.

## Choices and the alternatives set aside

| Question                       | Choice                                                      | Set aside, and why                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Integrations and services      | Two notions, one journey                                    | **One notion** ("connection"): a broker brings no device and sat badly beside Netatmo. **Two journeys** (today): the user does the plumbing.                                                |
| Source of a service            | Per integration, default on the one in use                  | **One for the whole house**: simpler, but blocks two brokers and contradicts the stored model.                                                                                              |
| Services elsewhere             | Derived from the values in use                              | **A table of external services**: a second truth beside the plugins' settings, and a migration to fill it.                                                                                  |
| Who runs the install           | The server, one job in memory                               | **The browser** (today): a reload stops it. **A persisted job**: resuming Docker work blindly after a restart is worth less than the "missing service" state, which any path leads back to. |
| Where the catalogue texts live | The registry entry, the manifest for a package outside it   | **The manifest only**: unknown before the install, and a corrected text would cost a release per plugin.                                                                                    |
| Local address of the machine   | A setting, else the browser's private IPv4, else asked once | **Reading it from the container**: Docker gives its own network, and Docker Desktop's host network is a virtual machine.                                                                    |

## Declarations

### Registry entry and plugin manifest

`ConnectionInfo` and `SettingInfo` in `src/shared/types.ts`: name, examples, group, what one must own, account, keywords, `kind` (`pairing`, `push`, `account`, `local`, `none`), where to type the broker on a device (`menu`), guide, and per setting its label, help, unit, bounds, pattern and whether it is technical.

- Presentation (`connection`) is read from the registry, then the manifest. What runs (`settings`, `requires`) is read from the installed manifest, then the registry.
- The add form shows before the package is there, so the registry entry also carries `settings` and `requires`. `scripts/backfill-registry-sha256.mjs` copies them from the released tarball. `scripts/check-registry-bump.sh` fails when they differ from it. Nobody types them.
- Labels and bounds sit in `connection.settings`, not in the plugins' own definitions: they are written once, in the registry, and no plugin needs a release for them.
- `parseConnection` leaves out whatever is not well formed: the block of a personal source must not break a page.
- `kind: "push"` says that the devices reach the broker themselves. It replaces the `lan` flag on `requires` first planned, which cost a release of six plugins.
- OAuth stays given by the plugin (`supportsOAuth`). Today only SmartThings has it. Legrand and Netatmo ask for a client id, a secret and a refresh token: plain fields, with the portal named beside them.

Bounds are checked in the form and in `PUT /settings`, on the values that change only. A pattern is limited to 200 characters, and one that does not compile is ignored.

### Capabilities (`services/capabilities.json`, new, bundled)

```ts
// capability → what the pages say and do about it
interface CapabilityInfo {
  label: LocalizedText; // "MQTT broker"
  fields: Array<{ key: string; label: LocalizedText; secret?: boolean; required?: boolean }>;
  probe?: { kind: "mqtt" | "http" | "tcp"; url: string }; // field that holds the address
  // service id → what a device of the house signs in with
  deviceAccess?: Record<string, { username: string; secret: string }>;
}
```

A file of its own, not new fields in `services/registry.json`: installed versions of Sowel refuse an entry with a field they do not know and would stop getting updates for Mosquitto. The input that opens the port and the port itself come from `ports[].publish`. A capability without an entry is called by the name of the service that provides it. The keys `services.capability.*` leave the locales.

## Flow: adding Zigbee on an empty Sowel

```
/connections/add/zigbee2mqtt
  form = registry.settings + needs(registry.requires, service catalogue, instances, sources in use)
  │ Install
  ├─ POST /plugins/install                (existing: confirmations, fingerprint)
  └─ POST /integrations/zigbee2mqtt/setup { settings, sources }
        │ checked as a whole first: inputs, uniqueness, compatibility, kept data → 4xx, nothing started
        ▼ 202, the job
     SetupRunner (one job, in memory)
        mosquitto  ServiceManager.install → waits for the end of the operation
        zigbee2mqtt ServiceManager.install (requires: the instance just made)
        link      ServiceWiring.link per capability, or the typed values
        settings  SettingsManager.setMany
        start     IntegrationRegistry
        ▼ service.setup.changed at each step (admin only, like service.*)
  page: progress, then /connections/zigbee2mqtt
```

## Components

### What a link wrote goes with it

Removing an integration keeps its settings, for a new install to find them, except what its services had written there. Without the link, `mqtt://sowel-mosquitto:1883` would pass for an address typed by hand and a retry would settle on a service that is gone. For the same reason, a service an installed integration is linked to cannot be uninstalled (409 `in_use`), and an integration that leaves a service elsewhere for one of Sowel keeps nothing of the list typed for it.

An integration paused, updated or removed while a setup restarts it is not started again: the loader takes it out of the registry before stopping it, and the restart looks there after its own stop.

### New: `ui/src/components/connections/needs.ts`

`resolveNeeds(requires, chosen, house)`, pure: each need once, in install order, with cycles, optional needs, two needs met by one service, choices the house has outgrown. It decides what the form offers, and stays in the UI. The server does not trust its order: it receives one source per capability, works out the order from the catalogue and refuses what does not hold together.

### New: `src/services/setup-runner.ts`

Owns the job: `{ integrationId, steps: [{ kind, serviceId?, instanceId?, status }], error, startedAt }`. `start()` refuses with `setup_running` (409) and the other integration's id. A failure keeps the job until it is replaced or dismissed. It calls `ServiceManager` and `ServiceWiring`; it has no Docker code.

`InstallRequest.plugins` is not used here: links are written by the runner, explicitly, for every need, "already installed" included. That answers who writes the link.

### Sources, in `ServiceWiring`

- `externals()`: groups the unlinked, filled requirements of the plugins and the `external` values of the instances by capability and non-secret values. Key: a hash of both, without secrets, so it can be in a URL.
- Changing a source is a setup like another: the services of the integration that take the capability move first (`ServiceManager.reconfigure` with `requires`), then the integration itself, then those named in `alsoFor`.
- A choice can name an external service by its key: the browser never had its password.

### New: `src/services/probe.ts`

5 s, one try, answers `ok`, `unreachable`, `refused` or `unknown`. Admin only.

### Changed: `GET /api/v1/integrations`

Adds `connection`, `latestVersion`, `missing` (capabilities not met, unless devices answer: a plugin may live on its default address, never saved), `sources` (per capability: instance ids, external key or none). `serviceIssue` stays the first cause; `serviceIssues` lists all of them (FR8, two faults at once).

### Changed: `IntegrationPlugin`

```ts
pairing?: {
  open(seconds: number, network?: string): Promise<void>;
  close(): Promise<void>;
  state(): { open: boolean; secondsLeft: number; joining: number; networks?: string[] };
};
```

Optional, no `apiVersion` change. The server asks for 254 s at most, the limit Zigbee has; the network closes by itself then. A device's arrival is the existing `device.discovered`. `networks`: an integration that runs several (two dongles) lets the admin choose. `GET /integrations` tells `supportsPairing` and `supportsRefresh`.

`wrapPluginMethods` (spec 111) hands `pairing` over, and lets the errors of `refresh()` through: its only caller is the admin's request, which used to answer "done" to a failure.

### UI

The demo of 2026-12-23 is the base, on this branch. Its French texts go to the EN and FR locales.

- `pages/`: `ConnectionsPage`, `ConnectionPage`, `ConnectionSetupPage`, `AddConnectionPage`, `ExternalServicePage`; `ServiceInstancePage` changed.
- `components/connections/`: needs form, faults, add-device panel, equipment placement.
- `useServices`: the browser's install queue (`runInstall`) goes to the runner. The panel for a service on its own keeps a single install.
- Removed: `IntegrationsPage`, `PluginsPage`, `ServicesPage`, `IntegrationDrawer`, and the texts only they use.
- The shared `Dialog` takes, keeps and gives back the focus.

## API

| Method and path                                      | Role                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /api/v1/integrations/:id/setup`                | `{ settings?, sources, alsoFor? }`, 202 with the job. Adds, finishes, or changes a source |
| `GET /api/v1/integrations/setup`                     | The job in progress or the last failed one                                                |
| `DELETE /api/v1/integrations/setup`                  | Dismisses a failed job                                                                    |
| `GET /api/v1/services/external`                      | Services elsewhere, without secrets                                                       |
| `PUT /api/v1/services/external/:key`                 | New values, for all its users                                                             |
| `POST /api/v1/services/probe`                        | `{ capability, values }` or `{ key }`                                                     |
| `GET, POST, DELETE /api/v1/integrations/:id/pairing` | State, open, close                                                                        |

```ts
type SourceChoice =
  | { kind: "instance"; instanceIds: string[] }
  | { kind: "new"; serviceId: string; inputs: Record<string, ServiceInputValue>; keptData?: string }
  | { kind: "external"; values: Record<string, string> }
  | { kind: "none" }; // optional needs only
```

`kept_data` (409) now lists the choices of every service of the request. Setting `system.lan_address`: a private IPv4 address, empty by default. Event: `{ type: "service.setup.changed"; job: SetupJob | null }`.

All routes: `requireAdmin`. Secrets are never in an answer.

## Data model

No migration.

## Related work

- PR #1459 (spec 240, host-network services) touches `service-manager.ts` and `manifest.ts`. It is still open: slice B is written on `main` and changes few lines there, whichever comes second is rebased.
- PR #1460 is being split; its parts in `service-manager.ts` and `plugin-loader.ts` are rebased the same way.

## Files changed

| Domain       | File                                                                                                                                          | Change                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Types        | `src/shared/types.ts`, `src/shared/plugin-api.ts`, `src/packages/registry-types.ts`                                                           | Declarations above                          |
| Packages     | `src/packages/package-manager.ts`                                                                                                             | Serves `connection`, `settings`, `requires` |
| Services     | `src/services/{needs,setup-runner,sources}.ts` (new), `service-manager.ts`, `service-wiring.ts`, `manifest.ts`                                | Above                                       |
| Integrations | `src/integrations/integration-registry.ts`, `src/plugins/scoped-deps.ts` if pairing needs it                                                  | Pairing, list of issues                     |
| API          | `src/api/routes/{integrations,services,settings}.ts`                                                                                          | Routes, bounds                              |
| Registries   | `plugins/registry.json`, `services/capabilities.json`, `Dockerfile`, `scripts/backfill-registry-sha256.mjs`, `scripts/check-registry-bump.sh` | Declarations, copy, check                   |
| UI           | above                                                                                                                                         |                                             |
| Other repos  | `sowel-plugin-zigbee2mqtt`; `supla_mqtt` (community) could declare `requires`                                                                 | Pairing                                     |
