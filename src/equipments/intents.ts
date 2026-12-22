import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type {
  EquipmentIntent,
  IntentCapability,
  IntentFailureReason,
  IntentOrder,
  IntentResult,
  OrderSource,
} from "../shared/types.js";
import { EquipmentError, type EquipmentManager } from "./equipment-manager.js";
import {
  intentHandlers,
  isGateImpulse,
  parseIntentValue,
  supportedIntents,
  type IntentSubject,
} from "./intent-handlers.js";

// ============================================================
// Spec 239 (issue #1430) — the intents layer. A caller says "open" or "turn
// on"; the core decides which orders go out and applies the safety rules once,
// for every caller. `intent-handlers.ts` holds the decisions; this service adds
// the gate lock and the send, on top of `executeOrder`.
// ============================================================

/** How long after a gate impulse, from any source, another one is refused. */
export const GATE_IMPULSE_LOCK_MS = 60_000;

const lockKey = (equipmentId: string): string => `gate.impulse_lock.${equipmentId}`;

interface IntentServiceDeps {
  equipmentManager: Pick<
    EquipmentManager,
    | "executeOrder"
    | "getById"
    | "getByIdWithDetails"
    | "getOrderBindingsWithDetails"
    | "isDeviceReachable"
  >;
  eventBus: Pick<EventBus, "onType">;
  /** Keeps the gate lock across a restart, which forgets that a gate is moving. */
  settings: Pick<SettingsManager, "get" | "set" | "delete">;
  logger: Logger;
  now?: () => number;
}

export class IntentService {
  private readonly now: () => number;
  private readonly logger: Logger;
  private readonly lastImpulseAt = new Map<string, number>();

  constructor(private readonly deps: IntentServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.logger = deps.logger.child({ module: "intents" });
    // Every impulse arms the lock, an intent's own included, and as the order
    // STARTS: one still in flight, or one whose ack was lost, may have moved
    // the gate.
    deps.eventBus.onType("equipment.order.started", (e) => {
      if (!this.movesGate(e.equipmentId, e.orderAlias)) return;
      // Memory first: the lock must hold even if the database cannot be written.
      const at = this.now();
      this.lastImpulseAt.set(e.equipmentId, at);
      deps.settings.set(lockKey(e.equipmentId), String(at));
    });
    deps.eventBus.onType("equipment.removed", (e) => {
      this.lastImpulseAt.delete(e.equipmentId);
      deps.settings.delete(lockKey(e.equipmentId));
    });
  }

  /**
   * What the equipment accepts now, for the read API. Never throws: one order a
   * plugin declared badly must not take the whole equipment list down.
   */
  capabilities(eq: IntentSubject & { id: string }): IntentCapability[] {
    try {
      return supportedIntents(eq);
    } catch (err) {
      this.logger.warn({ equipmentId: eq.id, err }, "Could not read the intents of an equipment");
      return [];
    }
  }

  /** Throws EquipmentError 404 for an unknown equipment, like an order. */
  async execute(
    equipmentId: string,
    intent: EquipmentIntent,
    value: number | string | undefined,
    source: OrderSource,
  ): Promise<IntentResult> {
    const out = await this.run(equipmentId, intent, value, source);
    if (out.result === "refused") {
      this.logger.info({ equipmentId, intent, reason: out.reason }, "Intent refused");
    }
    return out;
  }

  private async run(
    equipmentId: string,
    intent: EquipmentIntent,
    value: number | string | undefined,
    source: OrderSource,
  ): Promise<IntentResult> {
    const eq = this.deps.equipmentManager.getByIdWithDetails(equipmentId);
    if (!eq) throw new EquipmentError("Equipment not found", 404);
    if (!eq.enabled) return { result: "refused", reason: "disabled" };

    const handler = intentHandlers(eq).find((h) => h.capability.intent === intent);
    if (!handler) return { result: "refused", reason: "unsupported" };
    const parsed = parseIntentValue(handler.capability, value);
    if (!parsed.ok) return { result: "refused", reason: "invalid_value" };
    if (handler.blocked) return { result: "refused", reason: handler.blocked };

    const decision = handler.decide(parsed.value, (deviceId) =>
      this.deps.equipmentManager.isDeviceReachable(deviceId),
    );
    if (decision.kind === "noop") return { result: "noop" };
    if (decision.kind === "refuse") return { result: "refused", reason: decision.reason };
    if (decision.impulse && this.isLocked(equipmentId)) {
      return { result: "refused", reason: "impulse_lock" };
    }

    // Every order is tried: one dead channel must not leave the others as they were.
    const { orders } = decision;
    let failure: IntentFailureReason | undefined;
    for (const order of orders) failure = (await this.send(equipmentId, order, source)) ?? failure;
    return failure ? { result: "failed", reason: failure, orders } : { result: "sent", orders };
  }

  /** Why the order did not go through, or undefined when it did. */
  private async send(
    equipmentId: string,
    { alias, value }: IntentOrder,
    source: OrderSource,
  ): Promise<IntentFailureReason | undefined> {
    try {
      const out = await this.deps.equipmentManager.executeOrder(equipmentId, alias, value, source);
      if (out.success) return undefined;
      this.logger.warn({ equipmentId, alias, error: out.error }, "Intent order failed");
      return "unreachable";
    } catch (err) {
      this.logger.warn({ equipmentId, alias, err }, "Intent order failed");
      // 400/404 is the core rejecting the order (wiring, value), not the transport.
      const rejected = err instanceof EquipmentError && (err.status === 400 || err.status === 404);
      return rejected ? "invalid_order" : "unreachable";
    }
  }

  private movesGate(equipmentId: string, alias: string): boolean {
    const { equipmentManager } = this.deps;
    if (equipmentManager.getById(equipmentId)?.type !== "gate") return false;
    return isGateImpulse(equipmentManager.getOrderBindingsWithDetails(equipmentId), alias);
  }

  private isLocked(equipmentId: string): boolean {
    const at =
      this.lastImpulseAt.get(equipmentId) ??
      Number(this.deps.settings.get(lockKey(equipmentId)) ?? NaN);
    // Absolute: a clock set back must not hold the gate for longer than the lock.
    return Math.abs(this.now() - at) < GATE_IMPULSE_LOCK_MS;
  }
}
