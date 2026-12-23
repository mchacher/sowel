import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import { settingProblem } from "../packages/connection-info.js";
import type {
  PluginManifest,
  ServiceCatalogEntry,
  ServiceInstanceView,
  ServiceRequirementSource,
  SettingInfo,
  SetupJob,
  SetupRequest,
  SetupStep,
  SourceChoice,
} from "../shared/types.js";
import { OperationInProgressError } from "./operation-lock.js";
import { ServiceError } from "./service-error.js";
import type { KeptData, ServiceManager, StartedOperation } from "./service-manager.js";
import { requirementsOf, type ServiceWiring } from "./service-wiring.js";

export interface SetupRunnerDeps {
  serviceManager: Pick<
    ServiceManager,
    "preflight" | "install" | "reconfigure" | "list" | "availability"
  >;
  wiring: Pick<
    ServiceWiring,
    "link" | "adopt" | "sources" | "sourcesOf" | "externalValues" | "mergeExternal"
  >;
  settingsManager: SettingsManager;
  integrationRegistry: Pick<IntegrationRegistry, "getById">;
  manifests: () => PluginManifest[];
  settingInfo?: (integrationId: string, key: string) => SettingInfo | undefined;
  eventBus: EventBus;
  logger: Logger;
}

type NewChoice = Extract<SourceChoice, { kind: "new" }>;
interface NewService {
  choice: NewChoice;
  entry: ServiceCatalogEntry;
}
/** A step, what it does, and what it needs to tell of itself on the way. */
interface Task {
  step: SetupStep;
  run: (step: SetupStep) => Promise<void>;
}

const START_TIMEOUT_MS = 30_000;
const bad = (code: string, message: string) => new ServiceError(400, code, message);

/**
 * Carries out what an admin asked in one form (spec 243, FR10): install the
 * services, in order, give them to the integration, save its settings, start it.
 *
 * On the server, so that closing the page changes nothing, and one at a time.
 * Everything is checked before anything starts. A failure keeps what is done:
 * the same request again goes on from there. It has no Docker code of its own.
 */
export class SetupRunner {
  private logger: Logger;
  private job: SetupJob | null = null;
  /** Between the request and the first step: checking asks Docker. */
  private checking = false;
  /** What the last job installed, to be taken as it is by the next one. */
  private made: { integrationId: string; instances: Map<string, string> } | null = null;

  constructor(private deps: SetupRunnerDeps) {
    this.logger = deps.logger.child({ module: "setup-runner" });
  }

  /** The job in progress, or the last one that failed. */
  current(): SetupJob | null {
    return this.job ? structuredClone(this.job) : null;
  }

  /** Forget a failed job. One in progress goes on. */
  dismiss(): void {
    if (this.job?.status === "running") {
      throw new ServiceError(409, "setup_running", "A setup is in progress");
    }
    this.job = null;
    this.deps.eventBus.emit({ type: "service.setup.changed", job: null });
  }

  // ── Starting ──────────────────────────────────────────────

  start(integrationId: string, request: SetupRequest): Promise<SetupJob> {
    return this.exclusive(integrationId, () => this.planSetup(integrationId, request));
  }

  /** New values for a service elsewhere, given to all who use it. */
  changeExternal(key: string, typed: Record<string, string>): Promise<SetupJob> {
    return this.exclusive(null, async () => {
      const { capability, integrations, instances } = this.deps.wiring.externalValues(key);
      const source = {
        kind: "external" as const,
        values: this.deps.wiring.mergeExternal(key, typed),
      };
      return [
        ...instances.map((instanceId) => this.moveTask(instanceId, capability, () => source)),
        ...integrations.map((id): Task => ({
          step: { kind: "link", integrationId: id, capability, status: "pending" },
          run: () => this.deps.wiring.adopt(id, capability, source),
        })),
      ];
    });
  }

