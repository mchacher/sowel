import { rmSync } from "node:fs";
import { resolve } from "node:path";
import type { Endpoint, ServerNode } from "@matter/main";
import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type {
  EngineEvent,
  EquipmentWithDetails,
  MatterFabricView,
  MatterStatus,
} from "../shared/types.js";
import type { BridgedEndpoint, MirroredState } from "./matter-endpoints.js";
import type { MatterExposureStore } from "./matter-exposure-store.js";
import { loadOrCreateCodes, qrSvg, writeNewCodes } from "./matter-codes.js";
import { loadMatterJs, quietRootEndpoint } from "./matter-runtime.js";
import { EquipmentOrderGateway } from "./equipment-gateway.js";
import {
  hasCoverPositionReading,
  mirroredAliases,
  readCoverPosition,
  readGateState,
  readOnOff,
  resolveCover,
  sowelToMatterPosition,
} from "./order-values.js";

// ============================================================
// Spec 236 — the Matter bridge: one matter.js ServerNode per Sowel instance,
// an Aggregator endpoint, and one bridged endpoint per exposed equipment.
//
// Sowel to Matter: `equipment.data.changed` and `equipment.status.changed`
// write attributes (state, reachable) and nothing else.
// Matter to Sowel: only the command handlers of `SowelOnOffServer` and
// `SowelCoveringServer` send orders, through `send()` below, as the source
// "Matter". The two directions never meet, so there is no loop to guard.
//
// Everything that touches the node (start, stop, reset, adding or closing an
// endpoint, writing an attribute) runs one after the other on a queue.
// ============================================================

export const MATTER_ENABLED_SETTING = "matter.enabled";

/** The cadence at which the pairing window is re-opened while nobody has paired (matter.js closes it after 48 h). */
const PAIRING_WINDOW_REFRESH_MS = 12 * 60 * 60 * 1000;

/** Controller vendors worth naming on the Matter page. */
const VENDOR_NAMES: Record<number, string> = {
  0x1217: "Amazon",
  0x1349: "Apple",
  0x6006: "Google",
  0x110a: "Samsung SmartThings",
};

export interface MatterBridgeDeps {
  eventBus: EventBus;
  settingsManager: SettingsManager;
  equipmentManager: EquipmentManager;
  store: MatterExposureStore;
  logger: Logger;
  /** The instance id (`.instance-id`): two Sowel instances must not look alike. */
  instanceId: string;
  port: number;
  storageDir: string;
  /** Spec 124: a shadow instance never starts the bridge. */
  isShadow: () => boolean;
}

interface Entry {
  bridged: BridgedEndpoint;
  type: string;
  positionAware: boolean;
  /** The aliases whose reports can change what Matter shows (the others are not looked at). */
  stateAliases: Set<string>;
}

type Phase = "off" | "starting" | "running" | "error";

export class MatterBridgeManager {
  private readonly logger: Logger;
  private readonly deps: MatterBridgeDeps;
  private readonly gateway: EquipmentOrderGateway;
  private enabled = false;
  private phase: Phase = "off";
  private error: string | undefined;
  private node: ServerNode | undefined;
  private aggregator: Endpoint | undefined;
  private readonly entries = new Map<string, Entry>();
  private qr: string | undefined;
  private unsubscribe: (() => void) | null = null;
  private windowTimer: NodeJS.Timeout | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private lastPublished = "";
  private stopped = false;

  constructor(deps: MatterBridgeDeps) {
    this.deps = deps;
    this.logger = deps.logger.child({ module: "matter" });
    this.gateway = new EquipmentOrderGateway(deps.equipmentManager, this.logger, deps.eventBus);
  }

  // ------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------

  /**
   * Subscribe to Sowel's events and start the bridge when the setting asks for
   * it. The start is not awaited: loading matter.js and opening the node takes
   * seconds, and Sowel's boot must not wait for them. The status reads
   * `starting` meanwhile and then the result; a failure is logged and shown as
   * `state: "error"` by `startNode`, never thrown. `whenIdle()` waits for it.
   */
  async init(): Promise<void> {
    this.enabled = this.deps.settingsManager.get(MATTER_ENABLED_SETTING) === "true";
    this.unsubscribe = this.deps.eventBus.on((event) => this.onEvent(event));
    if (this.enabled && !this.deps.isShadow()) {
      this.phase = "starting";
      this.publish();
    }
    if (this.enabled) this.enqueue(() => this.startNode(), "start");
  }

