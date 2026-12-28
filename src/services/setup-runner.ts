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
  ServiceState,
  SettingInfo,
  SetupJob,
  SetupRequest,
  SetupStep,
  SourceChoice,
} from "../shared/types.js";
import { OperationInProgressError } from "./operation-lock.js";
import { ServiceError } from "./service-error.js";
import {
  checkNameForm,
  isAcceptedValue,
  type KeptData,
  type ServiceManager,
  type StartedOperation,
} from "./service-manager.js";
import { requirementsOf, restartIntegration, type ServiceWiring } from "./service-wiring.js";

export interface SetupRunnerDeps {
  serviceManager: Pick<
    ServiceManager,
    "preflight" | "install" | "reconfigure" | "checkInputs" | "startInstance" | "recreate" | "list"
  >;
  wiring: Pick<
    ServiceWiring,
    | "link"
    | "adopt"
    | "sources"
    | "sourcesOf"
    | "externalValues"
    | "mergeExternal"
    | "requiredFields"
    | "shownValues"
  >;
  settingsManager: SettingsManager;
  integrationRegistry: Pick<IntegrationRegistry, "getById">;
  manifests: () => PluginManifest[];
  /** False for an integration that was paused. */
  enabled: (integrationId: string) => boolean;
  /** Load an installed integration that is not running, and start it. */
  load: (integrationId: string) => Promise<void>;
  /** An integration of the catalogue that is not installed. A personal one is not offered. */
  offered: (integrationId: string) => OfferedPackage | undefined;
  installPackage: (offered: OfferedPackage, confirmed: boolean) => Promise<void>;
  settingInfo?: (integrationId: string, key: string) => SettingInfo | undefined;
  eventBus: EventBus;
  logger: Logger;
}

/** What the catalogue knows of a package before it is there. */
export interface OfferedPackage {
  manifest: PluginManifest;
  compatible: boolean;
  /** Set when it is a third party's: the admin has to accept it. */
  communityOwner?: string;
}

type NewChoice = Extract<SourceChoice, { kind: "new" }>;
interface NewService {
  choice: NewChoice;
  entry: ServiceCatalogEntry;
}
/** What a failed job had installed, and the integrations it had linked to it. */
interface Made {
  instanceId: string;
  /** Another one could be installed beside it. */
  multiple: boolean;
  linked: Set<string>;
}
/** States that need nothing before the service is used. */
const WORKING: ReadonlySet<ServiceState> = new Set([
  "running",
  "starting",
  "unhealthy",
  "installing",
  "updating",
]);
/** A step, what it does, and what it needs to tell of itself on the way. */
interface Task {
  step: SetupStep;
  run: (step: SetupStep) => Promise<void>;
}

const START_TIMEOUT_MS = 30_000;
/** The longest name the service manager takes. */
const NAME_LENGTH = 60;
const bad = (code: string, message: string) => new ServiceError(400, code, message);

/**
 * Carries out what an admin asked in one form (spec 243, FR10): download the
 * integration when it is not there, install the services, in order, give them
 * to the integration, save its settings, start it.
 *
 * On the server, so that closing the page changes nothing, and one at a time.
 * Everything is checked before anything starts. A failure keeps what is done:
 * the same request again goes on from there. It has no Docker code of its own.
 */
export class SetupRunner {
  private logger: Logger;
  private job: SetupJob | null = null;
  /** Between the request and the first step: checking asks Docker. */
  /** What the job was asked, see `view`. */
  private asked: SetupRequest | null = null;
  private checking: { integrationId: string | null } | null = null;
  /**
   * Per integration, then per service: what its failed job installed, for the
   * same request to go on with. Forgotten once a setup ends well or is dismissed.
   */
  private made = new Map<string, Map<string, Made>>();

  /** Who asked for the current job: owns the token a service of it gets (spec 265). */
  private userId: string | undefined;

  constructor(private deps: SetupRunnerDeps) {
    this.logger = deps.logger.child({ module: "setup-runner" });
  }

