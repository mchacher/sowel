import type { EventBus } from "../core/event-bus.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { Logger } from "../core/logger.js";
import type {
  DataBindingWithValue,
  EquipmentIntent,
  EquipmentType,
  EquipmentWithDetails,
  IntentRefusalReason,
  IntentResult,
  OrderBindingWithDetails,
  OrderSource,
} from "../shared/types.js";
import { EQUIPMENT_INTENTS } from "../shared/types.js";
import { EquipmentError, type EquipmentManager } from "./equipment-manager.js";
import {
  gateHasStateSensor,
  readGateState,
  readOnOff,
  resolveCover,
  resolveGate,
  resolveOnOff,
} from "./order-values.js";

// ============================================================
// Spec 239 (issue #1430) — the intents layer. A caller says "open" or "turn
// on"; the core decides which order and value go out, and applies the safety
// rules once for every caller. Sits on top of `executeOrder`, which still owns
// shutter direction inversion (spec 154) and wire values.
// ============================================================

/** How long after a gate impulse, from any source, another one is refused. */
export const GATE_IMPULSE_LOCK_MS = 60_000;

type Orders = readonly OrderBindingWithDetails[];
type Data = readonly DataBindingWithValue[];
type Subject = Pick<EquipmentWithDetails, "type" | "requireConfirmation" | "status"> &
  Partial<Pick<EquipmentWithDetails, "statusReason" | "enabled" | "annexId">>;

export type Decision =
  | { kind: "order"; alias: string; value: unknown; impulse?: true }
  | { kind: "noop" }
  | { kind: "refuse"; reason: IntentRefusalReason };

const refuse = (reason: IntentRefusalReason): Decision => ({ kind: "refuse", reason });

const isOnOffType = (t: EquipmentType): boolean =>
  t === "light_onoff" || t === "switch" || t === "light_dimmable" || t === "light_color";
const isCoverType = (t: EquipmentType): boolean => t === "shutter" || t === "awning";

/**
 * The intents this equipment can honour, from its type, orders and data. With
 * `eq`, also what the POST would accept right now: nothing for a disabled or
 * annex equipment, and no `open` while a gate requires confirmation (FR7).
 */
export function supportedIntents(
  type: EquipmentType,
  orders: Orders,
  data: Data,
  eq?: Partial<Pick<EquipmentWithDetails, "requireConfirmation" | "enabled" | "annexId">>,
): EquipmentIntent[] {
  if (eq?.enabled === false || eq?.annexId) return [];
  const all = baseIntents(type, orders, data);
  return type === "gate" && eq?.requireConfirmation ? all.filter((i) => i !== "open") : all;
}

function baseIntents(type: EquipmentType, orders: Orders, data: Data): EquipmentIntent[] {
  if (isOnOffType(type)) {
    return resolveOnOff(orders) ? ["turn_on", "turn_off", "toggle"] : [];
  }
  if (isCoverType(type)) {
    const cover = resolveCover(orders);
    if (!cover) return [];
    return [
      "open",
      "close",
      ...(cover.move.values.STOP !== undefined ? (["stop"] as const) : []),
      ...(cover.positionAlias ? (["set_position"] as const) : []),
    ];
  }
  if (type === "gate") {
    const gate = resolveGate(orders);
    if (!gate) return [];
    if (gate.mode === "impulse") return gateHasStateSensor(data) ? ["open", "close"] : [];
    return ["open", "close", ...(gate.values.STOP !== undefined ? (["stop"] as const) : [])];
  }
  return [];
}

/**
 * Pure decision: what an intent becomes for this equipment right now.
 * `locked` is true while a gate impulse is still within its lock.
 */
export function decideIntent(
  eq: Subject,
  orders: Orders,
  data: Data,
  intent: EquipmentIntent,
  position: number | undefined,
  locked: boolean,
): Decision {
  if (!(EQUIPMENT_INTENTS as readonly string[]).includes(intent)) return refuse("invalid");
  if (intent === "set_position") {
    if (
      typeof position !== "number" ||
      !Number.isFinite(position) ||
      position < 0 ||
      position > 100
    ) {
      return refuse("invalid");
    }
  }
  // Annex equipment: the mirror does not copy require_confirmation, so no intent at all (spec 230).
  if (eq.annexId) return refuse("unsupported");
  if (!baseIntents(eq.type, orders, data).includes(intent)) return refuse("unsupported");

  if (isOnOffType(eq.type)) {
    const c = resolveOnOff(orders);
    if (!c) return refuse("unsupported");
    // Never TOGGLE: an unknown state counts as off, so toggle turns on.
    const on = intent === "turn_on" || (intent === "toggle" && readOnOff(data) !== true);
    return { kind: "order", alias: c.alias, value: on ? c.onValue : c.offValue };
  }

  if (isCoverType(eq.type)) {
    const c = resolveCover(orders);
    if (!c) return refuse("unsupported");
    const { alias, values } = c.move;
    if (intent === "open") return { kind: "order", alias, value: values.OPEN };
    if (intent === "close") return { kind: "order", alias, value: values.CLOSE };
    if (intent === "stop") return { kind: "order", alias, value: values.STOP };
    return {
      kind: "order",
      alias: c.positionAlias as string,
      value: Math.round(position as number),
    };
  }

  // Gate
  const gate = resolveGate(orders);
  if (!gate) return refuse("unsupported");
  const target = intent === "open" ? "open" : intent === "close" ? "closed" : undefined;
  if (target === "open" && eq.requireConfirmation) return refuse("confirmation_required");
  if (gate.mode === "explicit") {
    const v = gate.values;
    const value = intent === "open" ? v.OPEN : intent === "close" ? v.CLOSE : v.STOP;
    return { kind: "order", alias: gate.alias, value };
  }
  // One impulse reverses whatever the gate is doing: send it only when the
  // known state says it moves the gate the requested way.
  const state = gateSensorUnreliable(eq, data) ? "unknown" : readGateState(data);
  if (state === "unknown") return refuse("state_unknown");
  if (state === target) return { kind: "noop" };
  if (locked) return refuse("impulse_lock");
  return { kind: "order", alias: gate.alias, value: gate.value, impulse: true };
}