  /** Turn the bridge on or off (the `matter.enabled` setting) without restarting Sowel. */
  async setEnabled(enabled: boolean): Promise<MatterStatus> {
    this.deps.settingsManager.set(MATTER_ENABLED_SETTING, enabled ? "true" : "false");
    this.enabled = enabled;
    await this.serial(async () => {
      if (enabled) {
        if (this.phase === "off" || this.phase === "error") await this.startNode();
      } else {
        await this.stopNode();
      }
    });
    return this.getStatus();
  }

  /**
   * Factory reset of the pairing (FR10): the node erases its fabrics, keys and
   * endpoint numbers, new codes are drawn, and the bridge starts again waiting
   * for a controller. The exposure choices live in SQLite and are kept.
   */
  async reset(): Promise<MatterStatus> {
    await this.serial(async () => {
      if (this.node) {
        try {
          // Offline first: `erase()` brings an online node back online, which would
          // advertise the old pairing code until the restart below.
          await this.node.stop();
          await this.node.erase();
        } catch (err) {
          this.logger.error({ err }, "Matter bridge: factory reset failed");
          throw err;
        }
      }
      await this.stopNode();
      // `erase()` empties the node's own store; the codes sit beside it.
      rmSync(resolve(this.deps.storageDir, "sowel"), { recursive: true, force: true });
      writeNewCodes(this.deps.storageDir);
      this.logger.info("Matter pairing reset: new passcode and discriminator");
      if (this.enabled) await this.startNode();
    });
    return this.getStatus();
  }

  /** Stop listening and close the node (shutdown). */
  async stop(): Promise<void> {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.gateway.dispose();
    await this.serial(() => this.stopNode());
  }

  getStatus(): MatterStatus {
    const shadowMode = this.deps.isShadow();
    const base = {
      enabled: this.enabled,
      port: this.deps.port,
      // The exposed rows that are still eligible, running or not: the page says how many
      // equipments will be exposed once the bridge is on.
      exposedCount: this.deps.store.activeEquipmentIds().length,
      shadowMode,
    };
    if (!this.enabled || shadowMode || this.phase === "off") {
      return { ...base, state: "disabled", fabrics: [] };
    }
    if (this.phase === "starting") return { ...base, state: "starting", fabrics: [] };
    if (this.phase === "error") {
      return { ...base, state: "error", error: this.error, fabrics: [] };
    }
    const node = this.node;
    const fabrics = node ? this.fabricsOf(node) : [];
    const commissioned = node?.lifecycle.isCommissioned ?? false;
    if (commissioned) return { ...base, state: "paired", fabrics };
    const codes = node?.state.commissioning.pairingCodes;
    return {
      ...base,
      state: "waiting_pairing",
      fabrics,
      ...(codes && this.qr !== undefined && { pairing: { ...codes, qrSvg: this.qr } }),
    };
  }

  /** Resolves once everything queued so far (events included) has been applied. */
  whenIdle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  /** The matter.js endpoint of an exposed equipment (diagnostics and tests). */
  getEndpoint(equipmentId: string): Endpoint | undefined {
    return this.entries.get(equipmentId)?.bridged.endpoint;
  }

  /** The endpoint number matter.js gave an exposed equipment (stable across restarts). */
  endpointNumber(equipmentId: string): number | undefined {
    const entry = this.entries.get(equipmentId);
    return entry ? Number(entry.bridged.endpoint.number) : undefined;
  }

  // ------------------------------------------------------------
  // Node
  // ------------------------------------------------------------

