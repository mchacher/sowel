/**
 * EquipmentStatusTracker (spec 116).
 *
 * Listens to device + equipment events, recomputes equipment.status on a
 * debounced cadence + a periodic wallclock tick (for staleness transitions
 * that fire without any event), and emits `equipment.status.changed` on
 * transitions so the WebSocket layer can push updates to UI clients.
 */

import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { EquipmentManager } from "./equipment-manager.js";
import type { EquipmentStatus, EquipmentWithDetails } from "../shared/types.js";

/** Coalesce bursts of device events (e.g. integration startup) into a single recompute. */
const DEBOUNCE_MS = 200;

/** Wallclock cadence for catching staleness transitions when no event fires. */
const TICK_MS = 60_000;

export class EquipmentStatusTracker {
  private logger: Logger;
  private equipmentManager: EquipmentManager;
  private eventBus: EventBus;

  private currentStatus = new Map<string, EquipmentStatus>();
  /** Devices that reported within the debounce window; only their equipments are recomputed. */
  private pendingDevices = new Set<string>();
  /** An equipment was created/updated: the next pass covers every equipment. */
  private pendingFull = false;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(equipmentManager: EquipmentManager, eventBus: EventBus, logger: Logger) {
    this.equipmentManager = equipmentManager;
    this.eventBus = eventBus;
    this.logger = logger.child({ module: "equipment-status-tracker" });
  }

  start(): void {
    // Take an initial snapshot so we only emit on subsequent transitions.
    for (const equipment of this.equipmentManager.getAllWithDetails()) {
      this.currentStatus.set(equipment.id, equipment.status);
    }

    this.unsubscribe = this.eventBus.on((event) => {
      switch (event.type) {
        case "device.status_changed":
        case "device.data.updated":
          this.pendingDevices.add(event.deviceId);
          this.scheduleRecompute();
          break;
        case "equipment.created":
        case "equipment.updated":
          this.pendingFull = true;
          this.scheduleRecompute();
          break;
        case "equipment.removed":
          this.currentStatus.delete(event.equipmentId);
          break;
      }
    });

    // Catch staleness transitions even when no event fires.
    this.tickTimer = setInterval(() => this.recompute(), TICK_MS);
    if (typeof this.tickTimer.unref === "function") this.tickTimer.unref();

    this.logger.info({ initialCount: this.currentStatus.size }, "Equipment status tracker started");
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingDevices.clear();
    this.pendingFull = false;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private scheduleRecompute(): void {
    if (this.pendingTimer) return; // already scheduled within the debounce window
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      this.flush();
    }, DEBOUNCE_MS);
    if (typeof this.pendingTimer.unref === "function") this.pendingTimer.unref();
  }

  /**
   * Status derives from an equipment's own bindings and backing devices only,
   * so a device report needs just the equipments bound to it; a full pass is
   * kept for equipment changes and the periodic tick.
   */
  private flush(): void {
    const full = this.pendingFull;
    const deviceIds = [...this.pendingDevices];
    this.pendingFull = false;
    this.pendingDevices.clear();
    if (full) return this.recompute();
    const ids = new Set<string>();
    for (const deviceId of deviceIds) {
      for (const equipment of this.equipmentManager.getEquipmentsForDeviceId(deviceId)) {
        ids.add(equipment.id);
      }
    }
    for (const id of ids) {
      const equipment = this.equipmentManager.getByIdWithDetails(id);
      if (equipment) this.check(equipment);
    }
  }

  /** Iterate every equipment, emit on every status transition. Visible for tests. */
  recompute(): void {
    for (const equipment of this.equipmentManager.getAllWithDetails()) this.check(equipment);
  }

  private check(equipment: EquipmentWithDetails): void {
    const previous = this.currentStatus.get(equipment.id);
    if (previous === equipment.status) return;
    this.currentStatus.set(equipment.id, equipment.status);
    // First-time observation (no previous): skip the event but seed the cache.
    if (previous === undefined) return;
    this.eventBus.emit({
      type: "equipment.status.changed",
      equipmentId: equipment.id,
      equipmentName: equipment.name,
      oldStatus: previous,
      newStatus: equipment.status,
    });
    this.logger.info(
      {
        equipmentId: equipment.id,
        equipmentName: equipment.name,
        oldStatus: previous,
        newStatus: equipment.status,
      },
      "Equipment status changed",
    );
  }
}
