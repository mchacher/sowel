import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type {
  IntegrationPlugin,
  IntegrationRegistry,
} from "../integrations/integration-registry.js";
import type {
  CapabilityInfo,
  ExternalService,
  IntegrationSource,
  PluginManifest,
  PluginRequirement,
  PluginRequirementView,
  ServiceInstance,
  ServiceIssue,
  ServiceRequirementSource,
} from "../shared/types.js";
import { ServiceError } from "./service-error.js";
import type { PluginWiring, ServiceManager, ServiceSources } from "./service-manager.js";
import { ServiceStore, type ServiceLink } from "./service-store.js";

export interface ServiceWiringDeps {
  db: Database.Database;
  serviceManager: Pick<ServiceManager, "provided" | "requireStaying">;
  settingsManager: SettingsManager;
  integrationRegistry: Pick<IntegrationRegistry, "getById">;
  /** Manifests of the installed plugins, disabled ones included. */
  manifests: () => PluginManifest[];
  /** Spec 243 — says which fields of a capability are secret. */
  capabilities?: Record<string, CapabilityInfo>;
  eventBus: EventBus;
  logger: Logger;
}

/** With the values of each user, passwords included. */
type External = ExternalService & { secretValues: Map<string, Record<string, string>> };

/** An address may carry a user and a password: `mqtt://user:password@host`. */
const LOGIN = /^([a-z][\w+.-]*:\/\/)([^/]*@)/i;
const SCHEME = /^([a-z][\w+.-]*:\/\/)/i;
const withoutLogin = (value: string): string => value.replace(LOGIN, "$1");

/** A plugin that takes longer to restart goes on by itself. */
const RESTART_TIMEOUT_MS = 30_000;

/**
 * Stop an integration and start it with its new settings, unless it was paused,
 * updated or removed while it stopped: the one that was asked to go would run
 * with nothing left to stop it.
 */
export async function restartIntegration(
  registry: Pick<IntegrationRegistry, "getById">,
  plugin: IntegrationPlugin,
): Promise<void> {
  await plugin.stop();
  if (registry.getById(plugin.id) !== plugin) return;
  if (plugin.isConfigured()) await plugin.start();
}

const splitList = (text: string): string[] =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * Change in a list only what the links wrote there, in place. The order counts:
 * the Zigbee2MQTT plugin names the devices of the first topic without a prefix,
 * so a topic that moved would rename every device. An entry may also carry an
 * alias after a colon (`topic:alias`), which stays.
 *
 * `changes`: what each link wrote before (empty the first time), and what it
 * gives now (null when the link is gone).
 */
