import type { FastifyInstance } from "fastify";
import { isIPv4 } from "node:net";
import type { Logger } from "../../core/logger.js";
import type { EventBus } from "../../core/event-bus.js";
import type { SettingsManager } from "../../core/settings-manager.js";
import { AuditLogger } from "../../core/audit-logger.js";
import type { UserManager } from "../../auth/user-manager.js";
import { pathIs, requireAdmin } from "../../auth/auth-middleware.js";
import { buildActor } from "../audit-context.js";
import { FULL_CHARGE_STATE_SETTING } from "../../energy/battery-control.js";
import { describeProblem, settingProblem } from "../../packages/connection-info.js";
import type { SettingInfo } from "../../shared/types.js";
import { SETTING_LINK_SECRET } from "../../shared-access/shared-access-manager.js";

/**
 * Settings the core keeps for itself: never returned, never written through
 * this API. The shared-access link secret (spec 181 R3.8) rebuilds every live
 * invitation link, and changing it would silently break every link sent. The
 * dates of the battery's full charge (spec 275) are what Sowel saw.
 */
const INTERNAL_SETTINGS = new Set<string>([SETTING_LINK_SECRET, FULL_CHARGE_STATE_SETTING]);

interface SettingsDeps {
  settingsManager: SettingsManager;
  eventBus: EventBus;
  auditLogger: AuditLogger;
  userManager: UserManager;
  /** Spec 243 — limits of an integration's setting, by plugin id and key. */
  settingInfo?: (integrationId: string, key: string) => SettingInfo | undefined;
  /** The same for a setting of Sowel itself, by its full key (spec 273). */
  coreSettingInfo?: (key: string) => SettingInfo | undefined;
  logger: Logger;
}

/** Spec 243 — given to the devices of the house: a public name would lead them outside. */
const SETTING_LAN_ADDRESS = "system.lan_address";

/** An IPv4 address of a home network: 10/8, 172.16/12 or 192.168/16. */
function isPrivateIPv4(host: string): boolean {
  return isIPv4(host) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host);
}

const INTEGRATION_SETTING = /^integration\.([^.]+)\.(.+)$/;

// A settings write is a flat key -> string map. `additionalProperties` typed as
// string (with coerceTypes:false, issue #452) rejects non-string values exactly
// like the old per-entry `typeof value !== "string"` check did. Admin gating is
// an onRequest hook (runs before schema validation, so 403 precedes 400).
const settingsBodySchema = {
  type: "object",
  additionalProperties: { type: "string" },
} as const;

export function registerSettingsRoutes(app: FastifyInstance, deps: SettingsDeps): void {
  const { settingsManager, eventBus, auditLogger, userManager, logger: parentLogger } = deps;
  const logger = parentLogger.child({ module: "settings-routes" });

  // Both settings routes are admin-only. The hook runs before body-schema
  // validation, preserving the original 403-before-400 ordering. Matched on the
  // exact path (not a prefix) so it never reaches foreign routes that borrow the
  // namespace, e.g. GET/PUT /api/v1/settings/energy/tariff which self-guard.
  app.addHook("onRequest", async (request, reply) => {
    if (pathIs(request, "/api/v1/settings")) requireAdmin(request, reply);
  });

  // GET /api/v1/settings — Get all settings (admin only)
  app.get("/api/v1/settings", async () => {
    const all = settingsManager.getAll();
    return Object.fromEntries(Object.entries(all).filter(([key]) => !INTERNAL_SETTINGS.has(key)));
  });

  // PUT /api/v1/settings — Update settings (admin only)
  app.put<{ Body: Record<string, string> }>(
    "/api/v1/settings",
    { schema: { body: settingsBodySchema } },
    async (request, reply) => {
      const entries = request.body;
      const internal = Object.keys(entries).filter((key) => INTERNAL_SETTINGS.has(key));
      if (internal.length > 0) {
        return reply.code(400).send({ error: "internal_setting", keys: internal });
      }

      const lanAddress = entries[SETTING_LAN_ADDRESS];
      if (lanAddress && !isPrivateIPv4(lanAddress)) {
        return reply.code(400).send({
          error: "This is not an address of a home network",
          code: "invalid_setting",
          settings: [{ key: SETTING_LAN_ADDRESS, reason: "pattern" }],
        });
      }

      // Only what changes is checked: a value stored before the limit existed
      // must not keep the admin from saving the rest of the form.
      const refused = Object.entries(entries).flatMap(([key, value]) => {
        if (settingsManager.get(key) === value) return [];
        const match = INTEGRATION_SETTING.exec(key);
        const info = match ? deps.settingInfo?.(match[1], match[2]) : deps.coreSettingInfo?.(key);
        const problem = settingProblem(info, value);
        const name = match?.[2] ?? key;
        return problem ? [{ key, ...problem, text: describeProblem(name, problem) }] : [];
      });
      if (refused.length > 0) {
        return reply.code(400).send({
          error: refused.map((r) => r.text).join(", "),
          code: "invalid_setting",
          settings: refused.map(({ text: _, ...rest }) => rest),
        });
      }

      // Capture old values BEFORE the write for the audit meta.
      //
      // A null-prototype map, not `{}`: the keys are whatever the request body
      // carries, and assigning to `__proto__` on a plain object is swallowed by
      // the setter rather than stored. It cannot pollute here, because the
      // value is always a string or undefined and the setter ignores those, but
      // the audit entry for a setting named `__proto__` would vanish without a
      // trace, which is the one thing an audit log must not do.
      const oldValues: Record<string, string | undefined> = Object.create(null) as Record<
        string,
        string | undefined
      >;
      for (const k of Object.keys(entries)) oldValues[k] = settingsManager.get(k);

      settingsManager.setMany(entries);
      const keys = Object.keys(entries);
      logger.info({ keys }, "Settings updated");
      eventBus.emit({ type: "settings.changed", keys });

      // Audit one entry per changed key (spec 113).
      const actor = buildActor(request, userManager);
      for (const [key, newValue] of Object.entries(entries)) {
        auditLogger.log({
          ...actor,
          action: "settings.update",
          targetType: "settings",
          targetId: key,
          ip: request.ip,
          meta: AuditLogger.redactSettingMeta(key, oldValues[key], newValue),
        });
      }

      // Home location changed → timezone may need to be re-derived via restart
      if (keys.includes("home.latitude") || keys.includes("home.longitude")) {
        logger.warn("Home location changed. Restart Sowel for timezone changes to apply.");
        eventBus.emit({
          type: "system.restart_required",
          reason: "home_location_changed",
        });
      }

      return { success: true };
    },
  );
}
