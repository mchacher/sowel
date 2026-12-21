# Implementation Plan: Spec 238

Each slice is its own pull request, stacked on the previous one. Nothing is visible to users before slice F.

## Slices

### Slice A: Docker host and catalog

- [ ] A.1 Extract `DockerHost` from `UpdateManager` (socket check, self container, helpers, log tail); `UpdateManager` uses it. No behavior change: the self-update tests pass unchanged.
- [ ] A.2 `self()` (networks, published ports, compose project, network mode), pull by digest with progress, volumes, create, start, stop, remove, inspect, put and get archive, logs, event stream, shared operation lock.
- [ ] A.3 Manifest types and `validateManifest` (allowlist of FR3).
- [ ] A.4 `ServiceCatalog` (remote, cache, bundled fallback, official owners, validation).
- [ ] A.5 `services/registry.json` with Mosquitto and Zigbee2MQTT, `scripts/check-services-registry.ts`, CI job.

### Slice B: Instances and lifecycle

- [ ] B.1 Types, events, migration (two tables), backup tables.
- [ ] B.2 `templates.ts` and `buildContainerSpec`.
- [ ] B.3 `ServiceManager`: install pipeline with cleanup on failure, start, stop, restart, reconfigure, uninstall (data kept or deleted), recreate.
- [ ] B.4 State machine, Docker events, reconcile at boot and every 60 s, restart counting and the one notification.
- [ ] B.5 Shadow mode gate, label and instance id checks, refusal of foreign containers and names.
- [ ] B.6 Serial devices helper and known coordinators.
- [ ] B.7 Routes (admin only, `preHandler`), WebSocket events, audit log entries.

### Slice C: Wiring

- [ ] C.1 Plugin manifest `requires`, read by `PackageManager`.
- [ ] C.2 `ServiceWiring`: capabilities, links, settings written, integration restarted, comma list, detach, values pushed again on change.
- [ ] C.3 Service-to-service requirements (Zigbee2MQTT on Mosquitto) and the uninstall guard.
- [ ] C.4 Diagnosis (FR20): `diagnose()` down the chain, status detail and `serviceIssue` in `IntegrationRegistry`, re-evaluation on `service.status.changed`.
- [ ] C.5 Zigbee2MQTT and LoRa2MQTT plugins: `requires` block, minor releases, registry bumps (their own repos).

### Slice D: Updates

- [ ] D.1 Update detection against the catalog, rows in the updates panel.
- [ ] D.2 Update pipeline: backup, pull, recreate, health wait, rollback on the previous digest.

### Slice E: Backup and restore

- [ ] E.1 Export of backup paths into `services/<instance id>/`, cap and report.
- [ ] E.2 Restore at boot: recreate, data put back, `needs_attention` for a missing device or a foreign container.

### Slice F: Interface

- [ ] F.1 To-scale mockup of the Services page, the instance page, the install form and the plugin requirements panel, validated by the maintainer before any UI code.
- [ ] F.2 Services page, instance page, install form with live steps, uninstall sheet, logs view.
- [ ] F.3 Plugin panel requirements, settings shown as coming from an instance, Detach; the service issue with its action and link; on the instance page, the dependent integrations and their state.
- [ ] F.4 Manual path view (compose snippet).

### Slice G: Web interface proxy

- [ ] G.1 One route per path with an HTTP handler (`@fastify/reply-from`) and a WebSocket relay on `@fastify/websocket`, admin session, header stripping, interface token, sockets closed with the session; Zigbee2MQTT's `frontend.base_url` and `frontend.auth_token` set by the manifest.

### Slice H: Documentation and real hosts

- [ ] H.1 Docs delta of the spec, EN and FR, screenshots.
- [ ] H.2 Acceptance run on an amd64 VM and on a Raspberry Pi with a real Zigbee dongle: install, pair, second instance, unplug, update, rollback (bad digest on a test catalog), backup and restore on a fresh host, uninstall, shadow mode.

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

`manifest.ts`, `container-spec.ts`, `templates.ts`, `service-catalog.ts`, `service-manager.ts`, `service-wiring.ts`, `service-backup.ts`, `serial-devices.ts`, `docker-host.ts` (against a fake daemon), `update-manager.ts` (unchanged behavior), the routes and the proxy. Docker is faked by a recording `DockerHost`; one opt-in integration suite runs against a real daemon when `SOWEL_TEST_DOCKER=1` (not in CI).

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
| service-manager      | Pull fails, health never comes                                                                           | Stops at the step, container removed, new volume removed, existing volume kept, log tail in the message                            |
| service-manager      | Container name taken by a foreign container                                                              | Refused before any creation                                                                                                        |
| service-manager      | Host port in use                                                                                         | Refused before any creation                                                                                                        |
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
- `check-specs-complete`, `check-specs-index folders`, `check-docs-parity`, `check-docs-impact`, `check-services-registry`
- Slice H acceptance run on real hosts, amd64 and arm64, with a real dongle, before the release that makes the Services page visible.