export function mergeList(
  current: string,
  changes: Array<{ before: string; now: string | null }>,
): string {
  const parts: Array<string | null> = splitList(current);
  const indexOf = (value: string): number =>
    value === "" ? -1 : parts.findIndex((p) => p === value || p?.startsWith(`${value}:`));
  // Every place is found before any is changed: two links may swap values.
  const placed = changes.map((change) => ({ ...change, at: indexOf(change.before) }));
  for (const { before, now, at } of placed) {
    if (at >= 0) parts[at] = now ? now + parts[at]!.slice(before.length) : null;
  }
  for (const { now, at } of placed) {
    if (now && at < 0 && indexOf(now) < 0) parts.push(now);
  }
  return [...new Set(parts.filter((part) => part !== null))].join(", ");
}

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
    const linked = [...new Set(this.linksOf(pluginId).map((link) => link.instanceId))];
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
        differsFrom: linked.filter((id) => {
          const source = this.sourceOf(id, need.capability);
          return source !== null && !this.uses(pluginId, need, source);
        }),
      };
    });
  }

  private setting(pluginId: string, key: string): string {
    return this.deps.settingsManager.get(`integration.${pluginId}.${key}`) ?? "";
  }

  /**
   * Link a requirement to these instances and no other. An empty list detaches:
   * the settings keep their last values, to edit by hand.
   *
   * What was typed in a list stays beside what the instances give, unless they
   * come `insteadOf` it: the network one leaves would stay the first of the list.
   */
  async link(
    pluginId: string,
    capability: string,
    instanceIds: string[],
    { insteadOf = false }: { insteadOf?: boolean } = {},
  ): Promise<void> {
    const need = requirementsOf(this.manifest(pluginId)).find((n) => n.capability === capability);
    if (!need && instanceIds.length === 0 && this.linksOf(pluginId, capability).length > 0) {
      // Left by a former version of the plugin.
      for (const link of this.linksOf(pluginId, capability)) this.store.removeLink(link);
      return;
    }
    if (!need) {
      throw new ServiceError(404, "unknown_requirement", `${capability}: not required`);
    }
    if (instanceIds.length > 1 && need.combine !== "comma-list") {
      throw new ServiceError(400, "single_requirement", `${capability}: takes one service`);
    }
    for (const id of instanceIds) {
      this.deps.serviceManager.requireStaying(id);
      const instance = this.store.get(id);
      if (!instance?.entry.manifest.provides.some((p) => p.capability === capability)) {
        throw new ServiceError(400, "invalid_requirement", `${capability}: not provided`);
      }
    }
    const keys = this.deps.db.transaction(() => {
      const left = this.linksOf(pluginId, capability).filter(
        (link) => !instanceIds.includes(link.instanceId),
      );
      for (const link of left) this.store.removeLink(link);
      for (const instanceId of instanceIds) {
        this.store.addLink({
          instanceId,
          consumerKind: "plugin",
          consumerId: pluginId,
          capability,
        });
      }
      return this.fill(pluginId, left, insteadOf ? capability : undefined);
    })();
    this.logger.info({ pluginId, capability, instanceIds }, "Plugin requirement linked");
    await this.applied(pluginId, keys);
  }

  /**
   * Add an instance to every requirement of a plugin it can meet. What the
   * instance itself uses comes along when the plugin has nothing for it yet: a
   * plugin given a Zigbee2MQTT needs the same broker. When the plugin already
   * has another one, it is left alone and the difference is told.
   */
  async linkAll(pluginId: string, instanceId: string): Promise<void> {
    const provided = this.store.get(instanceId)?.entry.manifest.provides ?? [];
    for (const need of this.requirements(pluginId)) {
      const source = this.sourceOf(instanceId, need.capability);
      if (source && !need.met) await this.adopt(pluginId, need.capability, source);
    }
    for (const need of requirementsOf(this.manifest(pluginId))) {
      if (!provided.some((p) => p.capability === need.capability)) continue;
      const current = this.linksOf(pluginId, need.capability).map((link) => link.instanceId);
      const next =
        need.combine === "comma-list" ? [...new Set([...current, instanceId])] : [instanceId];
      await this.link(pluginId, need.capability, next);
    }
    const differs = this.requirements(pluginId).find((r) => r.differsFrom.includes(instanceId));
    if (differs) {
      throw new ServiceError(
        409,
        "source_differs",
        `${pluginId} is linked, but uses another ${differs.capability}`,
      );
    }
  }

  async push(instanceId: string): Promise<void> {
    for (const pluginId of this.pluginsOf(instanceId)) {
      await this.applied(pluginId, this.deps.db.transaction(() => this.fill(pluginId))());
    }
  }

  /**
   * An instance changed where it takes a capability from: a plugin that took it
   * from the same place goes along, unless another of its services stayed there.
   */
  async follow(instanceId: string, before: ServiceSources): Promise<void> {
    for (const pluginId of this.pluginsOf(instanceId)) {
      const others = this.linksOf(pluginId)
        .map((link) => link.instanceId)
        .filter((id) => id !== instanceId);
      for (const need of requirementsOf(this.manifest(pluginId))) {
        const old = sourceIn(before, need.capability);
        const now = this.sourceOf(instanceId, need.capability);
        if (!old || !now || isDeepStrictEqual(old, now)) continue;
        const shared = others.some((id) =>
          isDeepStrictEqual(this.sourceOf(id, need.capability), old),
        );
        if (!shared && this.uses(pluginId, need, old)) {
          await this.adopt(pluginId, need.capability, now);
        }
      }
    }
  }

  /** Every source of an instance, as `reconfigure` takes them (spec 243). */
  sourcesOf(instanceId: string): Record<string, ServiceRequirementSource> {
    const needs = this.store.get(instanceId)?.entry.manifest.requires ?? [];
    return Object.fromEntries(
      needs.flatMap(({ capability }) => {
        const source = this.sourceOf(instanceId, capability);
        return source ? [[capability, source] as const] : [];
      }),
    );
  }

  /** Where an installed plugin takes each of its requirements from (spec 243). */
  sources(pluginId: string): IntegrationSource[] {
    const manifest = this.manifest(pluginId);
    return this.requirements(pluginId).map((view) => {
      const need = requirementsOf(manifest).find((n) => n.capability === view.capability)!;
      return {
        capability: view.capability,
        optional: view.optional,
        multiple: view.multiple,
        settings: view.settings,
        instances: view.instances,
        external:
          view.met && view.instances.length === 0
            ? this.externalKey(view.capability, this.typedValues(pluginId, need))
            : null,
      };
    });
  }

  /** Values typed for a service elsewhere, as they can be shown again. */
  shownValues(capability: string, values: Record<string, string>): Record<string, string> {
    return Object.fromEntries(
      Object.entries(values)
        .filter(([field]) => !this.isSecret(capability, field))
        .map(([field, value]) => [field, withoutLogin(value.trim())]),
    );
  }

  /** The values a plugin has in its own settings for a requirement. */
  private typedValues(pluginId: string, need: PluginRequirement): Record<string, string> {
    return Object.fromEntries(
      Object.entries(need.settings).map(([field, key]) => [field, this.setting(pluginId, key)]),
    );
  }

  /** A field is secret as soon as anything that knows the capability says so. */
  private isSecret(capability: string, field: string): boolean {
    if (this.deps.capabilities?.[capability]?.fields.some((f) => f.key === field && f.secret)) {
      return true;
    }
    const inServices = this.store
      .list()
      .flatMap((i) => i.entry.manifest.requires)
      .some(
        (r) => r.capability === capability && r.fields.some((f) => f.key === field && f.secret),
      );
    if (inServices) return true;
    return this.deps.manifests().some((manifest) =>
      requirementsOf(manifest).some((need) => {
        const setting = need.capability === capability ? need.settings[field] : undefined;
        return manifest.settings?.some((s) => s.key === setting && s.type === "password");
      }),
    );
  }

  /** The fields without which a service elsewhere cannot be reached. */
  requiredFields(capability: string): string[] {
    const known = this.deps.capabilities?.[capability];
    if (known) return known.fields.filter((f) => f.required).map((f) => f.key);
    return [
      ...new Set(
        this.deps.manifests().flatMap((manifest) =>
          requirementsOf(manifest)
            .filter((need) => need.capability === capability)
            .flatMap((need) =>
              Object.entries(need.settings)
                .filter(([, key]) => manifest.settings?.some((s) => s.key === key && s.required))
                .map(([field]) => field),
            ),
        ),
      ),
    ];
  }

  private publicValues(capability: string, values: Record<string, string>) {
    return Object.fromEntries(
      Object.entries(values)
        .map(([field, value]) => [field, withoutLogin(value.trim())] as const)
        .filter(([field, value]) => value !== "" && !this.isSecret(capability, field))
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  }

  private externalKey(capability: string, values: Record<string, string>): string {
    const text = JSON.stringify([capability, this.publicValues(capability, values)]);
    return createHash("sha256").update(text).digest("hex").slice(0, 16);
  }

  /**
   * The services that run elsewhere (spec 243, FR7), read from what plugins and
   * instances use: same capability and same values, secrets aside, make one.
   */
  private readExternals(): External[] {
    const found = new Map<string, External>();
    const add = (
      capability: string,
      values: Record<string, string>,
      user: { integration?: string; instance?: string },
    ) => {
      const key = this.externalKey(capability, values);
      const entry: External = found.get(key) ?? {
        key,
        capability,
        values: this.publicValues(capability, values),
        integrations: [],
        instances: [],
        secretValues: new Map(),
      };
      if (user.integration) entry.integrations.push(user.integration);
      if (user.instance) entry.instances.push(user.instance);
      entry.secretValues.set((user.integration ?? user.instance)!, values);
      found.set(key, entry);
    };
    for (const manifest of this.deps.manifests()) {
      const views = this.requirements(manifest.id);
      for (const need of requirementsOf(manifest)) {
        const view = views.find((v) => v.capability === need.capability);
        if (!view?.met || view.instances.length > 0) continue;
        add(need.capability, this.typedValues(manifest.id, need), { integration: manifest.id });
      }
    }
    for (const instance of this.store.list()) {
      for (const [capability, values] of Object.entries(instance.external)) {
        add(capability, values, { instance: instance.id });
      }
    }
    return [...found.values()];
  }

  /** Without any secret. */
  externals(): ExternalService[] {
    return this.readExternals().map(({ secretValues: _, ...entry }) => entry);
  }

  /**
   * The values in use behind a key, secrets included: for the server only. Two
   * users of one address may have their own password: `user` says whose.
   */
  externalValues(key: string, user?: string): ExternalService & { all: Record<string, string> } {
    const entry = this.readExternals().find((e) => e.key === key);
    if (!entry)
      throw new ServiceError(404, "unknown_external", "This service is not used any more");
    const { secretValues, ...rest } = entry;
    const [first] = secretValues.values();
    return { ...rest, all: (user && secretValues.get(user)) || first };
  }

  /** What was typed over what is in use: a secret left as it was shown is kept. */
  mergeExternal(key: string, typed: Record<string, string>, user?: string): Record<string, string> {
    const { capability, all } = this.externalValues(key, user);
    // A map: the names of the fields come from the request.
    const merged = new Map(Object.entries(all));
    const required = this.requiredFields(capability);
    /** Typed, and not what was there. */
    const changed = (field: string): string => {
      const value = typed[field]?.trim() ?? "";
      return value === (all[field] ?? "").trim() ? "" : value;
    };
    const secret = Object.keys(typed).find((f) => this.isSecret(capability, f) && changed(f));
    const newUser = Object.keys(typed).some(
      (f) => !required.includes(f) && !this.isSecret(capability, f) && changed(f),
    );
    /** The login an address hides wins over the fields: it has to follow them. */
    const loginAfter = (login: string | undefined): string => {
      if (!login || newUser) return "";
      const [name] = login.slice(0, -1).split(":");
      return secret ? `${name}:${encodeURIComponent(changed(secret))}@` : login;
    };
    for (const field of Object.keys({ ...all, ...typed })) {
      const before = (all[field] ?? "").trim();
      const value = (typed[field] ?? withoutLogin(before)).trim();
      if (this.isSecret(capability, field)) {
        if (typed[field]?.trim()) merged.set(field, value);
        continue;
      }
      // Shown without the login it carries, which goes along unless one is typed.
      const login = loginAfter(LOGIN.exec(before)?.[2]);
      merged.set(field, LOGIN.test(value) ? value : value.replace(SCHEME, (s) => s + login));
    }
    // A password belongs to a user: once the user is taken out, it goes too.
    const users = Object.keys(typed).filter(
      (field) => !required.includes(field) && !this.isSecret(capability, field),
    );
    if (users.length > 0 && users.every((field) => !merged.get(field))) {
      for (const field of merged.keys()) {
        if (this.isSecret(capability, field) && !typed[field]?.trim()) merged.set(field, "");
      }
    }
    return Object.fromEntries(merged);
  }

  /** The installed plugins linked to an instance. */
  pluginsOf(instanceId: string): string[] {
    const linked = this.store
      .links()
      .filter((link) => link.instanceId === instanceId && link.consumerKind === "plugin")
      .map((link) => link.consumerId);
    const installed = new Set(this.deps.manifests().map((m) => m.id));
    return [...new Set(linked)].filter((id) => installed.has(id));
  }

  /** Where an instance takes a capability from, or null when it needs none. */
  private sourceOf(instanceId: string, capability: string): ServiceRequirementSource | null {
    const external = this.store.get(instanceId)?.external ?? {};
    return sourceIn({ links: this.store.requiresOf(instanceId), external }, capability);
  }

  /** Whether a plugin takes a capability from this very source. */
  private uses(
    pluginId: string,
    need: PluginRequirement,
    source: ServiceRequirementSource,
  ): boolean {
    const links = this.linksOf(pluginId, need.capability);
    if (source.kind === "instance") return links.some((l) => l.instanceId === source.instanceId);
    return (
      links.length === 0 &&
      Object.entries(need.settings).every(
        ([field, key]) => this.setting(pluginId, key) === (source.values[field] ?? ""),
      )
    );
  }

  /** Give a plugin a source: a link, or values typed for a service elsewhere. */
  async adopt(
    pluginId: string,
    capability: string,
    source: ServiceRequirementSource,
  ): Promise<void> {
    if (source.kind === "instance") return this.link(pluginId, capability, [source.instanceId]);
    const need = requirementsOf(this.manifest(pluginId)).find((n) => n.capability === capability);
    if (!need) return;
    const keys = this.deps.db.transaction(() => {
      for (const link of this.linksOf(pluginId, capability)) this.store.removeLink(link);
      return this.write(
        pluginId,
        Object.fromEntries(
          Object.entries(need.settings).map(([field, key]) => [key, source.values[field] ?? ""]),
        ),
      );
    })();
    await this.applied(pluginId, keys);
  }

  /**
   * Forget a plugin that was uninstalled. The services stay. Its settings do
   * too, for it to come back as it was, except what its services had written:
   * without the link, the address of a service of Sowel would pass for one
   * typed by hand, on another machine.
   */
  forgetPlugin(pluginId: string): void {
    this.deps.db.transaction(() => {
      const entries: Record<string, string> = {};
      for (const link of this.linksOf(pluginId)) {
        for (const [key, written] of Object.entries(link.written)) {
          if (written === "") continue;
          const current = entries[key] ?? this.setting(pluginId, key);
          // The manifest is gone: a value found whole is the setting, or a list of one.
          if (current === written) entries[key] = "";
          else if (splitList(current).some((p) => p === written || p.startsWith(`${written}:`)))
            entries[key] = mergeList(current, [{ before: written, now: null }]);
        }
        this.store.removeLink(link);
      }
      this.write(pluginId, entries);
    })();
  }

  /**
   * Write the settings of a plugin from its links, and give the keys changed.
   * `left`: links just taken away, whose values go out of the lists. `cleared`:
   * the capability whose lists keep nothing of what was typed. Called in a
   * transaction: what a link wrote and the setting it wrote go together.
   */
  private fill(pluginId: string, left: ServiceLink[] = [], cleared?: string): string[] {
    const entries: Record<string, string> = {};
    for (const need of requirementsOf(this.manifest(pluginId))) {
      const given = this.linksOf(pluginId, need.capability).map((link) => {
        const values = this.deps.serviceManager.provided(link.instanceId, need.capability, "sowel");
        const written: Record<string, string> = {};
        for (const [field, key] of Object.entries(need.settings)) {
          written[key] = values[field] ?? "";
        }
        return { link, written };
      });
      if (given.length === 0) continue;
      const gone = left.filter((link) => link.capability === need.capability);
      /** Of a list, what the services give already: it may carry an alias. */
      const onlyOf = (key: string) =>
        splitList(this.setting(pluginId, key))
          .filter((p) => given.some(({ written: w }) => p === w[key] || p.startsWith(`${w[key]}:`)))
          .join(", ");
      for (const key of Object.values(need.settings)) {
        entries[key] =
          need.combine === "comma-list"
            ? mergeList(need.capability === cleared ? onlyOf(key) : this.setting(pluginId, key), [
                ...given.map((g) => ({ before: g.link.written[key] ?? "", now: g.written[key] })),
                ...gone.map((link) => ({ before: link.written[key] ?? "", now: null })),
              ])
            : given[0].written[key];
      }
      for (const { link, written } of given) this.store.setWritten(link, written);
    }
    return this.write(pluginId, entries);
  }

  private write(pluginId: string, entries: Record<string, string>): string[] {
    const changed = Object.entries(entries)
      .filter(([key, value]) => this.setting(pluginId, key) !== value)
      .map(([key, value]) => [`integration.${pluginId}.${key}`, value] as const);
    if (changed.length > 0) this.deps.settingsManager.setMany(Object.fromEntries(changed));
    return changed.map(([key]) => key);
  }

  /** Tell the settings changed, and restart the integration that reads them. */
  private async applied(pluginId: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    this.logger.info({ pluginId, keys }, "Plugin settings filled from its services");
    this.deps.eventBus.emit({ type: "settings.changed", keys });
    const plugin = this.deps.integrationRegistry.getById(pluginId);
    if (!plugin) return; // disabled: it reads its settings when enabled
    const restart = (async () => {
      try {
        await restartIntegration(this.deps.integrationRegistry, plugin);
        this.logger.info({ integrationId: pluginId }, "Integration restarted with new settings");
      } catch (err) {
        this.logger.error({ err, integrationId: pluginId }, "Integration restart failed");
      }
    })();
    // The caller holds the Docker lock: a plugin that never answers must not
    // keep every service waiting.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), RESTART_TIMEOUT_MS);
    });
    if ((await Promise.race([restart, late])) === "late") {
      this.logger.warn({ integrationId: pluginId }, "Integration still restarting, not waited for");
    }
    clearTimeout(timer);
  }

  // ── Diagnosis ─────────────────────────────────────────────

  /** The first of `diagnoseAll`: what one has to fix before anything else. */
  diagnose(pluginId: string): ServiceIssue | null {
    return this.diagnoseAll(pluginId)[0] ?? null;
  }

  /**
   * Every managed service that keeps a plugin from connecting. The end of the
   * chain comes first: Zigbee2MQTT stops when its broker does, and it is the
   * broker one has to start. A dongle unplugged meanwhile is still told.
   */
  diagnoseAll(pluginId: string): ServiceIssue[] {
    const seen = new Set<string>();
    const found: ServiceInstance[] = [];
    const look = (instanceId: string): void => {
      if (seen.has(instanceId)) return;
      seen.add(instanceId);
      for (const providerId of Object.values(this.store.requiresOf(instanceId))) look(providerId);
      const instance = this.store.get(instanceId);
      if (instance && instance.state !== "running") found.push(instance);
    };
    const manifest = this.deps.manifests().find((m) => m.id === pluginId);
    if (!manifest) return [];
    // A link may outlive the requirement, when an update of the plugin drops it.
    const needs = new Set(requirementsOf(manifest).map((need) => need.capability));
    for (const link of this.linksOf(pluginId))
      if (needs.has(link.capability)) look(link.instanceId);
    return found.map((instance) => ({
      instanceId: instance.id,
      name: instance.name,
      state: instance.state,
      reason: instance.stateReason,
      action: actionFor(instance),
    }));
  }
}

function sourceIn(
  { links, external }: ServiceSources,
  capability: string,
): ServiceRequirementSource | null {
  if (links[capability]) return { kind: "instance", instanceId: links[capability] };
  if (external[capability]) return { kind: "external", values: external[capability] };
  return null;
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
