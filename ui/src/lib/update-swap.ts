// The update overlay's test for "Sowel has been replaced" (#1337, #1338).

/** Slack for millisecond rounding between the two clocks' readings. */
const BOOT_TOLERANCE_MS = 2000;

export interface Baseline {
  /** When the overlay opened: the process it waits on started before. */
  mountedAt: number;
  /**
   * Latest possible start of the process answering when the overlay opened,
   * or null until it has answered.
   */
  boot: number | null;
  /** The version Sowel ran before the swap, when known. */
  version: string | null;
}

/**
 * Whether this answer comes from the Sowel that replaced the one running when
 * the overlay opened.
 *
 * A boot time is only known within a window: the process started between
 * `sentAt - uptime` and `receivedAt - uptime`. The baseline keeps the latest
 * possible start of the old process, an answer counts by the earliest possible
 * start of its own, so a slow answer or a phone asleep mid-request can delay
 * the reload but never cause one. While nothing is known, nothing reloads:
 * two answers racing at mount, or a WebSocket reconnecting to the same
 * process, used to reload before the update had started (#1337).
 *
 * The boot is what tells a restart, whose version does not change, from a
 * reconnect to the same process (#1338). It comes from `/health`, which every
 * role can read; `/system/version` is admin-only. The version stays a second
 * signal, seeded from the store for an update.
 */
export function isSwapDone(
  baseline: Baseline,
  health: { uptime: { ms: number }; version?: string },
  sentAt: number,
  receivedAt: number,
): boolean {
  const earliest = sentAt - health.uptime.ms;
  const latest = receivedAt - health.uptime.ms;
  const newVersion =
    baseline.version !== null &&
    health.version !== undefined &&
    health.version !== baseline.version;
  if (newVersion) return true;

  if (baseline.boot === null) {
    // Started after the overlay opened: the old process was already gone.
    if (earliest > baseline.mountedAt + BOOT_TOLERANCE_MS) return true;
    baseline.boot = latest;
    baseline.version ??= health.version ?? null;
    return false;
  }
  if (earliest > baseline.boot + BOOT_TOLERANCE_MS) return true;
  // The same process again: tighten the window with this answer.
  baseline.boot = Math.min(baseline.boot, latest);
  return false;
}