  private async exclusive(
    integrationId: string | null,
    plan: () => Promise<Task[]>,
  ): Promise<SetupJob> {
    if (this.checking || this.job?.status === "running") {
      throw new ServiceError(409, "setup_running", "Another setup is in progress", undefined, {
        integrationId: this.job?.integrationId ?? null,
      });
    }
    this.checking = true;
    try {
      const tasks = await plan();
      this.job = {
        integrationId,
        status: "running",
        steps: tasks.map((t) => t.step),
        error: null,
        startedAt: new Date().toISOString(),
      };
      void this.run(this.job, tasks);
      return structuredClone(this.job);
    } finally {
      this.checking = false;
    }
  }

  private async run(job: SetupJob, tasks: Task[]): Promise<void> {
    const tell = () =>
      this.deps.eventBus.emit({ type: "service.setup.changed", job: structuredClone(job) });
    this.logger.info(
      { integrationId: job.integrationId, steps: job.steps.map((s) => s.kind) },
      "Setup started",
    );
    for (const { step, run } of tasks) {
      step.status = "running";
      tell();
      try {
        if (job.integrationId && !this.manifestOf(job.integrationId)) {
          throw new ServiceError(409, "integration_removed", "The integration was removed");
        }
        await run(step);
        step.status = "done";
      } catch (err) {
        this.logger.error(
          { err, integrationId: job.integrationId, step: step.kind },
          "Setup failed",
        );
        step.status = "failed";
        job.status = "failed";
        job.error = {
          code:
            err instanceof ServiceError
              ? err.code
              : err instanceof OperationInProgressError
                ? "busy"
                : "failed",
          message: err instanceof Error ? err.message : String(err),
        };
        tell();
        return;
      }
    }
    job.status = "done";
    this.made = null;
    // Nothing left to show once it is done: the integration speaks for itself.
    if (this.job === job) this.job = null;
    this.logger.info({ integrationId: job.integrationId }, "Setup done");
    tell();
  }

  private manifestOf(integrationId: string): PluginManifest | undefined {
    return this.deps.manifests().find((m) => m.id === integrationId);
  }

  // ── Planning: everything is refused here, or not at all ───

