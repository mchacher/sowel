import type Database from "better-sqlite3";
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import type {
  PluginManifest,
  PluginRequirement,
  PluginRequirementView,
  ServiceInstance,
  ServiceIssue,
} from "../shared/types.js";
import { ServiceError } from "./service-error.js";
import type { PluginWiring, ServiceManager } from "./service-manager.js";
import { ServiceStore, type ServiceLink } from "./service-store.js";

export interface ServiceWiringDeps {
  db: Database.Database;
  serviceManager: Pick<ServiceManager, "provided">;
  settingsManager: SettingsManager;
  integrationRegistry: Pick<IntegrationRegistry, "getById">;
  /** Manifests of the installed plugins, disabled ones included. */
  manifests: () => PluginManifest[];
  eventBus: EventBus;
  logger: Logger;
}

const splitList = (text: string): string[] =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

/** The requirements of a manifest, or none of what is malformed: it is a plugin's file. */
export function requirementsOf(manifest: PluginManifest): PluginRequirement[] {
  if (!Array.isArray(manifest.requires)) return [];
  const declared = new Set((manifest.settings ?? []).map((setting) => setting.key));
  return manifest.requires.filter(
    (need) =>
      typeof need?.capability === "string" &&
      typeof need.settings === "object" &&
      need.settings !== null &&
      Object.values(need.settings).every((key) => declared.has(key)),
  );
}

/**
 * Fills the settings of the plugins from the services they are linked to
 * (spec 238, FR7), and tells which service keeps a plugin from connecting
 * (FR20).
 *
 * A plugin sees nothing of this: it reads the same settings as when an admin
 * types them.
 */
export class ServiceWiring implements PluginWiring {
  private store: ServiceStore;
  private logger: Logger;

  constructor(private deps: ServiceWiringDeps) {
    this.store = new ServiceStore(deps.db);
    this.logger = deps.logger.child({ module: "service-wiring" });
  }

  private manifest(pluginId: string): PluginManifest {
    const manifest = this.deps.manifests().find((m) => m.id === pluginId);
    if (!manifest) throw new ServiceError(404, "unknown_plugin", "This plugin is not installed");
    return manifest;
  }

  private linksOf(pluginId: string, capability?: string): ServiceLink[] {
    return this.store
      .links()
      .filter(
        (link) =>
          link.consumerKind === "plugin" &&
          link.consumerId === pluginId &&
          (capability === undefined || link.capability === capability),
      );
  }

  requirements(pluginId: string): PluginRequirementView[] {
    const manifest = this.manifest(pluginId);
    return requirementsOf(manifest).map((need) => {
      const instances = this.linksOf(pluginId, need.capability).map((link) => link.instanceId);
      const keys = Object.values(need.settings);
      // The stored value, not the default the form proposes: a default address
      // is a guess until someone saves it.
      const filled = (manifest.settings ?? [])
        .filter((setting) => keys.includes(setting.key))
        .every((setting) => !setting.required || this.setting(pluginId, setting.key) !== "");
      const anyValue = keys.some((key) => this.setting(pluginId, key) !== "");
      return {
        capability: need.capability,
        optional: need.optional === true,
        multiple: need.combine === "comma-list",
        settings: keys,
        instances,
        met: instances.length > 0 || (filled && anyValue),
      };
    });
  }

  private setting(pluginId: string, key: string): string {
    return this.deps.settingsManager.get(`integration.${pluginId}.${key}`) ?? "";
  }

  /**
   * Link a requirement to these instances and no other. An empty list detaches:
   * the settings keep their last values, to edit by hand.
   */
  async link(pluginId: string, capability: string, instanceIds: string[]): Promise<void> {
    const need = requirementsOf(this.manifest(pluginId)).find((n) => n.capability === capability);
    if (!need) {
      throw new ServiceError(404, "unknown_requirement", `${capability}: not required`);
    }
    if (instanceIds.length > 1 && need.combine !== "comma-list") {
      throw new ServiceError(400, "single_requirement", `${capability}: takes one service`);
    }
    for (const id of instanceIds) {
      const instance = this.store.get(id);
      if (!instance?.entry.manifest.provides.some((p) => p.capability === capability)) {
        throw new ServiceError(400, "invalid_requirement", `${capability}: not provided`);
      }
    }
    const left = this.linksOf(pluginId, capability).filter(
      (link) => !instanceIds.includes(link.instanceId),
    );
    for (const link of left) this.store.removeLink(link);
    for (const instanceId of instanceIds) {
      this.store.addLink({ instanceId, consumerKind: "plugin", consumerId: pluginId, capability });
    }
    this.logger.info({ pluginId, capability, instanceIds }, "Plugin requirement linked");
    if (this.fill(pluginId, left)) await this.restart(pluginId);
  }

