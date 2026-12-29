import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import type { Logger } from "./logger.js";
import type { EventBus } from "./event-bus.js";
import type { BackupManager } from "../backup/backup-manager.js";
import { DockerHost, composeContextFromLabels } from "../services/docker-host.js";
import type { ComposeContext } from "../services/docker-host.js";

export { demuxDockerLogs } from "../services/docker-host.js";
export type { ComposeContext } from "../services/docker-host.js";

const HELPER_IMAGE = "docker:25-cli";
const HELPER_NAME = "sowel-updater";
const RESTART_HELPER_NAME = "sowel-restarter";
/** Every helper we spawn. Only one may be running at a time, see below. */
const HELPER_NAMES = [HELPER_NAME, RESTART_HELPER_NAME] as const;
const BACKUP_KEEP_COUNT = 3;
/**
 * How long to wait for a helper before deciding it will never hand back.
 *
 * Watching for the exit only catches a helper that dies. One that hangs, a
 * `docker pull` against a registry that accepts the connection and then answers
 * nothing, leaves `wait()` pending for the life of the process, which is the
 * pinned flag and the frozen overlay all over again (#884). Fifteen minutes is
 * far past a normal pull on a slow link, so reaching it means something is
 * wrong rather than slow.
 */
const HELPER_WATCHDOG_MS = 15 * 60 * 1000;
/** Resolution of the watchdog race, kept distinct from any daemon payload. */
const HELPER_TIMED_OUT = Symbol("helper-watchdog");
type DockerContainer = InstanceType<typeof import("dockerode").Container>;
/**
 * Which helper-driven operation a failure belongs to. Both spawn a helper and
 * both report through `system.update.error`, but "your settings were saved,
 * only the restart failed" is not the same sentence as "no new version was
 * installed" — the UI needs to know which one it is showing.
 */
type HelperOperation = "update" | "restart";

/** Quote a string for safe interpolation into a shell command. */
function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

/**
 * Build the multi-step shell script that the sowel-updater helper container
 * runs to perform a self-update. Exported for unit testing.
 *
 * The script (with `set -e`):
 *  1. Pull the target image by version tag, retag locally as :latest.
 *  2. Normalize the compose file's `image:` line to :latest (idempotent).
 *     If a rewrite happens, the original is saved to docker-compose.yml.bak
 *     unless that file already exists (don't clobber an existing backup).
 *  3. Force-recreate the sowel container — guarantees the new local
 *     :latest image is used even when compose detects no diff.
 *  4. Verify the running container's image ID matches the pulled target
 *     image ID. On mismatch: log FAILED + exit 1 so the user actually
 *     sees that the self-update did not take effect.
 *  5. Prune old image tags.
 *
 * See spec 104 for rationale.
 */