  /** Run `fn` after everything queued before it; a failure does not stop the queue. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async startNode(): Promise<void> {
    if (this.stopped || this.node) return;
    if (this.deps.isShadow()) {
      this.logger.warn({ module: "shadow-mode" }, "Skipping the Matter bridge (shadow mode)");
      this.publish();
      return;
    }
    const { port, storageDir } = this.deps;
    this.phase = "starting";
    this.error = undefined;
    this.publish();
    try {
      const matter = await loadMatterJs(this.logger, storageDir);
      const { AggregatorEndpoint } = await import("@matter/main/endpoints/aggregator");
      const codes = loadOrCreateCodes(storageDir);
      const identity = this.deps.instanceId.replace(/-/g, "");

      const node = await matter.ServerNode.create(quietRootEndpoint(matter), {
        id: "sowel",
        network: { port },
        commissioning: { passcode: codes.passcode, discriminator: codes.discriminator },
        productDescription: { name: "Sowel bridge", deviceType: AggregatorEndpoint.deviceType },
        basicInformation: {
          vendorName: "Sowel",
          vendorId: matter.VendorId(0xfff1),
          nodeLabel: "Sowel bridge",
          productName: "Sowel bridge",
          productId: 0x8000,
          serialNumber: identity.slice(0, 32),
          uniqueId: `sowel-${identity.slice(0, 26)}`,
        },
      });
      this.node = node;
      const aggregator = new matter.Endpoint(AggregatorEndpoint, { id: "aggregator" });
      await node.add(aggregator);
      this.aggregator = aggregator;

      node.lifecycle.commissioned.on(() => this.onPairingChanged());
      node.lifecycle.decommissioned.on(() => this.onPairingChanged());
      node.events.commissioning.fabricsChanged.on(() => this.onPairingChanged());

      for (const equipmentId of this.deps.store.activeEquipmentIds()) {
        await this.addEndpoint(equipmentId);
      }
      await node.start();
      this.phase = "running";
      await this.refreshQr();
      this.armPairingWindowRefresh();
      this.logger.info(
        { port, exposed: this.entries.size, commissioned: node.lifecycle.isCommissioned },
        "Matter bridge started",
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.error = `The Matter bridge could not start on port ${port}: ${reason}`;
      this.phase = "error";
      this.logger.error({ err, port }, "Matter bridge failed to start");
      await this.closeNode();
    }
    this.publish();
  }

  private async stopNode(): Promise<void> {
    await this.closeNode();
    this.phase = "off";
    this.error = undefined;
    this.qr = undefined;
    this.publish();
  }

  private async closeNode(): Promise<void> {
    if (this.windowTimer) clearInterval(this.windowTimer);
    this.windowTimer = null;
    const node = this.node;
    this.node = undefined;
    this.aggregator = undefined;
    this.entries.clear();
    if (node) {
      try {
        await node.close();
      } catch (err) {
        this.logger.warn({ err }, "Matter bridge: error while closing the node");
      }
    }
  }

  /** matter.js closes the pairing window after 48 h without a controller: keep it open while the page shows the code. */
  private armPairingWindowRefresh(): void {
    this.windowTimer = setInterval(() => {
      void this.serial(async () => {
        const node = this.node;
        if (!node || node.lifecycle.isCommissioned) return;
        try {
          await node.act((agent) => agent.commissioning.enterCommissionableMode());
        } catch (err) {
          // An administrator's window is open, or the node is going away: nothing to do.
          this.logger.debug({ err }, "Matter bridge: pairing window not re-opened");
        }
      });
    }, PAIRING_WINDOW_REFRESH_MS);
    this.windowTimer.unref();
  }

  private async refreshQr(): Promise<void> {
    const code = this.node?.state.commissioning.pairingCodes.qrPairingCode;
    this.qr = code ? await qrSvg(code) : undefined;
  }

  private onPairingChanged(): void {
    this.publish();
  }

  private fabricsOf(node: ServerNode): MatterFabricView[] {
    return Object.values(node.state.commissioning.fabrics).map((f) => {
      const vendorId = Number(f.rootVendorId);
      const vendorName = VENDOR_NAMES[vendorId];
      return {
        fabricIndex: Number(f.fabricIndex),
        label: f.label,
        vendorId,
        ...(vendorName && { vendorName }),
      };
    });
  }

  /** Emit `matter.status.changed` when the status is not the one last published. */
  private publish(): void {
    if (this.stopped) return;
    const status = this.getStatus();
    const key = JSON.stringify(status);
    if (key === this.lastPublished) return;
    this.lastPublished = key;
    // The pairing codes stay out of the bus (plugins listen to all of it); the
    // dedup key above still sees them, so a reset re-emits and the UI re-reads.
    const publicStatus: MatterStatus = { ...status };
    delete publicStatus.pairing;
    this.deps.eventBus.emit({ type: "matter.status.changed", status: publicStatus });
  }

  // ------------------------------------------------------------
  // Endpoints
  // ------------------------------------------------------------

  /** What Sowel says about the equipment, in Matter's terms (FR7). */
  private mirroredStateOf(eq: EquipmentWithDetails): MirroredState {
    if (eq.type === "light_onoff" || eq.type === "switch") {
      return { kind: "onoff", on: readOnOff(eq.dataBindings) ?? false };
    }
    if (eq.type === "gate") {
      const state = readGateState(eq.dataBindings);
      return {
        kind: "lift",
        percent100ths: state === "open" ? 0 : state === "closed" ? 10000 : null,
      };
    }
    const position = readCoverPosition(eq.dataBindings);
    return {
      kind: "lift",
      percent100ths: position === null ? null : sowelToMatterPosition(position),
    };
  }

  private positionAwareOf(eq: EquipmentWithDetails): boolean {
    if (eq.type === "gate") return true;
    return (
      hasCoverPositionReading(eq.dataBindings) ||
      resolveCover(eq.orderBindings)?.positionAlias !== undefined
    );
  }

