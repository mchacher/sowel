import { chmodSync, mkdirSync } from "node:fs";
import type { Logger } from "../core/logger.js";

// ============================================================
// Spec 236 — preparing matter.js inside the Sowel process.
//
// matter.js is built for stand-alone programs: left alone it parses the process
// arguments and environment, traps SIGINT/SIGTERM and unhandled errors (taking
// the exit away from Sowel's shutdown controller), keeps its files under
// ~/.matter and prints to the console. Its Node.js defaults are fixed the first
// time `@matter/main` is imported, so they are set here, once, before that
// import, and the library is loaded lazily: a Sowel with the bridge off never
// pays for it.
// ============================================================

export type MatterJs = typeof import("@matter/main");

let configured = false;
let loaded: MatterJs | undefined;
let loggingInstalled = false;
/** The logger the matter.js destination writes to: the latest one given to `loadMatterJs`. */
let currentLog: Logger | undefined;

/** Map matter.js log levels onto pino ones: its INFO is chatty (mDNS, sessions), so it is debug here. */
const PINO_LEVEL: Record<number, "debug" | "info" | "warn" | "error"> = {
  0: "debug", // DEBUG
  1: "debug", // INFO
  2: "info", // NOTICE
  3: "warn", // WARN
  4: "error", // ERROR
  5: "error", // FATAL
};

/**
 * Load matter.js with Sowel's settings: no process signals, no argv/env/config
 * file, files under `storageDir`, logs through pino. Safe to call again.
 */
export async function loadMatterJs(logger: Logger, storageDir: string): Promise<MatterJs> {
  if (!configured) {
    const { config } = await import("@matter/nodejs/config");
    if (!config.isInitialized) {
      config.trapProcessSignals = false;
      config.trapUnhandledErrors = false;
      config.setProcessExitCodeOnError = false;
      config.loadProcessArgv = false;
      config.loadProcessEnv = false;
      config.loadConfigFile = false;
    }
    configured = true;
  }
  loaded ??= await import("@matter/main");
  const matter = loaded;

  prepareStorageDir(storageDir);

  // Where the node keeps its fabrics, keys and endpoint numbers. Read lazily
  // each time the storage opens, so it can follow the manager's configuration.
  matter.Environment.default.vars.set("storage.path", storageDir);

  currentLog = logger.child({ module: "matter" });
  if (!loggingInstalled) {
    const log = logger.child({ module: "matter" });
    const { Logger: MatterLogger, LogDestination, LogLevel } = matter;
    // pino filters on its own level; matter.js only formats what could be shown.
    const level = log.isLevelEnabled("debug") ? LogLevel.DEBUG : LogLevel.NOTICE;
    delete MatterLogger.destinations["default"];
    MatterLogger.destinations["sowel"] = LogDestination({
      name: "sowel",
      level,
      write(text: string, message: { level: number }) {
        // Drop the "<date> <time> <LEVEL> " prefix: pino stamps and levels it.
        const clean = text.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)? [A-Z]+ /, "");
        (currentLog ?? log)[PINO_LEVEL[message.level] ?? "debug"](clean);
      },
    });
    loggingInstalled = true;
  }
  return matter;
}

/**
 * The root endpoint of the bridge's node: matter.js's own, with a commissioning
 * behavior that stays silent. By default `initiateCommissioning()` prints the
 * passcode, discriminator, manual pairing code and an ASCII QR code at NOTICE,
 * on each start of an unpaired node and on every 12 h pairing-window refresh;
 * that would copy the pairing secret into Sowel's log files, which are shared
 * for support. The codes are shown on the Matter page (administrators only).
 * The method has no other effect: the window itself is opened by the caller.
 */
export function quietRootEndpoint(matter: MatterJs): MatterJs["ServerNode"]["RootEndpoint"] {
  class QuietCommissioningServer extends matter.CommissioningServer {
    override initiateCommissioning(): void {
      // Intentionally empty: see above.
    }
  }
  return matter.ServerNode.RootEndpoint.with(QuietCommissioningServer);
}

/**
 * The storage holds the node's fabric keys and the pairing codes: owner only.
 * `mkdir` applies the mode to a new directory (to the new levels of a nested
 * path); `chmod` covers a directory that already exists, from an earlier start.
 */
export function prepareStorageDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}
