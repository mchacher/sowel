# Deployment guide

This guide covers deploying, updating, backing up, and troubleshooting Sowel in production.
{ .sowel-lead }

## Initial deployment

Sowel ships as a Docker image at `ghcr.io/mchacher/sowel:latest`. A production deployment consists of two containers (`sowel` + `sowel-influxdb`) orchestrated by `docker compose`.

### Prerequisites

- Linux or macOS host with Docker Engine 20.10+ and `docker compose` v2 (the images are built for `linux/amd64` and `linux/arm64`, so a Raspberry Pi 4/5 runs them natively)
- At least 2 GB RAM, 10 GB disk (InfluxDB data grows over time)
- Network access to `ghcr.io` for image pulls and `api.github.com` for version checks

### Option A: one-command install (recommended)

```bash
curl -fsSL https://raw.githubusercontent.com/mchacher/sowel/main/scripts/install.sh | sh
```

What it does:

- Checks that Docker and Docker Compose v2 are installed and reachable
- Creates `~/sowel/` (override with `SOWEL_DIR=/opt/sowel`)
- Downloads the reference `docker-compose.yml`
- Auto-detects the host timezone and patches the compose file (no more UTC logs)
- Pulls images, starts the stack, waits for `/api/v1/health` to respond
- Prints the URL plus the most useful commands (logs / update / stop)

Override the host port: `SOWEL_PORT=8080 curl -fsSL ... | sh`.

If a previous install is detected at `$SOWEL_DIR`, the script refuses to overwrite: pick a different directory or remove it first.

### Option B: manual deployment

To run each step yourself:

```bash
# 1. Pick a deployment directory (convention: /opt/sowel)
sudo mkdir -p /opt/sowel
sudo chown $USER:$USER /opt/sowel
cd /opt/sowel

# 2. Download the reference docker-compose.yml
curl -O https://raw.githubusercontent.com/mchacher/sowel/main/docker-compose.yml

# 3. Optional: set your timezone (recommended — fixes calendar scheduling,
#    HP/HC tariff classification, sunrise/sunset display)
#    Edit docker-compose.yml and uncomment / add:
#      - TZ=Europe/Paris

# 4. Launch
docker compose up -d

# 5. Check containers are up
docker compose ps

# 6. Open the UI and create the first admin
open http://<host>:3000
```

On first boot, Sowel:

- Creates its SQLite DB at `/app/data/sowel.db` (on the `sowel-data` volume)
- Generates a persisted JWT secret (`data/.jwt-secret`) and InfluxDB admin token
- Waits for you to create the first admin via the UI setup screen

### Volumes

| Volume          | Mount                | Content                                                 |
| --------------- | -------------------- | ------------------------------------------------------- |
| `sowel-data`    | `/app/data`          | SQLite DB, logs, secrets, backups, data files           |
| `sowel-plugins` | `/app/plugins`       | Installed plugin files (`dist/`, `manifest.json`, etc.) |
| `influxdb-data` | `/var/lib/influxdb2` | Time-series storage                                     |

These are **named Docker volumes**, so their data survives when a container is recreated. Self-update and backup/restore rely on this.

### Container user (spec 105)

Since v1.7.0, the Sowel container runs as a non-root user (`sowel`, uid 1000). The image's entrypoint (`docker-entrypoint.sh`) starts briefly as root, runs `chown -R sowel:sowel /app/data /app/plugins` idempotently, then drops to the `sowel` user via `gosu`. To upgrade from an older version that ran as root, `docker compose pull && docker compose up -d` is enough: existing root-owned volumes need no manual `chown`.

If you override `user:` in a `docker-compose.override.yml` to run as a different UID, the entrypoint skips the chown and you must manage volume ownership yourself.

### Self-update (default on since v1.15.3)

The official `docker-compose.yml` mounts `/var/run/docker.sock` into the Sowel container so that the **"Update now"** button in the Admin UI works without further setup.