/**
 * Equipment status is "offline" only when ALL devices are, and a contact
 * reading is never stale: a dead sensor on a gate with a separate controller
 * leaves a stale "closed". Judge the sensor bindings themselves.
 */
function gateSensorUnreliable(eq: Subject, data: Data): boolean {
  if (eq.status === "offline") return true;
  const offline = eq.statusReason?.offlineDevices ?? [];
  return data.some(
    (d) =>
      d.deviceId !== "" &&
      d.category !== "gate_state" &&
      (d.category === "contact_door" || d.key.startsWith("RS")) &&
      (d.stale || offline.includes(d.deviceName)),
  );
}

type IntentDeps = Pick<
  EquipmentManager,
  "executeOrder" | "getById" | "getByIdWithDetails" | "getOrderBindingsWithDetails"
>;

const lockKey = (equipmentId: string): string => `gate.impulse_lock.${equipmentId}`;

export class IntentService {
  private readonly lastImpulseAt = new Map<string, number>();

  constructor(
    private readonly equipmentManager: IntentDeps,
    eventBus: Pick<EventBus, "onType">,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
    private readonly store?: Pick<SettingsManager, "get" | "set">,
  ) {
    // An impulse from the tile, a recipe or an order API moves the gate too. It
    // arms when the order STARTS, so one still in flight or one that fails
    // (a lost ack does not mean the gate did not move) locks as well.
    eventBus.onType("equipment.order.started", (e) => {
      const gate = this.gateTrigger(e.equipmentId);
      if (gate?.mode === "impulse" && gate.alias === e.orderAlias) this.arm(e.equipmentId);
    });
  }

  /** Spec 239 FR2 — the intents an equipment supports, for the read API. */
  supportedFor(
    eq: Pick<EquipmentWithDetails, "type" | "orderBindings" | "dataBindings"> &
      Partial<Pick<EquipmentWithDetails, "requireConfirmation" | "enabled" | "annexId">>,
  ) {
    return supportedIntents(eq.type, eq.orderBindings, eq.dataBindings, eq);
  }

  /** Throws EquipmentError 404 for an unknown equipment, like an order. */
  async execute(
    equipmentId: string,
    intent: EquipmentIntent,
    position: number | undefined,
    source: OrderSource,
  ): Promise<IntentResult> {
    const out = await this.run(equipmentId, intent, position, source);
    if (out.result === "refused") {
      this.logger.info({ equipmentId, intent, reason: out.reason }, "Intent refused");
    }
    return out;
  }

  private async run(
    equipmentId: string,
    intent: EquipmentIntent,
    position: number | undefined,
    source: OrderSource,
  ): Promise<IntentResult> {
    const eq = this.equipmentManager.getByIdWithDetails(equipmentId);
    if (!eq) throw new EquipmentError("Equipment not found", 404);
    if (!eq.enabled) return { result: "refused", reason: "disabled" };

    const decision = decideIntent(
      eq,
      eq.orderBindings,
      eq.dataBindings,
      intent,
      position,
      this.isLocked(equipmentId),
    );
    if (decision.kind === "refuse") return { result: "refused", reason: decision.reason };
    if (decision.kind === "noop") return { result: "noop" };

    // The lock starts BEFORE the send and holds if the send fails: a lost ack
    // does not mean the gate did not move.
    if (decision.impulse) this.arm(equipmentId);
    try {
      const out = await this.equipmentManager.executeOrder(
        equipmentId,
        decision.alias,
        decision.value,
        source,
      );
      if (!out.success) return { result: "refused", reason: "unreachable" };
    } catch (err) {
      this.logger.warn({ equipmentId, intent, err }, "Intent order failed");
      // 400/404 is the core rejecting the order (wiring, value), not the transport.
      const bad = err instanceof EquipmentError && (err.status === 400 || err.status === 404);
      return { result: "refused", reason: bad ? "invalid_order" : "unreachable" };
    }
    return { result: "sent", alias: decision.alias, value: decision.value };
  }

  private gateTrigger(equipmentId: string) {
    if (this.equipmentManager.getById(equipmentId)?.type !== "gate") return undefined;
    return resolveGate(this.equipmentManager.getOrderBindingsWithDetails(equipmentId));
  }

  private arm(equipmentId: string): void {
    const at = this.now();
    this.lastImpulseAt.set(equipmentId, at);
    // Survives a restart; a failing store must not stop the impulse.
    try {
      this.store?.set(lockKey(equipmentId), String(at));
    } catch (err) {
      this.logger.warn({ equipmentId, err }, "Could not persist the gate impulse lock");
    }
  }

  private isLocked(equipmentId: string): boolean {
    let at = this.lastImpulseAt.get(equipmentId);
    if (at === undefined) {
      const stored = Number(this.store?.get(lockKey(equipmentId)));
      if (Number.isFinite(stored) && stored > 0) at = stored;
    }
    return at !== undefined && this.now() - at < GATE_IMPULSE_LOCK_MS;
  }
}