  /** The same, with what was asked: for an administrator only. */
  view(): SetupJob | null {
    const job = this.current();
    return job && this.asked ? { ...job, request: structuredClone(this.asked) } : job;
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
    if (this.job?.integrationId) this.made.delete(this.job.integrationId);
    this.job = null;
    this.deps.eventBus.emit({ type: "service.setup.changed", job: null });
  }

  // ── Starting ──────────────────────────────────────────────

  start(integrationId: string, request: SetupRequest, userId?: string): Promise<SetupJob> {
    return this.exclusive(
      userId,
      integrationId,
      () => this.planSetup(integrationId, request),
      () => this.withoutSecrets(integrationId, request),
    );
  }

  private withoutSecrets(integrationId: string, request: SetupRequest): SetupRequest {
    const manifest = this.manifestOf(integrationId) ?? this.deps.offered(integrationId)?.manifest;
    const shown = (key: string) =>
      manifest?.settings?.some((s) => s.key === key && s.type !== "password") === true;
    const pick = (all: Record<string, string>, keep: (key: string) => boolean) =>
      Object.fromEntries(Object.entries(all).filter(([key]) => keep(key)));
    return {
      settings: pick(request.settings ?? {}, shown),
      sources: Object.fromEntries(
        Object.entries(request.sources ?? {}).map(([capability, choice]) => [
          capability,
          choice.kind === "external" && "values" in choice
            ? { ...choice, values: this.deps.wiring.shownValues(capability, choice.values) }
            : choice,
        ]),
      ),
    };
  }

  /** New values for a service elsewhere, given to all who use it. */
  changeExternal(key: string, typed: Record<string, string>, userId?: string): Promise<SetupJob> {
    return this.exclusive(userId, null, async () => {
      const { capability, integrations, instances } = this.deps.wiring.externalValues(key);
      // Read now: the key changes with the first user moved. Each keeps its own
      // password when none is typed.
      const sourceFor = (user: string) => {
        const values = this.deps.wiring.mergeExternal(key, typed, user);
        this.requireFields(capability, values);
        return { kind: "external" as const, values };
      };
      return [
        ...instances.map((instanceId) => {
          const source = sourceFor(instanceId);
          return this.moveTask(instanceId, capability, () => source);
        }),
        ...integrations.map((id): Task => {
          const source = sourceFor(id);
          return {
            step: { kind: "link", integrationId: id, capability, status: "pending" },
            run: async () => {
              if (this.manifestOf(id)) await this.deps.wiring.adopt(id, capability, source);
            },
          };
        }),
      ];
    });
  }

  private async exclusive(
    userId: string | undefined,
    integrationId: string | null,
    plan: () => Promise<Task[]>,
    asked: () => SetupRequest | null = () => null,
  ): Promise<SetupJob> {
    if (this.checking || this.job?.status === "running") {
      throw new ServiceError(409, "setup_running", "Another setup is in progress", undefined, {
        integrationId: (this.checking ?? this.job)?.integrationId ?? null,
      });
    }
    this.checking = { integrationId };
    this.userId = userId;
    try {
      const tasks = await plan();
      this.asked = asked();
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
      this.checking = null;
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
        if (step.kind !== "package" && job.integrationId && !this.manifestOf(job.integrationId)) {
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
          ...(err instanceof ServiceError && typeof err.details?.port === "number"
            ? { port: err.details.port }
            : {}),
        };
        tell();
        return;
      }
    }
    job.status = "done";
    if (job.integrationId) this.made.delete(job.integrationId);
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
    const installed = this.manifestOf(integrationId);
    const offered = installed ? undefined : this.checkOffered(integrationId, request);
    const manifest = installed ?? offered!.manifest;
    const settings = this.checkSettings(manifest, request.settings ?? {});
    const sources = request.sources ?? {};
    const needs = requirementsOf(manifest);
    const reused = this.reusable(integrationId);
    /** Service → its instance: made by a former attempt, then by this one. */
    const instances = new Map(reused);
    const services = await this.checkServices(sources, reused);
    this.checkChoices(sources, needs, services);
    const alsoFor = this.checkOthers(integrationId, request.alsoFor ?? {}, sources);