  private async planSetup(integrationId: string, request: SetupRequest): Promise<Task[]> {
    const manifest = this.manifestOf(integrationId);
    if (!manifest) {
      throw new ServiceError(404, "unknown_plugin", "This integration is not installed");
    }
    const settings = this.checkSettings(manifest, request.settings ?? {});
    const sources = { ...request.sources };
    const needs = requirementsOf(manifest);
    if (this.made?.integrationId !== integrationId) {
      this.made = { integrationId, instances: new Map() };
    }
    const { instances } = this.made;

    // What a former attempt installed is there: it is taken, not made twice.
    for (const [capability, choice] of Object.entries(sources)) {
      if (choice.kind !== "new") continue;
      const id = instances.get(choice.serviceId);
      if (id && this.deps.serviceManager.list().some((i) => i.id === id)) {
        sources[capability] = { kind: "instance", instanceIds: [id], inputs: choice.inputs };
      } else {
        instances.delete(choice.serviceId);
      }
    }
    const services = await this.checkServices(sources);
    this.checkChoices(sources, needs, services);
    const alsoFor = this.checkOthers(integrationId, request.alsoFor ?? {}, sources);

    /** Where a capability comes from, once what had to be installed is. */
    const sourceOf = (capability: string): ServiceRequirementSource => {
      const choice = sources[capability];
      switch (choice?.kind) {
        case "new":
          return { kind: "instance", instanceId: instances.get(choice.serviceId)! };
        case "instance":
          return { kind: "instance", instanceId: choice.instanceIds[0] };
        case "external":
          return { kind: "external", values: this.externalValues(choice) };
        default:
          throw bad("requirement_unmet", `${capability}: is required`);
      }
    };

    const tasks: Task[] = [];
    for (const { choice, entry } of services) {
      tasks.push({
        step: { kind: "service", serviceId: entry.id, status: "pending" },
        run: async (step) => {
          const operation = await this.deps.serviceManager.install({
            serviceId: entry.id,
            name: this.freeName(choice.name ?? entry.name),
            inputs: choice.inputs ?? {},
            requires: Object.fromEntries(
              entry.manifest.requires.map((r) => [r.capability, sourceOf(r.capability)]),
            ),
            ...(choice.keptData ? { keptData: choice.keptData } : {}),
          });
          step.instanceId = operation.instance.id;
          this.emit();
          await this.finish(operation);
          instances.set(entry.id, operation.instance.id);
        },
      });
    }
    for (const choice of Object.values(sources)) {
      if (choice.kind !== "instance" || !this.changesInputs(choice)) continue;
      const [instanceId] = choice.instanceIds;
      tasks.push({
        step: { kind: "open", instanceId, status: "pending" },
        run: async () =>
          this.finish(
            await this.deps.serviceManager.reconfigure(instanceId, { inputs: choice.inputs }),
          ),
      });
    }
    // Before the links: linking restarts the integration, which then reads both.
    if (Object.keys(settings).length > 0) {
      tasks.push({
        step: { kind: "settings", integrationId, status: "pending" },
        run: async () => {
          this.deps.settingsManager.setMany(settings);
          this.deps.eventBus.emit({ type: "settings.changed", keys: Object.keys(settings) });
        },
      });
    }
    const moved = new Set<string>();
    for (const need of needs) {
      const choice = sources[need.capability];
      if (!choice) continue;
      const users = [integrationId, ...(alsoFor[need.capability] ?? [])];
      if (choice.kind !== "none") {
        for (const user of users) {
          for (const instanceId of this.ownServices(user, user === integrationId ? sources : {})) {
            const key = `${instanceId} ${need.capability}`;
            if (moved.has(key) || !this.takesAnother(instanceId, need.capability, choice)) continue;
            moved.add(key);
            tasks.push(this.moveTask(instanceId, need.capability, () => sourceOf(need.capability)));
          }
        }
      }
      for (const user of users) {
        tasks.push({
          step: {
            kind: "link",
            integrationId: user,
            capability: need.capability,
            status: "pending",
          },
          run: () => this.give(user, need.capability, choice, sourceOf),
        });
      }
    }
    tasks.push({
      step: { kind: "start", integrationId, status: "pending" },
      run: () => this.restart(integrationId),
    });
    return tasks;
  }

  private checkSettings(
    manifest: PluginManifest,
    given: Record<string, string>,
  ): Record<string, string> {
    const declared = new Set((manifest.settings ?? []).map((s) => s.key));
    const refused = Object.entries(given).flatMap(([key, value]) => {
      if (!declared.has(key)) throw bad("unknown_setting", `${key}: unknown setting`);
      const full = `integration.${manifest.id}.${key}`;
      if (this.deps.settingsManager.get(full) === value) return [];
      const problem = settingProblem(this.deps.settingInfo?.(manifest.id, key), value);
      return problem ? [{ key: full, ...problem }] : [];
    });
    if (refused.length > 0) {
      throw new ServiceError(400, "invalid_setting", "Some values are not valid", undefined, {
        settings: refused,
      });
    }
    return Object.fromEntries(
      Object.entries(given).map(([key, value]) => [`integration.${manifest.id}.${key}`, value]),
    );
  }