  private async addEndpoint(equipmentId: string): Promise<void> {
    const aggregator = this.aggregator;
    const eq = this.deps.equipmentManager.getByIdWithDetails(equipmentId);
    const view = this.deps.store.view(equipmentId);
    if (!aggregator || !eq || !view || !this.deps.store.isEligibleEquipment(eq)) return;
    const { createBridgedEndpoint } = await import("./matter-endpoints.js");
    const positionAware = this.positionAwareOf(eq);
    const bridged = createBridgedEndpoint({
      equipmentId,
      type: view.type,
      label: view.effectiveName,
      reachable: eq.status !== "offline",
      state: this.mirroredStateOf(eq),
      positionAware,
      onOff: this.gateway,
      covering: this.gateway,
      logger: this.logger,
    });
    await aggregator.add(bridged.endpoint);
    this.entries.set(equipmentId, {
      bridged,
      type: eq.type,
      positionAware,
      stateAliases: mirroredAliases(eq.type, eq.dataBindings),
    });
  }

  private async removeEndpoint(equipmentId: string): Promise<void> {
    const entry = this.entries.get(equipmentId);
    if (!entry) return;
    this.entries.delete(equipmentId);
    try {
      await entry.bridged.endpoint.close();
    } catch (err) {
      this.logger.warn({ err, equipmentId }, "Matter bridge: error while closing an endpoint");
    }
  }

  /** Bring one equipment's endpoint in line with what the store and Sowel say now. */
  private async reconcile(equipmentId: string): Promise<void> {
    if (!this.node || this.phase !== "running") {
      this.publish(); // the exposed count changes even while the node is off
      return;
    }
    const { store, equipmentManager } = this.deps;
    const eq = equipmentManager.getByIdWithDetails(equipmentId);
    const view = eq ? store.view(equipmentId) : null;
    const active = !!eq && !!view && view.exposed && store.isEligibleEquipment(eq);
    const entry = this.entries.get(equipmentId);

    if (!active || !eq || !view) {
      await this.removeEndpoint(equipmentId);
    } else if (
      entry &&
      (entry.type !== eq.type || entry.positionAware !== this.positionAwareOf(eq))
    ) {
      // The kind of device changed: a new endpoint (same id, so same number).
      await this.removeEndpoint(equipmentId);
      await this.addEndpoint(equipmentId);
    } else if (!entry) {
      await this.addEndpoint(equipmentId);
    } else {
      entry.stateAliases = mirroredAliases(eq.type, eq.dataBindings);
      await entry.bridged.setLabel(view.effectiveName);
      await entry.bridged.setReachable(eq.status !== "offline");
      await entry.bridged.mirror(this.mirroredStateOf(eq));
    }
    this.publish();
  }

  /** Mirror Sowel's state and reachability into an existing endpoint (FR7, FR8). */
  private async syncExisting(equipmentId: string): Promise<void> {
    const entry = this.entries.get(equipmentId);
    if (!entry) return;
    const eq = this.deps.equipmentManager.getByIdWithDetails(equipmentId);
    if (!eq) return;
    await entry.bridged.setReachable(eq.status !== "offline");
    await entry.bridged.mirror(this.mirroredStateOf(eq));
  }

  // ------------------------------------------------------------
  // Events (never throw)
  // ------------------------------------------------------------

  private onEvent(event: EngineEvent): void {
    try {
      switch (event.type) {
        case "equipment.data.changed":
          // Only a reading Matter shows is worth a read of the equipment.
          if (this.entries.get(event.equipmentId)?.stateAliases.has(event.alias)) {
            this.enqueue(() => this.syncExisting(event.equipmentId), event.type);
          }
          break;
        case "equipment.status.changed":
          if (this.entries.has(event.equipmentId)) {
            this.enqueue(() => this.syncExisting(event.equipmentId), event.type);
          }
          break;
        case "equipment.updated":
          if (this.entries.has(event.equipment.id) || this.isExposedRow(event.equipment.id)) {
            this.enqueue(() => this.reconcile(event.equipment.id), event.type);
          }
          break;
        case "equipment.removed":
          if (this.entries.has(event.equipmentId)) {
            this.enqueue(async () => {
              await this.removeEndpoint(event.equipmentId);
              this.publish();
            }, event.type);
          }
          break;
        case "matter.exposure.changed":
          this.enqueue(() => this.reconcile(event.equipmentId), event.type);
          break;
        default:
          break;
      }
    } catch (err) {
      this.logger.error({ err, eventType: event.type }, "Matter bridge: event handler error");
    }
  }

  private isExposedRow(equipmentId: string): boolean {
    return this.deps.store.isExposedRow(equipmentId);
  }

  private enqueue(fn: () => Promise<void>, what: string): void {
    this.serial(fn).catch((err: unknown) => {
      this.logger.error({ err, what }, "Matter bridge: could not apply a change");
    });
  }
}
