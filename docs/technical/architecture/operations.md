# Operations { #operations }

What keeps an installation running: backups, updates, releases, logs, time zone and settings.
{ .sowel-lead }

This page explains how these parts work. To install, update or repair a Sowel, read [Deployment](../deployment.md).

## Backup and restore { #backup-restore }

A backup is one ZIP archive with the state of the whole system. `BackupManager` (`src/backup/backup-manager.ts`) makes and restores it, for:

- the routes `GET` and `POST /api/v1/backup`, for a backup made by hand;
- the routes `GET /api/v1/backup/local` and `POST /api/v1/backup/restore-local`, for the copies kept on the server;
- the self-update, which makes one before it changes anything.

### What the archive holds { #archive-format }

| Entry                     | Content                                                                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sowel-backup.json`       | The SQLite tables as JSON (format version 2)                                                                                                                                             |
| `influx-raw.lp`           | Raw points of the last 7 days, as line protocol                                                                                                                                          |
| `influx-hourly.lp`        | Hourly points of the last 90 days                                                                                                                                                        |
| `influx-daily.lp`         | Daily points of the last 5 years                                                                                                                                                         |
| `influx-energy-hourly.lp` | Hourly energy of the last 2 years                                                                                                                                                        |
| `influx-energy-daily.lp`  | Daily energy of the last 10 years                                                                                                                                                        |
| `influx-rain-hourly.lp`   | Hourly rain of the last year                                                                                                                                                             |
| `data/*`                  | The other files of `data/`, such as the token secrets, when the restore would accept them. Never the `.db`, `.pid` and `.log` files, nor the `.instance-id` and `.shadow-target` markers |

- **Tables.** `BACKUP_TABLES` lists every table that cannot be rebuilt, parents first: MFA, push subscriptions, personal plugin sources, charge sessions and weather extremes included. The TOTP secret is stored in clear, so there is no key to carry. `BACKUP_EXCLUDED_TABLES` names the others with a reason: logs, runtime counters, trusted MFA devices, and `timed_actions`, whose old orders could fire after a late restore. A test fails when a migration adds a table that is in neither list.
- **Sessions are left out.** The restore empties `refresh_tokens`, so everybody signs in again and a session ended since the backup stays ended (issue #1309). An older archive that holds this table is accepted, without its rows.
- **`.instance-id` is left out both ways.** It describes the installation that is running. An archive that carried it would give a restored instance the identity of the original, and disarm the protection of issue #401: see [Restoring a backup from another deployment](../deployment.md#restoring-a-backup-from-another-deployment-issue-401).
- **Files face a list of accepted extensions** (spec 089), so that an archive cannot bring a script or a native module into the data folder. A name that starts with a dot counts as its own extension, which is how `.jwt-secret` and `.influx-token` are accepted and any other one refused. A name without extension is refused (issue #829). The export applies the same list, so an archive never holds a file its own restore would drop. What is left out is named in the export log, and a restore gives `filesSkipped` beside `filesRestored`.

### Local backups { #local-backups-databackups }

`BackupManager.exportToFile()` writes to `data/backups/`, on the persistent volume. The self-update uses it (`sowel-backup-pre-v<version>-<timestamp>.zip`), and `rotateLocalBackups(keep)` keeps the most recent ones. **Administration > Backup** lists them and restores one in a click.

### How a restore goes { #restore-flow }

The running engine restores nothing (issue #1703): its recipes, timers and integrations would go on over the new data. It only prepares the restore.

- `BackupManager.checkArchive()` reads the archive to its end: ZIP structure, JSON schema, size, checksums, and steps 2 to 5 below in a transaction that is rolled back. A refusal answers 400 and changes nothing.
- `PendingRestore.stage()` (`src/backup/pending-restore.ts`) puts the archive aside in `data/restore/`.
- `DockerHost.restartsOnExit()` tells whether Docker starts Sowel again. If so, Sowel stops through the same sequence as on a `SIGTERM`. If not, or if it cannot tell, the interface asks for the restart.

At the next start, `runPendingRestore()` is called first in `src/index.ts`, before the engine opens its database:

1. The archive is opened, on a database migrated to the running version.
2. Foreign keys are turned off, outside the transaction, as SQLite requires.
3. All rows are deleted, children first, then the new ones are inserted, parents first.
4. A table the archive does not carry is left alone, so that an older archive does not erase MFA. Its rows that lost their parent are deleted.
5. `PRAGMA foreign_key_check` runs, and a violation cancels the transaction.
6. The InfluxDB buckets are created if they are missing, and each `.lp` file is written in batches of 5,000 lines.
7. The files of `data/` are restored.
8. The outcome is written to `data/restore/last.json`, the archive is deleted, and the engine starts, with the secrets the archive brought back.

The file `data/restore/pending.json` counts the attempts, so that a start cut short is taken up again and one that always fails is given up after three. The instance marker is not touched, so data from another deployment still starts inert (issue #401).

## Self-update { #self-update-spec-060 }

Spec 060. Sowel can update itself from the interface when it runs under `docker compose`. A process cannot replace its own container, since stopping it kills the process before the new one is created. So a small helper container does it.

### Finding a new version { #detection }

`VersionChecker` (`src/core/version-checker.ts`) asks GitHub for the latest release 10 s after boot, then every hour. A newer version emits `system.update.available`, and the interface shows a badge. "Check now" calls `POST /api/v1/system/version/check`, which answers 429 when called again within 10 s, and 503 with the reason when GitHub does not answer. The interface therefore never reads a failed check as "Up to date".

`GET /api/v1/system/version` gives `{ current, latest, updateAvailable, releaseUrl, dockerAvailable, composeManaged }`. `composeManaged` comes from the labels of the running container (`com.docker.compose.*`). Without them, the button is disabled and says why.

### Replacing the container { #upgrade-flow }

```mermaid
flowchart TB
  accTitle: Self-update
  accDescr: Sowel makes a backup, keeps the three latest and starts a helper container. The helper waits five seconds, pulls the image, recreates the Sowel container and checks that it runs the expected image. The interface shows an overlay and reloads once a new process answers.
  backup["Backup<br/>the 3 latest are kept"]
  helper["Helper container<br/>docker:25-cli"]:::key
  pull["Pull the new image<br/>and tag it latest"]
  swap["Recreate Sowel's container"]
  check["Check the running image<br/>then remove the old ones"]
  reload["The interface reloads"]:::quiet
  backup --> helper --> pull --> swap --> check
  swap -- "a new process answers" --> reload
```

1. `UpdateManager` (`src/core/update-manager.ts`) writes a backup to `data/backups/` and keeps the 3 most recent.
2. It reads the compose folder, project and service in the labels of its own container.
3. It starts the helper, `docker:25-cli`, with the Docker socket and the compose folder. The API answers at once.
4. The helper waits 5 s, pulls the image of the version, tags it `latest`, sets the `image:` line of `docker-compose.yml` to `latest` if it named a version (the original is kept as `docker-compose.yml.bak`), and runs `docker compose up -d --force-recreate <service>`.
5. It checks that the container runs the image it pulled, fails if not (spec 104), and removes the old images. `docker logs sowel-updater` shows what it did, since it is not removed at the end.
6. The interface shows "Updating..." to every role and asks `/health` every 3 s, and at each WebSocket reconnection. It reloads when another process answers: one that booted later, judged from `uptime` and the time the request took, or one with another version (`ui/src/lib/update-swap.ts`).

The host must give the container `/var/run/docker.sock`, and the compose file must be named `docker-compose.yml`.

## Releases { #cicd-releases-spec-055 }

### What the workflow does { #github-actions-workflow }

Spec 055. `.github/workflows/release.yml` runs when a tag `v*` is pushed.

| Job                      | What it does                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `verify-release-notes`   | Fails before anything is built when the release notes have no entry for the version (spec 108) |
| `ci-backend`, `ci-ui`    | Type check, lint and tests                                                                     |
| `docker`, `docker-arm64` | Build `linux/amd64` and `linux/arm64` side by side, each with its own tag                      |
| `promote-manifest`       | Joins them in one image, `:<version>`, then moves `:latest` to it                              |
| `release`                | Creates the GitHub release                                                                     |
| `arm64-required`         | Fails the run when the release was held back, so that an arm64 failure shows                   |
| `prune-ghcr`             | Keeps the 30 newest images, and never touches the `latest` tags                                |

The order matters, because `VersionChecker` reads the GitHub release, not the image. A release published while `:<version>` only exists for amd64 would announce an update to every Raspberry Pi, then fail there. So `promote-manifest` and `release` both wait for the arm64 build, and only `promote-manifest` moves `:latest`. If arm64 fails, `:<version>` exists for amd64 alone and nothing is announced.

To recover, use **Re-run all jobs** on that run. Do not dispatch the workflow on the tag: a dispatch takes its version from `test_tag`, so it builds test images and publishes nothing under the version.

### Release script { #release-script }

`scripts/release.sh <version>` checks the format of the version and that the working tree is clean, then that `package.json` and `ui/package.json` already have that version. It changes neither: a pull request does, with the release notes, and is merged first. The script then creates the tag `vX.Y.Z` and pushes it, and the workflow takes over. It runs no test itself.

### Docker image { #docker-image-dockerfile }

The `Dockerfile` has separate stages for the backend (`tsc`), the interface (Vite) and the production dependencies. The final image is a Debian Trixie with Node 24, and Python 3.13 with `venv` for the plugins that need it: Panasonic Comfort Cloud uses f-strings that Python 3.11 does not accept. It is about 950 MB on disk, 210 MB to download.

## Activity feed { #activity-buffer-spec-101 }

Spec 101. `src/activity/activity-buffer.ts` keeps what happened in each zone over the last **7 days**, 2,000 lines at most in memory. The `activity_log` table holds them across a restart (spec 147). The interface shows them in the **Activity** panel ([user guide](../../user/zones.md#activity-feed)).

### From an event to a line { #event-flow }

1. The buffer listens to orders executed, equipment values of the categories `motion`, `water_leak` and `smoke`, recipe instances started, stopped or in error, modes turned on or off, sunrise and sunset, and alarms raised or resolved.
2. It finds the names and the zone, and builds an `ActivityItem`. A resolved alarm is filed in the zone its event gives, or else in the zone where the buffer saw it raised, or else in none, for an alarm raised before a restart.
3. It drops what is too old or too many, and emits `activity.added`, which the WebSocket sends to the clients of the `activity` topic. A client first reads `GET /api/v1/activity`.

An order made of steps, such as a ventilation speed that switches relays (spec 153), arrives as steps marked `partOf`, which the feed skips, then as one `composite` order, which it keeps: one line per change of speed. The order confirmation tracker and the arbiter do the opposite, since only the steps were sent (issue #1122).

### Who did it { #source-attribution }

`executeOrder()` takes an optional `source` (type `OrderSource`). Modes, buttons and API routes give theirs. A recipe uses `ctx.dispatchOrder()`, which already knows the instance. A recipe package that does not use it still works, without a name in the feed.

### Memory { #memory-footprint }

A line takes about 400 bytes, so 2,000 take about 800 KB.

## Logs { #logging }

### Where they go { #strategy }

`src/core/logger.ts` writes structured JSON with pino, to three places:

| Output     | Content                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| **Memory** | The latest lines, `debug` included, for **Administration > Logs**. Lost at restart                            |
| **stdout** | JSON in production, where Docker keeps it. Readable text in development                                       |
| **Files**  | In production, `data/logs/sowel.<yyyy-MM-dd>.N.log`, one a day, 14 kept, those of earlier containers included |

### Files { #log-file-location }

They are in `/app/data/logs/` in the container, on the `sowel-data` volume. They survive the replacement of the container, so an incident can be read after a self-update.

```bash
docker exec sowel sh -c 'cat /app/data/logs/sowel.2026-04-11.1.log | grep -E "2026-04-11T07:" | grep error'
```

Before v1.39, files were named `sowel.N.log`, with a number chosen by each process. Several restarts in a day mixed the time ranges, and one file could cover months: search all of them for an older incident. Sowel deletes these files at boot once they are older than 14 days.

### Levels { #log-level-guidance }

| Level   | For                                                            |
| ------- | -------------------------------------------------------------- |
| `fatal` | The process is about to stop                                   |
| `error` | An operation failed, the engine goes on. Always with `{ err }` |
| `warn`  | A problem that repairs itself: a reconnection, a stale value   |
| `info`  | What happened, one line per operation                          |
| `debug` | Details to find a problem                                      |
| `trace` | Every event and every MQTT message                             |

- Each module has its own logger, `logger.child({ module: "module-name" })`.
- The context comes first, the message second: `logger.info({ deviceId, status }, "Device status changed")`.
- Passwords, tokens and secrets are masked by the configuration.
- `console.*` is forbidden: it would skip the memory, the files and the masking.

### Reading them { #retrieval-helpers }

- In the interface: **Administration > Logs**, the lines in memory.
- By the API: `GET /api/v1/logs?module=X&level=Y&limit=N`, the same lines.
- In the files, with `docker exec`, as above.
- With `scripts/logs/fetch-logs.py <module> <level> <limit>`, and `SOWEL_URL` and `SOWEL_PASSWORD` in the environment.

## Time zone { #timezone-handling }

Spec 061. Calendar slots, peak and off-peak hours, the limits of a day, sunrise and sunset all use local time, through native `Date` methods that follow `process.env.TZ`.

### How it is chosen { #detection-strategy }

At startup, `src/core/timezone.ts` takes the first of:

1. the `TZ` environment variable, from `docker-compose.yml` or the host;
2. the time zone of the home (`home.latitude`, `home.longitude`, set in **Administration > Property**), found with `tz-lookup`;
3. UTC, with a warning in the log that asks for the home's location.

`src/index.ts` sets `process.env.TZ` **before `createLogger()`**. The first `new Date()`, which pino makes, fixes the time zone in V8, and a later change has no effect.

### A new location needs a restart { #restart-required-after-location-change }

1. The settings route logs a warning and emits `system.restart_required`.
2. The interface shows "Restart now" (`RestartToast`).
3. The button calls `POST /api/v1/system/restart`, which starts a helper container like the self-update's. It runs `docker compose up -d --force-recreate sowel`; without `--force-recreate`, compose sees no difference and does nothing.
4. The new container reads the new location at boot.
5. The interface reloads once the new process answers `/health`: same version, later boot.

### In the interface { #exposing-the-tz-in-the-ui }

`GET /api/v1/system/timezone` gives `{ tz, source, offsetHours }` to any signed-in user. `ui/src/store/useTimezone.ts` reads it once, from `AppLayout.tsx`. **Administration > Property** shows it with where it comes from, and the clock in the header (`CurrentTimePill`) shows the time **of the home**, which helps when you are in another time zone.

The full design is in [spec 061](https://github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location).

## Environment variables { #environment-variables }

None is required. They go in `.env`.

| Variable                | Default                                       | Notes                                                                                                                                            |
| ----------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SQLITE_PATH`           | `./data/sowel.db`                             | The SQLite file                                                                                                                                  |
| `API_PORT`              | `3000`                                        | HTTP port                                                                                                                                        |
| `API_HOST`              | `0.0.0.0`                                     | Address to listen on                                                                                                                             |
| `JWT_SECRET`            | generated                                     | Kept in `data/.jwt-secret` at the first start                                                                                                    |
| `JWT_ACCESS_TTL`        | `900`                                         | Life of an access token, in seconds (15 min)                                                                                                     |
| `JWT_REFRESH_TTL`       | `2592000`                                     | Life of a refresh token, in seconds (30 days)                                                                                                    |
| `LOG_LEVEL`             | `info`                                        | Level of the logs                                                                                                                                |
| `CORS_ORIGINS`          | `http://localhost:3000,http://localhost:5173` | Allowed origins, separated by commas. `*` is allowed and logs a warning                                                                          |
| `SOWEL_TRUSTED_PROXIES` | (empty)                                       | Proxies (IP addresses or CIDR ranges) whose `X-Forwarded-For` is believed: see [Deployment](../deployment.md#behind-a-reverse-proxy-or-a-tunnel) |
| `INFLUX_URL`            | `http://localhost:8086`                       | InfluxDB 2.x                                                                                                                                     |
| `INFLUX_TOKEN`          | a shared constant                             | The one of `docker-compose.yml`. `data/.influx-token` is read if it exists, never written                                                        |
| `INFLUX_ORG`            | `sowel`                                       | InfluxDB organization                                                                                                                            |
| `INFLUX_BUCKET`         | `sowel`                                       | Main bucket                                                                                                                                      |
| `TZ`                    | the system's, UTC in Docker                   | IANA time zone                                                                                                                                   |

The settings of the integrations (MQTT, cloud accounts, polling) are in the interface, not in `.env`.