**Security trade-off**: mounting the Docker socket gives the container effective control over the Docker daemon on the host. A successful RCE against Sowel (e.g. via a compromised dependency) would escalate to root on the host. That risk is generally acceptable for a single-user home install behind a trusted network or a Cloudflare Tunnel + admin auth, as long as you accept it knowingly.

To **opt out** (e.g. on a hardened or multi-tenant deployment), remove the `/var/run/docker.sock:/var/run/docker.sock` line from `docker-compose.yml` and run `docker compose up -d`. The "Update now" button becomes disabled and `POST /api/v1/system/update` returns 503; manual updates still work:

```bash
docker compose pull && docker compose up -d sowel
```

This default was changed in v1.15.3, reversing the v1.7.0 (spec 105) decision after field feedback showed that nearly all installs hit the "update unavailable" message without realising they needed to copy an override file.

### Behind a reverse proxy or a tunnel

When Sowel is reached through a reverse proxy or a tunnel connector (Cloudflare Tunnel, Caddy, nginx), every request arrives from the proxy's local address. Sowel then sees one single client: the per-address limits on login and MFA attempts are shared by everyone, so a stranger hammering the login page also locks you out, and the audit log records the proxy's address instead of the client's.

Set `SOWEL_TRUSTED_PROXIES` to the address the proxy connects from, and Sowel takes the client address from the `X-Forwarded-For` header that proxy adds:

```yaml
environment:
  - SOWEL_TRUSTED_PROXIES=172.18.0.1
```

- The value is a comma-separated list of IPs or CIDR ranges. Empty (the default) trusts nobody.
- To find the right address, look at the IP on recent `auth.login.success` entries in the audit log for logins made through the proxy. With `cloudflared` running on the Docker host and pointed at `localhost:3000`, it is the Docker bridge gateway, usually `172.18.0.1` or `172.17.0.1`.
- List only the proxy. `X-Forwarded-For` is believed solely when the connection comes from a listed address, so a device that reaches Sowel directly on its own address cannot pick a different one. Listing a whole LAN range would hand that choice back to every device on it.
- Trusting the Docker gateway trusts everything Docker relays through it, not only the tunnel: other processes on the host that connect to `localhost:3000`, and, with Docker's default userland proxy, clients reaching the published port over IPv6. To keep LAN devices out of that set, publish the port on IPv4 only (`"0.0.0.0:3000:3000"`). The tightest setup runs the tunnel connector as a container on Sowel's network with a fixed address, and lists only that address.

### Finding Solite on the network (spec 230)

The attach form of **Administration > Solite** lists the Solite Sowel hears over mDNS. In the shipped compose file Sowel sits on Docker's bridge network, which multicast does not reach: the list stays empty and a Solite is attached by its address, which always works. To get the list, Sowel needs the host's network, which changes three things in the compose file:

```yaml
services:
  sowel:
    network_mode: host # replaces ports: (Docker ignores it) and the bridge network
    environment:
      - INFLUX_URL=http://localhost:8086 # the name `influxdb` no longer resolves
  influxdb:
    ports:
      - "127.0.0.1:8086:8086" # InfluxDB published on the host's loopback only
```

Sowel then answers on the host's port 3000 directly, and a broker on the host is `localhost`. Without the `INFLUX_URL` and the InfluxDB port, Sowel loses its history and energy writes. Host networking reaches the LAN's multicast on Linux only: Docker Desktop (macOS, Windows) runs containers in a VM that does not see it. If the mDNS socket cannot be opened, Sowel writes one `warn` line in the logs and keeps running.

## Operations

### Checking status

```bash
docker compose ps
docker logs -f sowel          # live logs from stdout
docker logs --tail 100 sowel  # last 100 lines
```

Or via the API. Anonymously this reports liveness only; pass a token to also get the
integration statuses, the device counts and the engine version:

```bash
curl -s http://localhost:3000/api/v1/health | jq
curl -s -H "Authorization: Bearer $SOWEL_TOKEN" http://localhost:3000/api/v1/health | jq
```

### Restart

```bash
docker compose restart sowel
```

The ring buffer is in-memory, so restart clears it. The file log (`data/logs/sowel.<yyyy-MM-dd>.N.log`) survives.