export function buildHelperScript(opts: {
  image: string;
  latestTag: string;
  serviceName: string;
  targetVersion: string;
  pruneCmd: string;
}): string {
  const { image, latestTag, serviceName, targetVersion, pruneCmd } = opts;
  return [
    "set -e",
    "sleep 5",
    `echo "[sowel-updater] pulling ${image}..."`,
    `docker pull ${image}`,
    `docker tag ${image} ${latestTag}`,
    "COMPOSE_FILE=docker-compose.yml",
    'if [ -f "$COMPOSE_FILE" ]; then',
    // Only rewrite if the line exists and isn't already :latest.
    `  if grep -qE '^[[:space:]]*image:[[:space:]]*ghcr\\.io/mchacher/sowel:[^[:space:]]+' "$COMPOSE_FILE"; then`,
    `    if ! grep -qE '^[[:space:]]*image:[[:space:]]*ghcr\\.io/mchacher/sowel:latest[[:space:]]*$' "$COMPOSE_FILE"; then`,
    `      [ -f "$COMPOSE_FILE.bak" ] || cp "$COMPOSE_FILE" "$COMPOSE_FILE.bak"`,
    `      sed -i.tmp -E 's|^([[:space:]]*image:[[:space:]]*)ghcr\\.io/mchacher/sowel:[^[:space:]]+|\\1ghcr.io/mchacher/sowel:latest|' "$COMPOSE_FILE"`,
    `      rm -f "$COMPOSE_FILE.tmp"`,
    `      echo "[sowel-updater] compose image normalized to :latest (backup at $COMPOSE_FILE.bak)"`,
    "    fi",
    "  fi",
    "fi",
    `echo "[sowel-updater] recreating ${serviceName}..."`,
    `docker compose up -d --force-recreate ${serviceName}`,
    `echo "[sowel-updater] verifying running image..."`,
    // Resolve target image ID then compare to the running container's image ID.
    `TARGET_ID=$(docker image inspect ${image} --format '{{.Id}}')`,
    `RUNNING_CONTAINER=$(docker compose ps -q ${serviceName})`,
    `RUNNING_ID=$(docker inspect "$RUNNING_CONTAINER" --format '{{.Image}}')`,
    `if [ "$TARGET_ID" != "$RUNNING_ID" ]; then`,
    `  echo "[sowel-updater] FAILED: running image $RUNNING_ID does not match target $TARGET_ID"`,
    "  exit 1",
    "fi",
    `echo "[sowel-updater] pruning old Sowel images..."`,
    pruneCmd,
    `echo "[sowel-updater] done: Sowel updated to v${targetVersion}"`,
  ].join("\n");
}

/**
 * Manages self-update via Docker API.
 *
 * Pattern: instead of stopping itself directly (which kills the process and
 * leaves the swap incomplete), spawns a temporary helper container running
 * `docker compose pull && docker compose up -d` that survives our death.
 */
export class UpdateManager {
  private logger: Logger;
  private eventBus: EventBus;
  private backupManager: BackupManager;
  private updating = false;
  /** Gives back the Docker operation lock taken along with `updating`. */
  private releaseLock: (() => void) | null = null;
  private composeContextCache: ComposeContext | null | undefined = undefined;
  private docker: DockerHost;

  constructor(
    eventBus: EventBus,
    backupManager: BackupManager,
    logger: Logger,
    docker: DockerHost = new DockerHost(logger),
  ) {
    this.eventBus = eventBus;
    this.backupManager = backupManager;
    this.docker = docker;
    this.logger = logger.child({ module: "update-manager" });
  }

  isDockerAvailable(): boolean {
    return this.docker.isAvailable();
  }

  /** Read the current Sowel version from package.json — used to know the
   * version we are upgrading FROM so we can keep its image around for a
   * cheap rollback. Returns null if package.json can't be read. */
  private readSelfVersion(): string | null {
    try {
      const pkgPath = resolvePath(process.cwd(), "package.json");
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { version?: string };
      return typeof pkg.version === "string" ? pkg.version : null;
    } catch {
      return null;
    }
  }

  isUpdating(): boolean {
    return this.updating;
  }

  /** The operation that keeps an update or a restart from starting, or null. */
  busyWith(): string | null {
    return this.docker.lock.holder;
  }

  /**
   * Keep updates, restarts and service operations out while another operation
   * runs. Throws `OperationInProgressError` when one already does; returns what
   * lets them in again.
   */
  hold(operation: string): () => void {
    return this.docker.lock.acquire(operation);
  }

  /** Whether Sowel comes back by itself once its process has ended. */
  restartsOnExit(): Promise<boolean> {
    return this.docker.restartsOnExit();
  }

  /** Mark an operation as running. Refused while a service operation runs. */
  private begin(operation: HelperOperation): void {
    this.releaseLock = this.docker.lock.acquire(
      operation === "update" ? "Sowel update" : "Sowel restart",
    );
    this.updating = true;
  }

  private end(): void {
    this.updating = false;
    this.releaseLock?.();
    this.releaseLock = null;
  }

  /**
   * Check whether Sowel is running under docker compose by inspecting its
   * own container labels. Result is cached after first call.
   */
  isComposeManaged(): boolean {
    return this.getComposeContext() !== null;
  }