  /**
   * Add an instance to every requirement of a plugin it can meet. What the
   * instance itself uses comes along when the plugin has nothing for it yet: a
   * plugin given a Zigbee2MQTT needs the same broker.
   */
  async linkAll(pluginId: string, instanceId: string): Promise<void> {
    const provided = this.store.get(instanceId)?.entry.manifest.provides ?? [];
    const behind = this.store.requiresOf(instanceId);
    for (const need of this.requirements(pluginId)) {
      const provider = behind[need.capability];
      if (provider && !need.met) await this.link(pluginId, need.capability, [provider]);
    }
    for (const need of requirementsOf(this.manifest(pluginId))) {
      if (!provided.some((p) => p.capability === need.capability)) continue;
      const current = this.linksOf(pluginId, need.capability).map((link) => link.instanceId);
      const next =
        need.combine === "comma-list" ? [...new Set([...current, instanceId])] : [instanceId];
      await this.link(pluginId, need.capability, next);
    }
  }

  async push(instanceId: string): Promise<void> {
    const plugins = new Set(
      this.store
        .links()
        .filter((link) => link.instanceId === instanceId && link.consumerKind === "plugin")
        .map((link) => link.consumerId),
    );
    for (const pluginId of plugins) {
      // Uninstalled meanwhile: its links go with the next change of the plugin.
      if (!this.deps.manifests().some((m) => m.id === pluginId)) continue;
      if (this.fill(pluginId)) await this.restart(pluginId);
    }
  }

  /** Forget a plugin that was uninstalled. The services stay. */
  forgetPlugin(pluginId: string): void {
    for (const link of this.linksOf(pluginId)) this.store.removeLink(link);
  }

  /**
   * Write the settings of a plugin from its links. True when one changed.
   * `left`: links just taken away, whose values go out of the lists.
   */
  private fill(pluginId: string, left: ServiceLink[] = []): boolean {
    const { settingsManager, serviceManager, eventBus } = this.deps;
    const entries: Record<string, string> = {};
    for (const need of requirementsOf(this.manifest(pluginId))) {
      const links = this.linksOf(pluginId, need.capability);
      const given = links.map((link) => {
        const values = serviceManager.provided(link.instanceId, need.capability, "sowel");
        const written: Record<string, string> = {};
        for (const [field, key] of Object.entries(need.settings)) {
          written[key] = values[field] ?? "";
        }
        return { link, written };
      });
      if (given.length === 0) continue;
      for (const key of Object.values(need.settings)) {
        if (need.combine !== "comma-list") {
          entries[key] = given[0].written[key];
          continue;
        }
        // Only what these links wrote is theirs to change: the list may also
        // name a Zigbee2MQTT installed by hand, whose devices would go silent.
        const before = new Set(
          [...links, ...left.filter((link) => link.capability === need.capability)]
            .map((link) => link.written[key])
            .filter(Boolean),
        );
        const kept = splitList(this.setting(pluginId, key)).filter((part) => !before.has(part));
        const values = given.map((g) => g.written[key]).filter(Boolean);
        entries[key] = [...new Set([...kept, ...values])].join(", ");
      }
      for (const { link, written } of given) this.store.setWritten(link, written);
    }

    const changed = Object.entries(entries)
      .filter(([key, value]) => this.setting(pluginId, key) !== value)
      .map(([key, value]) => [`integration.${pluginId}.${key}`, value] as const);
    if (changed.length === 0) return false;
    settingsManager.setMany(Object.fromEntries(changed));
    const keys = changed.map(([key]) => key);
    this.logger.info({ pluginId, keys }, "Plugin settings filled from its services");
    eventBus.emit({ type: "settings.changed", keys });
    return true;
  }

  private async restart(pluginId: string): Promise<void> {
    const plugin = this.deps.integrationRegistry.getById(pluginId);
    if (!plugin) return; // disabled: it reads its settings when enabled
    try {
      await plugin.stop();
      if (plugin.isConfigured()) await plugin.start();
      this.logger.info({ integrationId: pluginId }, "Integration restarted with new settings");
    } catch (err) {
      this.logger.error({ err, integrationId: pluginId }, "Integration restart failed");
    }
  }

  // ── Diagnosis ─────────────────────────────────────────────

  /**
   * The managed service that keeps a plugin from connecting, or null. Goes to
   * the end of the chain first: Zigbee2MQTT stops when its broker does, and it
   * is the broker one has to start.
   */
  diagnose(pluginId: string): ServiceIssue | null {
    const seen = new Set<string>();
    const look = (instanceId: string): ServiceInstance | null => {
      if (seen.has(instanceId)) return null;
      seen.add(instanceId);
      for (const providerId of Object.values(this.store.requiresOf(instanceId))) {
        const deeper = look(providerId);
        if (deeper) return deeper;
      }
      const instance = this.store.get(instanceId);
      return instance && instance.state !== "running" ? instance : null;
    };
    for (const link of this.linksOf(pluginId)) {
      const found = look(link.instanceId);
      if (found) {
        return {
          instanceId: found.id,
          name: found.name,
          state: found.state,
          reason: found.stateReason,
          action: actionFor(found),
        };
      }
    }
    return null;
  }
}

function actionFor(instance: ServiceInstance): ServiceIssue["action"] {
  if (instance.stateReason === "device_missing") return "choose_device";
  switch (instance.state) {
    case "stopped":
      return "start";
    case "unhealthy":
      return "restart";
    case "missing":
    case "error":
      return "recreate";
    default:
      return null;
  }
}