    // Read now: a key is not known any more once its last user has moved.
    const external = new Map<SourceChoice, ServiceRequirementSource>();
    for (const choice of Object.values(sources)) {
      if (choice.kind !== "external") continue;
      external.set(choice, { kind: "external", values: this.externalValues(choice) });
    }

    /** Where a capability comes from, once what had to be installed is. */
    const sourceOf = (capability: string): ServiceRequirementSource => {
      const choice = sources[capability];
      switch (choice?.kind) {
        case "new":
          return { kind: "instance", instanceId: instances.get(choice.serviceId)! };
        case "instance":
          return { kind: "instance", instanceId: choice.instanceIds[0] };
        case "external":
          return external.get(choice)!;
        default:
          throw bad("requirement_unmet", `${capability}: is required`);
      }
    };

    const tasks: Task[] = [];
    if (offered) {
      tasks.push({
        step: { kind: "package", integrationId, status: "pending" },
        run: async () => {
          // Those of a former install would start it on a source left since.
          const former = needs
            .flatMap((n) => Object.values(n.settings))
            .map((key) => `integration.${integrationId}.${key}`)
            .filter((key) => this.deps.settingsManager.get(key));
          this.deps.settingsManager.setMany(Object.fromEntries(former.map((key) => [key, ""])));
          try {
            await this.deps.installPackage(offered, request.confirmed === true);
          } catch (err) {
            if (err instanceof ServiceError) throw err;
            const why = err instanceof Error ? err.message : String(err);
            throw new ServiceError(503, "download_failed", why, { cause: err });
          }
        },
      });
    }
    /** What to install or to get running, with the capabilities each relies on. */
    const units = new Map<string, { relies: string[]; tasks: Task[] }>();
    const unitsBehind = (capability: string): string[] => {
      const choice = sources[capability];
      if (choice?.kind === "instance") return choice.instanceIds;
      return choice?.kind === "new" ? [reused.get(choice.serviceId) ?? choice.serviceId] : [];
    };
    for (const { choice, entry } of services) {
      if (reused.has(entry.id)) continue;
      const install: Task = {
        step: { kind: "service", serviceId: entry.id, status: "pending" },
        run: async (step) => {
          const operation = await this.deps.serviceManager.install(
            {
              serviceId: entry.id,
              name: this.freeName(choice.name ?? entry.name),
              inputs: choice.inputs ?? {},
              requires: Object.fromEntries(
                entry.manifest.requires.map((r) => [r.capability, sourceOf(r.capability)]),
              ),
              ...(choice.keptData ? { keptData: choice.keptData } : {}),
            },
            this.userId,
          );
          step.instanceId = operation.instance.id;
          this.emit();
          await this.finish(operation);
          instances.set(entry.id, operation.instance.id);
          const made = this.made.get(integrationId) ?? new Map<string, Made>();
          made.set(entry.id, {
            instanceId: operation.instance.id,
            multiple: entry.manifest.multiple === true,
            linked: new Set(),
          });
          this.made.set(integrationId, made);
        },
      };
      units.set(entry.id, {
        relies: entry.manifest.requires.map((r) => r.capability),
        tasks: [install],
      });
    }
    /** `instance capability` moved along with the rest of what an instance is told. */
    const combined = new Set<string>();
    for (const { instanceId, inputs } of this.chosen(sources, reused)) {
      const unit: Task[] = [];
      const now = this.deps.wiring.sourcesOf(instanceId);
      units.set(instanceId, { relies: Object.keys(now), tasks: unit });
      const opens = this.changesInputs(instanceId, inputs);
      const down = this.isDown(instanceId);
      // All it is told, at once: with only a part of it, one that stopped for
      // want of another broker or another dongle would not come back.
      const moves =
        opens || down
          ? needs
              .map((n) => n.capability)
              .filter((c) => {
                const choice = sources[c];
                return (
                  choice &&
                  choice.kind !== "none" &&
                  this.takesAnother(instanceId, c, choice, instances)
                );
              })
          : [];
      for (const capability of moves) combined.add(`${instanceId} ${capability}`);
      if (opens || moves.length > 0) {
        unit.push({
          step:
            moves.length > 0
              ? { kind: "move", instanceId, capability: moves[0], status: "pending" }
              : { kind: "open", instanceId, status: "pending" },
          run: async () => {
            const requires =
              moves.length > 0
                ? {
                    ...this.deps.wiring.sourcesOf(instanceId),
                    ...Object.fromEntries(moves.map((c) => [c, sourceOf(c)])),
                  }
                : undefined;
            await this.finish(
              await this.deps.serviceManager.reconfigure(
                instanceId,
                { inputs, requires },
                this.userId,
              ),
            );
          },
        });
      }
      if (down) {
        unit.push({
          step: { kind: "run", instanceId, status: "pending" },
          run: async () => {
            if (!this.isDown(instanceId)) return;
            if (this.instance(instanceId)?.state === "stopped")
              await this.deps.serviceManager.startInstance(instanceId, this.userId);
            else
              await this.finish(
                await this.deps.serviceManager.recreate(instanceId, {}, this.userId),
              );
          },
        });
      }
    }
    // What the others rely on first, whether it is new or only stopped.
    const placed = new Set<string>();
    const place = (key: string): void => {
      const unit = units.get(key);
      if (!unit || placed.has(key)) return;
      placed.add(key);
      unit.relies.flatMap(unitsBehind).forEach(place);
      tasks.push(...unit.tasks);
    };
    for (const key of units.keys()) place(key);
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
        // `users` grows on the way: who shares a service that moves goes along.
        for (const user of users) {
          const theirs = this.givenTo(user, integrationId, sources, alsoFor);
          for (const instanceId of this.ownServices(user, theirs, reused)) {
            const key = `${instanceId} ${need.capability}`;
            if (
              moved.has(key) ||
              !this.takesAnother(instanceId, need.capability, choice, instances)
            )
              continue;
            moved.add(key);
            if (!combined.has(key)) {
              tasks.push(
                this.moveTask(instanceId, need.capability, () => sourceOf(need.capability)),
              );
            }
            for (const other of this.instance(instanceId)?.plugins ?? []) {
              if (!users.includes(other) && this.uses(other, need.capability)) users.push(other);
            }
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
          run: async () => {
            // One that goes along may be removed meanwhile: the others go on.
            if (!this.manifestOf(user)) return;
            await this.give(user, need.capability, choice, sourceOf);
            for (const made of this.made.get(integrationId)?.values() ?? []) made.linked.add(user);
          },
        });
      }
    }
    tasks.push({
      step: { kind: "start", integrationId, status: "pending" },
      run: () => this.restart(integrationId),
    });
    return tasks;
  }

  private checkOffered(integrationId: string, request: SetupRequest): OfferedPackage {
    const offered = this.deps.offered(integrationId);
    if (!offered) {
      throw new ServiceError(404, "unknown_plugin", "This integration is not in the catalogue");
    }
    if (!offered.compatible) {
      throw new ServiceError(409, "sowel_too_old", "This integration needs a newer Sowel");
    }
    if (offered.communityOwner && request.confirmed !== true) {
      throw new ServiceError(
        409,
        "community_confirmation",
        "This integration is a third party's: its installation has to be confirmed",
        undefined,
        { owner: offered.communityOwner },
      );
    }
    return offered;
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

  /**
   * What a former attempt installed: taken as it is, not made twice. When there
   * can be several, not one that something else uses since: the request may be
   * about another.
   */
  private reusable(integrationId: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const [serviceId, { instanceId, multiple, linked }] of this.made.get(integrationId) ??
      []) {
      const instance = this.instance(instanceId);
      if (!instance) continue;
      if (!multiple || instance.plugins.every((id) => linked.has(id))) {
        found.set(serviceId, instanceId);
      }
    }
    return found;
  }

  /** The services to install, each once, a service after those it relies on. */
  private async checkServices(
    sources: Record<string, SourceChoice>,
    reused: Map<string, string>,
  ): Promise<NewService[]> {
    const found = new Map<string, NewService & { state: "open" | "placed" }>();
    const kept = new Map<string, KeptData[]>();
    const placed: NewService[] = [];
    const visit = async (choice: NewChoice): Promise<void> => {
      const known = found.get(choice.serviceId);
      if (known?.state === "placed") return;
      if (known) throw bad("service_cycle", `${choice.serviceId}: relies on itself`);
      if (choice.name !== undefined) checkNameForm(choice.name);
      const checked = await this.deps.serviceManager.preflight({
        serviceId: choice.serviceId,
        inputs: choice.inputs,
        instanceId: reused.get(choice.serviceId),
      });
      if (checked.kept.length > 0 && !choice.keptData) kept.set(choice.serviceId, checked.kept);
      if (
        !reused.has(choice.serviceId) &&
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
    if (kept.size > 0) {
      throw new ServiceError(409, "kept_data", "Data of uninstalled services was kept", undefined, {
        kept: Object.fromEntries(kept),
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
          this.deps.serviceManager.checkInputs(choice.instanceIds[0], choice.inputs ?? {});
          break;
        case "new": {
          const service = services.find((s) => s.entry.id === choice.serviceId);
          if (!service?.entry.manifest.provides.some((p) => p.capability === capability)) {
            throw bad("invalid_requirement", `${capability}: not provided`);
          }
          break;
        }
        case "external":
          // Refused here when the key is not known any more, or no address typed.
          this.requireFields(capability, this.externalValues(choice));
      }
    }
  }

  private requireFields(capability: string, values: Record<string, string>): void {
    const empty = (field: string) => !values[field]?.trim();
    const refused = Object.keys(values).find((field) => !isAcceptedValue(values[field]));
    if (refused) throw bad("invalid_requirement", `${capability}.${refused}: is not valid`);
    const required = this.deps.wiring.requiredFields(capability);
    if (required.some(empty) || Object.keys(values).every(empty)) {
      throw bad("requirement_unmet", `${capability}: is required`);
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
        const need = this.needOf(id, capability);
        if (!need || id === integrationId) {
          throw bad("invalid_requirement", `${id}: does not use ${capability}`);
        }
        if (
          choice.kind === "instance" &&
          choice.instanceIds.length > 1 &&
          need.combine !== "comma-list"
        ) {
          throw bad("single_requirement", `${id}: takes one ${capability}`);
        }
      }
    }
    return alsoFor;
  }

  private needOf(integrationId: string, capability: string) {
    const manifest = this.manifestOf(integrationId);
    return manifest && requirementsOf(manifest).find((n) => n.capability === capability);
  }

  private uses(integrationId: string, capability: string): boolean {
    return this.needOf(integrationId, capability) !== undefined;
  }

  /** The choices another integration is given too. */
  private givenTo(
    user: string,
    integrationId: string,
    sources: Record<string, SourceChoice>,
    alsoFor: Record<string, string[]>,
  ): Record<string, SourceChoice> {
    if (user === integrationId) return sources;
    return Object.fromEntries(
      Object.entries(sources).filter(([capability]) => alsoFor[capability]?.includes(user)),
    );
  }

  // ── Doing ─────────────────────────────────────────────────

  private emit(): void {
    this.deps.eventBus.emit({ type: "service.setup.changed", job: this.current() });
  }

  private async finish(operation: StartedOperation): Promise<void> {
    const failure = await operation.failure;
    if (failure) {
      throw new ServiceError(409, failure.code, failure.message, undefined, failure.details);
    }
  }

  private externalValues(choice: Extract<SourceChoice, { kind: "external" }>) {
    return "key" in choice ? this.deps.wiring.externalValues(choice.key).all : choice.values;
  }

  private freeName(wanted: string): string {
    const taken = new Set(this.deps.serviceManager.list().map((i) => i.name.toLowerCase()));
    let name = wanted;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      const suffix = ` ${n}`;
      name = wanted.slice(0, NAME_LENGTH - suffix.length) + suffix;
    }
    return name;
  }

  /** The services already there that the request takes, with the inputs it gives them. */
  private chosen(sources: Record<string, SourceChoice>, reused: Map<string, string>) {
    const found = new Map<string, Record<string, string | boolean>>();
    for (const choice of Object.values(sources)) {
      if (choice.kind === "instance") {
        choice.instanceIds.forEach((id, i) => {
          found.set(id, { ...found.get(id), ...(i === 0 ? choice.inputs : {}) });
        });
      } else if (choice.kind === "new" && reused.has(choice.serviceId)) {
        found.set(reused.get(choice.serviceId)!, choice.inputs ?? {});
      }
    }
    return [...found].map(([instanceId, inputs]) => ({ instanceId, inputs }));
  }

  private changesInputs(instanceId: string, inputs: Record<string, string | boolean>): boolean {
    const now = this.instance(instanceId)?.inputs ?? {};
    return Object.entries(inputs).some(([key, value]) => now[key] !== value);
  }

  private instance(id: string): ServiceInstanceView | undefined {
    return this.deps.serviceManager.list().find((i) => i.id === id);
  }

  private isDown(instanceId: string): boolean {
    const state = this.instance(instanceId)?.state;
    return state !== undefined && !WORKING.has(state);
  }

  /**
   * The managed services that run for an integration once the request is done:
   * those it is being given included, those it leaves not.
   */
  private ownServices(
    integrationId: string,
    sources: Record<string, SourceChoice>,
    reused: Map<string, string>,
  ): string[] {
    const given = Object.values(sources).flatMap((c) => {
      if (c.kind === "instance") return c.instanceIds;
      const id = c.kind === "new" ? reused.get(c.serviceId) : undefined;
      return id ? [id] : [];
    });
    const now = this.manifestOf(integrationId) ? this.deps.wiring.sources(integrationId) : [];
    const linked = now.flatMap((s) => {
      const choice = sources[s.capability];
      const stay = !choice || (choice.kind === "new" && s.multiple);
      return stay ? s.instances : [];
    });
    return [...new Set([...linked, ...given])];
  }

  /** Whether an instance takes this capability, and not from the source chosen. */
  private takesAnother(
    instanceId: string,
    capability: string,
    choice: SourceChoice,
    instances: Map<string, string>,
  ): boolean {
    const now = this.deps.wiring.sourcesOf(instanceId)[capability];
    if (!now) return false;
    if (choice.kind === "external" && now.kind === "external") {
      const wanted = this.externalValues(choice);
      return Object.entries(now.values).some(([field, value]) => (wanted[field] ?? "") !== value);
    }
    if (now.kind !== "instance") return true;
    if (choice.kind === "instance") return now.instanceId !== choice.instanceIds[0];
    return choice.kind !== "new" || now.instanceId !== instances.get(choice.serviceId);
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
        await this.finish(
          await this.deps.serviceManager.reconfigure(instanceId, { requires }, this.userId),
        );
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
    // Doing without empties the settings: a detached link would leave its values.
    if (choice.kind === "none") {
      return wiring.adopt(integrationId, capability, { kind: "external", values: {} });
    }
    const now = wiring.sources(integrationId).find((s) => s.capability === capability);
    // It leaves a service elsewhere: nothing of what was typed for it stays.
    const how = { insteadOf: now?.external != null };
    if (choice.kind === "instance") {
      return wiring.link(integrationId, capability, choice.instanceIds, how);
    }
    const source = sourceOf(capability);
    if (source.kind === "external") return wiring.adopt(integrationId, capability, source);
    // One more of a kind the integration can have several of: the others stay.
    const others = now?.multiple ? now.instances : [];
    const ids = [...new Set([...others, source.instanceId])];
    return wiring.link(integrationId, capability, ids, how);
  }

  private async restart(integrationId: string): Promise<void> {
    const plugin = this.deps.integrationRegistry.getById(integrationId);
    if (!plugin) {
      // Paused, it reads its settings when it is resumed.
      if (!this.deps.enabled(integrationId)) return;
      // Its download may have failed when Sowel started: once more, and it starts by itself.
      await this.deps.load(integrationId).catch((err: unknown) => {
        this.logger.error({ err, integrationId }, "Integration could not be loaded");
      });
      if (this.deps.integrationRegistry.getById(integrationId)) return;
      throw new ServiceError(
        409,
        "integration_not_loaded",
        "The integration is installed but could not be loaded",
      );
    }
    const work = restartIntegration(this.deps.integrationRegistry, plugin);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        this.logger.warn({ integrationId }, "Integration still starting, not waited for");
        resolve();
      }, START_TIMEOUT_MS);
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