  /** The services to install, each once, a service after those it relies on. */
  private async checkServices(sources: Record<string, SourceChoice>): Promise<NewService[]> {
    const found = new Map<string, NewService & { state: "open" | "placed" }>();
    const kept: Record<string, KeptData[]> = {};
    const placed: NewService[] = [];
    const visit = async (choice: NewChoice): Promise<void> => {
      const known = found.get(choice.serviceId);
      if (known?.state === "placed") return;
      if (known) throw bad("service_cycle", `${choice.serviceId}: relies on itself`);
      const checked = await this.deps.serviceManager.preflight({
        serviceId: choice.serviceId,
        inputs: choice.inputs,
      });
      if (checked.kept.length > 0 && !choice.keptData) kept[choice.serviceId] = checked.kept;
      if (
        choice.keptData &&
        choice.keptData !== "new" &&
        !checked.kept.some((k) => k.containerName === choice.keptData)
      ) {
        throw bad("unknown_kept_data", "This data is not there any more");
      }
      const service = { choice, entry: checked.entry, state: "open" as "open" | "placed" };
      found.set(choice.serviceId, service);
      for (const { capability } of checked.entry.manifest.requires) {
        const source = sources[capability];
        if (!source || source.kind === "none") {
          throw bad("requirement_unmet", `${capability}: is required by ${checked.entry.name}`);
        }
        if (source.kind === "new") await visit(source);
      }
      service.state = "placed";
      placed.push(service);
    };
    for (const choice of Object.values(sources)) if (choice.kind === "new") await visit(choice);
    // All the questions at once, and before anything starts.
    if (Object.keys(kept).length > 0) {
      throw new ServiceError(409, "kept_data", "Data of uninstalled services was kept", undefined, {
        kept,
      });
    }
    return placed;
  }

  private checkChoices(
    sources: Record<string, SourceChoice>,
    needs: ReturnType<typeof requirementsOf>,
    services: NewService[],
  ): void {
    const present = new Map(this.deps.serviceManager.list().map((i) => [i.id, i]));
    for (const [capability, choice] of Object.entries(sources)) {
      const need = needs.find((n) => n.capability === capability);
      const asked = services.some((s) =>
        s.entry.manifest.requires.some((r) => r.capability === capability),
      );
      if (!need && !asked) throw bad("invalid_requirement", `${capability}: not required`);
      switch (choice.kind) {
        case "none":
          if (!need?.optional || asked) {
            throw bad("requirement_unmet", `${capability}: is required`);
          }
          break;
        case "instance":
          if (choice.instanceIds.length === 0) {
            throw bad("requirement_unmet", `${capability}: is required`);
          }
          if (choice.instanceIds.length > 1 && need?.combine !== "comma-list") {
            throw bad("single_requirement", `${capability}: takes one service`);
          }
          for (const id of choice.instanceIds) {
            if (!present.get(id)?.provides.includes(capability)) {
              throw bad("invalid_requirement", `${capability}: not provided`);
            }
          }
          break;
        case "new": {
          const service = services.find((s) => s.entry.id === choice.serviceId);
          if (!service?.entry.manifest.provides.some((p) => p.capability === capability)) {
            throw bad("invalid_requirement", `${capability}: not provided`);
          }
          break;
        }
        case "external":
          // Refused here when the key is not known any more, or nothing was typed.
          if (Object.values(this.externalValues(choice)).every((v) => v.trim() === "")) {
            throw bad("requirement_unmet", `${capability}: is required`);
          }
      }
    }
  }

  private checkOthers(
    integrationId: string,
    alsoFor: Record<string, string[]>,
    sources: Record<string, SourceChoice>,
  ): Record<string, string[]> {
    for (const [capability, others] of Object.entries(alsoFor)) {
      const choice = sources[capability];
      if (!choice || choice.kind === "none") {
        throw bad("invalid_requirement", `${capability}: no source to give to the others`);
      }
      for (const id of others) {
        const manifest = this.manifestOf(id);
        const known = manifest && requirementsOf(manifest).some((n) => n.capability === capability);
        if (!known || id === integrationId) {
          throw bad("invalid_requirement", `${id}: does not use ${capability}`);
        }
      }
    }
    return alsoFor;
  }

  // ── Doing ─────────────────────────────────────────────────

