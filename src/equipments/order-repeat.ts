import { CAMERA_PRESET_ORDER_CATEGORIES } from "../shared/camera-contract.js";
import type { EquipmentType, OrderBindingWithDetails, OrderCategory } from "../shared/types.js";

// ============================================================
// May this order be sent again? The one answer (issue #1699), shared by the two
// places that send an order a second time by themselves:
//   - the dispatcher (EquipmentManager), 2 s after a failure;
//   - the order confirmation tracker, when a device or an integration comes back.
// ============================================================

/** OrderSource channel identifying the tracker's own re-dispatches. */
export const RETRY_CHANNEL = "delivery-retry";

/**
 * Order categories that are a press, not a state: a remote key (spec 256), one
 * step of a camera and its saved positions (spec 261). Sent once: never tried
 * again after a failure, never held for a device or an integration that comes
 * back, never followed. The first attempt may have worked, and a press that
 * arrives minutes late does what nobody asks for any more.
 */
export const PRESS_ORDER_CATEGORIES: ReadonlySet<string> = new Set<OrderCategory>([
  "media_key",
  "move_camera",
  ...CAMERA_PRESET_ORDER_CATEGORIES,
]);

export interface OrderToRepeat {
  equipmentType: EquipmentType | undefined;
  /** The bindings the order is sent through. */
  bindings: readonly Pick<OrderBindingWithDetails, "category" | "enumValues">[];
  value: unknown;
}

/**
 * Whether a gate's order can only be an impulse: a relay (boolean, no list of
 * commands) or a trigger with a single command. Whatever value it is given, it
 * does the one thing it does.
 */
export const takesImpulseOnly = (binding: { enumValues?: string[] | undefined }): boolean =>
  (binding.enumValues?.length ?? 0) <= 1;

/** The gate commands that say what the gate must do, wherever it is. */
const GATE_COMMANDS: ReadonlySet<string> = new Set(["OPEN", "CLOSE", "STOP"]);

const wordOf = (value: unknown): string =>
  typeof value === "string" ? value.trim().toUpperCase() : "";

/**
 * Spec 188 O9: a gate impulse, whatever the gate state and the relay's category.
 * Only OPEN, CLOSE and STOP, sent to a gate that tells its commands apart, are
 * not one.
 */
function isGateImpulse({ equipmentType, bindings, value }: OrderToRepeat): boolean {
  if (equipmentType !== "gate") return false;
  return (
    !GATE_COMMANDS.has(wordOf(value)) || bindings.length === 0 || bindings.some(takesImpulseOnly)
  );
}

/**
 * Whether the order may be sent a second time right after a failure. Not a press
 * nor a gate impulse: the first one may have worked although the plugin says it
 * failed, and a second one undoes it.
 */
export function mayRetry(order: OrderToRepeat): boolean {
  return (
    !isGateImpulse(order) &&
    !order.bindings.some((b) => b.category !== undefined && PRESS_ORDER_CATEGORIES.has(b.category))
  );
}

/**
 * Whether the order may be sent again late, when the integration connects or
 * the device comes back. Nor a volume then (spec 256), which must not move by
 * itself, nor a gate's STOP, which would cut a later movement short.
 */
export function mayReplayLate(order: OrderToRepeat): boolean {
  return (
    mayRetry(order) &&
    !order.bindings.some((b) => b.category === "set_volume") &&
    !(order.equipmentType === "gate" && wordOf(order.value) === "STOP")
  );
}