  /**
   * Read compose labels from the current container's inspect data.
   * Returns null if Sowel is not running under compose (or not in Docker at all).
   */
  getComposeContext(): ComposeContext | null {
    if (this.composeContextCache !== undefined) {
      return this.composeContextCache;
    }

    if (!this.isDockerAvailable()) {
      this.composeContextCache = null;
      return null;
    }

    // Synchronous check via inspect — done lazily, only once
    // We do it sync-style by triggering the async dynamic import upfront
    // and caching the result. Since this method is sync, callers that need
    // a fresh value should use refreshComposeContext().
    return this.composeContextCache ?? null;
  }

  /**
   * Refresh the compose context by inspecting the current container.
   * Must be called once on startup (after dockerode is available).
   */
  async refreshComposeContext(): Promise<ComposeContext | null> {
    if (!this.isDockerAvailable()) {
      this.composeContextCache = null;
      return null;
    }

    try {
      const self = await this.docker.findSelfContainer();
      if (!self) {
        this.logger.warn("Could not find self container — compose detection skipped");
        this.composeContextCache = null;
        return null;
      }

      const inspection = await self.inspect();
      const context = composeContextFromLabels(inspection.Config.Labels);

      if (!context) {
        this.logger.info("Container is not managed by docker compose");
        this.composeContextCache = null;
        return null;
      }

      this.composeContextCache = context;
      this.logger.info({ ...context }, "Compose context detected");
      return this.composeContextCache;
    } catch (err) {
      this.logger.warn({ err }, "Failed to refresh compose context");
      this.composeContextCache = null;
      return null;
    }
  }

