import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { DeviceManager } from "../devices/device-manager.js";
import type { IntegrationPlugin, PairingControl } from "../integrations/integration-registry.js";
import { SOLITE_INTEGRATION_ID } from "../shared/annex-ownership.js";
import type { EngineEvent } from "../shared/types.js";

// Spec 111 — Plugin soft isolation via scoped Proxy.
//
// Wraps the three mutable PluginDeps (settings, event bus, device manager)
// so a plugin can only read/write its own scope, and confines errors so
// a misbehaving plugin cannot tear down the core.

/**
 * Settings keys readable by every plugin regardless of ownership.
 * Used for cross-cutting concerns (home location, timezone) that are
 * not secrets and have no per-integration owner.
 */
export const GLOBAL_READABLE_KEYS: ReadonlySet<string> = new Set([
  "home.latitude",
  "home.longitude",
  "home.timezone",
]);

/**
 * Event types a plugin is allowed to emit. Derived from a code audit
 * of all 13 official plugins; the four below cover every observed
 * legitimate use case. Extending this set is a code change reviewed
 * at PR time.
 */
export const ALLOWED_EMIT_TYPES: ReadonlySet<EngineEvent["type"]> = new Set<EngineEvent["type"]>([
  "system.integration.connected",
  "system.integration.disconnected",
  "system.alarm.raised",
  "system.alarm.resolved",
]);

/**
 * Methods on IntegrationPlugin whose errors must propagate back to the
 * caller: each is asked for by someone who has to be told (spec 243 for
 * `refresh` and the pairing). The others are swallowed to avoid a buggy plugin
 * tearing down the core.
 */
const RETHROW_METHODS = new Set([
  "start",
  "stop",
  "executeOrder",
  "handleOAuthCallback",
  "refresh",
  "pairing.open",
  "pairing.close",
]);

/** Default slow-call threshold for the wrapper warning. */
const SLOW_CALL_MS = 1000;

