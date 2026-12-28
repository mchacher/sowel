import type Database from "better-sqlite3";
import type Dockerode from "dockerode";
import { randomUUID } from "node:crypto";
import { connect, createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm, statfs, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { AuthService } from "../auth/auth-service.js";
import type { ServiceDataExporter, ServiceExport } from "../backup/backup-manager.js";
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type {
  SerialDevice,
  ServiceAvailability,
  ServiceCatalogEntry,
  ServiceInstance,
  ServiceInstanceView,
  ServiceManifest,
  ServiceLog,
  ServiceOperation,
  ServiceOperationStep,
  ServiceRequirementSource,
  ServiceState,
} from "../shared/types.js";
import { isNewerVersion } from "../shared/version.js";
import {
  buildContainerSpec,
  buildFiles,
  instanceLabels,
  isSerialDevicePath,
  LABEL_ENTRY,
  LABEL_INSTANCE,
  LABEL_MANAGED,
  LABEL_NAME,
  LABEL_SERVICE,
  LABEL_SOWEL_ID,
  LABEL_TOKEN_ID,
  resolveInputs,
  templateValues,
  volumeName,
  type ServicePlacement,
} from "./container-spec.js";
import type { DockerHost } from "./docker-host.js";
import { LOG_FOLLOW_LINES, LOG_SCAN_LINES, readLogEntries } from "./log-entries.js";
import { imageRef, validateCatalogEntry } from "./manifest.js";
import {
  generateSecrets,
  serviceSecrets,
  SOWEL_TOKEN,
  SOWEL_TOKEN_ID,
  SOWEL_TOKEN_USER,
  sowelSecrets,
} from "./secrets.js";
import { listSerialDevices } from "./serial-devices.js";
import type { ServiceCatalog } from "./service-catalog.js";
import {
  checkServiceData,
  copyServiceData,
  instanceFolder,
  loadServiceData,
  saveServiceData,
  ServiceDataTooLargeError,
} from "./service-data.js";
import { ServiceError } from "./service-error.js";
import { deriveState, hasClosedPort, isDeviceMissing, RestartCounter } from "./service-state.js";
import { ServiceStore } from "./service-store.js";
import { fillTemplate, placeholdersOf } from "./templates.js";

const SERVICES_NETWORK = "sowel-services";
const DOCKER_OWN_NETWORKS = ["bridge", "host", "none"];
const RECONCILE_INTERVAL_MS = 60_000;
/** A restart of the machine, or a dongle put back at once, is no alarm. */
const DOWN_ALARM_MS = 2 * 60_000;
const HEALTH_POLL_MS = 1_000;
/** Ends of the container after which waiting for its health is pointless. */
const MAX_RESTARTS_AT_START = 3;
/** Left free on Sowel's disk by the copy an update makes. */
const DISK_MARGIN_BYTES = 500 * 1024 * 1024;
/** Above it, an instance's data is left out of Sowel's backup, and said so. */
const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const ALARM_SOURCE = "services";
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/** A service's name, whether it is taken or not. */
export function checkNameForm(given: string): string {
  const name = given.trim();
  if (!name || name.length > 60 || CONTROL_CHARACTER.test(name)) {
    throw new ServiceError(400, "invalid_name", "The name is not valid");
  }
  return name;
}

/** Whether a value typed for a service that runs elsewhere can be given to one. */
export function isAcceptedValue(value: unknown): value is string {
  return typeof value === "string" && value.length <= 1024 && !CONTROL_CHARACTER.test(value);
}

export interface InstallRequest {
  serviceId: string;
  name: string;
  inputs?: Record<string, unknown>;
  requires?: Record<string, ServiceRequirementSource>;
  /** False: created and wired, never started, to put existing data in first. */
  start?: boolean;
  /**
   * For a service whose data cannot be rebuilt, when an uninstalled one left
   * some: the container name it belonged to, or "new" to leave it alone.
   */
  keptData?: string;
  /** Plugins to fill the settings of, once it is installed. */
  plugins?: string[];
}

/** What an uninstalled instance left, and the name it had. */
export interface KeptData {
  containerName: string;
  name: string;
  /** When it was installed: two networks of one name are told apart by it. */
  createdAt?: string;
}

/** Where an instance takes what it requires from. */
export interface ServiceSources {
  links: Record<string, string>;
  external: ServiceInstance["external"];
}

/** What the manager asks of the wiring (FR7). */
export interface PluginWiring {
  /** Give every value this instance provides to the plugins linked to it. */
  push(instanceId: string): Promise<void>;
  /** The instance changed its sources: its plugins may have to do the same. */
  follow(instanceId: string, before: ServiceSources): Promise<void>;
  /** Link a plugin to an instance, for every capability both know. */
  linkAll(pluginId: string, instanceId: string): Promise<void>;
  /** The installed plugins that take something from an instance. */
  pluginsOf(instanceId: string): string[];
}

/** What a new version asks that the instance does not have yet. */
export type UpdateRequest = Pick<ReconfigureRequest, "inputs" | "requires">;

export interface ReconfigureRequest {
  name?: string;
  inputs?: Record<string, unknown>;
  requires?: Record<string, ServiceRequirementSource>;
}

interface OperationFailure {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/** An operation that goes on after its answer; neither promise rejects. */
export interface StartedOperation {
  instance: ServiceInstanceView;
  done: Promise<void>;
  /** Why it failed, or null. */
  failure: Promise<OperationFailure | null>;
}

/** What changes when an instance's container is replaced. */
type Settings = Pick<ServiceInstance, "name" | "entry" | "inputs" | "secrets" | "external">;

type Step = <T>(step: ServiceOperationStep, work: () => Promise<T>) => Promise<T>;

export interface ServiceManagerDeps {
  db: Database.Database;
  docker: DockerHost;
  catalog: ServiceCatalog;
  eventBus: EventBus;
  logger: Logger;
  /** Identity of this Sowel: it touches only the containers that carry it. */
  sowelId: string;
  shadowMode: boolean;
  /** Where the copy of a service's data made before its update is kept. */
  snapshotDir: string;
  /** Where a restored backup leaves the data of the services. */
  restoreDir: string;
  healthPollMs?: number;
  /** Port of Sowel's API inside its own container (spec 240). */
  sowelPort?: number;
  /** Makes and revokes the API token of a service that calls Sowel (spec 269). */
  tokens?: Pick<
    AuthService,
    "createAssistantToken" | "holdsAssistantToken" | "deleteApiToken" | "assistantTokenOwner"
  >;
}

/** Shorter, a password typed by hand would hide ordinary words of a log. */
const MIN_HIDDEN_LENGTH = 4;

/** Does an entry ask for an API token (spec 269)? */
const wantsToken = ({ sowelApi, env, files }: ServiceManifest): boolean =>
  sowelApi === true &&
  [...Object.values(env), ...files.map((f) => f.content)].some((text) =>
    placeholdersOf(text).includes("sowel.token"),
  );

/** A published port answers on the host's loopback when bound to every address or to 127.0.0.1 (spec 240). */
const onLoopback = (hostIp?: string): boolean =>
  !hostIp || ["0.0.0.0", "::", "127.0.0.1"].includes(hostIp);

/**
 * Installs, watches and removes the services Sowel runs beside itself
 * (spec 238).
 *
 * Two rules hold everywhere below: nothing in Docker is changed in shadow mode,
 * and no container or volume is touched unless it carries this Sowel's labels.
 */
export class ServiceManager implements ServiceDataExporter {
  private store: ServiceStore;
  private docker: DockerHost;
  private catalog: ServiceCatalog;
  private eventBus: EventBus;
  private logger: Logger;
  private restarts = new RestartCounter();
  /** Instances whose state belongs to a running operation, not to Docker. */
  private busy = new Set<string>();
  /** The last change of each that was given up, for the page that shows it. */
  /** Being uninstalled: nothing may start to rely on them. */
  private leaving = new Set<string>();
  private undone = new Map<string, NonNullable<ServiceInstanceView["undone"]>>();
  /** The alarm raised for each service, by instance. */
  private alarmed = new Map<string, string>();
  /** Since when each service meant to run does not. */
  private downSince = new Map<string, number>();
  private wiring: PluginWiring | null = null;
  private stopWatching: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The operations and actions at work, to their very end. */
  private running = new Set<Promise<unknown>>();
  /** Sowel is stopping: nothing new may start. */
  private stopping = false;

  /** How Sowel reaches the host, learned from its own container; null until then (spec 240). */
  private hostAddress: string | null = null;

  /** Who asked for the running operation, to own a token it makes (spec 269). */
  private actor: string | null = null;

  constructor(private deps: ServiceManagerDeps) {
    this.store = new ServiceStore(deps.db);
    this.docker = deps.docker;
    this.catalog = deps.catalog;
    this.eventBus = deps.eventBus;
    this.logger = deps.logger.child({ module: "service-manager" });
  }

  /** Set once the plugins are known; without it, no plugin is touched. */
  attachWiring(wiring: PluginWiring): void {
    this.wiring = wiring;
  }

  // ── Boot and watching ─────────────────────────────────────

  async start(): Promise<void> {
    if (this.deps.shadowMode) return;
    if (this.timer) return;
    for (const instance of this.store.list()) {
      // The API answers before this runs: an operation may already be at work.
      if (this.busy.has(instance.id)) continue;
      // Sowel stopped in the middle: nothing is retried on its own (spec, edge
      // cases). The admin gets Retry and Remove.
      if (instance.state === "installing" || instance.state === "updating") {
        this.setState(instance.id, "error", "interrupted");
      }
    }
    // Without a socket there will be none until Sowel is started again. A Docker
    // that does not answer may only be late: it is asked again.
    if (!this.docker.isAvailable()) {
      if (this.store.list().length > 0) {
        this.logger.warn("No Docker socket, managed services are not followed");
      }
      return;
    }
    this.timer = setInterval(() => void this.follow(), RECONCILE_INTERVAL_MS);
    this.timer.unref();
    await this.follow();
  }

  /** Watch Docker's events, from the first time it answers, and look at every state. */
  private async follow(): Promise<void> {
    if (!this.stopWatching) {
      const { available } = await this.availability();
      // Stopped, or watched by an earlier call, while Docker answered.
      if (!available || !this.timer || this.stopWatching) return;
      this.stopWatching = this.docker.watchEvents(
        { [LABEL_MANAGED]: "true", [LABEL_SOWEL_ID]: this.deps.sowelId },
        (event) => this.onDockerEvent(event.action, event.attributes[LABEL_INSTANCE]),
        () => void this.reconcile(),
      );
      if (this.store.list().length > 0) {
        try {
          // A recreate of Sowel's own container drops the network it had joined.
          await this.placement();
        } catch (err) {
          this.logger.error({ err }, "Could not join the network of the managed services");
        }
      }
      await this.restoreAll();
      await this.renewTokens();
    }
    await this.reconcile();
  }

  /** Stop watching, and refuse new operations. The services keep running. */
  stop(): void {
    this.stopping = true;
    this.stopWatching?.();
    this.stopWatching = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * After `stop()`: wait for the operation at work, which still writes to the
   * database and the log (#1652). False when it is not over after `timeoutMs`:
   * the next start then finds it interrupted, as after a crash.
   */
  async settled(timeoutMs: number): Promise<boolean> {
    if (this.running.size === 0) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const over = Promise.allSettled(this.running).then(() => true);
    try {
      return await Promise.race([over, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Have `settled()` wait for this work. */
  private track<T>(work: Promise<T>): Promise<T> {
    this.running.add(work);
    const forget = () => void this.running.delete(work);
    work.then(forget, forget);
    return work;
  }

  private requireNotStopping(): void {
    if (this.stopping) throw new ServiceError(503, "stopping", "Sowel is stopping");
  }

  private onDockerEvent(action: string, instanceId: string | undefined): void {
    if (!instanceId || this.busy.has(instanceId)) return;
    if (action === "die") this.restarts.record(instanceId);
    // The health check itself runs as an `exec_*` event every 30 s.
    if (!/^(start|die|stop|destroy|pause|unpause|health_status)/.test(action)) return;
    void this.refresh(instanceId);
  }

  /** Look at every instance again. Never throws. */
  async reconcile(): Promise<void> {
    for (const instance of this.store.list()) await this.refresh(instance.id);
  }

  private async refresh(instanceId: string): Promise<void> {
    if (this.busy.has(instanceId)) return;
    const instance = this.store.get(instanceId);
    if (!instance) return;
    try {
      const inspect = await this.docker.inspect(instance.containerName);
      // An operation may have started while Docker answered.
      if (this.busy.has(instanceId)) return;
      const mine = inspect && this.owns(inspect, instance) ? inspect : null;
      const looping = this.restarts.isLooping(instanceId);
      const seen = deriveState(mine, looping);
      if (instance.rollback && !(await this.settleUpdate(instance, mine, seen.state))) return;
      // A failed operation left no container: its reason says more than "missing".
      const explained = instance.state === "error" || instance.state === "needs_attention";
      // Cut short, its container may lack its files: only one that was started
      // is known to be whole.
      const unfinished = instance.stateReason === "interrupted" && !mine?.State.Running;
      if (!unfinished && !(seen.state === "missing" && explained)) {
        this.setState(instanceId, seen.state, seen.reason);
      }
      this.updateAlarm(instance, looping, seen.state);
    } catch (err) {
      this.logger.warn({ err, instanceId }, "Service state not read");
    }
  }

  /**
   * An update cut short, or that could not be undone. The new version running
   * in good health ends it; anything else waits for the admin's Retry, which
   * goes back: starting either version on the data as they are could lose them.
   */
  private async settleUpdate(
    instance: ServiceInstance,
    inspect: Dockerode.ContainerInspectInfo | null,
    state: ServiceState,
  ): Promise<boolean> {
    // By version, not by image: an update may change the manifest alone.
    const updated = instance.entry.version !== instance.rollback?.entry.version;
    const runs = inspect ? this.entryOf(inspect, instance.id) : null;
    if (updated && state === "running" && runs?.version === instance.entry.version) {
      await this.commitUpdate(instance.id);
      return true;
    }
    if (instance.rollback?.unproven) return true;
    if (instance.state !== "error" && instance.state !== "needs_attention") {
      this.setState(instance.id, "error", "interrupted");
    }
    return false;
  }

  /** The new version works: what was kept to go back becomes the previous one. */
  private async commitUpdate(id: string): Promise<void> {
    const { rollback, previousEntry } = this.require(id);
    if (!rollback) return;
    this.store.update(id, { previousEntry: rollback.entry, rollback: null });
    await this.dropImage(previousEntry);
  }

  private setState(id: string, state: ServiceState, reason: string | null): void {
    const current = this.store.get(id);
    if (!current || (current.state === state && current.stateReason === reason)) return;
    this.store.update(id, { state, stateReason: reason });
    this.logger.info({ instanceId: id, service: current.name, state, reason }, "Service state");
    this.eventBus.emit({ type: "service.status.changed", instanceId: id, state, reason });
  }

  /**
   * One alarm at a time per service meant to run: at once when it keeps
   * restarting, and when it is still down a while later. Nothing else would
   * tell that a house lost its Zigbee network: the broker still answers.
   */
  private updateAlarm(instance: ServiceInstance, looping: boolean, state: ServiceState): void {
    const { id, name, desired } = instance;
    const wanted = desired === "running" && state !== "running";
    if (!wanted) this.downSince.delete(id);
    else if (!this.downSince.has(id)) this.downSince.set(id, Date.now());
    if (this.alarmed.has(id)) {
      if (!looping && !wanted) {
        this.endAlarm(id, state === "running" ? `${name} is running again` : `${name} was stopped`);
      }
      return;
    }
    const down = Date.now() - (this.downSince.get(id) ?? Infinity) >= DOWN_ALARM_MS;
    if (!looping && !down) return;
    const alarmId = `${looping ? "service-restart-loop" : "service-down"}:${id}`;
    this.alarmed.set(id, alarmId);
    this.eventBus.emit({
      type: "system.alarm.raised",
      alarmId,
      level: "error",
      source: ALARM_SOURCE,
      message: looping ? `${name} keeps restarting` : `${name} is not working`,
    });
  }

  private endAlarm(id: string, message: string): void {
    const alarmId = this.alarmed.get(id);
    this.downSince.delete(id);
    if (!alarmId) return;
    this.alarmed.delete(id);
    this.eventBus.emit({
      type: "system.alarm.resolved",
      alarmId,
      source: ALARM_SOURCE,
      message,
    });
  }

  // ── Reading ───────────────────────────────────────────────

  async availability(): Promise<ServiceAvailability> {
    const no = (reason: ServiceAvailability["reason"]): ServiceAvailability => ({
      available: false,
      reason,
      architecture: null,
      hostNetwork: false,
    });
    if (this.deps.shadowMode) return no("shadow");
    if (!this.docker.isAvailable()) return no("no_socket");
    try {
      const engine = await this.docker.engineInfo();
      if (engine.osType !== "linux") return no("not_linux");
      const self = await this.docker.self();
      this.learnHost(self);
      const reachable =
        !self ||
        self.networkMode === "host" ||
        self.publishedPorts.some((p) => p.protocol === "tcp");
      return {
        available: true,
        reason: null,
        architecture: engine.arch,
        hostNetwork: !engine.desktop && reachable,
      };
    } catch (err) {
      this.logger.warn({ err }, "Docker did not answer");
      return no("unreachable");
    }
  }

  list(): ServiceInstanceView[] {
    return this.store.list().map((instance) => this.view(instance));
  }

  get(id: string): ServiceInstanceView {
    return this.view(this.require(id));
  }

  private view(instance: ServiceInstance): ServiceInstanceView {
    const { manifest, version, upstreamVersion } = instance.entry;
    const latest = this.catalog.get(instance.serviceId);
    const update = this.updateOf(instance);
    const requires: Record<string, string | null> = {};
    const links = this.store.requiresOf(instance.id);
    for (const need of manifest.requires)
      requires[need.capability] = links[need.capability] ?? null;
    return {
      id: instance.id,
      serviceId: instance.serviceId,
      serviceName: instance.entry.name,
      icon: instance.entry.icon,
      name: instance.name,
      containerName: instance.containerName,
      version,
      upstreamVersion,
      updateVersion: update?.version ?? null,
      updateUpstreamVersion: update?.upstreamVersion ?? null,
      changelog: (update ?? instance.entry).changelog,
      pendingUpdate: instance.rollback ? (instance.rollback.unproven ? "unproven" : "undo") : null,
      form: { inputs: manifest.inputs, requires: manifest.requires },
      inCatalog: latest !== null,
      inputs: instance.inputs,
      requires,
      provides: manifest.provides.map((p) => p.capability),
      usedBy: this.consumersOf(instance.id),
      plugins: [
        ...new Set(
          this.store
            .links()
            .filter((link) => link.instanceId === instance.id && link.consumerKind === "plugin")
            .map((link) => link.consumerId),
        ),
      ],
      hasUi: manifest.ui !== undefined,
      preciousData: manifest.preciousData === true,
      busy: this.busy.has(instance.id),
      undone: (instance.state === "running" && this.undone.get(instance.id)) || null,
      state: instance.state,
      stateReason: instance.stateReason,
      createdAt: instance.createdAt,
      updatedAt: instance.updatedAt,
    };
  }

  private consumersOf(instanceId: string): string[] {
    return this.store
      .links()
      .filter((link) => link.instanceId === instanceId && link.consumerKind === "instance")
      .map((link) => link.consumerId);
  }

  async logs(id: string, tail: number | "all", since?: string): Promise<string> {
    const instance = this.require(id);
    this.requireDocker();
    const inspect = await this.docker.inspect(instance.containerName);
    if (!inspect || !this.owns(inspect, instance)) {
      throw new ServiceError(404, "container_missing", "This service has no container");
    }
    return this.docker.logs(inspect.Id, tail, since);
  }

  /** The log made readable, or what came after `since`. */
  async logEntries(id: string, since?: string): Promise<ServiceLog> {
    const raw = await this.logs(id, since ? LOG_FOLLOW_LINES : LOG_SCAN_LINES, since);
    return readLogEntries(this.require(id).serviceId, raw, since);
  }

  /** The secrets of an instance, without the hashes derived from them. */
  revealSecrets(id: string): Record<string, string> {
    return Object.fromEntries(
      Object.entries(serviceSecrets(this.require(id).secrets)).filter(
        ([key]) => !key.endsWith(".hash"),
      ),
    );
  }

  async serialDevices(): Promise<SerialDevice[]> {
    this.requireDocker();
    const devices = await listSerialDevices(this.docker, {
      [LABEL_SOWEL_ID]: this.deps.sowelId,
    });
    return devices.map((device) => ({
      ...device,
      usedBy:
        this.store.list().find((i) => Object.values(i.inputs).includes(device.path))?.name ?? null,
    }));
  }

  // ── Installing ────────────────────────────────────────────

  /**
   * Whether this service can be installed, before anything is (spec 243): what
   * would make `install` refuse, but its sources. Gives the data an uninstalled
   * one left, for the admin to choose.
   */
  async preflight(
    request: Pick<InstallRequest, "serviceId" | "inputs"> & { instanceId?: string },
  ): Promise<{ entry: ServiceCatalogEntry; kept: KeptData[] }> {
    // One already there, that the request goes on with: nothing to install.
    if (request.instanceId) {
      this.checkInputs(request.instanceId, request.inputs ?? {});
      return { entry: this.require(request.instanceId).entry, kept: [] };
    }
    const entry = await this.installable(request.serviceId);
    this.checkUnique(entry, resolveInputs(entry.manifest, request.inputs ?? {}), null);
    const taken = new Set(this.store.list().map((i) => i.containerName));
    return { entry, kept: entry.manifest.preciousData ? await this.keptData(entry, taken) : [] };
  }

  /** Whether an instance would take these inputs: throws when not. */
  checkInputs(id: string, inputs: Record<string, unknown>): void {
    const { entry, inputs: now } = this.require(id);
    this.checkUnique(entry, resolveInputs(entry.manifest, { ...now, ...inputs }), id);
  }

  private async installable(serviceId: string): Promise<ServiceCatalogEntry> {
    const { available, architecture, hostNetwork, reason } = await this.availability();
    if (!available) throw this.unavailable(reason);

    const entry = this.catalog.get(serviceId);
    if (!entry)
      throw new ServiceError(404, "unknown_service", "This service is not in the catalog");
    if (!this.catalog.isCompatible(entry)) {
      throw new ServiceError(409, "sowel_too_old", `Needs Sowel ${entry.sowelVersion}`);
    }
    if (architecture && !entry.architectures.includes(architecture)) {
      throw new ServiceError(409, "architecture", `Not available for ${architecture}`);
    }
    if (entry.manifest.network === "host" && !hostNetwork) {
      throw new ServiceError(409, "host_network", "This machine cannot run it on its network");
    }
    if (!entry.manifest.multiple && this.store.list().some((i) => i.serviceId === entry.id)) {
      throw new ServiceError(409, "already_installed", `${entry.name} is already installed`);
    }
    return entry;
  }

  async install(request: InstallRequest, userId?: string): Promise<StartedOperation> {
    const entry = await this.installable(request.serviceId);
    const name = this.checkName(request.name);
    const inputs = resolveInputs(entry.manifest, request.inputs ?? {});
    this.checkUnique(entry, inputs, null);
    const { links, external } = this.resolveRequires(entry, request.requires ?? {}, null);

    const now = new Date().toISOString();
    const instance: ServiceInstance = {
      id: randomUUID(),
      serviceId: entry.id,
      name,
      containerName: await this.pickContainerName(entry, request.keptData),
      entry,
      previousEntry: null,
      rollback: null,
      inputs,
      secrets: generateSecrets(entry.manifest),
      external,
      hostPorts: {},
      desired: request.start === false ? "stopped" : "running",
      hasData: false,
      state: "installing",
      stateReason: null,
      createdAt: now,
      updatedAt: now,
    };

    return this.operate(instance.id, "install", `${name} install`, {
      by: userId,
      before: () => {
        this.store.insert(instance, links);
        this.eventBus.emit({
          type: "service.status.changed",
          instanceId: instance.id,
          state: "installing",
          reason: null,
        });
      },
      work: async (step) => {
        const createdVolumes: string[] = [];
        try {
          const placement = await step("check", async () => {
            await this.checkDevice(instance);
            const place = await this.placement();
            // Installed stopped, it may be waiting for the one it replaces to
            // free the port: Docker refuses at the start if it is still taken.
            if (request.start !== false) await this.checkPublishedPorts(entry, inputs);
            if (place.loopbackPorts) {
              instance.hostPorts = await this.allocateHostPorts(entry);
              this.store.update(instance.id, { hostPorts: instance.hostPorts });
            }
            return place;
          });
          await step("pull", () => this.pull(instance.id, "install", entry));
          await step("prepare", () => this.prepareVolumes(instance, createdVolumes));
          await step("create", () => this.createContainer(instance, placement));
          if (request.start !== false) {
            await step("start", () => this.startContainer(instance));
            await step("health", () => this.waitHealthy(instance));
          }
        } catch (err) {
          try {
            this.revokeToken(instance.id);
            await this.removeOwnContainer(instance);
            // Only what this install created: a volume found from a previous one
            // carries data.
            for (const volume of createdVolumes) await this.docker.removeVolume(volume);
          } catch (cleanupErr) {
            // The instance stays, in error, so the admin can remove the rest.
            this.logger.error(
              { err: cleanupErr, instanceId: instance.id },
              "Failed install not cleaned up",
            );
            throw err;
          }
          this.store.delete(instance.id);
          this.eventBus.emit({ type: "service.removed", instanceId: instance.id });
          throw err;
        }
        // Past this point the service is there: a plugin that cannot be linked
        // is told as a failed step, and does not take the service away.
        for (const pluginId of request.plugins ?? []) {
          await step("wire", async () => this.wiring?.linkAll(pluginId, instance.id)).catch(
            (err: unknown) => this.logger.error({ err, pluginId }, "Plugin not linked"),
          );
        }
        return request.start === false ? "stopped" : "running";
      },
    });
  }

  private checkName(given: string, except?: string): string {
    const name = checkNameForm(given);
    const taken = this.store
      .list()
      .some((i) => i.id !== except && i.name.toLowerCase() === name.toLowerCase());
    if (taken) throw new ServiceError(409, "name_taken", `The name "${name}" is already used`);
    return name;
  }

  /** Two instances cannot share a dongle or a base topic. */
  private checkUnique(
    entry: ServiceCatalogEntry,
    inputs: ServiceInstance["inputs"],
    except: string | null,
  ): void {
    for (const input of entry.manifest.inputs) {
      const value = inputs[input.key];
      if (!input.unique || value === "") continue;
      const other = this.store.list().find(
        (i) =>
          i.id !== except &&
          // A device is unique across services, any other value within one.
          (input.type === "serial"
            ? Object.values(i.inputs).includes(value)
            : i.serviceId === entry.id && i.inputs[input.key] === value),
      );
      if (other) {
        throw new ServiceError(409, "input_taken", `${input.key}: already used by ${other.name}`);
      }
    }
  }

  /** Refuse to rely on a service that is on its way out. */
  requireStaying(id: string): void {
    if (this.leaving.has(id)) {
      throw new ServiceError(409, "busy", `${this.require(id).name} is being uninstalled`);
    }
  }

  private resolveRequires(
    entry: ServiceCatalogEntry,
    sources: Record<string, ServiceRequirementSource>,
    self: string | null,
  ): { links: Record<string, string>; external: ServiceInstance["external"] } {
    const links: Record<string, string> = {};
    const external: ServiceInstance["external"] = {};
    for (const capability of Object.keys(sources)) {
      if (!entry.manifest.requires.some((need) => need.capability === capability)) {
        throw new ServiceError(400, "invalid_requirement", `${capability}: not required`);
      }
    }
    for (const need of entry.manifest.requires) {
      const source = sources[need.capability];
      if (!source) {
        throw new ServiceError(400, "requirement_unmet", `${need.capability}: is required`);
      }
      if (source.kind === "instance") {
        this.requireStaying(source.instanceId);
        const provider = this.store.get(source.instanceId);
        const provides = provider?.entry.manifest.provides.some(
          (p) => p.capability === need.capability,
        );
        if (!provider || !provides || provider.id === self) {
          throw new ServiceError(
            400,
            "invalid_requirement",
            `${need.capability}: this service does not provide it`,
          );
        }
        links[need.capability] = provider.id;
        continue;
      }
      const values: Record<string, string> = {};
      for (const field of need.fields) {
        const value = source.values[field.key] ?? "";
        if (!isAcceptedValue(value) || (field.required === true && value.trim() === "")) {
          throw new ServiceError(
            400,
            "invalid_requirement",
            `${need.capability}.${field.key}: is not valid`,
          );
        }
        values[field.key] = value;
      }
      external[need.capability] = values;
    }
    return { links, external };
  }

  /**
   * The name of a new container, and so of its volumes. Data that cannot be
   * rebuilt and that an uninstalled instance left is never taken silently: on
   * another dongle, the wrong Zigbee network would come back.
   */
  private async pickContainerName(
    entry: ServiceCatalogEntry,
    keptData: string | undefined,
  ): Promise<string> {
    const prefix = (await this.docker.self())?.compose?.projectName ?? "sowel";
    const taken = new Set(this.store.list().map((i) => i.containerName));
    const kept = entry.manifest.preciousData ? await this.keptData(entry, taken) : [];
    if (kept.length > 0 && keptData === undefined) {
      throw new ServiceError(
        409,
        "kept_data",
        `Data of an uninstalled ${entry.name} was kept: reuse it or start anew`,
        undefined,
        { kept },
      );
    }
    let name: string;
    if (keptData !== undefined && keptData !== "new") {
      if (!kept.some((k) => k.containerName === keptData)) {
        throw new ServiceError(400, "unknown_kept_data", "This data is not there any more");
      }
      name = keptData;
    } else {
      for (const { containerName } of kept) taken.add(containerName);
      name = `${prefix}-${entry.id}`;
      for (let n = 2; taken.has(name); n++) name = `${prefix}-${entry.id}-${n}`;
    }
    const existing = await this.docker.inspect(name);
    if (existing) {
      throw new ServiceError(
        409,
        "container_name_taken",
        `A container named ${name} already exists, and Sowel did not create it`,
      );
    }
    return name;
  }

  /** What uninstalled instances of a service left, by the container it was for. */
  private async keptData(entry: ServiceCatalogEntry, taken: Set<string>): Promise<KeptData[]> {
    const volumes = await this.docker.listVolumes({
      [LABEL_SOWEL_ID]: this.deps.sowelId,
      [LABEL_SERVICE]: entry.id,
    });
    const kept = new Map<string, KeptData>();
    for (const volume of volumes) {
      const suffix = entry.manifest.volumes
        .map((v) => volumeName("", v.name))
        .find((end) => volume.name.endsWith(end));
      if (!suffix) continue;
      const containerName = volume.name.slice(0, -suffix.length);
      if (!taken.has(containerName)) {
        kept.set(containerName, {
          containerName,
          name: volume.labels[LABEL_NAME] ?? containerName,
          ...(volume.createdAt ? { createdAt: volume.createdAt } : {}),
        });
      }
    }
    // Docker lists them in any order: the form must not change under one's eyes.
    return [...kept.values()].sort(
      (a, b) =>
        (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
        a.containerName.localeCompare(b.containerName),
    );
  }

  /** The Docker network of the services, with Sowel on it when it can be. */
  private async placement(): Promise<ServicePlacement> {
    const self = await this.docker.self();
    this.learnHost(self);
    const labels = { [LABEL_MANAGED]: "true", [LABEL_SOWEL_ID]: this.deps.sowelId };
    if (!self || self.networkMode === "host") {
      await this.docker.ensureNetwork(SERVICES_NETWORK, labels);
      return { network: SERVICES_NETWORK, loopbackPorts: true };
    }
    const named = self.networks.filter(
      (n) => !DOCKER_OWN_NETWORKS.includes(n) && n !== SERVICES_NETWORK,
    );
    const compose = self.compose ? `${self.compose.projectName}_default` : null;
    const shared = named.find((n) => n === compose) ?? named[0];
    if (shared) return { network: shared, loopbackPorts: false };
    // Docker's default bridge resolves no names: use a network of our own.
    await this.docker.ensureNetwork(SERVICES_NETWORK, labels);
    await this.docker.connectNetwork(SERVICES_NETWORK, self.id);
    return { network: SERVICES_NETWORK, loopbackPorts: false };
  }

  private async checkDevice(instance: ServiceInstance): Promise<void> {
    const wanted = this.devicesOf(instance);
    if (wanted.length === 0) return;
    const present = await this.serialDevices();
    const missing = wanted.find((path) => !present.some((device) => device.path === path));
    if (missing) {
      throw new ServiceError(409, "device_missing", `${missing} is not plugged in`);
    }
  }

  private devicesOf(instance: ServiceInstance): string[] {
    return instance.entry.manifest.inputs
      .filter((input) => input.type === "serial")
      .map((input) => instance.inputs[input.key])
      .filter(isSerialDevicePath);
  }

  /**
   * Refuse a port something already listens on, before creating anything.
   * Asked to the host through the network's gateway; where that says nothing
   * (Docker Desktop), Docker itself refuses at the start.
   */
  private async checkPublishedPorts(
    entry: ServiceCatalogEntry,
    inputs: ServiceInstance["inputs"],
  ): Promise<void> {
    const self = await this.docker.self();
    const host = self && self.networkMode !== "host" ? self.gateway : "127.0.0.1";
    if (!host) return;
    for (const { publish, protocol } of entry.manifest.ports) {
      if (!publish || protocol !== "tcp" || inputs[publish.input] !== true) continue;
      const taken = await new Promise<boolean>((resolvePromise) => {
        const socket = connect({ host, port: publish.hostPort, timeout: 1_000 });
        const answer = (value: boolean) => {
          socket.destroy();
          resolvePromise(value);
        };
        socket.once("connect", () => answer(true));
        socket.once("timeout", () => answer(false));
        socket.once("error", () => answer(false));
      });
      if (taken) {
        throw new ServiceError(
          409,
          "port_taken",
          `Port ${publish.hostPort} is already used on this machine`,
          undefined,
          { port: publish.hostPort },
        );
      }
    }
  }

  /** One free port of 127.0.0.1 per service port, kept for good. */
  private async allocateHostPorts(entry: ServiceCatalogEntry): Promise<Record<string, number>> {
    const ports: Record<string, number> = {};
    const used = new Set(this.store.list().flatMap((i) => Object.values(i.hostPorts)));
    for (const { port, publish } of entry.manifest.ports) {
      let free: number;
      do {
        free = await new Promise<number>((resolvePromise, rejectPromise) => {
          const server = createServer();
          server.once("error", rejectPromise);
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            server.close(() =>
              resolvePromise(typeof address === "object" && address ? address.port : 0),
            );
          });
        });
      } while (used.has(free) || free === publish?.hostPort);
      used.add(free);
      ports[String(port)] = free;
    }
    return ports;
  }

  private async pull(
    instanceId: string,
    operation: ServiceOperation,
    entry: ServiceCatalogEntry,
  ): Promise<void> {
    // The entry comes from the database, which a restored backup may have written.
    const errors = validateCatalogEntry(entry);
    if (errors.length > 0) {
      throw new ServiceError(409, "manifest_refused", `Service refused: ${errors[0]}`);
    }
    const ref = imageRef(entry, entry.digest);
    if (await this.docker.hasImage(ref)) return;
    try {
      await this.docker.pull(ref, (percent) => {
        this.eventBus.emit({
          type: "service.operation.progress",
          instanceId,
          operation,
          step: "pull",
          status: "running",
          percent,
        });
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw new ServiceError(503, "download_failed", why, { cause: err });
    }
  }

  private async prepareVolumes(instance: ServiceInstance, created: string[]): Promise<void> {
    for (const volume of instance.entry.manifest.volumes) {
      const name = volumeName(instance.containerName, volume.name);
      const existing = await this.docker.inspectVolume(name);
      if (existing) {
        const mine =
          existing.labels[LABEL_SOWEL_ID] === this.deps.sowelId &&
          existing.labels[LABEL_SERVICE] === instance.serviceId;
        if (!mine) {
          throw new ServiceError(
            409,
            "volume_taken",
            `A volume named ${name} already exists, and Sowel did not create it`,
          );
        }
        this.logger.info({ volume: name }, "Data of a previous install found, reused");
        continue;
      }
      await this.docker.createVolume(name, {
        ...instanceLabels(this.deps.sowelId, instance),
        [LABEL_NAME]: instance.name,
      });
      created.push(name);
    }
    this.store.update(instance.id, { hasData: true });
  }

  /** Refuse to start on empty volumes a service whose data is gone. */
  private async requireData(instance: ServiceInstance): Promise<void> {
    const { manifest } = instance.entry;
    if (!manifest.preciousData || !instance.hasData) return;
    for (const volume of manifest.volumes) {
      const name = volumeName(instance.containerName, volume.name);
      if (!(await this.docker.inspectVolume(name))) {
        throw new ServiceError(409, "data_lost", `Its data is gone: the volume ${name} is missing`);
      }
    }
  }

  private async createContainer(
    instance: ServiceInstance,
    placement: ServicePlacement,
  ): Promise<void> {
    const { manifest } = instance.entry;
    const sowelUrl = manifest.sowelApi ? await this.sowelUrl(manifest) : undefined;
    const values = templateValues(
      instance,
      this.capabilitiesFor(instance),
      (port) => `${instance.containerName}:${port}`,
      manifest,
      sowelUrl,
      this.sowelToken(instance),
    );
    const tokenId = this.require(instance.id).secrets[SOWEL_TOKEN_ID];
    const spec = buildContainerSpec({
      manifest,
      image: imageRef(instance.entry, instance.entry.digest),
      instance,
      sowelId: this.deps.sowelId,
      values,
      placement,
    });
    if (tokenId) spec.Labels = { ...spec.Labels, [LABEL_TOKEN_ID]: tokenId };
    const id = await this.docker.createContainer(spec);
    const files = [];
    for (const file of buildFiles(manifest, values)) {
      if (file.seed && (await this.docker.readFile(id, file.path)) !== null) continue;
      files.push(file);
    }
    await this.docker.putFiles(id, files);
  }

  /**
   * The assistant token of a service whose templates ask for one (spec 269): the
   * one it holds while it works, else a new one once the old is revoked.
   */
  private sowelToken({ id, name, entry }: ServiceInstance): string | undefined {
    const wanted = wantsToken(entry.manifest);
    const held = this.require(id).secrets[SOWEL_TOKEN];
    if (wanted && held && this.deps.tokens?.holdsAssistantToken(held)) return held;
    this.revokeToken(id);
    if (!wanted) return undefined;
    const owner = this.deps.tokens?.assistantTokenOwner(this.actor);
    if (!owner) {
      throw new ServiceError(409, "no_token_owner", "No active administrator to own its API token");
    }
    const { token, id: tokenId } = this.deps.tokens!.createAssistantToken(
      owner,
      `service: ${name}`,
    );
    this.store.update(id, {
      secrets: {
        ...this.require(id).secrets,
        [SOWEL_TOKEN]: token,
        [SOWEL_TOKEN_ID]: tokenId,
        [SOWEL_TOKEN_USER]: owner,
      },
    });
    return token;
  }

  private revokeToken(id: string): void {
    const secrets = this.store.get(id)?.secrets;
    if (!secrets?.[SOWEL_TOKEN_ID]) return;
    this.deps.tokens?.deleteApiToken(secrets[SOWEL_TOKEN_ID], secrets[SOWEL_TOKEN_USER]);
    this.store.update(id, { secrets: serviceSecrets(secrets) });
  }

  /** Was this container made with the token the instance holds now? */
  private hasItsToken(id: string, inspect: Pick<Dockerode.ContainerInspectInfo, "Config">) {
    return inspect.Config.Labels?.[LABEL_TOKEN_ID] === this.require(id).secrets[SOWEL_TOKEN_ID];
  }

  /**
   * A restored database may be older than a container left in place: the token it
   * was given is then unknown here, and one revoked since may be valid again.
   * That one is revoked, and the container made again with a new one.
   *
   * A token somebody deleted is another matter: it is replaced at the next start
   * asked for, not behind their back.
   */
  private async renewTokens(): Promise<void> {
    for (const instance of this.store.list()) {
      const { id, containerName, entry, rollback, stateReason } = instance;
      // Cut short, it waits for the admin's Retry, which makes a new container.
      if (!wantsToken(entry.manifest) || rollback || stateReason === "interrupted") continue;
      try {
        const inspect = await this.docker.inspect(containerName);
        if (!inspect || !this.owns(inspect, instance) || this.busy.has(id)) continue;
        if (this.hasItsToken(id, inspect)) continue;
        // Its token would be revoked, and the new container refused.
        if (this.stopping) return;
        this.logger.warn({ instanceId: id }, "Service with an unknown token, container made again");
        this.revokeToken(id);
        await (
          await this.recreate(id)
        ).done;
      } catch (err) {
        this.logger.error({ err, instanceId: id }, "Token of a service not renewed");
      }
    }
  }

  /** Settings from elsewhere, with the token the instance holds now. */
  private withToken(id: string, secrets: Record<string, string>): Record<string, string> {
    return { ...serviceSecrets(secrets), ...sowelSecrets(this.require(id).secrets) };
  }

  /** How a container of this service reaches Sowel's API (spec 240), or why it cannot. */
  private async sowelUrl(manifest: ServiceManifest): Promise<string> {
    const apiPort = this.deps.sowelPort ?? 3000;
    const unreachable = (why: string) => new ServiceError(409, "sowel_unreachable", why);
    const self = await this.docker.self();
    this.learnHost(self);
    if (manifest.network === "host") {
      // The host's own loopback: Sowel's published port, or its port when it is on the host network.
      if (!self || self.networkMode === "host") return `http://127.0.0.1:${apiPort}`;
      const published = self.publishedPorts.find(
        (p) => p.protocol === "tcp" && p.container === apiPort && onLoopback(p.hostIp),
      );
      if (!published) {
        throw unreachable(`Sowel's port ${apiPort} is not published on the host's loopback`);
      }
      return `http://127.0.0.1:${published.host}`;
    }
    if (!self) throw unreachable("Sowel is not in Docker: no address to give");
    // On the host network Sowel is on none of the services' networks: its name means nothing to them.
    if (self.networkMode === "host" || !self.name) {
      throw unreachable("Sowel is on the host network: a bridge service cannot reach it by name");
    }
    return `http://${self.name}:${apiPort}`;
  }

  /** The values of everything an instance requires, seen from a service. */
  private capabilitiesFor(instance: ServiceInstance): Record<string, Record<string, string>> {
    const values: Record<string, Record<string, string>> = { ...instance.external };
    for (const [capability, providerId] of Object.entries(this.store.requiresOf(instance.id))) {
      values[capability] = this.provided(providerId, capability, "service");
    }
    return values;
  }

  /**
   * The values an instance gives for a capability. Services reach each other by
   * container name; Sowel too, unless it is not on their network.
   */
  provided(
    instanceId: string,
    capability: string,
    consumer: "service" | "sowel",
  ): Record<string, string> {
    const instance = this.require(instanceId);
    const { manifest } = instance.entry;
    const provide = manifest.provides.find((p) => p.capability === capability);
    if (!provide) throw new ServiceError(400, "invalid_requirement", `${capability}: not provided`);
    const address = (port: number): string =>
      consumer === "service"
        ? `${instance.containerName}:${port}`
        : this.addressForSowel(instance, port);
    const values = templateValues(instance, this.capabilitiesFor(instance), address, manifest);
    return Object.fromEntries(
      Object.entries(provide.values).map(([key, text]) => [key, fillTemplate(text, values)]),
    );
  }

  /**
   * The host as Sowel sees it: its network's gateway, or itself on the host
   * network. A bridge network without a gateway gives none: there, 127.0.0.1
   * is Sowel's own container.
   */
  private learnHost(self: Awaited<ReturnType<DockerHost["self"]>>): void {
    this.hostAddress = self && self.networkMode !== "host" ? self.gateway : "127.0.0.1";
  }

  private async refreshHost(): Promise<void> {
    try {
      this.learnHost(await this.docker.self());
    } catch (err) {
      this.logger.warn({ err }, "Could not learn how Sowel reaches the host");
    }
  }

  private addressForSowel(instance: ServiceInstance, port: number): string {
    // A host-network container has no name on Docker's DNS and binds no port.
    if (instance.entry.manifest.network === "host") {
      if (this.hostAddress === null) {
        void this.refreshHost();
        throw new ServiceError(
          503,
          "host_unknown",
          "Sowel does not know yet how to reach the host",
        );
      }
      return `${this.hostAddress}:${port}`;
    }
    const bound = instance.hostPorts[String(port)];
    if (!bound) return `${instance.containerName}:${port}`;
    const publish = instance.entry.manifest.ports.find((p) => p.port === port)?.publish;
    const open = publish && instance.inputs[publish.input] === true;
    return `127.0.0.1:${open ? publish.hostPort : bound}`;
  }

  /** Where the web interface of an instance answers, for Sowel's proxy (FR11). */
  uiTarget(id: string): {
    address: string;
    websocket: boolean;
    token: string | null;
    imageOrigins: string[];
  } {
    const instance = this.require(id);
    const { ui } = instance.entry.manifest;
    if (this.deps.shadowMode) throw this.unavailable("shadow");
    if (!ui) throw new ServiceError(404, "no_ui", "This service has no web interface");
    return {
      address: this.addressForSowel(instance, ui.port),
      websocket: ui.websocket,
      token: ui.tokenSecret ? (instance.secrets[ui.tokenSecret] ?? null) : null,
      imageOrigins: ui.imageOrigins ?? [],
    };
  }

  private async startContainer(instance: ServiceInstance): Promise<void> {
    this.restarts.clear(instance.id);
    if (wantsToken(instance.entry.manifest)) {
      const made = await this.docker.inspect(instance.containerName);
      const held = this.require(instance.id).secrets[SOWEL_TOKEN];
      const works =
        made &&
        this.hasItsToken(instance.id, made) &&
        this.deps.tokens?.holdsAssistantToken(held ?? "");
      if (made && !works) {
        // Its environment and files are written once: only a new container gets another token.
        this.logger.warn({ instanceId: instance.id }, "Service token dead, container made again");
        this.revokeToken(instance.id);
        await this.remakeContainer(instance);
      }
    }
    await this.startOrExplain(instance);
    if (!hasClosedPort(await this.docker.inspect(instance.containerName))) return;
    // Only a new container opens it; the data are in the volumes.
    this.logger.warn({ instanceId: instance.id }, "Service port closed, container made again");
    await this.remakeContainer(instance);
    await this.startOrExplain(instance);
  }

  /** The same service in a new container, not started. */
  private async remakeContainer(instance: ServiceInstance): Promise<void> {
    const place = await this.placement();
    // Cut short from here, the container may lack its files: a restart of Sowel
    // must find it interrupted, not merely stopped.
    this.setState(instance.id, "updating", null);
    await this.removeOwnContainer(instance);
    await this.createContainer(instance, place);
  }

  private async startOrExplain(instance: ServiceInstance): Promise<void> {
    try {
      await this.docker.start(instance.containerName);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isDeviceMissing(message)) {
        throw new ServiceError(409, "device_missing", "Its USB device is not plugged in", {
          cause: err,
        });
      }
      if (/port is already allocated|address already in use/i.test(message)) {
        // "Bind for 0.0.0.0:1883 failed", "listen tcp4 0.0.0.0:1883", "[::]:1883".
        const port = /[\d\]]:(\d+)/.exec(message)?.[1];
        throw new ServiceError(
          409,
          "port_taken",
          "A port it needs is already used",
          { cause: err },
          port ? { port: Number(port) } : undefined,
        );
      }
      throw err;
    }
  }

  private async waitHealthy(instance: ServiceInstance): Promise<void> {
    const { startTimeoutS } = instance.entry.manifest.health;
    const deadline = Date.now() + startTimeoutS * 1000;
    let why = `not ready after ${startTimeoutS} s`;
    for (;;) {
      const inspect = await this.docker.inspect(instance.containerName);
      const { state } = deriveState(inspect, false);
      if (state === "running") return;
      if (state === "needs_attention") {
        throw new ServiceError(409, "device_missing", "Its USB device is not plugged in");
      }
      if (state === "missing") throw new Error("its container was removed meanwhile");
      if ((inspect?.RestartCount ?? 0) >= MAX_RESTARTS_AT_START) {
        why = "it stops as soon as it starts";
        break;
      }
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, this.deps.healthPollMs ?? HEALTH_POLL_MS));
    }
    const container = (await this.docker.client()).getContainer(instance.containerName);
    const tail = await this.docker.logTail(container, this.hiddenTexts(instance.id));
    throw new ServiceError(409, "not_healthy", tail ? `${why}: ${tail}` : why);
  }

  // ── Everyday actions ──────────────────────────────────────

  /** The passwords and the token a service was given: its log may repeat them. */
  private hiddenTexts(id: string): string[] {
    const instance = this.require(id);
    const { [SOWEL_TOKEN]: token, ...others } = instance.secrets;
    const given = this.capabilitiesFor(instance);
    const required = instance.entry.manifest.requires.flatMap(({ capability, fields }) =>
      fields.filter((f) => f.secret).map((f) => given[capability]?.[f.key]),
    );
    return [token, ...Object.values(serviceSecrets(others)), ...required].filter(
      (text): text is string => (text?.length ?? 0) >= MIN_HIDDEN_LENGTH,
    );
  }

  startInstance(id: string, userId?: string): Promise<ServiceInstanceView> {
    const work = async (instance: ServiceInstance) => {
      this.store.update(id, { desired: "running" });
      await this.startContainer(instance);
    };
    return this.act(id, "start", work, userId);
  }

  stopInstance(id: string): Promise<ServiceInstanceView> {
    return this.act(id, "stop", async (instance) => {
      this.store.update(id, { desired: "stopped" });
      await this.docker.stop(instance.containerName);
      this.restarts.clear(id);
    });
  }

  restartInstance(id: string, userId?: string): Promise<ServiceInstanceView> {
    const work = async (instance: ServiceInstance) => {
      this.store.update(id, { desired: "running" });
      // Stop then start, so a missing device is told as it is for a start.
      await this.docker.stop(instance.containerName);
      await this.startContainer(instance);
    };
    return this.act(id, "restart", work, userId);
  }

  private act(
    id: string,
    action: string,
    work: (instance: ServiceInstance) => Promise<void>,
    userId?: string,
  ): Promise<ServiceInstanceView> {
    return this.track(this.runAction(id, action, work, userId));
  }

  private async runAction(
    id: string,
    action: string,
    work: (instance: ServiceInstance) => Promise<void>,
    userId?: string,
  ): Promise<ServiceInstanceView> {
    const instance = this.require(id);
    this.requireDocker();
    this.requireSettled(instance);
    this.requireNotStopping();
    const release = this.docker.lock.acquire(`${instance.name} ${action}`);
    this.busy.add(id);
    // A start can make the container again, and its token with it.
    this.actor = userId ?? null;
    this.undone.delete(id);
    try {
      await this.requireOwnContainer(instance);
      await work(instance);
    } finally {
      this.busy.delete(id);
      this.actor = null;
      release();
      await this.refresh(id);
    }
    return this.get(id);
  }

  /** New name, inputs or sources: the container is replaced, its data kept. */
  async reconfigure(
    id: string,
    request: ReconfigureRequest,
    userId?: string,
  ): Promise<StartedOperation> {
    const instance = this.require(id);
    this.requireDocker();
    if (instance.rollback) this.requireSettled(instance);
    const { entry } = instance;
    const name =
      request.name === undefined ? instance.name : this.checkName(request.name, instance.id);
    const inputs = resolveInputs(entry.manifest, { ...instance.inputs, ...request.inputs });
    this.checkUnique(entry, inputs, id);
    const links = this.store.requiresOf(id);
    const resolved = request.requires
      ? this.resolveRequires(entry, request.requires, id)
      : { links, external: instance.external };

    // The name alone is Sowel's own: nothing to stop for it.
    const same = (a: object, b: object) => isDeepStrictEqual(a, b);
    const onlyName =
      same(inputs, instance.inputs) &&
      same(resolved.links, links) &&
      same(resolved.external, instance.external) &&
      !JSON.stringify(entry.manifest).includes("instance.name");
    if (onlyName) {
      this.store.update(id, { name });
      return { instance: this.get(id), done: Promise.resolve(), failure: Promise.resolve(null) };
    }

    return this.operate(id, "reconfigure", `${instance.name} reconfigure`, {
      by: userId,
      undoes: true,
      before: () => this.setState(id, "updating", null),
      work: async (step) => {
        const given = this.givenToServices(id);
        const next: Settings = {
          name,
          entry,
          inputs,
          external: resolved.external,
          secrets: instance.secrets,
        };
        const state = await this.replace(
          instance,
          next,
          step,
          async () => {
            const opened = { ...instance, ...next };
            await this.checkDevice(opened);
            const newlyPublished = Object.fromEntries(
              Object.entries(inputs).map(([key, value]) => [
                key,
                value === instance.inputs[key] ? false : value,
              ]),
            );
            await this.checkPublishedPorts(entry, newlyPublished);
          },
          resolved.links,
        );
        if (!same(given, this.givenToServices(id))) await this.pushToConsumers(id, step);
        await this.pushToPlugins(id, step, { links, external: instance.external });
        return state;
      },
    });
  }

  /**
   * Move an instance to the catalog's version (FR9). Its data is copied first,
   * once it is stopped: a new version may rewrite them in a form the previous
   * one does not read, and going back would then start on nothing it knows.
   */
  async update(
    id: string,
    request: UpdateRequest = {},
    userId?: string,
  ): Promise<StartedOperation> {
    const instance = this.require(id);
    this.requireDocker();
    this.requireSettled(instance);
    if (instance.rollback) {
      // A second copy would replace the one its last update can go back to.
      throw new ServiceError(409, "update_unproven", "Start it once before updating it again");
    }
    // Its data can only be copied through its container.
    await this.requireOwnContainer(instance);
    await this.requireData(instance);
    const entry = this.updateOf(instance);
    if (!entry) throw new ServiceError(409, "up_to_date", "There is no newer version");
    const { architecture } = await this.availability();
    if (architecture && !entry.architectures.includes(architecture)) {
      throw new ServiceError(409, "architecture", `Not available for ${architecture}`);
    }
    // What the new version no longer asks is dropped; what it newly requires
    // comes with the request, and is refused here, before anything stops.
    const known = new Set(entry.manifest.inputs.map((input) => input.key));
    const inputs = resolveInputs(entry.manifest, {
      ...Object.fromEntries(Object.entries(instance.inputs).filter(([key]) => known.has(key))),
      ...request.inputs,
    });
    this.checkUnique(entry, inputs, id);
    const links = this.store.requiresOf(id);
    const sources: Record<string, ServiceRequirementSource> = { ...request.requires };
    for (const { capability } of entry.manifest.requires) {
      if (sources[capability]) continue;
      const provider = links[capability];
      const values = instance.external[capability];
      if (provider) sources[capability] = { kind: "instance", instanceId: provider };
      else if (values) sources[capability] = { kind: "external", values };
    }
    const resolved = this.resolveRequires(entry, sources, id);

    return this.operate(id, "update", `${instance.name} update`, {
      by: userId,
      undoes: true,
      before: () => this.setState(id, "updating", null),
      work: async (step) => {
        const given = this.givenToServices(id);
        const next: Settings = {
          name: instance.name,
          entry,
          inputs,
          external: resolved.external,
          secrets: generateSecrets(entry.manifest, instance.secrets),
        };
        const state = await this.replace(
          instance,
          next,
          step,
          () => this.checkDevice({ ...instance, ...next }),
          resolved.links,
          "update",
        );
        const { rollback } = this.require(id);
        if (state === "running") await this.commitUpdate(id);
        else if (rollback) this.store.update(id, { rollback: { ...rollback, unproven: true } });
        if (!isDeepStrictEqual(given, this.givenToServices(id))) {
          await this.pushToConsumers(id, step);
        }
        await this.pushToPlugins(id, step, { links, external: instance.external });
        return state;
      },
    });
  }

  /** The catalog entry an instance can move to, or null. */
  private updateOf(instance: ServiceInstance): ServiceCatalogEntry | null {
    const latest = this.catalog.get(instance.serviceId);
    return latest &&
      this.catalog.isCompatible(latest) &&
      isNewerVersion(latest.version, instance.entry.version)
      ? latest
      : null;
  }

  /** Free the disk of an image no instance runs or could go back to. */
  private async dropImage(entry: ServiceCatalogEntry | null): Promise<void> {
    if (!entry) return;
    const ref = imageRef(entry, entry.digest);
    const used = this.store
      .list()
      .flatMap((i) => [i.entry, i.previousEntry, i.rollback?.entry])
      .some((e) => e && imageRef(e, e.digest) === ref);
    if (!used) await this.docker.removeImage(ref);
  }

  // ── Backup and restore ────────────────────────────────────

  /** For Sowel's backup. Reads only, so it takes no lock: a self-update holds it. */
  async exportData(dir: string): Promise<ServiceExport[]> {
    const report: ServiceExport[] = [];
    for (const instance of this.store.list()) {
      const { id, name, containerName } = instance;
      const { backup } = instance.entry.manifest;
      const leave = (left: ServiceExport["left"]) => report.push({ id, name, files: [], left });
      const folder = instanceFolder(dir, id);
      const waiting = existsSync(this.restoreOf(id));
      if (backup === false) {
        leave("not_saved");
        continue;
      }
      if (!waiting && (this.deps.shadowMode || !this.docker.isAvailable())) {
        leave("no_container");
        continue;
      }
      if (this.busy.has(id) && !waiting && !instance.rollback) {
        leave("busy");
        continue;
      }
      try {
        // The good data are not in the container: still to be put there by a
        // restore, or copied before an update that is not known to work.
        const copy = waiting ? this.restoreOf(id) : instance.rollback ? this.snapshotOf(id) : null;
        if (copy) {
          await copyServiceData(copy, folder, MAX_BACKUP_BYTES);
          report.push({ id, name, files: await readdir(folder), left: null });
          continue;
        }
        const inspect = await this.docker.inspect(containerName);
        if (!inspect || !this.owns(inspect, instance)) {
          leave("no_container");
          continue;
        }
        await saveServiceData(this.docker, inspect.Id, backup, folder, MAX_BACKUP_BYTES);
        report.push({ id, name, files: await readdir(folder), left: null });
      } catch (err) {
        this.logger.warn({ err, instanceId: id }, "Data of a service not saved");
        leave(err instanceof ServiceDataTooLargeError ? "too_large" : "failed");
      }
    }
    return report;
  }

  private restoreOf(id: string): string {
    return instanceFolder(this.deps.restoreDir, id);
  }

  /**
   * After a restored backup: make again the instances this machine does not
   * have. One whose container or volume is here keeps the data it has, which is
   * newer than the archive's.
   */
  private async restoreAll(): Promise<void> {
    if (!existsSync(this.deps.restoreDir)) return;
    let left = false;
    for (const instance of this.store.list()) {
      try {
        if (!this.restoreStarted(instance.id) && (await this.isHere(instance))) {
          await this.keepWhatIsHere(instance);
          await rm(this.restoreOf(instance.id), { recursive: true, force: true });
          continue;
        }
        const { done } = this.restore(instance);
        await done;
        left ||= existsSync(this.restoreOf(instance.id));
      } catch (err) {
        left = true;
        this.logger.error({ err, instanceId: instance.id }, "Service not restored");
      }
    }
    // What failed waits for the admin's Retry, or for the next boot.
    if (!left) await rm(this.deps.restoreDir, { recursive: true, force: true });
  }

  /**
   * Written before a restore makes its first volume, and taken away once the
   * data is in: in between, what is in Docker is half done, not the machine's.
   */
  private startedMark(id: string): string {
    return `${this.restoreOf(id)}.started`;
  }

  private restoreStarted(id: string): boolean {
    return existsSync(this.startedMark(id));
  }

  /** The mark first: a copy without it is an old one, dropped at the next boot. */
  private async forgetRestore(id: string): Promise<void> {
    await rm(this.startedMark(id), { force: true });
    await rm(this.restoreOf(id), { recursive: true, force: true });
  }

  /**
   * The restored row meets a container that went on since the backup: the
   * version it runs is the one its data is for, and an update the backup caught
   * half way is long over. Its snapshot would bring old data back.
   */
  private async keepWhatIsHere(instance: ServiceInstance): Promise<void> {
    const inspect = await this.docker.inspect(instance.containerName);
    const entry = (inspect && this.entryOf(inspect, instance.id)) || instance.entry;
    this.store.update(instance.id, { entry, rollback: null });
    // `error` was that of the operation cut short in the backup.
    if (instance.stateReason === "interrupted") this.setState(instance.id, "stopped", null);
  }

  /** The catalog entry a container was made from, as its label says. */
  private entryOf(
    inspect: Pick<Dockerode.ContainerInspectInfo, "Config">,
    instanceId: string,
  ): ServiceCatalogEntry | null {
    const label = inspect.Config.Labels?.[LABEL_ENTRY];
    try {
      const own: unknown = label ? JSON.parse(label) : null;
      if (own && validateCatalogEntry(own).length === 0) return own as ServiceCatalogEntry;
    } catch (err) {
      this.logger.warn({ err, instanceId }, "Version of a container not read");
    }
    return null;
  }

  private async isHere(instance: ServiceInstance): Promise<boolean> {
    const inspect = await this.docker.inspect(instance.containerName);
    if (inspect && this.owns(inspect, instance)) return true;
    for (const volume of instance.entry.manifest.volumes) {
      const found = await this.docker.inspectVolume(
        volumeName(instance.containerName, volume.name),
      );
      if (found?.labels[LABEL_INSTANCE] === instance.id) return true;
    }
    return false;
  }

  /** What a restore that did not end left: its container and its volumes. */
  private async removeHalfRestored(instance: ServiceInstance): Promise<void> {
    await this.removeOwnContainer(instance);
    for (const volume of instance.entry.manifest.volumes) {
      const name = volumeName(instance.containerName, volume.name);
      const found = await this.docker.inspectVolume(name);
      if (found?.labels[LABEL_INSTANCE] === instance.id) await this.docker.removeVolume(name);
    }
  }

  private restore(given: ServiceInstance, userId?: string): StartedOperation {
    const { id, rollback } = given;
    if (rollback) {
      // Saved in the middle of an update, with the data from before it.
      const { name, entry, inputs, secrets, external, links } = rollback;
      this.store.update(id, {
        name,
        entry,
        inputs,
        secrets: this.withToken(id, secrets),
        external,
        rollback: null,
      });
      this.store.setRequires(id, links);
    }
    const instance = this.require(id);
    const { backup, preciousData } = instance.entry.manifest;
    return this.operate(id, "restore", `${instance.name} restore`, {
      by: userId,
      before: () => this.setState(id, "installing", null),
      work: async (step) => {
        const created: string[] = [];
        const folder = this.restoreOf(id);
        const hasCopy = existsSync(folder);
        let marked = false;
        try {
          const place = await step("check", async () => {
            const inspect = await this.docker.inspect(instance.containerName);
            if (inspect && !this.owns(inspect, instance)) throw this.foreignContainer(instance);
            // Read to its end before anything is made or removed.
            if (backup && hasCopy) await checkServiceData(backup, folder);
            if (this.restoreStarted(id)) {
              await this.removeHalfRestored(instance);
              await rm(this.startedMark(id), { force: true });
            }
            // Zigbee2MQTT on an empty volume would form a network of its own.
            if (preciousData && instance.hasData && !hasCopy) {
              throw new ServiceError(409, "data_lost", "Its data is not in the backup");
            }
            const where = await this.placement();
            // Those of the other machine mean nothing here.
            const hostPorts = where.loopbackPorts
              ? await this.allocateHostPorts(instance.entry)
              : {};
            this.store.update(id, { hostPorts });
            return where;
          });
          await step("pull", () => this.pull(id, "restore", instance.entry));
          await step("prepare", async () => {
            if (hasCopy) await writeFile(this.startedMark(id), "");
            marked = hasCopy;
            await this.prepareVolumes(this.require(id), created);
            if (created.length < instance.entry.manifest.volumes.length) {
              // Kept from another instance: two networks must not be mixed.
              throw new ServiceError(409, "volume_taken", "Its volume holds other data");
            }
          });
          await step("create", async () => {
            await this.createContainer(this.require(id), place);
            if (backup && hasCopy) {
              await loadServiceData(this.docker, instance.containerName, backup, folder);
            }
          });
        } catch (err) {
          // Nothing half restored: the next try starts from the archive again.
          try {
            await this.removeOwnContainer(instance);
            for (const volume of created) await this.docker.removeVolume(volume);
            // Left behind, it would have the next try remove a volume not its own.
            if (marked) await rm(this.startedMark(id), { force: true });
          } catch (cleanupErr) {
            this.logger.error({ err: cleanupErr, instanceId: id }, "Failed restore not cleaned up");
          }
          throw err;
        }
        await this.forgetRestore(id);
        await this.pushToPlugins(id, step);
        if (instance.desired === "stopped") return "stopped";
        // From here the data is in place. A dongle not plugged in is told as
        // for any start, and waits for the admin.
        await step("start", () => this.startContainer(instance));
        await step("health", () => this.waitHealthy(instance));
        return "running";
      },
    });
  }

  private snapshotOf(id: string): string {
    return instanceFolder(this.deps.snapshotDir, id);
  }

  /** Make the container of an instance again: it was removed, or never made. */
  async recreate(
    id: string,
    options: { newData?: boolean } = {},
    userId?: string,
  ): Promise<StartedOperation> {
    const instance = this.require(id);
    this.requireDocker();
    if (options.newData) {
      return this.operate(id, "reconfigure", `${instance.name} recreate`, {
        by: userId,
        before: () => this.setState(id, "updating", null),
        work: async (step) => {
          // Gives up the copies, and stays on the current version. Only here,
          // under the lock: a refused request must leave them.
          this.store.update(id, { rollback: null, hasData: false });
          await this.forgetRestore(id);
          return this.replace(instance, instance, step, () => this.checkDevice(instance));
        },
      });
    }
    if (instance.rollback) {
      return this.operate(id, "reconfigure", `${instance.name} recreate`, {
        by: userId,
        before: () => this.setState(id, "updating", null),
        work: async (step) => {
          const state = await step("create", () => this.goBack(id));
          if (state === "running") await step("health", () => this.waitHealthy(this.require(id)));
          return state;
        },
      });
    }
    // A restore that did not get to its end: the data still waits for it.
    if (
      existsSync(this.restoreOf(id)) &&
      (this.restoreStarted(id) || !(await this.docker.inspect(instance.containerName)))
    ) {
      return this.restore(instance, userId);
    }
    await this.requireData(instance);
    return this.operate(id, "reconfigure", `${instance.name} recreate`, {
      by: userId,
      before: () => this.setState(id, "updating", null),
      work: (step) => this.replace(instance, instance, step, () => this.checkDevice(instance)),
    });
  }

  /**
   * Replace an instance's container by one with other settings. When the new
   * one does not start, the previous settings and container come back, and the
   * failure is reported all the same.
   */
  protected async replace(
    current: ServiceInstance,
    next: Settings,
    step: Step,
    check: () => Promise<void>,
    links: Record<string, string> = this.store.requiresOf(current.id),
    operation: "reconfigure" | "update" = "reconfigure",
  ): Promise<ServiceState> {
    const previousLinks = this.store.requiresOf(current.id);
    const before = await this.docker.inspect(current.containerName);
    if (before && !this.owns(before, current)) throw this.foreignContainer(current);
    // An instance the admin stopped stays stopped with its new settings. With no
    // container to tell, or one never finished, it is what was asked for.
    const wasStopped =
      before && current.stateReason !== "interrupted"
        ? deriveState(before, false).state === "stopped"
        : current.desired === "stopped";

    const place = await step("check", async () => {
      await check();
      await this.requireData(this.require(current.id));
      return this.placement();
    });
    await step("pull", () => this.pull(current.id, operation, next.entry));

    try {
      if (operation === "update") {
        await step("backup", () => this.snapshot(current, previousLinks, wasStopped));
      }
      await step("create", () => this.put(current, next, links, place));
      if (wasStopped) return "stopped";
      const instance = this.require(current.id);
      await step("start", () => this.startContainer(instance));
      await step("health", () => this.waitHealthy(instance));
      return "running";
    } catch (err) {
      this.logger.warn({ err, instanceId: current.id }, "New settings failed, going back");
      try {
        const undo = operation === "update" && this.require(current.id).rollback;
        if (undo) await this.goBack(current.id);
        else {
          await this.put(current, current, previousLinks, place);
          if (!wasStopped) await this.startContainer(this.require(current.id));
        }
      } catch (rollbackErr) {
        this.logger.error({ err: rollbackErr, instanceId: current.id }, "Going back failed");
      }
      throw err;
    }
  }

  /** Write an instance's settings, and make its container with them. */
  private async put(
    current: Pick<ServiceInstance, "id" | "containerName">,
    settings: Settings,
    links: Record<string, string>,
    place: ServicePlacement,
    emptied: string[] = [],
  ): Promise<void> {
    this.store.update(current.id, {
      name: settings.name,
      entry: settings.entry,
      inputs: settings.inputs,
      secrets: this.withToken(current.id, settings.secrets),
      external: settings.external,
    });
    this.store.setRequires(current.id, links);
    if (place.loopbackPorts) {
      const { hostPorts } = this.require(current.id);
      const all = { ...(await this.allocateHostPorts(settings.entry)), ...hostPorts };
      this.store.update(current.id, { hostPorts: all });
    }
    const instance = this.require(current.id);
    await this.removeOwnContainer(instance);
    for (const volume of emptied) await this.docker.removeVolume(volume);
    await this.prepareVolumes(instance, []);
    await this.createContainer(instance, place);
  }

  /**
   * Stop a service and copy its data. From there to the end of the update, the
   * way back is in the database: Sowel may stop at any point.
   */
  private async snapshot(
    current: ServiceInstance,
    links: Record<string, string>,
    wasStopped: boolean,
  ): Promise<void> {
    const { backup } = current.entry.manifest;
    if (!wasStopped) await this.docker.stop(current.containerName);
    if (backup) {
      await mkdir(this.deps.snapshotDir, { recursive: true, mode: 0o700 });
      // On the disk of Sowel's own database, which must not be filled.
      const { bavail, bsize } = await statfs(this.deps.snapshotDir);
      const room = Math.max(0, bavail * bsize - DISK_MARGIN_BYTES);
      try {
        const folder = this.snapshotOf(current.id);
        await saveServiceData(this.docker, current.containerName, backup, folder, room);
      } catch (err) {
        if (!(err instanceof ServiceDataTooLargeError)) throw err;
        throw new ServiceError(409, "disk_full", "Not enough disk space to copy its data first", {
          cause: err,
        });
      }
    }
    const { name, entry, inputs, secrets, external } = current;
    this.store.update(current.id, {
      // Without the token: there is one live at a time, and going back keeps it.
      rollback: {
        name,
        entry,
        inputs,
        secrets: serviceSecrets(secrets),
        external,
        links,
        wasStopped,
      },
    });
  }

  /**
   * Undo an update: the previous version, on the data copied before it. Can be
   * run again from the start if it fails: the copy is only given up at the end.
   */
  private async goBack(id: string): Promise<ServiceState> {
    const instance = this.require(id);
    const { rollback } = instance;
    if (!rollback) throw new Error("no update to undo");
    const { backup, volumes } = rollback.entry.manifest;
    const place = await this.placement();
    // A volume copied whole starts empty again: a file the new version added
    // beside the old ones could be read with them.
    const emptied = backup
      ? volumes
          .filter((v) => backup.paths.includes(v.path))
          .map((v) => volumeName(instance.containerName, v.name))
      : [];
    if (backup) await checkServiceData(backup, this.snapshotOf(id));
    // The image may have been cleaned up meanwhile: before anything is removed.
    await this.pull(id, "reconfigure", rollback.entry);
    await this.put(instance, rollback, rollback.links, place, emptied);
    if (backup) {
      await loadServiceData(this.docker, instance.containerName, backup, this.snapshotOf(id));
    }
    this.store.update(id, { rollback: null });
    if (rollback.wasStopped) return "stopped";
    await this.startContainer(this.require(id));
    return "running";
  }

  /**
   * The plugins that read this one's values, or those of a service that takes
   * them from it, get them again. The wiring restarts only those it changes.
   */
  private async pushToPlugins(id: string, step: Step, before?: ServiceSources): Promise<void> {
    if (!this.wiring) return;
    const wiring = this.wiring;
    try {
      await step("wire", async () => {
        if (before) await wiring.follow(id, before);
        for (const instanceId of [id, ...this.consumersOf(id)]) await wiring.push(instanceId);
      });
    } catch (err) {
      this.logger.error({ err, instanceId: id }, "Plugins not given the new values");
    }
  }

  /** Everything an instance gives to the services that use it. */
  private givenToServices(id: string): Array<Record<string, string>> {
    return this.require(id).entry.manifest.provides.map((p) =>
      this.provided(id, p.capability, "service"),
    );
  }

  /**
   * Services that read this one's values get their container made again. One
   * that fails is told as a failed step: this instance did change, and the
   * others still have to follow.
   */
  private async pushToConsumers(id: string, step: Step): Promise<void> {
    for (const consumerId of this.consumersOf(id)) {
      const consumer = this.require(consumerId);
      this.busy.add(consumerId);
      try {
        await step("wire", async () => {
          // Without a container, it reads the new values when it is recreated.
          if (consumer.rollback || !(await this.docker.inspect(consumer.containerName))) return;
          this.setState(consumerId, "updating", null);
          await this.replace(
            consumer,
            consumer,
            (_, work) => work(),
            async () => {},
          );
        });
      } catch (err) {
        this.logger.error({ err, instanceId: consumerId }, "Service not given the new values");
      } finally {
        this.busy.delete(consumerId);
        await this.refresh(consumerId);
      }
    }
  }

  // ── Uninstalling ──────────────────────────────────────────

  async uninstall(
    id: string,
    options: { deleteData?: boolean; confirmName?: string } = {},
  ): Promise<StartedOperation> {
    const instance = this.require(id);
    this.requireDocker();
    const consumers = [
      ...this.consumersOf(id).map((c) => this.require(c).name),
      ...(this.wiring?.pluginsOf(id) ?? []),
    ];
    if (consumers.length > 0) {
      throw new ServiceError(409, "in_use", `Used by ${consumers.join(", ")}`);
    }
    const { manifest } = instance.entry;
    if (options.deleteData && manifest.preciousData && options.confirmName !== instance.name) {
      throw new ServiceError(400, "confirm_name", "Type the service's name to delete its data");
    }
    const operation = this.operate(id, "uninstall", `${instance.name} uninstall`, {
      before: () => this.leaving.add(id),
      work: async (step) => {
        await step("remove", async () => {
          await this.removeOwnContainer(instance);
          // Nothing uses it from here, whether or not the rest succeeds.
          this.revokeToken(id);
          if (options.deleteData) {
            for (const volume of manifest.volumes) {
              const name = volumeName(instance.containerName, volume.name);
              const existing = await this.docker.inspectVolume(name);
              if (existing?.labels[LABEL_SOWEL_ID] === this.deps.sowelId) {
                await this.docker.removeVolume(name);
              }
            }
          }
          this.store.delete(id);
          await rm(this.snapshotOf(id), { recursive: true, force: true });
          await this.forgetRestore(id);
        });
        this.restarts.clear(id);
        this.endAlarm(id, `${instance.name} was uninstalled`);
        this.eventBus.emit({ type: "service.removed", instanceId: id });
        return null;
      },
    });
    void operation.done.then(() => this.leaving.delete(id));
    return operation;
  }

  // ── Shared plumbing ───────────────────────────────────────

  /**
   * Run a long operation under the Docker lock. Returns once it has started;
   * its steps and its end go out as events. `work` answers the state the
   * instance ends in, or null when there is no instance any more.
   */
  private operate(
    id: string,
    operation: ServiceOperation,
    holder: string,
    run: {
      before?: () => void;
      work: (step: Step) => Promise<ServiceState | null>;
      /** The user who asked, if one did. */
      by?: string;
      /** A change asked for, put back when it fails: its page says so. */
      undoes?: boolean;
    },
  ): StartedOperation {
    this.requireNotStopping();
    const release = this.docker.lock.acquire(holder);
    this.busy.add(id);
    // One operation at a time under the lock: a field is enough.
    this.actor = run.by ?? null;
    let view: ServiceInstanceView;
    try {
      run.before?.();
      view = this.get(id);
    } catch (err) {
      this.busy.delete(id);
      this.actor = null;
      release();
      throw err;
    }

    const step: Step = async (name, work) => {
      const tell = (status: "running" | "done" | "failed", message?: string) =>
        this.eventBus.emit({
          type: "service.operation.progress",
          instanceId: id,
          operation,
          step: name,
          status,
          ...(message ? { message } : {}),
        });
      tell("running");
      try {
        const result = await work();
        tell("done");
        return result;
      } catch (err) {
        tell("failed", err instanceof Error ? err.message : String(err));
        throw err;
      }
    };

    this.undone.delete(id);
    const work = async () => {
      try {
        const state = await run.work(step);
        if (state) this.setState(id, state, null);
        this.logger.info(
          { instanceId: id, service: view.name, operation },
          "Service operation done",
        );
        return null;
      } catch (err) {
        this.logger.error({ err, instanceId: id, operation }, "Service operation failed");
        const reason = err instanceof ServiceError ? err.code : "failed";
        const attention = reason === "device_missing" || reason === "foreign_container";
        this.setState(id, attention ? "needs_attention" : "error", reason);
        const message = err instanceof Error ? err.message : String(err);
        if (run.undoes) {
          this.undone.set(id, { code: reason, message, at: new Date().toISOString() });
        }
        return {
          code: reason,
          message,
          ...(err instanceof ServiceError && err.details ? { details: err.details } : {}),
        };
      } finally {
        this.busy.delete(id);
        this.actor = null;
        release();
        await this.refresh(id);
      }
    };
    const failure = this.track(
      work().catch((err: unknown) => {
        if (!this.stopping) throw err;
        // Cut short by the shutdown, it ended on a closed database (#1652): the
        // next start finds it interrupted. Not a crash to report.
        this.logger.warn({ err, instanceId: id, operation }, "Service operation ended too late");
        return null;
      }),
    );
    return { instance: view, done: failure.then(() => undefined), failure };
  }

  private owns(
    inspect: Pick<Dockerode.ContainerInspectInfo, "Config">,
    instance: Pick<ServiceInstance, "id">,
  ): boolean {
    const labels = inspect.Config?.Labels ?? {};
    return (
      labels[LABEL_MANAGED] === "true" &&
      labels[LABEL_SOWEL_ID] === this.deps.sowelId &&
      labels[LABEL_INSTANCE] === instance.id
    );
  }

  private foreignContainer(instance: ServiceInstance): ServiceError {
    return new ServiceError(
      409,
      "foreign_container",
      `The container ${instance.containerName} was not created by Sowel`,
    );
  }

  /** Refuse to act on an instance whose last operation did not end. */
  private requireSettled(instance: ServiceInstance): void {
    if (
      instance.stateReason === "interrupted" ||
      (instance.rollback && !instance.rollback.unproven)
    ) {
      throw new ServiceError(409, "interrupted", "An operation was cut short: recreate it");
    }
  }

  private async requireOwnContainer(instance: ServiceInstance): Promise<void> {
    const inspect = await this.docker.inspect(instance.containerName);
    if (!inspect) {
      throw new ServiceError(409, "container_missing", "Its container was removed: recreate it");
    }
    if (!this.owns(inspect, instance)) throw this.foreignContainer(instance);
  }

  /** Remove the instance's container, by the id just checked. */
  private async removeOwnContainer(instance: ServiceInstance): Promise<void> {
    const inspect = await this.docker.inspect(instance.containerName);
    if (!inspect) return;
    if (!this.owns(inspect, instance)) {
      this.logger.warn({ container: instance.containerName }, "Not Sowel's container, left alone");
      return;
    }
    // Gives the service the time to write its data, which a forced removal does not.
    if (inspect.State.Running) await this.docker.stop(inspect.Id);
    await this.docker.remove(inspect.Id);
  }

  private require(id: string): ServiceInstance {
    const instance = this.store.get(id);
    if (!instance) throw new ServiceError(404, "unknown_instance", "Unknown service");
    return instance;
  }

  private requireDocker(): void {
    if (this.deps.shadowMode) throw this.unavailable("shadow");
    if (!this.docker.isAvailable()) throw this.unavailable("no_socket");
  }

  private unavailable(reason: ServiceAvailability["reason"]): ServiceError {
    return new ServiceError(
      503,
      `unavailable_${reason ?? "unknown"}`,
      reason === "shadow"
        ? "Services cannot be changed from a shadow instance"
        : "Docker is not available to Sowel",
    );
  }
}
