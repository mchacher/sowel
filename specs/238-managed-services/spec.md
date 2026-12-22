# Spec 238: Managed services

## Context

A Sowel install rarely runs alone. To use Zigbee, a user installs an MQTT broker, then Zigbee2MQTT, picks the coordinator's serial port, writes a configuration file, opens the broker to the right network, and copies the broker address and credentials into the Zigbee2MQTT plugin. `docs/user/host-setup.md` walks through it with a terminal. LoRa2MQTT, a remote access tunnel and, soon, a Matter bridge follow the same path. The reference production host shows the result: Sowel and InfluxDB in Docker, and beside them mosquitto, zigbee2mqtt, lora2mqtt and cloudflared, installed by hand, none of them visible to Sowel. When one stops, Sowel shows an integration that does not connect and nothing more.

This is the steepest step for a new user, and it is the same work on every install. The Matter bridge proposal (PR #1409) hit the wall from the other side: it needs the host network for mDNS, and putting it inside Sowel would force every Sowel container onto the host network.

Sowel already drives the Docker daemon: the self-update (spec 060) inspects its own container, pulls images and starts a helper container through the Docker socket, which the shipped compose file mounts by default since v1.15.3.

The direction of this spec: **Sowel packages the services a home needs, installs them in one click and manages them from then on.** An admin picks a service from a catalog, answers what only they can answer (which USB dongle, which name), and Sowel pulls it, configures it, starts it, wires it to the plugins that use it, watches it, updates it, backs it up and removes it. Nothing to install beside Sowel any more, and nothing to look after outside it: no SSH, no `systemctl`, no `docker logs` to find out why Zigbee stopped.

Managing is the larger half of the gain. Because Sowel knows which service feeds which integration, it can tell where a fault is (the broker is down, the Zigbee dongle is unplugged) instead of showing an integration that does not connect, and offer the action that fixes it.

## Goals

1. An admin installs a service from the catalog without a terminal: one form, one button, a running service wired to the plugins that need it.
2. Sowel manages the services it installed, from the UI: state, health, logs, restart, reconfigure, update, uninstall.
3. A disconnected integration says which service is at fault and offers the action that fixes it (FR20).
4. Plugins declare what they need. Installing a plugin offers the missing service; installing a service fills the plugin's settings. A user who already runs a broker or a Zigbee2MQTT keeps using it.
5. A service's data survives updates and, when the catalog says so, travels in Sowel's backups and comes back with a restore on a new machine.
6. The catalog is official, reviewed and pinned: an image is installed by digest, never by a floating tag, and only with the options its entry allows.
7. Sowel never touches a container it did not create.
8. First catalog: Mosquitto and Zigbee2MQTT. The mechanism already carries what the next ones need (host network, an API token for Sowel, no backup of secrets), so a Matter bridge, LoRa2MQTT or a tunnel are catalog entries, not new specs of the mechanism.

## Non-Goals

- **InfluxDB.** It stays in the compose file: Sowel needs it to start.
- **Community and personal services.** The catalog is official only. A community tier needs a permission screen (what a service asks: USB, host network, ports) and a review process; later spec.
- **A Docker socket proxy.** Issue #639 stays parked. Creating containers is root on the host whatever filters a proxy applies, so a proxy would not reduce the risk for this feature. The risk is documented instead (FR16).
- **Installs without Docker**, Podman, Kubernetes, and services on another host than Sowel's. Without a usable Docker socket, the catalog offers the manual path (FR14) and nothing else.
- **Host-network services on Docker Desktop** (macOS, Windows): mDNS does not reach the LAN there. Such a service is shown as unavailable on those hosts.
- **Adopting a service installed by hand** (taking over an existing Zigbee2MQTT and its data). It keeps working as an external service. Moving it to a managed instance is a documented manual procedure in `docs/user/services.md`: stop the old service, install the managed instance with the same base topic, dongle and Zigbee channel without starting it, copy the old data directory into its volume, start it. The old data stays untouched for a rollback. No import in Sowel.
- **Editing a catalog entry or an image** from the UI. An admin chooses inputs, never container options.
- **Automatic updates.** A service is updated when an admin asks.
- **A service's own operations in Sowel's UI** (opening Zigbee pairing, the coordinator backup, Mosquitto users). They belong to the plugin that talks to the service, which now knows its address and credentials; follow-ups per plugin. This spec gives each instance its web interface through Sowel meanwhile (FR11).

## Vocabulary

| Term           | Meaning                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Service**    | A catalog entry: a program Sowel can run beside itself, with its image, its inputs and what it provides. Example: Zigbee2MQTT.          |
| **Instance**   | One installed copy of a service, with its own container, data volume and inputs. Zigbee2MQTT can have one instance per coordinator.     |
| **Capability** | What an instance offers to plugins and to other services, with values: `mqtt-broker` (URL, user, password), `zigbee2mqtt` (base topic). |
| **Wiring**     | The link between an instance's capability and a plugin's settings, kept up to date by Sowel.                                            |
| **External**   | A capability satisfied by something Sowel does not manage (a broker installed by hand): the admin types its values, as today.           |

## Functional Requirements

### FR1: Prerequisites and availability

- Managed services need the Docker socket in the Sowel container and a Linux Docker engine. Sowel checks both at boot (the check spec 060 already does for self-update) and reports `dockerAvailable` and the reason when it is not.
- Without them, the catalog stays visible and each service offers only the manual path (FR14), with the reason in one line.
- Sowel does not need to be run by docker compose to manage services: the services are not part of the compose project (FR5).
- In shadow mode (spec 124) no Docker write ever happens (FR17).

### FR2: The catalog

- The catalog is `services/registry.json` in the Sowel repository, fetched from `main` with a cache and a copy bundled in the image as fallback, like the plugin registry (specs 059, 066). A catalog change never needs a Sowel release.
- An entry carries: `id`, name and description (EN and FR), icon, the service version (of the entry) and the upstream version, the image reference **and its digest** (the multi-architecture index digest), the architectures (amd64 and arm64 are required), `sowelVersion`, `owner`, documentation and changelog links, and the service's manifest (FR3).
- `owner` must be in `OFFICIAL_OWNERS`. Sowel ignores an entry with another owner, with a warning log.
- A bump is a pull request `chore(services): bump <service> to <version>`, checked in CI by `scripts/services/check.ts`: digest present and resolving to an index that lists both architectures, owner official, manifest within the allowlist of FR3.

### FR3: What a service may ask (manifest allowlist)

The manifest describes the container in Sowel's terms, never as raw Docker options. Sowel builds the container from it and refuses an entry that asks for anything outside this list, at install and at boot, even if the catalog check missed it.

| Field                        | Allowed                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storage                      | Named volumes created by Sowel for the instance, mounted at declared paths. No host path, except a serial device chosen by the admin (FR15). The Docker socket is never mounted.                                                      |
| Network                      | `sowel` (default: Sowel's own Docker network, FR6) or `host` (flagged in the catalog and on the install form).                                                                                                                        |
| Ports                        | Declared ports, each with its protocol and whether the admin may publish it on the host. Published only when the admin turns it on.                                                                                                   |
| Environment and config files | From templates filled with inputs, generated secrets and the values of the capabilities the service requires (FR7). A file is `managed` (rewritten at each recreate) or `seed` (written once, at install, then owned by the service). |
| Privileges                   | `no-new-privileges`, all Linux capabilities dropped, then only those the manifest lists from a short allowlist (none for the first catalog). Never privileged, never the host's PID or IPC namespace.                                 |
| User                         | The user and group the container runs as. Preferred to adding capabilities: an image that starts as root only to change file ownership (Mosquitto) runs as its own user instead, with no capability at all.                           |
| Resources                    | A memory limit, required.                                                                                                                                                                                                             |
| Health                       | A health check (command, HTTP or TCP) and a start timeout.                                                                                                                                                                            |
| Backup                       | The paths to include in Sowel's backups, and those to exclude, or `false` (FR10).                                                                                                                                                     |
| Web interface                | Port, base path, whether it uses WebSocket (FR11).                                                                                                                                                                                    |
| Instances                    | Whether several instances are allowed.                                                                                                                                                                                                |

### FR4: Installing

- From **Administration › Services**, a catalog card's **Install** button opens a form built from the manifest: an instance name, the inputs (text, toggle, choice, serial device picker), and, for each capability the service requires, where it comes from: an existing instance, a new instance installed along the way, or an external value.
- From a plugin: when a plugin that declares requirements (FR7) is installed or opened and a requirement is unmet, its panel says so and offers to install the service, or to enter an external value.
- Secrets (broker passwords) are generated, never typed, and never shown again unless the admin reveals them.
- The install runs in steps, each reported live: check (port free, device present, disk space), pull, create volume, write config files, create container, start, wait for health, wire. A step that fails stops the install, removes what this install created (container, and the volume when it was new), and shows the reason with the last lines of the container's log.
- **Install without starting**, an option of the form (off by default): the install stops once the container is created and wired, and the instance is `stopped`. The admin can then put existing data in its volume before the first start. Zigbee2MQTT needs it: started on an empty volume, it forms a new Zigbee network on the dongle. Reconcile and a Sowel restart leave the instance stopped.
- One operation at a time per instance. No service operation starts while a Sowel self-update runs, and the reverse.
- Every install, reconfigure, update, start, stop and uninstall is written to the audit log with the admin who asked.

### FR5: Instances and naming

- A service that allows it has several instances (Zigbee2MQTT: one per coordinator), each with its own name, inputs, volume and container.
- The container is named after Sowel's own compose project, or `sowel` outside compose: `sowel-mosquitto`, `sowel-zigbee2mqtt`, `sowel-zigbee2mqtt-2`. A name already taken by a container Sowel does not own stops the install with a clear message.
- Each container carries Sowel's labels: managed, the Sowel instance id, the service id and the instance id. It never carries docker compose labels, so `docker compose up --remove-orphans` does not remove it and Sowel's self-update does not recreate it.
- Sowel acts only on containers and volumes with its labels **and** its own instance id.

### FR6: Networking

- A `sowel`-network service joins the Docker network Sowel's container is on (found by inspecting it) and Sowel reaches it by container name. Nothing is published on the host unless the admin turns a publishable port on.
- Names resolve on the network docker compose creates, not on Docker's default bridge (Sowel started with `docker run`). There, Sowel creates a `sowel-services` network and connects itself and its services to it. It connects itself again at every boot, because a recreate of its own container (self-update) drops that connection.
- A `host`-network service reaches Sowel on `127.0.0.1` and the host port Sowel's container publishes. If Sowel publishes no port, the install is refused with that reason.
- When Sowel itself runs on the host network, `sowel`-network services go on a network Sowel creates for them, with their ports published on `127.0.0.1` only, so Sowel still reaches them.
- A host port already in use stops the install before anything is created, and the form proposes the external option (a broker already listens on 1883: use it). An instance installed stopped is not refused: it may be waiting for the service it replaces to free the port, and the start is refused if it is still taken.
- A service whose port did not open on the machine is never shown as running: its state is `unhealthy`, reason `port_closed`, and the next start makes its container again.

### FR7: Capabilities and wiring

- An instance provides capabilities with values (Mosquitto: `mqtt-broker` with URL, user and password; Zigbee2MQTT: `zigbee2mqtt` with its base topic).
- A service requires capabilities (Zigbee2MQTT requires `mqtt-broker`) and gets their values in its environment and config templates.
- A plugin's manifest gains an optional `requires` list: a capability, the settings it fills (`mqtt_url`, `mqtt_username`, `mqtt_password`), and how several instances combine (the Zigbee2MQTT plugin's `base_topic` is the comma-separated list of the linked instances' topics). The settings are the plugin's existing ones: a plugin without `requires` keeps working, configured by hand.
- When an instance is linked to a plugin, Sowel writes those settings under `integration.<plugin>.*` and restarts the integration. The plugin's settings form shows them read-only, marked as coming from the instance, with **Detach** to edit them by hand again.
- A change of a provided value (a new password after a reconfigure) is written to every linked plugin and service.
- An external capability is plain values in the plugin's settings, as today: nothing is wired and nothing is watched.

### FR8: Lifecycle and monitoring

- States: `installing`, `starting`, `running`, `unhealthy`, `stopped`, `updating`, `error`, `needs_attention` (a device is missing, a restore waits for a choice) and `missing` (the container was removed outside Sowel).
- Sowel follows Docker's event stream (start, die, health) and reconciles every instance at boot and every 60 s. Each change emits `service.status.changed`.
- Actions: start, stop, restart, reconfigure (new inputs: the container is recreated, the volume kept), update (FR9), uninstall (FR13), and, for a `missing` instance, recreate.
- The container restarts on its own (`unless-stopped`). More than 5 restarts in 10 minutes makes the instance `unhealthy` and sends one admin notification; it is not sent again until the instance has been healthy for 10 minutes.
- Services do not depend on Sowel running: when Sowel stops or updates, Zigbee2MQTT keeps running and reconnects nothing.

### FR9: Updates

- A catalog version newer than an instance's is an update, listed in the existing updates panel (specs 106, 107) with its changelog link. Never applied without an admin.
- An update: back up the instance's data when its manifest has a backup (FR10), pull the new digest, stop, recreate with the same volume and inputs, start, wait for health. If the instance is not healthy within its start timeout, Sowel recreates it on the previous digest, which it keeps until the next successful update, and reports the failure with the log tail.
- `seed` config files are not rewritten by an update. What Sowel owns (broker address, credentials, base topic) goes through `managed` files or the environment, so a change the admin made in the service's own interface survives.
- An entry whose `sowelVersion` the running Sowel does not satisfy is shown, but neither installable nor offered as an update.

### FR10: Backup and restore

- A manifest's backup paths are read from the instance's volume and stored in Sowel's backup archive under `services/<instance id>/`, with the instance rows in SQLite. Excluded paths (logs) are left out. An instance whose backup exceeds 200 MB is left out of the archive with a warning in the backup report, never silently.
- Sowel's pre-update backup (spec 060) includes them like any backup.
- On restore, at the next boot, Sowel recreates each instance that is not there: pull, volume, data put back, container, start. It reuses what plugins already do for missing files (spec 058).
- An instance whose serial device is not on the new host waits in `needs_attention` for the admin to choose one, and stays stopped meanwhile.
- A service with `backup: false` (the future Matter bridge: its keys must not be cloned) comes back empty and says so: "to pair again".
- A container with the same name that Sowel does not own blocks that instance's restore, in `needs_attention`, without touching the container.

### FR11: Web interfaces through Sowel

- A service with a web interface (Zigbee2MQTT's frontend) is reached through Sowel at `/services/<instance id>/ui/`, behind an admin session, and opened in a new tab. Its port is never published on the host by this path.
- The proxy carries HTTP and WebSocket, strips Sowel's session cookie and `Authorization` header before forwarding, and serves the interface under its base path (set in the service's config, Zigbee2MQTT's `frontend.base_url`).
- Where the service supports it, Sowel also sets a token on the interface (Zigbee2MQTT's `frontend.auth_token`) and adds it to the proxied WebSocket, so another container on the network cannot drive the service through its interface.
- The interface runs under Sowel's own content security policy, never the service's. A manifest may name the sites its pictures come from (`ui.imageOrigins`, whole `https` origins, no wildcard): they are added to `img-src` on that interface only (#1447, the device photos of Zigbee2MQTT).
- A session that ends closes the proxied WebSocket.

### FR12: Logs

- The instance page shows the container's log live, and downloads it whole as written. Admin only.
- What the page shows is read by the server (`log-entries.ts`): one time in the reader's timezone, no colour code, a level, and the device a line is about. Lines that repeat what Sowel shows elsewhere are **routine**: the values devices send (93 % of a real Zigbee2MQTT log) and Sowel's own health check on Mosquitto. Three views: **Events** (default, no routine line), **Alerts** (warnings and errors) and **All**. Routine lines never push out an older event.
- The install, update and failure messages quote the tail of the log (bounded, like the self-update helper's).

### FR13: Uninstalling

- A confirmation sheet says what goes and what stays. By default the container is removed and the data volume kept, so a reinstall finds it. **Delete the data too** is a separate choice; for a service whose data cannot be rebuilt (Zigbee2MQTT: the network keys, every paired device), the admin types the instance's name to confirm.
- An instance another managed instance requires (a broker a Zigbee2MQTT uses) cannot be uninstalled while that one exists. The sheet names it.
- Plugins wired to the instance are detached: their settings keep the last values, and their panel says the service is gone.

### FR14: The manual path

- For every service, **Install by hand** shows a compose snippet built from the same manifest, with the inputs filled and the secrets generated, and the config files to create. It is the only path when the Docker socket is missing.
- Sowel does not follow an instance installed this way: the plugin's requirement is satisfied as external, with the snippet's values.

### FR15: Serial devices

- The device picker lists the host's `/dev/serial/by-id` entries, read by a short-lived helper container that mounts `/dev` read-only (the pattern of the self-update helper), with the USB vendor and product when known.
- Known coordinators (Sonoff ZBDongle-P and -E, SMLIGHT SLZB, ConBee) prefill the adapter type. A network coordinator is entered as `tcp://host:port` instead of a device.
- The container gets the device by its stable `by-id` path. When it is missing at start, the instance goes to `needs_attention` ("the Zigbee dongle is not plugged in") instead of looping on restarts.

### FR16: Security

- Only official entries, installed by digest, with the manifest allowlist checked by Sowel itself (FR3).
- Every container runs with `no-new-privileges` and no Linux capability beyond the manifest's allowlisted ones.
- All service routes are admin only, read routes included (they carry credentials and logs). Secrets are redacted from API answers unless revealed by an admin, and from logs.
- The documentation says plainly what the Docker socket means: whoever controls Sowel controls the host. That was already true for self-update; managed services do not change it, they rely on it.

### FR17: Shadow mode

- A shadow instance never pulls, creates, starts, stops or removes anything, does not reconcile, and does not restart instances on boot. It lists the instances from its copy of the database as read-only, with the shadow banner's wording.

### FR18: User interface

- **Administration › Services** (Connections group): installed instances first (name, service, state, version, update available, web interface link), then the catalog. A to-scale mockup is validated before the UI is built.
- An instance page: state and health, inputs (editable, saved as a reconfigure), capabilities and the plugins wired to them, logs, web interface, actions.
- The install form and its live steps, the uninstall sheet.
- In a plugin's panel: its requirements, met or not, with install or external entry.
- In the updates panel: one row per instance with an update.

### FR19: First catalog

- **Mosquitto** (eclipse-mosquitto 2.x): one instance. Runs as its own user (1883) with no capability. Provides `mqtt-broker` with a generated user for Sowel and the services; Sowel writes the password file itself (Mosquitto 2's `$7$` PBKDF2-SHA512 format), with no command run in the container. Input: **Reachable from the local network** (off by default): publishes 1883 and creates a second user for devices (Tasmota, Shelly), shown on the instance page. Backs up its config and password file. A setting, off by default, lets devices in without a password, to take over from a broker that asked for none: no login is checked then, so that a device sending an old one is not refused.
- **Zigbee2MQTT** (koenkk/zigbee2mqtt 2.x): several instances. Inputs: coordinator (serial device or network address), adapter type, base topic (default `zigbee2mqtt`, then `zigbee2mqtt_2`), Zigbee channel. Requires `mqtt-broker`, provides `zigbee2mqtt`, web interface on 8080. Backs up its data directory (database, coordinator backup, configuration, state) without logs. Broker address, credentials, base topic, serial port, adapter and frontend settings go through the environment (`ZIGBEE2MQTT_CONFIG_*`). Zigbee2MQTT writes them into `configuration.yaml` at each start, so they always win over the file, and the rest of the file stays the service's own. The broker password is therefore in clear in the instance's volume and in Sowel's backups, as plugin passwords already are in Sowel's database. The onboarding page is off (`Z2M_ONBOARD_NO_SERVER`): with no file, Zigbee2MQTT writes its own from the environment, so Sowel writes no seed file.
- The Zigbee2MQTT and LoRa2MQTT plugins gain their `requires` block in a minor release.
- Next entries, each a catalog change and not a spec of the mechanism: the Matter bridge (with spec 236's rework), LoRa2MQTT, a Cloudflare tunnel for remote access, Z-Wave JS UI.

### FR20: Diagnosis from integration to service

- When an integration is not connected and one of its requirements is met by a managed instance that is not `running`, the integration's status detail (spec 216) names the instance and its state instead of the plugin's own detail: "Zigbee2MQTT (Maison) is stopped", "Mosquitto is restarting in a loop", "the Zigbee dongle of Zigbee2MQTT (Maison) is not plugged in".
- It goes down the chain: the Zigbee2MQTT plugin whose instance runs but whose broker instance is stopped names the broker.
- The detail carries the action that fixes it when there is one (start, restart, choose the device) and a link to the instance page. The action is the instance's own, admin only, and audited.
- When every instance in the chain is `running`, the plugin's own detail is shown, as today. An external requirement is never diagnosed: Sowel knows nothing of it.
- The instance page lists the integrations that depend on it and their state, so the link reads both ways.

## Acceptance Criteria

- [ ] On a Linux host with the shipped compose file, an admin installs Mosquitto then Zigbee2MQTT with a USB dongle from Administration › Services, without a terminal, and pairs a Zigbee device in the Zigbee2MQTT interface opened through Sowel.
- [ ] The Zigbee2MQTT plugin's broker URL, credentials and base topic are filled by the wiring and shown read-only; **Detach** makes them editable.
- [ ] Installing the Zigbee2MQTT plugin with no broker offers to install Mosquitto or to enter an existing broker.
- [ ] A second Zigbee2MQTT instance on a second dongle gets its own container, volume and base topic, and the plugin's base topics list both.
- [ ] Stopping the dongle's container from the host shows `stopped` within 60 s; unplugging the dongle shows `needs_attention` with the reason, not a restart loop.
- [ ] An update to a new catalog digest keeps the paired devices; an update whose container never gets healthy rolls back to the previous digest and says so.
- [ ] A backup restored on a fresh host brings Mosquitto and Zigbee2MQTT back with their data after the admin picks the dongle; the devices answer without re-pairing.
- [ ] Uninstall keeps the data by default; a reinstall finds the network. Deleting the data asks for the instance name.
- [ ] An instance installed without starting stays `stopped` through a Sowel restart; an existing Zigbee2MQTT data directory copied into its volume is used at the first start, and the devices answer without pairing again.
- [ ] Mosquitto cannot be uninstalled while a Zigbee2MQTT instance requires it.
- [ ] With Mosquitto stopped, the Zigbee2MQTT integration's panel says that Mosquitto is stopped and offers to start it; starting it from there brings the integration back.
- [ ] Without the Docker socket, each service shows only the manual path, with a compose snippet that works as given.
- [ ] A container Sowel did not create, even named `sowel-zigbee2mqtt`, is never stopped, removed or recreated.
- [ ] A shadow instance changes nothing in Docker.
- [ ] The Zigbee2MQTT interface is not reachable without an admin session, and its port is not published on the host.
- [ ] An entry outside the manifest allowlist (a host path, privileged) is refused by Sowel even when present in the catalog.
- [ ] Works on amd64 and on a Raspberry Pi (arm64).

## Edge Cases

- **Sowel's self-update during an install**: refused until the install ends, and the reverse.
- **Sowel restarts in the middle of an install**: at boot the instance is found half-made (no container, or a container never healthy) and set to `error` with a **Retry** and a **Remove** action; nothing is retried on its own.
- **Disk full during a pull**: the install stops at the pull step with Docker's message.
- **No Internet** (pull fails): the install stops at the pull step; an installed instance keeps running.
- **The catalog removes an entry**: installed instances keep running and are marked "no longer in the catalog", with no update offered.
- **Two Sowel instances on one host** (production and a test): labels carry the Sowel instance id, so each sees only its own; container names derive from each one's compose project, so they do not collide.
- **The admin changes a seed file in the service's interface, then reconfigures**: the seed file is kept; only managed files and the environment change.
- **A wired plugin is uninstalled**: the instance stays; the link is removed.
- **A service needs a value from a capability that is external**: the external values are used in its templates, like an instance's.
- **The dongle moves to another USB port**: the `by-id` path does not change, nothing to do. A different dongle model has another path: `needs_attention`.
- **Host on Docker Desktop**: `sowel`-network services work; `host`-network ones are unavailable with the reason.
- **Docker socket removed after services were installed**: the instances keep running; Sowel shows them as not managed any more, read-only, with the reason.

## Docs Delta

| Page (EN and FR)                                  | Change                                                                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/user/services.md` + `.fr.md` (new)          | What a managed service is, installing Mosquitto and Zigbee2MQTT, the instance page, updates, backups, uninstalling, the manual path, moving a Zigbee2MQTT installed by hand to a managed instance, what the Docker socket means. |
| `docs/user/host-setup.md` + `.fr.md`              | The MQTT broker and Zigbee2MQTT sections start with "let Sowel install it", the manual steps kept for those who prefer them.                                                                                                     |
| `docs/user/plugins.md` + `.fr.md`                 | A plugin's requirements, met by a service or by external values; settings filled by a service.                                                                                                                                   |
| `docs/technical/deployment.md` + `.fr.md`         | Managed services: prerequisites, container names and labels, networks, volumes, what self-update does not touch, the reference deployment updated.                                                                               |
| `docs/technical/architecture.md` + `.fr.md`       | New section "Managed services": catalog, manager, wiring, backup, proxy, security.                                                                                                                                               |
| `docs/technical/api-reference.md` + `.fr.md`      | `/api/v1/services/*` routes and `service.*` WebSocket events.                                                                                                                                                                    |
| `docs/technical/plugin-development.md` + `.fr.md` | The manifest's `requires` block.                                                                                                                                                                                                 |
| `docs/technical/data-model.md`                    | `managed_service_instances` and `managed_service_links` tables.                                                                                                                                                                  |

Screenshots to take: the Services page, the Zigbee2MQTT install form, an instance page, a plugin panel with a requirement met by a service.