### Stop / start

```bash
docker compose stop
docker compose start
```

### Rebuild container (without image change)

```bash
docker compose up -d --force-recreate sowel
```

## Updates

Sowel can be updated in two ways: from the UI, or by hand with compose.

### Path 1: self-update from UI (preferred)

1. Sign in as admin
2. Open **Administration > Version**: if an update is available, a badge shows "vX.Y.Z". The refresh button next to the version checks GitHub now; when nothing newer exists, "Up to date" shows for a few seconds, and a refused check (too soon, GitHub unreachable) shows the reason in the same place.
3. Click the badge and confirm in the modal
4. Sowel creates an automatic backup, then spawns a helper container that does the swap
5. The UI shows an "Update in progress" overlay
6. After ~30-90 seconds, the page reloads on the new version

**Requirements**:

- Running under `docker compose` (Sowel detects this via container labels)
- `/var/run/docker.sock` mounted in the sowel container
- `docker-compose.yml` in a bind-mounted or accessible directory on the host

If any requirement is missing, the Update button is disabled with a tooltip explaining what to do.

### Path 2: manual update via docker compose (fallback)

```bash
cd /opt/sowel
docker compose pull sowel   # fetch the latest image from ghcr.io
docker compose up -d sowel  # recreate the container
```

Sowel restarts, migrations run automatically, plugins are auto-downloaded if missing (spec 058), and the UI resumes.

**Use this when**:

- Self-update UI is disabled (no docker socket, non-compose deployment)
- Upgrading across a version that itself contains a self-update bug (e.g. from v1.0.6, which had the race condition fixed in v1.0.7)
- You want to pin a specific version: edit `docker-compose.yml` to `ghcr.io/mchacher/sowel:1.0.7` before `pull`

## Managed services (spec 238)

An administrator installs Mosquitto and Zigbee2MQTT from **Administration > Connections** ([user guide](../user/services.md)). Sowel creates their containers through the Docker socket, beside its own compose project.