  private emit(): void {
    this.deps.eventBus.emit({ type: "service.setup.changed", job: this.current() });
  }

  private async finish(operation: StartedOperation): Promise<void> {
    const failure = await operation.failure;
    if (failure) throw new ServiceError(409, failure.code, failure.message);
  }

  private externalValues(choice: Extract<SourceChoice, { kind: "external" }>) {
    return "key" in choice ? this.deps.wiring.externalValues(choice.key).all : choice.values;
  }

  private freeName(wanted: string): string {
    const taken = new Set(this.deps.serviceManager.list().map((i) => i.name.toLowerCase()));
    let name = wanted;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
    return name;
  }

  private changesInputs(choice: Extract<SourceChoice, { kind: "instance" }>): boolean {
    const now = this.instance(choice.instanceIds[0])?.inputs ?? {};
    return Object.entries(choice.inputs ?? {}).some(([key, value]) => now[key] !== value);
  }

  private instance(id: string): ServiceInstanceView | undefined {
    return this.deps.serviceManager.list().find((i) => i.id === id);
  }

  /** The managed services that run for an integration, those it is being given included. */
  private ownServices(integrationId: string, sources: Record<string, SourceChoice>): string[] {
    const given = Object.values(sources).flatMap((c) =>
      c.kind === "instance" ? c.instanceIds : [],
    );
    const linked = this.deps.wiring.sources(integrationId).flatMap((s) => s.instances);
    return [...new Set([...linked, ...given])];
  }

  /** Whether an instance takes this capability, and not from the source chosen. */
  private takesAnother(instanceId: string, capability: string, choice: SourceChoice): boolean {
    const now = this.deps.wiring.sourcesOf(instanceId)[capability];
    if (!now) return false;
    if (choice.kind === "instance") {
      return now.kind !== "instance" || now.instanceId !== choice.instanceIds[0];
    }
    if (choice.kind !== "external" || now.kind !== "external") return true;
    const wanted = this.externalValues(choice);
    return Object.entries(now.values).some(([field, value]) => (wanted[field] ?? "") !== value);
  }

  private moveTask(
    instanceId: string,
    capability: string,
    source: () => ServiceRequirementSource,
  ): Task {
    return {
      step: { kind: "move", instanceId, capability, status: "pending" },
      run: async () => {
        const requires = { ...this.deps.wiring.sourcesOf(instanceId), [capability]: source() };
        await this.finish(await this.deps.serviceManager.reconfigure(instanceId, { requires }));
      },
    };
  }

  private async give(
    integrationId: string,
    capability: string,
    choice: SourceChoice,
    sourceOf: (capability: string) => ServiceRequirementSource,
  ): Promise<void> {
    const { wiring } = this.deps;
    if (choice.kind === "none") return wiring.link(integrationId, capability, []);
    if (choice.kind === "instance") {
      return wiring.link(integrationId, capability, choice.instanceIds);
    }
    const source = sourceOf(capability);
    if (source.kind === "external") return wiring.adopt(integrationId, capability, source);
    // One more of a kind the integration can have several of: the others stay.
    const now = wiring.sources(integrationId).find((s) => s.capability === capability);
    const others = now?.multiple ? now.instances : [];
    return wiring.link(integrationId, capability, [...new Set([...others, source.instanceId])]);
  }

  private async restart(integrationId: string): Promise<void> {
    const plugin = this.deps.integrationRegistry.getById(integrationId);
    if (!plugin) return; // paused: it reads its settings when it is resumed
    const work = (async () => {
      await plugin.stop();
      if (plugin.isConfigured()) await plugin.start();
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, START_TIMEOUT_MS);
    });
    try {
      await Promise.race([work, late]);
    } catch (err) {
      // Its state says so on its page; what was set up is right all the same.
      this.logger.warn({ err, integrationId }, "Integration not started after its setup");
    } finally {
      clearTimeout(timer);
      work.catch(() => {});
    }
  }
}
