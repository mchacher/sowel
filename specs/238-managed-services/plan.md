# Implementation Plan: Spec 238

Each slice is its own pull request, stacked on the previous one. Nothing is visible to users before slice F.

## Slices

### Slice A: Docker host and catalog

- [x] A.1 Extract `DockerHost` from `UpdateManager` (socket check, self container, helpers, log tail); `UpdateManager` uses it. No behavior change: the self-update tests pass unchanged.
- [x] A.2 `self()` (networks, published ports, compose project, network mode), pull by digest with progress, volumes, create, start, stop, remove, inspect, put and get archive, logs, event stream, shared operation lock.
- [x] A.3 Manifest types and `validateManifest` (allowlist of FR3).
- [x] A.4 `ServiceCatalog` (remote, cache, bundled fallback, official owners, validation).
- [x] A.5 `services/registry.json` with Mosquitto and Zigbee2MQTT, `scripts/services/check.ts`, CI job.

### Slice B: Instances and lifecycle

- [x] B.1 Types, events, migration (two tables), backup tables.
- [x] B.2 `templates.ts` and `buildContainerSpec`.
- [x] B.3 `ServiceManager`: install pipeline with cleanup on failure and the install without starting, start, stop, restart, reconfigure, uninstall (data kept or deleted), recreate.
- [x] B.4 State machine, Docker events, reconcile at boot and every 60 s, restart counting and the one notification.
- [x] B.5 Shadow mode gate, label and instance id checks, refusal of foreign containers and names.
- [x] B.6 Serial devices helper and known coordinators.
- [x] B.7 Routes (admin only, `preHandler`), WebSocket events, audit log entries.

### Slice C: Wiring

- [x] C.1 Plugin manifest `requires`, read by `PackageManager`.
- [x] C.2 `ServiceWiring`: capabilities, links, settings written, integration restarted, comma list, detach, values pushed again on change.
- [x] C.3 Service-to-service requirements (Zigbee2MQTT on Mosquitto) and the uninstall guard.
- [x] C.4 Diagnosis (FR20): `diagnose()` down the chain, status detail and `serviceIssue` in `IntegrationRegistry`, re-evaluation on `service.status.changed`.
- [ ] C.5 Zigbee2MQTT and LoRa2MQTT plugins: `requires` block, minor releases, registry bumps (their own repos).

### Slice D: Updates

- [x] D.1 Update detection against the catalog (done, `updateVersion` on each instance), rows in the updates panel (with slice F).
- [x] D.2 Update pipeline: backup, pull, recreate, health wait, rollback on the previous digest.

### Slice E: Backup and restore

- [x] E.1 Export of backup paths into `services/<instance id>/`, cap and report.
- [x] E.2 Restore at boot: recreate, data put back, `needs_attention` for a missing device or a foreign container.

### Slice F: Interface

- [x] F.1 To-scale mockup of the Services page, the instance page, the install form and the plugin requirements panel, validated by the maintainer before any UI code.
- [x] F.2 Services page, instance page, install form with live steps, uninstall sheet, logs view.
- [x] F.3 Plugin panel requirements, settings shown as coming from an instance, Detach; the service issue with its action and link; on the instance page, the dependent integrations and their state.
- [x] F.4 Manual path view (compose snippet).

### Slice G: Web interface proxy

- [x] G.1 One route per path with an HTTP handler and a WebSocket relay on `@fastify/websocket`, admin session, header stripping, interface token, sockets closed with the session; Zigbee2MQTT's `frontend.base_url` and `frontend.auth_token` set by the manifest.

### Slice H: Documentation and real hosts

- [x] H.1 Docs delta of the spec, EN and FR, screenshots.
- [ ] H.2 Acceptance run, stages 1 to 4 of the real-host test plan below.

## De-risk results (2026-12-21)

Run on Docker Desktop (arm64) with Zigbee2MQTT 2.14.4 and Mosquitto 2.1.4, without a Zigbee coordinator. Scripts in the session scratchpad, not kept.