export function makeSettingsManagerProxy(
  pluginId: string,
  inner: SettingsManager,
  logger: Logger,
): SettingsManager {
  const ownPrefix = `integration.${pluginId}.`;
  const isOwn = (k: string): boolean => k.startsWith(ownPrefix);
  const isGlobalReadable = (k: string): boolean => GLOBAL_READABLE_KEYS.has(k);

  return new Proxy(inner, {
    get(target, prop, receiver) {
      switch (prop) {
        case "get":
          return (key: string): string | undefined => {
            if (isOwn(key) || isGlobalReadable(key)) return target.get(key);
            logger.warn({ pluginId, key }, "Plugin denied read on foreign setting");
            return undefined;
          };
        case "set":
          return (key: string, value: string): void => {
            if (isOwn(key)) {
              target.set(key, value);
              return;
            }
            logger.warn({ pluginId, key }, "Plugin denied write on foreign setting");
            throw new Error(`Plugin "${pluginId}" cannot write key "${key}"`);
          };
        case "setMany":
          return (entries: Record<string, string>): void => {
            const violations = Object.keys(entries).filter((k) => !isOwn(k));
            if (violations.length > 0) {
              logger.warn(
                { pluginId, keys: violations },
                "Plugin denied bulk write on foreign keys",
              );
              throw new Error(`Plugin "${pluginId}" attempted foreign setMany`);
            }
            target.setMany(entries);
          };
        case "getAll":
          return (): Record<string, string> => {
            logger.warn({ pluginId }, "Plugin denied getAll");
            return {};
          };
        case "getByPrefix":
          return (prefix: string): Record<string, string> => {
            if (prefix.startsWith(ownPrefix)) return target.getByPrefix(prefix);
            logger.warn({ pluginId, prefix }, "Plugin denied getByPrefix on foreign prefix");
            return {};
          };
        case "getMqttConfig":
          return () => {
            if (pluginId !== "zigbee2mqtt") {
              logger.warn({ pluginId }, "Plugin denied getMqttConfig (restricted to zigbee2mqtt)");
              throw new Error("getMqttConfig is restricted to zigbee2mqtt");
            }
            return target.getMqttConfig();
          };
        case "getZ2mConfig":
          return () => {
            if (pluginId !== "zigbee2mqtt") {
              throw new Error("getZ2mConfig is restricted to zigbee2mqtt");
            }
            return target.getZ2mConfig();
          };
        default: {
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
      }
    },
  });
}

export type RaisedAlarm = Extract<EngineEvent, { type: "system.alarm.raised" }>;

/**
 * `openAlarms`, when given, remembers the alarms this plugin raised and has not
 * resolved: the loader resolves them when the plugin object goes away, since a
 * new object never knows the old one's alarm ids.
 */
export function makeEventBusProxy(
  pluginId: string,
  inner: EventBus,
  logger: Logger,
  openAlarms?: Map<string, RaisedAlarm>,
): EventBus {
  const track = (event: EngineEvent): void => {
    if (!openAlarms) return;
    if (event.type === "system.alarm.raised") openAlarms.set(event.alarmId, event);
    else if (event.type === "system.alarm.resolved") openAlarms.delete(event.alarmId);
  };
  return new Proxy(inner, {
    get(target, prop, receiver) {
      switch (prop) {
        case "emit":
          return (event: EngineEvent): void => {
            if (!ALLOWED_EMIT_TYPES.has(event.type)) {
              logger.warn(
                { pluginId, eventType: event.type },
                "Plugin denied emit (type not in allowlist)",
              );
              return;
            }
            if (
              "integrationId" in event &&
              (event as { integrationId: string }).integrationId !== pluginId
            ) {
              logger.warn(
                {
                  pluginId,
                  claimed: (event as { integrationId: string }).integrationId,
                  eventType: event.type,
                },
                "Plugin denied emit (integrationId impersonation)",
              );
              return;
            }
            // Spec 188 — an alarm's i18n key is the core's: a plugin's alarm
            // is worded by its own `message`, never by a key it could borrow.
            if (
              (event.type === "system.alarm.raised" || event.type === "system.alarm.resolved") &&
              ("messageKey" in event || "messageParams" in event)
            ) {
              const plain: Record<string, unknown> = { ...event };
              delete plain.messageKey;
              delete plain.messageParams;
              target.emit(plain as EngineEvent);
              track(event);
              return;
            }
            target.emit(event);
            track(event);
          };
        default: {
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
      }
    },
  });
}

export function makeDeviceManagerProxy(
  pluginId: string,
  inner: DeviceManager,
  logger: Logger,
): DeviceManager {
  const denyForeign = (integrationId: string, op: string): void => {
    // Spec 230 — `solite` holds the annexes' devices; it is the core's, never a plugin's.
    if (integrationId !== pluginId || integrationId === SOLITE_INTEGRATION_ID) {
      logger.warn(
        { pluginId, integrationId, op },
        "Plugin denied DeviceManager call on foreign integration",
      );
      throw new Error(
        `Plugin "${pluginId}" cannot call DeviceManager.${op} on integration "${integrationId}"`,
      );
    }
  };

  return new Proxy(inner, {
    get(target, prop, receiver) {
      switch (prop) {
        case "upsertFromDiscovery":
          return (
            integrationId: Parameters<DeviceManager["upsertFromDiscovery"]>[0],
            source: Parameters<DeviceManager["upsertFromDiscovery"]>[1],
            discovered: Parameters<DeviceManager["upsertFromDiscovery"]>[2],
          ): void => {
            denyForeign(integrationId, "upsertFromDiscovery");
            target.upsertFromDiscovery(integrationId, source, discovered);
          };
        case "updateDeviceData":
          return (
            integrationId: string,
            sourceDeviceId: string,
            payload: Record<string, unknown>,
            sourceTimestamp?: number,
          ): void => {
            denyForeign(integrationId, "updateDeviceData");
            target.updateDeviceData(integrationId, sourceDeviceId, payload, sourceTimestamp);
          };
        case "updateDeviceStatus":
          return (
            integrationId: string,
            sourceDeviceId: string,
            status: "online" | "offline",
          ): void => {
            denyForeign(integrationId, "updateDeviceStatus");
            target.updateDeviceStatus(integrationId, sourceDeviceId, status);
          };
        case "markRemoved":
          return (integrationId: string, sourceDeviceId: string): void => {
            denyForeign(integrationId, "markRemoved");
            target.markRemoved(integrationId, sourceDeviceId);
          };
        case "removeStaleDevices":
          return (integrationId: string, activeDeviceIds: Set<string>): void => {
            denyForeign(integrationId, "removeStaleDevices");
            target.removeStaleDevices(integrationId, activeDeviceIds);
          };
        case "migrateIntegrationId":
          return (
            oldIntegrationId: string,
            newIntegrationId: string,
            models?: string[],
          ): number => {
            if (newIntegrationId !== pluginId) {
              logger.warn(
                { pluginId, newIntegrationId },
                "Plugin denied migrateIntegrationId on foreign target",
              );
              throw new Error(
                `Plugin "${pluginId}" can only migrate to own id (got "${newIntegrationId}")`,
              );
            }
            return target.migrateIntegrationId(oldIntegrationId, newIntegrationId, models);
          };
        case "update":
          return () => {
            logger.warn({ pluginId }, "Plugin denied DeviceManager.update (admin-only)");
            throw new Error(`Plugin "${pluginId}" cannot call DeviceManager.update`);
          };
        case "delete":
          return () => {
            logger.warn({ pluginId }, "Plugin denied DeviceManager.delete (admin-only)");
            throw new Error(`Plugin "${pluginId}" cannot call DeviceManager.delete`);
          };
        // Spec 230 — the annex mirror's writer writes an annex's devices past
        // the owners' guard: the core's own, never a plugin's.
        case "takeMirrorWriter":
          return () => {
            logger.warn({ pluginId, op: String(prop) }, "Plugin denied DeviceManager mirror call");
            throw new Error(`Plugin "${pluginId}" cannot call DeviceManager.${String(prop)}`);
          };
        default: {
          // Read methods (getAll, getById, getDeviceData, getDeviceDataValue,
          // logSummary, getRawExpose, etc.) pass through to the real
          // DeviceManager. They are read-only and a plugin reading data
          // from another integration is rare but legitimate (e.g. a pool
          // recipe reading a weather equipment).
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
      }
    },
  });
}

/**
 * Wrap the plugin's lifecycle methods so a throw is logged with
 * pluginId context and either rethrown (`RETHROW_METHODS`: callers need the
 * error) or swallowed (getStatus, etc. — degraded view, no crash).
 *
 * Also records per-call duration and emits a `warn` line above the
 * slow-call threshold so a runaway plugin is visible in logs.
 */
export function wrapPluginMethods(
  plugin: IntegrationPlugin,
  pluginId: string,
  logger: Logger,
): IntegrationPlugin {
  function wrapAsync<Args extends unknown[], R>(
    name: string,
    fn: (...args: Args) => Promise<R>,
  ): (...args: Args) => Promise<R | undefined> {
    return async (...args: Args): Promise<R | undefined> => {
      const start = performance.now();
      try {
        return await fn(...args);
      } catch (err) {
        logger.error({ err, pluginId, method: name }, "Plugin async method threw");
        if (RETHROW_METHODS.has(name)) throw err;
        return undefined;
      } finally {
        const ms = performance.now() - start;
        if (ms > SLOW_CALL_MS) {
          logger.warn({ pluginId, method: name, ms }, "Slow plugin call");
        }
      }
    };
  }

  function wrapSync<R>(name: string, fn: () => R, fallback: R): () => R {
    return (): R => {
      try {
        return fn();
      } catch (err) {
        logger.error({ err, pluginId, method: name }, "Plugin sync method threw");
        return fallback;
      }
    };
  }

  // A plugin written before this contract may have a member of the same name.
  const given = plugin.pairing as Partial<PairingControl> | undefined;
  const whole = [given?.open, given?.close, given?.state].every((f) => typeof f === "function");
  const pairing = whole ? plugin.pairing : undefined;
  return {
    id: plugin.id,
    name: plugin.name,
    description: plugin.description,
    icon: plugin.icon,
    getStatus: wrapSync("getStatus", plugin.getStatus.bind(plugin), "error"),
    isConfigured: wrapSync("isConfigured", plugin.isConfigured.bind(plugin), false),
    getSettingsSchema: wrapSync("getSettingsSchema", plugin.getSettingsSchema.bind(plugin), []),
    start: wrapAsync("start", plugin.start.bind(plugin)) as IntegrationPlugin["start"],
    stop: wrapAsync("stop", plugin.stop.bind(plugin)) as IntegrationPlugin["stop"],
    executeOrder: wrapAsync(
      "executeOrder",
      plugin.executeOrder.bind(plugin),
    ) as IntegrationPlugin["executeOrder"],
    refresh: plugin.refresh
      ? (wrapAsync("refresh", plugin.refresh.bind(plugin)) as IntegrationPlugin["refresh"])
      : undefined,
    getPollingInfo: plugin.getPollingInfo
      ? wrapSync("getPollingInfo", plugin.getPollingInfo.bind(plugin), null)
      : undefined,
    getStatusDetail: plugin.getStatusDetail
      ? wrapSync("getStatusDetail", plugin.getStatusDetail.bind(plugin), null)
      : undefined,
    getOAuthUrl: plugin.getOAuthUrl
      ? wrapSync("getOAuthUrl", plugin.getOAuthUrl.bind(plugin), null)
      : undefined,
    handleOAuthCallback: plugin.handleOAuthCallback
      ? (wrapAsync(
          "handleOAuthCallback",
          plugin.handleOAuthCallback.bind(plugin),
        ) as IntegrationPlugin["handleOAuthCallback"])
      : undefined,
    pairing: pairing && {
      open: wrapAsync("pairing.open", pairing.open.bind(pairing)) as PairingControl["open"],
      close: wrapAsync("pairing.close", pairing.close.bind(pairing)) as PairingControl["close"],
      state: wrapSync("pairing.state", pairing.state.bind(pairing), {
        open: false,
        secondsLeft: 0,
        joining: 0,
      }),
    },
  };
}
