import type { DeviceManager } from "./device-manager.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import type { ActiveAlarmTracker } from "../core/active-alarms.js";
import type { Logger } from "../core/logger.js";
import { SOLITE_INTEGRATION_ID } from "../shared/annex-ownership.js";

const TICK_MS = 60_000;

/**
 * Longer than two polls of the usual cloud interval (5 min), and far longer than
 * a restart or an update: neither may make a whole house look offline.
 */
export const OUTAGE_GRACE_MS = 10 * 60_000;

/**
 * Spec 116 — a device whose integration is down is not reachable, whatever its
 * own last status says. No plugin can say so once it is stopped, disabled or
 * uninstalled, and most do not on a broker or cloud loss, so the core does.
 *
 * Down = not registered, not `connected`, or failing its polls (the
 * `poll-fail:<integrationId>` alarm: cloud plugins keep reporting `connected`).
 * When it is back, the devices presumed offline return to `online`, except those
 * the plugin spoke about in between: a sleeping battery sensor would otherwise
 * stay offline until its next report.
 */
export class IntegrationOutageWatch {
  private readonly downSince = new Map<string, number>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly logger: Logger;

  constructor(
    private readonly deviceManager: DeviceManager,
    private readonly registry: IntegrationRegistry,
    private readonly alarms: ActiveAlarmTracker,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "integration-outage-watch" });
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private tick(): void {
    try {
      const failing = new Set(this.alarms.getAll().map((a) => a.alarmId));
      for (const id of this.deviceManager.getIntegrationIds()) {
        // An annex's devices follow their box (spec 230).
        if (id === SOLITE_INTEGRATION_ID) continue;

        const up =
          this.registry.getById(id)?.getStatus() === "connected" && !failing.has(`poll-fail:${id}`);
        if (up) {
          this.downSince.delete(id);
          this.deviceManager.restorePresumedOffline(id);
          continue;
        }
        const since = this.downSince.get(id);
        if (since === undefined) {
          this.downSince.set(id, Date.now());
        } else if (Date.now() - since >= OUTAGE_GRACE_MS) {
          // Once per outage: a plugin whose status is wrong but whose devices
          // still report would otherwise flap every minute.
          this.downSince.set(id, Infinity);
          const count = this.deviceManager.presumeOffline(id);
          if (count > 0) {
            this.logger.warn({ integrationId: id, count }, "Integration down, devices set offline");
          }
        }
      }
    } catch (err) {
      this.logger.error({ err }, "Integration outage check failed");
    }
  }
}