| Question                                                     | Result                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zigbee2MQTT configured by `ZIGBEE2MQTT_CONFIG_*`             | Works. Applied by writing them into `configuration.yaml` at each start (`settings.write()` in the onboarding step), so the env always wins; password in clear in the file.                                                                                                                                      |
| Zigbee2MQTT with no config file                              | Writes its own from the env when `Z2M_ONBOARD_NO_SERVER=1`; no seed file needed.                                                                                                                                                                                                                                |
| Zigbee2MQTT with `--cap-drop ALL`, `no-new-privileges`       | Starts normally up to the coordinator connection. Device access to check on a real dongle (slice H).                                                                                                                                                                                                            |
| Frontend under `/services/<id>/ui/` through a Fastify proxy  | Works in headless Chromium: page, assets (relative paths), WebSocket at `<base>/api` (built from `location`), no failed request.                                                                                                                                                                                |
| `@fastify/http-proxy` WebSocket next to `@fastify/websocket` | Fails: both take the upgrade, connection closed. Replaced by one route with an HTTP handler (`@fastify/reply-from`) and a `wsHandler` relay: 10 checks pass (auth on HTTP and WS, no cookie or `Authorization` upstream, Sowel's `/ws` unaffected, logout closes the relay, client-to-service messages arrive). |
| A container created by Sowel reached by name                 | Works on a compose-style network. Fails on the default bridge; works after creating a network and connecting Sowel and the service to it.                                                                                                                                                                       |
| Mosquitto with `--cap-drop ALL`                              | Crash loop as root (ownership change refused). Works as `--user 1883:1883` with no capability, or as root with CHOWN, SETUID, SETGID. The spec takes the first.                                                                                                                                                 |
| Mosquitto password file written by Sowel                     | A `$7$` PBKDF2-SHA512 line generated in Node is accepted; a wrong password is refused.                                                                                                                                                                                                                          |

Left for slice H on a Linux host: USB device passthrough and the serial listing helper, a host-network service, the network connection lost when Sowel's container is recreated by self-update, a real coordinator.

## Test Plan

### Modules to test

`manifest.ts`, `container-spec.ts`, `templates.ts`, `service-catalog.ts`, `service-manager.ts`, `service-wiring.ts`, `service-data.ts`, `serial-devices.ts`, `docker-host.ts` (against a fake daemon), `update-manager.ts` (unchanged behavior), the routes and the proxy. Docker is faked by a recording `DockerHost`; one opt-in integration suite runs against a real daemon when `SOWEL_TEST_DOCKER=1` (not in CI).

### Scenarios

| Module               | Scenario                                                                                                 | Expected                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| manifest             | A host path volume, `privileged`, the Docker socket, a capability outside the allowlist, no memory limit | Each refused with its reason                                                                                                       |
| manifest             | The Mosquitto and Zigbee2MQTT entries                                                                    | Accepted                                                                                                                           |
| container-spec       | Any valid manifest                                                                                       | `no-new-privileges`, `CapDrop: ALL`, memory limit, Sowel's labels with the instance id, no compose label, restart `unless-stopped` |
| container-spec       | Publishable port turned off, then on                                                                     | Not published, then published on the chosen host port                                                                              |
| container-spec       | Serial device chosen                                                                                     | Only that device mapped, by its `by-id` path                                                                                       |
| container-spec       | `sowel` network, Sowel on a bridge network                                                               | Joins Sowel's network                                                                                                              |
| container-spec       | Sowel on the host network                                                                                | Dedicated network, ports on 127.0.0.1                                                                                              |
| container-spec       | `host` network service, Sowel publishes no port                                                          | Refused                                                                                                                            |
| templates            | Inputs, secrets, requires, instance name                                                                 | Filled; unknown placeholder is an error                                                                                            |
| catalog              | Remote down                                                                                              | Bundled copy used                                                                                                                  |
| catalog              | Entry with a non-official owner, or an invalid manifest                                                  | Ignored, one warning                                                                                                               |
| catalog              | `sowelVersion` not satisfied                                                                             | Listed, not installable                                                                                                            |
| service-manager      | Install nominal                                                                                          | Steps in order, progress events, state `running`, audit entry                                                                      |
| service-manager      | Install with `start: false`, then reconcile and a Sowel restart                                          | Container created and wired, never started, state `stopped`; a later start works                                                   |
| service-manager      | Pull fails, health never comes                                                                           | Stops at the step, container removed, new volume removed, existing volume kept, log tail in the message                            |
| service-manager      | Container name taken by a foreign container                                                              | Refused before any creation                                                                                                        |
| service-manager      | Host port in use                                                                                         | Refused before any creation                                                                                                        |
| service-manager      | Installed stopped, host port in use                                                                      | Installed; the start is refused while the port is taken                                                                            |
| service-manager      | Started after a start refused for its port                                                               | Container made again, port open, data kept                                                                                         |
| container-spec       | Mosquitto set to accept devices without a password                                                       | No password file, any login accepted                                                                                               |
| service-manager      | Docker event `die` then `start`                                                                          | `stopped` then `running`, events emitted                                                                                           |
| service-manager      | 6 restarts in 10 min                                                                                     | `unhealthy`, one notification; none again before 10 min healthy                                                                    |
| service-manager      | Container removed from the host                                                                          | `missing`, recreate available                                                                                                      |
| service-manager      | Device missing at start                                                                                  | `needs_attention`, container not started                                                                                           |
| service-manager      | Sowel restarted mid-install                                                                              | `error` with Retry and Remove, no automatic retry                                                                                  |
| service-manager      | Self-update running                                                                                      | Service operation refused, and the reverse                                                                                         |
| service-manager      | Shadow mode                                                                                              | No call to any Docker write method, no reconcile                                                                                   |
| service-manager      | A foreign container with Sowel's labels but another instance id                                          | Never touched                                                                                                                      |
| service-manager      | Uninstall, data kept then deleted                                                                        | Volume kept; deleted only with the matching name                                                                                   |
| service-manager      | Uninstall of a broker required by another instance                                                       | Refused, names the dependent                                                                                                       |
| service-manager      | Update healthy                                                                                           | New digest, previous kept, volume reused, seed files untouched                                                                     |
| service-manager      | Update never healthy                                                                                     | Back on the previous digest, failure reported                                                                                      |
| wiring               | Link Mosquitto to the Zigbee2MQTT plugin                                                                 | `mqtt_url`, `mqtt_username`, `mqtt_password` written, plugin restarted                                                             |
| wiring               | Two Zigbee2MQTT instances linked                                                                         | `base_topic` is the comma list of both                                                                                             |
| wiring               | Reconfigure changes the password                                                                         | Every linked plugin and instance gets the new value                                                                                |
| wiring               | Detach                                                                                                   | Values kept, link removed, settings editable                                                                                       |
| wiring               | Plugin without `requires`                                                                                | Nothing changes                                                                                                                    |
| wiring               | External broker                                                                                          | Values in settings, no link                                                                                                        |
| wiring (diagnose)    | Zigbee2MQTT plugin disconnected, its instance stopped                                                    | Detail names the instance, action start                                                                                            |
| wiring (diagnose)    | Instance running, its broker instance stopped                                                            | Detail names the broker                                                                                                            |
| wiring (diagnose)    | Every instance running                                                                                   | Plugin's own detail kept                                                                                                           |
| wiring (diagnose)    | Requirement external                                                                                     | No service issue                                                                                                                   |
| integration-registry | `service.status.changed` on a required instance                                                          | Integration status re-evaluated, event emitted                                                                                     |
| backup               | Export with a backup manifest                                                                            | Paths in `services/<id>/`, excluded paths absent                                                                                   |
| backup               | Instance over 200 MB                                                                                     | Left out, reported in the backup report                                                                                            |
| backup               | `backup: false`                                                                                          | Not exported; restored empty with the "pair again" reason                                                                          |
| backup               | Restore on a fresh host                                                                                  | Instance recreated with its data; missing device puts it in `needs_attention`                                                      |
| serial-devices       | `by-id` listing with a ZBDongle-E and an unknown device                                                  | Both listed, adapter type prefilled for the first                                                                                  |
| docker-host          | Event stream drops                                                                                       | Reconnected, reconcile run                                                                                                         |
| update-manager       | Existing self-update tests                                                                               | Pass unchanged after the extraction                                                                                                |
| routes               | Standard user on every service route, encoded paths included                                             | 403                                                                                                                                |
| routes               | Instance view                                                                                            | No secret in the answer                                                                                                            |
| proxy                | No session, standard user                                                                                | Refused                                                                                                                            |
| proxy                | Admin                                                                                                    | HTTP and WebSocket reach the instance; no Sowel cookie or `Authorization` forwarded                                                |
| proxy                | Session ends                                                                                             | Proxied WebSocket closed                                                                                                           |

## Validation Plan

- `npm run validate`
- `check-specs-complete`, `check-specs-index folders`, `check-docs-parity`, `check-docs-impact`, `scripts/services/check.ts`
- The real-host test plan below. The Services page ships without its menu entry, reachable by its URL only, until stage 3 has passed.

## Real-host test plan

The only Zigbee dongle available is the production one, so everything that does not need it is tested on a separate VM first. Shadow mode cannot serve here: it changes nothing in Docker.

### Stage 1: test VM, no dongle

A blank Debian amd64 VM with Docker and the shipped compose file, never a copy of production (same address, same tunnel). Run at each slice.

| Slice | Checks                                                                                                                                                                                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | A real self-update from one candidate image to the next, since its Docker code moves.                                                                                                                       |
| B     | Mosquitto installed, stopped, restarted, killed from the host, uninstalled with data kept then deleted; pull failure; Sowel restarted mid-install; install without starting; a foreign container untouched. |
| C     | The Zigbee2MQTT plugin wired to Mosquitto, detached, wired again; the diagnosis with Mosquitto stopped.                                                                                                     |
| D     | Update, and rollback with a bad digest on a test catalog; services still reachable after Sowel's own self-update.                                                                                           |
| E     | Backup, then restore on a second blank VM; the missing dongle gives `needs_attention`.                                                                                                                      |
| F, G  | The whole path from the interface; the service's web interface with and without an admin session.                                                                                                           |

Zigbee2MQTT is also started there on a copy of the production data directory, with an isolated broker: its configuration, database and external converters must load up to the opening of the serial port, which fails as expected.

### Stage 2: production, nothing attached

1. Update to the release that carries the feature. The house runs as before, and the next self-update works.
2. Install a managed Mosquitto, port not published, linked to nothing. The broker installed by hand keeps its role.
3. After 48 h with no restart: stop, start, uninstall with its data.

### Stage 3: production, Zigbee2MQTT moved to a managed instance

One evening, with the existing broker kept as an external one.

**Before**

- A few days earlier, bring the Zigbee2MQTT installed by hand to the catalog's version, so that only one thing changes that evening.
- Identify the dongle by the `serial.port` of the running configuration, not from memory.
- Put the house in a safe state: valves closed, water heater and heating relays as they should stay without Zigbee.
- Back up the whole VM. Note how many devices are online.

**Move**

1. Install the managed instance without starting it: same base topic, dongle, adapter and channel.
2. Stop **and disable** the old service, so that a reboot does not start both on one dongle.
3. Copy its data directory off the VM (safety copy, with `coordinator_backup.json`), then into the instance's volume, owned by the instance's user.
4. Start the instance and link it to the plugin.

**Check, 30 minutes**

- The log shows the existing network resumed, not a new one formed.
- The mains-powered devices are back, close to the number noted before.
- One order per kind of device (light, shutter, relay, valve) works, and one battery sensor reports.
- No duplicate device in Sowel; equipments, recipes and history unchanged.
- The Zigbee2MQTT interface opens through Sowel.

**Back out** when a check fails and the cause is not found within the 30 minutes:

1. Stop the managed instance, detach the plugin and put back its previous settings.
2. Enable and start the old service, whose data was not touched.
3. Only if the dongle lost its network: the old service restores it from `coordinator_backup.json`. The backup is a safety net, not a step of the test, and the dongle is never erased on purpose.

### Stage 4: production, one week

- No unexplained restart, no device lost, battery devices all seen again.
- A VM reboot and a Sowel self-update: Zigbee comes back alone.
- A Sowel backup holds the instance's data; a service update goes through from the updates panel.
- Then the menu entry is shown, and the old service can be removed.

### Not covered

- Two dongles on one host, and unplugging the dongle beyond one short try in stage 4.
- arm64 with a real dongle: images and lifecycle are checked on Docker Desktop (arm64), the dongle is not. Ask a contributor with a Raspberry Pi before announcing arm64 support.

### Moving the broker (Mosquitto), another day than Zigbee2MQTT

**Before**: list what publishes on the current broker and how often; the meters matter most. Install the managed instance stopped, reachable from the local network, without a password if the current broker asks for none.

1. Stop **and disable** the old broker, only once the managed one is installed.
2. Copy its retained messages (`mosquitto.db`) into the instance's volume, owned by its user.
3. Start the instance. The devices keep the same address and port.

**Check**: the port is open on the machine; the main energy meter publishes again within 2 minutes, else back out without waiting; then every publisher of the list, and by hand those that seldom speak, such as remotes.

**Back out**: stop the managed instance, then enable and start the old broker.
