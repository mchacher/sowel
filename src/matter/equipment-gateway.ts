import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import { ImpulseGuard } from "./covering-policy.js";
import type { CoveringGateway, OnOffGateway, OrderResult } from "./order-gateway.js";
import {
  readGateState,
  readOnOff,
  resolveCover,
  resolveGate,
  resolveOnOff,
} from "./order-values.js";

/**
 * Spec 236 (FR4) — the gateway the matter.js behaviors use, over the equipment
 * manager. A Matter command becomes `executeOrder(equipmentId, alias, value,
 * { kind: "external", channel: "matter" })`, the same call a tap in the UI
 * ends in, so a Solite equipment's order reaches its box untouched.
 */
export class EquipmentOrderGateway implements OnOffGateway, CoveringGateway {
  constructor(
    private readonly equipmentManager: Pick<
      EquipmentManager,
      "executeOrder" | "getOrderBindingsWithDetails" | "getDataBindingsWithValues" | "getById"
    >,
    private readonly logger: Logger,
    eventBus?: Pick<EventBus, "onType">,
  ) {
    // An impulse sent by the dashboard, a recipe or a button moves the gate too.
    this.unsubscribe = eventBus?.onType("equipment.order.executed", (e) => {
      if (e.composite || (e.source?.kind === "external" && e.source.channel === "matter")) return;
      const guard = this.guards.get(e.equipmentId);
      if (!guard) return;
      const control = this.gateControl(e.equipmentId);
      if (control?.mode === "impulse" && control.alias === e.orderAlias) guard.record();
    });
  }

  private readonly guards = new Map<string, ImpulseGuard>();
  private readonly unsubscribe: (() => void) | undefined;

  dispose(): void {
    this.unsubscribe?.();
  }

  impulseGuard(equipmentId: string): ImpulseGuard {
    let guard = this.guards.get(equipmentId);
    if (!guard) {
      guard = new ImpulseGuard();
      this.guards.set(equipmentId, guard);
    }
    return guard;
  }

  async send(equipmentId: string, alias: string, value: unknown): Promise<OrderResult> {
    try {
      return await this.equipmentManager.executeOrder(equipmentId, alias, value, {
        kind: "external",
        channel: "matter",
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn({ equipmentId, alias, err }, "Matter command: order failed");
      return { success: false, error };
    }
  }

  onOffControl(equipmentId: string) {
    return resolveOnOff(this.equipmentManager.getOrderBindingsWithDetails(equipmentId));
  }

  readOnOff(equipmentId: string): boolean | null {
    return readOnOff(this.equipmentManager.getDataBindingsWithValues(equipmentId));
  }

  coverControl(equipmentId: string) {
    return resolveCover(this.equipmentManager.getOrderBindingsWithDetails(equipmentId));
  }

  gateControl(equipmentId: string) {
    return resolveGate(this.equipmentManager.getOrderBindingsWithDetails(equipmentId));
  }

  gateContext(equipmentId: string) {
    return {
      state: readGateState(this.equipmentManager.getDataBindingsWithValues(equipmentId)),
      requireConfirmation: this.equipmentManager.getById(equipmentId)?.requireConfirmation === true,
    };
  }
}
