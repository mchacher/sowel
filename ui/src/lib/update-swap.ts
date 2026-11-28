// The update overlay's test for "Sowel has been replaced" (#1337, #1338).

/**
 * Two processes started this far apart are two boots. The boot time is
 * estimated as "now minus uptime" on the client, so request latency moves it
 * by a second or two; a restart moves it by the old process's whole uptime.
 */
const BOOT_TOLERANCE_MS = 10_000;

export interface Baseline {
  /** Estimated start of the process answering when the overlay opened. */
  boot: number | null;
  /** The version Sowel ran before the swap, when known. */
  version: string | null;
}

/**
 * Whether this answer comes from the Sowel that replaced the one running when
 * the overlay opened. The first answer only records the baseline: while the
 * baseline is unknown nothing reloads, or two answers racing at mount, or a
 * phone's WebSocket reconnecting on wake, would reload the page before the
 * update had even started (#1337).
 *
 * The boot time is what tells a restart, whose version does not change, from
 * a reconnect to the same process (#1338). It comes from `/health`, which
 * every role can read; `/system/version` is admin-only, so a standard user's
 * overlay never ended on its own. The version stays a second signal, for an
 * update whose first answer already came from the new process.
 */
export function isSwapDone(
  baseline: Baseline,
  health: { uptime: { ms: number }; version?: string },
  now: number,
): boolean {
  const boot = now - health.uptime.ms;
  const newVersion =
    baseline.version !== null &&
    health.version !== undefined &&
    health.version !== baseline.version;
  if (baseline.boot === null) {
    baseline.boot = boot;
    if (!newVersion) baseline.version ??= health.version ?? null;
    return newVersion;
  }
  return newVersion || boot - baseline.boot > BOOT_TOLERANCE_MS;
}