  /**
   * Trigger self-update.
   *
   * Flow:
   * 1. Validate prerequisites (Docker available, compose managed, not already updating)
   * 2. Create an automatic backup in data/backups/
   * 3. Rotate backups (keep N most recent)
   * 4. Spawn a helper container that will do `docker compose pull && up -d`
   *    after a short delay (to let our API response return)
   * 5. Return immediately — the helper will outlive our process
   *
   * Errors are emitted via system.update.error event.
   */
  async update(targetVersion: string): Promise<void> {
    if (this.updating) {
      throw new Error("Update already in progress");
    }
    if (!this.isDockerAvailable()) {
      throw new Error("Docker socket not available");
    }

    const composeCtx = this.getComposeContext();
    if (!composeCtx) {
      throw new Error(
        "Self-update requires docker compose. Update manually with: docker compose pull && docker compose up -d",
      );
    }

    this.begin("update");

    try {
      // Step 1: Auto backup
      this.emitProgress("backup", "Creating pre-update backup...");
      const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const backupName = `sowel-backup-pre-v${targetVersion}-${ts}.zip`;
      try {
        const result = await this.backupManager.exportToFile(backupName);
        this.logger.info({ filename: backupName, size: result.size }, "Pre-update backup created");
      } catch (err) {
        this.logger.error({ err }, "Pre-update backup failed — aborting update");
        throw new Error(
          `Pre-update backup failed: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        );
      }

      // Step 2: Rotate old backups
      try {
        const { deleted } = this.backupManager.rotateLocalBackups(BACKUP_KEEP_COUNT);
        if (deleted.length > 0) {
          this.logger.info({ deleted }, "Old backups rotated");
        }
      } catch (err) {
        // Non-fatal — log and continue
        this.logger.warn({ err }, "Failed to rotate old backups");
      }

      // Step 3: Spawn helper container
      this.emitProgress("spawning", `Spawning update helper for v${targetVersion}...`);
      await this.spawnHelper(targetVersion, composeCtx);

      this.emitProgress(
        "spawned",
        `Helper started. Sowel will restart shortly as v${targetVersion}`,
      );
      this.logger.info({ targetVersion }, "Update helper spawned — Sowel will restart");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error({ err, targetVersion }, "Self-update failed");
      this.eventBus.emit({ type: "system.update.error", error: message, operation: "update" });
      this.end();
      throw err;
    }
    // NOTE: `this.updating` stays set on purpose — the helper is about to stop
    // us, and holding the flag keeps a second trigger out in the meantime. If
    // the helper dies instead of swapping us, `watchHelper` releases it.
  }

  /**
   * Create and start a temporary helper container that runs:
   *   sleep 5 && docker compose pull && docker compose up -d <service>
   *
   * The helper has the Docker socket mounted so it can talk to the daemon
   * directly, and the compose working directory mounted so it can read the
   * compose file. AutoRemove ensures it cleans up after itself.
   */
  private async spawnHelper(targetVersion: string, ctx: ComposeContext): Promise<void> {
    // Pull by explicit version tag then retag as :latest locally.
    // This avoids a GHCR CDN propagation delay where `docker compose pull`
    // (which pulls :latest) may still resolve to the old digest for several
    // minutes after a new release is pushed.
    const image = `ghcr.io/mchacher/sowel:${targetVersion}`;
    const latestTag = "ghcr.io/mchacher/sowel:latest";

    // After a successful upgrade, prune older Sowel images so /var/lib/docker
    // doesn't grow unbounded across self-updates (~1GB per release × N releases).
    // Keep three tags around: :latest, the new :targetVersion, and the version
    // we are upgrading FROM (cheap rollback target). Everything else gets
    // removed. Errors are tolerated (`|| true`) so a leftover tag never blocks
    // an otherwise successful update.
    const previousVersion = this.readSelfVersion();
    const keepArgs = [
      latestTag,
      image,
      previousVersion ? `ghcr.io/mchacher/sowel:${previousVersion}` : null,
    ]
      .filter((v): v is string => Boolean(v))
      .map((tag) => `-e ${shellQuote(tag)}`)
      .join(" ");
    const pruneCmd = `docker images --format '{{.Repository}}:{{.Tag}}' | grep '^ghcr.io/mchacher/sowel:' | grep -v ${keepArgs} | xargs -r docker rmi -f || true`;

    // Spec 104: defensive self-update. Three changes vs. the previous flow:
    //   1. Normalize compose's `image:` line to :latest (idempotent, with .bak)
    //   2. --force-recreate to guarantee the swap even if compose sees no diff
    //   3. Verify the running container's image ID matches the pulled target,
    //      fail loudly on mismatch instead of logging a false "done".
    const cmd = [
      "sh",
      "-c",
      buildHelperScript({
        image,
        latestTag,
        serviceName: ctx.serviceName,
        targetVersion,
        pruneCmd,
      }),
    ];

    await this.runHelperContainer({
      name: HELPER_NAME,
      operation: "update",
      cmd,
      ctx,
      logContext: {
        helper: HELPER_NAME,
        image: HELPER_IMAGE,
        workingDir: ctx.workingDir,
        service: ctx.serviceName,
      },
      logMessage: "Update helper container started",
    });
  }

  /**
   * Shared helper spawn logic: removes any leftover helper, pulls the image,
   * creates and starts a new container with the given command + mounts.
   * Used by both `spawnHelper()` (upgrade) and the restart flow.
   */
  private async runHelperContainer(args: {
    name: string;
    operation: HelperOperation;
    cmd: string[];
    ctx: ComposeContext;
    logContext: Record<string, unknown>;
    logMessage: string;
  }): Promise<void> {
    const docker = await this.docker.client();

    await this.removeLeftoverHelper(docker, args.name);

    // Pull the helper image (cached after first time)
    try {
      await this.docker.pull(HELPER_IMAGE);
    } catch (err) {
      throw new Error(
        `Failed to pull helper image ${HELPER_IMAGE}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    // Mount the host compose directory at its ORIGINAL path (not remapped
    // to /workdir). This is critical: docker compose stamps the working
    // directory into the container's labels. If we remap to /workdir, the
    // next Sowel instance reads working_dir=/workdir from its labels and
    // future updates fail because /workdir doesn't exist on the host.
    const hostDir = args.ctx.workingDir;
    const helper = await docker.createContainer({
      Image: HELPER_IMAGE,
      name: args.name,
      Cmd: args.cmd,
      WorkingDir: hostDir,
      Env: [`COMPOSE_PROJECT_NAME=${args.ctx.projectName}`],
      HostConfig: {
        // AutoRemove disabled so we can inspect helper logs after completion
        // via `docker logs sowel-updater`. The next update will clean up the
        // leftover container before creating a new one (line 263).
        AutoRemove: false,
        Binds: ["/var/run/docker.sock:/var/run/docker.sock", `${hostDir}:${hostDir}`],
      },
    });

    await helper.start();
    this.logger.info(args.logContext, args.logMessage);
    this.watchHelper(helper, args.name, args.operation);
  }

  /**
   * Clear the ground before spawning a helper.
   *
   * A helper is deliberately kept after it exits (`AutoRemove: false`) so its
   * logs stay readable, so a stopped one under our own name is expected here
   * and simply removed. One under the *other* name is left alone: it blocks
   * nothing, and its logs may still be the record of what went wrong.
   *
   * A *running* one is the case that matters. The watchdog gives up on a helper
   * without killing it, so one may still be doing real work; forcing it out
   * mid `docker compose up -d` would leave the stack half-recreated. Both names
   * are checked, not just the one we are about to reuse: an updater still
   * running and a restarter spawned beside it would race for the same compose
   * project, which is the same damage by another route.
   *
   * The exception is a runner older than the watchdog window. We have already
   * declared that one lost and told the admin so; refusing forever would mean a
   * `docker restart sowel` (the documented recovery) leaves an orphan that
   * blocks every future in-app update until someone removes it by hand.
   *
   * The throw lands in the caller's catch, which releases `updating` and
   * reports the refusal like any other failure.
   */
  private async removeLeftoverHelper(
    docker: { getContainer: (name: string) => DockerContainer },
    name: string,
  ): Promise<void> {
    for (const candidate of HELPER_NAMES) {
      const existing = docker.getContainer(candidate);
      let state: { State?: { Running?: boolean; StartedAt?: string } };
      try {
        state = await existing.inspect();
      } catch {
        continue; // Not present under that name — nothing to clear
      }

      if (state.State?.Running) {
        const startedAt = Date.parse(state.State.StartedAt ?? "");
        const ageMs = Number.isNaN(startedAt) ? 0 : Date.now() - startedAt;
        if (ageMs < HELPER_WATCHDOG_MS) {
          throw new Error(
            `Helper "${candidate}" from a previous attempt is still running. Wait for it to finish, or remove it with: docker rm -f ${candidate}`,
          );
        }
        this.logger.warn(
          { name: candidate, ageMs },
          "Removing a helper we had already given up on",
        );
      } else if (candidate !== name) {
        continue; // Stopped, and not the name we need — keep it for its logs
      }

      try {
        await existing.remove({ force: true });
        this.logger.debug({ name: candidate }, "Removed leftover helper container");
      } catch (err) {
        // Raced with someone else removing it. Creating the new one will tell
        // us soon enough if it really is still there.
        this.logger.debug({ err, name: candidate }, "Leftover helper container already gone");
      }
    }
  }

  /**
   * Watch a helper we just started, and release `updating` if it dies without
   * taking us with it.
   *
   * On the happy path this callback never runs: the helper recreates the Sowel
   * container, so this process is gone long before the helper exits. Reaching
   * the callback therefore means the swap did not happen — the image pull
   * failed, compose refused, or the image-ID verification tripped.
   *
   * Before this existed, `updating` stayed set for the life of the process:
   * the UI kept its full-screen overlay, and `/system/update` and
   * `/system/restart` answered 409 until someone restarted the container by
   * hand. A registry outage on 2026-09-02 (`docker pull` timing out against
   * ghcr.io) pinned an instance that way for hours, with the real cause
   * readable only in `docker logs sowel-updater`. So we quote that tail into
   * the error the admin actually sees.
   *
   * A helper that hangs never reaches any of that, so the wait is also raced
   * against a watchdog (#884). Giving up on it does not kill it: it may still
   * be working, and the next attempt refuses to force-remove a helper that is
   * still running rather than cutting a swap in half.
   */
  private watchHelper(helper: DockerContainer, name: string, operation: HelperOperation): void {
    void (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let outcome: string;
      let timedOut = false;
      try {
        const result = await Promise.race([
          helper.wait() as Promise<{ StatusCode?: number } | undefined>,
          new Promise<typeof HELPER_TIMED_OUT>((resolveRace) => {
            timer = setTimeout(() => resolveRace(HELPER_TIMED_OUT), HELPER_WATCHDOG_MS);
          }),
        ]);
        if (result === HELPER_TIMED_OUT) {
          timedOut = true;
          outcome = `Helper "${name}" has not returned after ${HELPER_WATCHDOG_MS / 60_000} minutes, giving up on it`;
        } else {
          outcome = `Helper "${name}" exited with code ${result?.StatusCode ?? -1} without restarting Sowel`;
        }
      } catch (err) {
        // The daemon went away, or the container was removed under us. An
        // unknown outcome still beats a flag pinned for the life of the process.
        outcome = `Helper "${name}" could not be watched: ${
          err instanceof Error ? err.message : String(err)
        }`;
      } finally {
        clearTimeout(timer);
      }

      // A failure on our own side may have released the flag already; and a
      // helper that finished after we gave up is not news.
      if (!this.updating) return;

      const tail = await this.docker.logTail(helper);
      const error = tail ? `${outcome}: ${tail}` : outcome;
      this.end();
      this.logger.error(
        { helper: name, operation, tail },
        // Two distinct lines on purpose: troubleshooting greps for them, and
        // "finished" would be a lie about a helper that is still running.
        timedOut
          ? "Helper did not return within the watchdog window"
          : "Helper finished without restarting Sowel",
      );
      this.eventBus.emit({ type: "system.update.error", error, operation });
    })();
  }

  /**
   * Trigger a container restart (NOT an upgrade) via a helper container.
   *
   * Used when a configuration change requires Node to re-read process.env.TZ
   * (e.g., after changing home location and re-deriving the timezone).
   *
   * The helper container runs:
   *   sleep 3 && docker compose up -d --force-recreate <service>
   *
   * --force-recreate is critical: without it, compose sees no diff (image
   * unchanged, env unchanged) and skips the restart entirely — Sowel would
   * keep running with stale env. The helper exiting without having restarted
   * us is caught by `watchHelper`, which releases `updating` and reports why.
   */
  async restartViaHelper(): Promise<void> {
    if (this.updating) {
      throw new Error("An operation is already in progress");
    }
    if (!this.isDockerAvailable()) {
      throw new Error("Docker socket not available");
    }
    const ctx = this.getComposeContext();
    if (!ctx) {
      throw new Error("Cannot restart: Sowel is not managed by docker compose. Restart manually.");
    }

    this.begin("restart");
    try {
      this.emitProgress("restart", "Spawning restart helper...");
      const cmd = [
        "sh",
        "-c",
        `sleep 3 && echo "[sowel-restarter] recreating ${ctx.serviceName}..." && docker compose up -d --force-recreate ${ctx.serviceName} && echo "[sowel-restarter] done"`,
      ];
      await this.runHelperContainer({
        name: RESTART_HELPER_NAME,
        operation: "restart",
        cmd,
        ctx,
        logContext: {
          helper: RESTART_HELPER_NAME,
          image: HELPER_IMAGE,
          workingDir: ctx.workingDir,
          service: ctx.serviceName,
        },
        logMessage: "Restart helper container started",
      });
      this.emitProgress("spawned", "Restart helper started. Sowel will restart shortly");
      this.logger.info("Restart helper spawned — Sowel will restart");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error({ err }, "Restart-via-helper failed");
      this.eventBus.emit({ type: "system.update.error", error: message, operation: "restart" });
      this.end();
      throw err;
    }
    // NOTE: `this.updating` stays set on purpose — the helper is about to stop
    // us, and holding the flag keeps a second trigger out in the meantime. If
    // the helper dies instead of swapping us, `watchHelper` releases it.
  }

  private emitProgress(step: string, message: string): void {
    this.eventBus.emit({ type: "system.update.progress", step, message });
  }
}