- **Prerequisites**: a Linux Docker engine, `amd64` or `arm64`, and `/var/run/docker.sock` mounted in the Sowel container, as the official compose file does. Without the socket, the page only offers the files of a manual install.
- **Containers** are named `<compose project>-<service>` (`sowel-mosquitto`, `sowel-zigbee2mqtt`, then `sowel-zigbee2mqtt-2`). They carry `org.sowel.*` labels and no compose label: `docker compose up --remove-orphans` leaves them alone. Do not edit them by hand, Sowel makes them again at the next change.
- **Volumes** are named `<container>-data`. Uninstalling keeps them unless the administrator asks otherwise; `docker volume prune -a` run while a service is uninstalled deletes what was kept.
- **Network**: services join the network of the Sowel container and are reached by container name. When Sowel runs on the default bridge or the host network, it creates `sowel-services`. Only Mosquitto can publish a port (1883), when its setting asks for it.
- **Life cycle**: restart policy `unless-stopped`. Stopping, updating or recreating Sowel does not touch the services. They come back by themselves after a reboot, unless an administrator stopped them.
- **Updates** come from the catalog on `main`, not from Sowel releases. Images are pulled by digest.
- **Backup**: the data of each service goes in Sowel's archive, up to 200 MB per service; a larger one is left out and reported. The archive then holds credentials and Zigbee network keys. Sowel's backup also holds each service's secrets: for a service using `{{sowel.token}}`, that includes a live assistant API token in clear (unlike `api_tokens`, which stores hashes). Keep backups private; uninstalling the service revokes the token.
- **Going back to a Sowel older than this feature**: the containers keep running, but Sowel no longer shows, updates or backs them up.
- **Host-network services** (`"network": "host"`, spec 240) have no container name on Docker's DNS: Sowel reaches them on its network's gateway, or on `127.0.0.1` when it runs on the host network or outside Docker. Their interface must listen on every address to be reachable through the gateway, so it is also open to the LAN, without the proxy's authentication: such an entry should set `ui.tokenSecret`. A host firewall that drops incoming traffic by default (UFW, firewalld) may need a rule letting the Docker bridge reach that port. `{{instance.address.<port>}}` between a bridge service and a host service, in either direction, is not covered.
- **Services that call Sowel** (`"sowelApi": true` in the manifest, spec 240) can use `{{sowel.url}}` in `env` and `files` (not in `provides`): `http://127.0.0.1:<port>` for a host-network service (Sowel's published port, or its own on the host network or outside Docker), `http://<Sowel container>:<port>` for a bridge service. Install is refused (`sowel_unreachable`) when Sowel cannot be reached that way: its port is not published on the loopback (or only on one address), or a bridge service while Sowel runs on the host network or outside Docker. `{{sowel.token}}` (spec 269), also in `env` and `files` only, is an assistant API token (equipments, zones and intents, nothing else) named `service: <name>`, owned by the administrator who installs it (the first active one when nobody asked, at a restore). It is kept across recreate, reconfigure and update; if it was deleted or its owner disabled, restart the service to give it a new one. After a restore of an older backup, Sowel replaces it by itself. Uninstalling revokes it. Keep it in `env` or a managed file: a `seed` file is written once and would keep an old token. In a manual install, `{{sowel.url}}` becomes the address you reached Sowel by, and `{{sowel.token}}` a marker to replace with an assistant token you create (`POST /api/v1/me/tokens` with `"scope": "assistant"`; the Profile page does not offer this scope yet).
- **Shadow instances** list the services and never change them.

## Backup & restore

Backups capture SQLite, InfluxDB data, and all dynamic `data/*` files into a single ZIP.

Everything that cannot be rebuilt is saved, MFA enrolments (TOTP secrets and backup codes) included. Left out on purpose: trusted MFA devices (a restored one could revive a revoked browser), pending timed actions (restored days later they could fire an order), logs and runtime counters. Restoring an archive made before a table existed leaves that table's live rows alone.

Sessions are not saved: after a restore, everyone signs in again. This keeps a restore from bringing back a session ended since the backup by a password change, a disable or a role change (issue #1309).

### Manual backup (export)

**From the UI**: Admin → Backup → "Download a backup". The browser downloads a `sowel-backup-<date>.zip` file.

**From the API**:

```bash
TOKEN=$(curl -s http://<host>:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  --data-raw '{"username":"admin","password":"<pwd>"}' | jq -r .accessToken)

curl -s http://<host>:3000/api/v1/backup \
  -H "Authorization: Bearer $TOKEN" \
  -o sowel-backup.zip
```

### Automatic pre-update backups (local)

Before every self-update, Sowel creates a backup in `data/backups/sowel-backup-pre-v<version>-<timestamp>.zip`. The three most recent are kept; older are rotated out.

This backup is the way back to the previous version. A backup taken on a newer version may hold a table the older version does not know (`tariff_versions` since spec 202), and the older version refuses it (`Unknown table`): to roll back, reinstall the previous version and restore the pre-update backup, not a backup taken after the update.

**Listing local backups**:

- From the UI: Admin → Backup → "Local backups" section
- Via the API: `GET /api/v1/backup/local`

**Restoring a local backup**:

- From the UI: click "Restore" next to the backup in the list
- Via the API: `POST /api/v1/backup/restore-local { "filename": "sowel-backup-pre-v1.0.7-2026-04-11T08-28-45.zip" }`

### Manual restore (import)

**From the UI**: Admin → Backup → "Import". Sowel names the file and asks for a confirmation before it sends it.

**From the API**:

```bash
curl -s -X POST http://<host>:3000/api/v1/backup \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sowel-backup.zip"
```

### What happens during a restore { #restore-restart }

A restore needs a restart, local backup or uploaded file alike (issue #1703). The running Sowel only checks the archive, whole. If the archive is damaged or does not fit together, it answers 400 and goes on as before. Otherwise it puts the archive aside in `data/restore/`, and the next start restores it before anything else runs: no recipe, no integration and no API request can touch the data meanwhile.

- **Sowel restarts by itself** when its container has access to the Docker socket and the restart policy `unless-stopped` or `always`, as in the `docker-compose.yml` of the project. The answer says `"restarting": true`, and the page waits for Sowel to come back.
- **Otherwise** the answer says `"restarting": false`, and the page asks for the restart. Until then Sowel goes on with its current data. An archive nobody restarted for within 24 hours is dropped.

```bash
docker compose restart sowel
```

Sowel does not answer until the restore is done. With a long history, that can take several minutes.

The Backup page then says how the restore ended, and so does `GET /api/v1/backup/local`. An alarm is raised when it did not go to its end:

- **incomplete**: the configuration is restored, but InfluxDB did not take all of the history, or a file could not be written. Points older than what a bucket keeps are not counted as missing.
- **failed**: nothing was changed, and Sowel runs on the data it had before.

A start cut short (a power cut, a stop) takes the restore up again at the next one, three times at most.

### What is restored { #restored-columns }

Each table row is restored with the columns it carries, so an archive whose rows are not uniform (hand-built or transformed) keeps every value the running schema has a column for: a column a row lacks, or leaves `null` where the column is `NOT NULL` with a default, takes that default for that row only. A column the running schema does not have, typically from a backup made by a newer Sowel, **cannot** be restored: its values are dropped, named in a `warn` log line, and listed per table in the response's `columnsSkipped`, rather than failing the restore. A row that is not an object, or that carries no column the schema knows, fails the restore with its table and index (issue #939).

### Restoring a backup from another deployment (issue #401)

The instance id stored in the settings table travels inside backups. When a restored database carries another deployment's id (a prod backup opened on a dev machine, a migration to new hardware), the engine starts **inert**: outbound integrations, recipes, publishers, and notifications stay disabled, and a red banner appears in the UI. An admin confirms the takeover from that banner (the engine then restarts armed), or you can pre-confirm with `SOWEL_TAKEOVER=1` in the environment. This prevents a copy of production data from dialing out and fighting the original deployment (MQTT client id collisions, OAuth refresh-token races).

Sowel compares the instance id with the `.instance-id` marker file next to the database, which describes the deployment currently running. That file is **never** carried by a backup and never written by a restore, so an instance keeps its own identity whatever archive you feed it. Restoring a production archive onto a second machine therefore shows the banner, as intended: a restore is how production data normally arrives somewhere it does not belong. Earlier versions carried the marker inside the archive: both sides of the comparison then came from the same deployment, and a restore never showed the banner (issue #790).

An instance started with `SOWEL_SHADOW_MODE=1` is a deliberate copy of production data, so it always has a pending takeover and the banner is suppressed there. The shadow gates already hold it inert, and confirming would write the origin's identity into the shadow's marker. The copy would then have no protection left on the day the environment variable is forgotten.

### Archive contents

See [Backup and restore](architecture/operations.md#backup-restore) for the full format.

## Logging access

### Three sources

| Source                                       | Retention                           | Use case                                                                                                |
| -------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Ring buffer** (memory)                     | Lost on restart                     | Live tail via UI Admin → Logs                                                                           |
| **Docker stdout**                            | Capped at 3 × 10 MB per container   | `docker logs sowel`                                                                                     |
| **`pino-roll` files** on `sowel-data` volume | 14 daily files, survives recreation | Investigating after an incident: the only source that survives when self-update recreates the container |

### Docker log size

`docker-compose.yml` caps each container's stdout at `max-size: 10m` /
`max-file: 3`. Without it, Docker's `json-file` driver is **unbounded**: the log
of a chatty container grows until the host disk is full, which takes down every
service on the machine, Sowel included. Compose applies the cap when a container
is **created**, so on an existing install it takes effect at the next
`docker compose up -d` (or the next self-update, which recreates the container).

InfluxDB is the chattiest service: it logs every HTTP request at the default
`info` level (writes, chart/history queries, downsampling task runs), which is
what fills its log. `docker-compose.yml` therefore sets `INFLUXD_LOG_LEVEL=warn`
on it, which cuts the volume at the source. The size cap above still applies.
Use `error` for an even quieter InfluxDB.

To reclaim space already lost on a running host, and check for other offenders:

```bash
# Size of every container log, largest last
for c in $(docker ps -aq); do
  printf '%s\t%s\n' \
    "$(sudo du -h "$(docker inspect --format '{{.LogPath}}' $c)" | cut -f1)" \
    "$(docker inspect --format '{{.Name}}' $c)"
done | sort -h

# Truncate one in place — no restart needed
sudo truncate -s 0 "$(docker inspect --format '{{.LogPath}}' <container>)"
```

Containers Sowel does not manage (a Zigbee2MQTT running alongside it, for
instance) keep their own settings. A host-wide default can be set in
`/etc/docker/daemon.json`, but it only applies to containers created after a
daemon restart:

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
```

### Accessing the file logs

```bash
# List files
docker exec sowel ls -la /app/data/logs/

# View today's log
docker exec sowel cat /app/data/logs/sowel.6.log

# Grep errors/warns in a time window
docker exec sowel sh -c 'cat /app/data/logs/sowel.6.log | grep -E "2026-04-11T07:" | grep -E "\"level\":\"(error|warn)\""'
```

### Via the helper script

From the repo (on your dev machine):

```bash
SOWEL_URL=http://<host>:3000 SOWEL_PASSWORD='<pwd>' \
  python3 scripts/logs/fetch-logs.py "" error 100

# Filter by module
SOWEL_URL=http://<host>:3000 SOWEL_PASSWORD='<pwd>' \
  python3 scripts/logs/fetch-logs.py recipe-manager debug 50
```

This queries the ring buffer via the API, so you only get the logs since the last restart.

### Temporarily raising the log level

```bash
curl -s -X PUT http://<host>:3000/api/v1/logs/level \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"level":"debug"}'
```

This affects the ring buffer only (always at debug by default). The log files stay at the root level, set by the `LOG_LEVEL` environment variable.

## Version check

```bash
TOKEN=$(curl -s -X POST http://<host>:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  --data-raw '{"username":"admin","password":"<pwd>"}' | jq -r .accessToken)

curl -s http://<host>:3000/api/v1/system/version \
  -H "Authorization: Bearer $TOKEN" | jq
```

Expected response:

```json
{
  "current": "1.0.8",
  "latest": "1.0.8",
  "updateAvailable": false,
  "releaseUrl": "https://github.com/mchacher/sowel/releases/tag/v1.0.8",
  "dockerAvailable": true,
  "composeManaged": true
}
```

Force a fresh GitHub poll:

```bash
curl -s -X POST http://<host>:3000/api/v1/system/version/check \
  -H "Authorization: Bearer $TOKEN" | jq
```

## Troubleshooting

### Container keeps restarting

```bash
docker logs --tail 50 sowel
```

Common causes:

- Database migration error: check for `migration failed` in logs
- Missing `/var/run/docker.sock` but self-update is enabled: should only warn, not crash
- InfluxDB not reachable: check `sowel-influxdb` is up

### Integration not connecting

1. Check status in UI Admin → Integrations or via `GET /api/v1/integrations`
2. Check logs for the specific plugin module: `plugin:<id>`
3. Check settings are configured under `integration.<id>.*` in the `settings` table

### Self-update fails

Symptoms: you click "Update", the overlay shows, and the page never reloads.

The engine watches the helper container it spawned. A successful helper recreates
Sowel, so this process dies first; if the helper exits while Sowel is still
running, the swap did not happen. The overlay is then replaced by **Update
failed**, quoting the helper's last output: most often a registry it could not
reach (`dial tcp ...:443: i/o timeout`). Only an administrator sees that text:
the WebSocket layer redacts free-form server strings for other roles, so they
get the outcome alone. Sowel keeps serving the previous
version, and the pre-update backup it took is still in `data/backups/`.

A helper that hangs instead of exiting is caught too: after fifteen minutes the
engine gives up on it, releases the update and says so. Giving up does not kill
the helper, so if it was merely slow it may still complete the swap on its own.

Recovery: fix the cause and click Update again. There is nothing to clean up:
the next attempt removes the leftover helper itself. The one case it refuses is
a helper from the previous attempt that is **still running**: removing it could
cut a `docker compose up -d` in half, so the update stops with
`Helper "sowel-updater" from a previous attempt is still running`. This holds
for both helpers: an updater blocks a restart and the reverse, since both drive
the same compose project. Wait for it, or remove it by hand once its logs show
it is stuck (`docker rm -f sowel-updater`). Past the fifteen-minute window the
next attempt clears it itself, so a helper orphaned by a container restart does
not block updates forever.

```bash
cd /opt/sowel
docker compose up -d                          # recreate the container if the helper died mid-swap
docker compose pull && docker compose up -d   # or upgrade by hand
```

Investigation:

- `docker logs sowel-updater`: the helper container is kept after it exits (`AutoRemove: false`) for this purpose
- Sowel's own logs: `Update helper spawned` is the last line before a successful swap. `Helper finished without restarting Sowel` marks a helper that exited, `Helper did not return within the watchdog window` one that never answered at all
- If Sowel never came back, `docker ps -a` shows whether its container is Exited

### Database corrupted

SQLite runs in WAL mode, which is safe for abrupt shutdowns in most cases. If the database is corrupted anyway:

```bash
# Stop sowel
docker compose stop sowel

# Backup the corrupted DB
docker run --rm -v /opt/sowel_sowel-data:/data alpine cp /data/sowel.db /data/sowel.db.broken

# Restore from the most recent local backup
docker run --rm -v /opt/sowel_sowel-data:/data alpine ls /data/backups/

# Then use the restore flow (see above)
```

### InfluxDB bucket missing after restore

If you restore to a fresh machine, InfluxDB may not have buckets yet. The current restore flow (spec 059) calls `ensureBuckets()`, `ensureEnergyBuckets()` and `ensureRainBuckets()` before writing data, then copies the restored hourly rain into `sowel-rain-hourly` (spec 186), so this should be automatic. If not, check `sowel-influxdb` logs.

### Time-based logic broken (shutters at wrong time, HP/HC wrong)

Sowel takes its time zone from the `TZ` variable, or else from the home's location, or else it uses UTC. Check it in **Administration > Property**. If it is wrong, correct the `TZ` line of `docker-compose.yml`, or remove it and set the home's location, then run `docker compose up -d`. See [Time zone](architecture/operations.md#timezone-handling) and spec 061 at [github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location](https://github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location).

## Reference deployment example

A typical single-host home deployment looks like this:

- **Host**: any Linux VM or SBC (x86_64 or ARM64, 4+ GB RAM recommended)
- **Path**: `/opt/sowel/`
- **Access**: LAN `http://<your-host>:3000`
- **Containers**: `sowel` + `sowel-influxdb`
- **Timezone**: `TZ=<your-timezone>` in the compose file, written there by the install script when it detects one. Without it, Sowel uses the time zone of the home's location
- **Current version**: `docker logs sowel | grep "Sowel engine started"`
- **Backups**: local in `data/backups/` (auto), plus manual downloads kept off-host
- **MQTT**: `mosquitto`, either [managed by Sowel](#managed-services-spec-238) or run by hand on the same host, used by the `zigbee2mqtt` and `lora2mqtt` plugins
- **Zigbee2MQTT**: managed by Sowel, or a daemon run by hand on the same host. One instance per Zigbee coordinator: several instances share the broker, each with its own base topic and data directory, and the `zigbee2mqtt` plugin serves them all. See [Several Zigbee coordinators](../user/host-setup.md#several-zigbee-coordinators).

The connectivity graph:

```
         Internet
            |
     Cloudflare Tunnel (optional, see remote access guide)
            |
     your-host (Linux VM)
     +-- docker: sowel           (port 3000)
     +-- docker: sowel-influxdb
     +-- docker: mosquitto       (MQTT broker, 1883)
     +-- systemd: zigbee2mqtt   (reads Zigbee coordinator USB)
     +-- systemd: lora2mqtt     (reads LoRa dongle USB)
     +-- systemd: cloudflared   (tunnel)
```
