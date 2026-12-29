import { CAMERA_PRESET_ORDER_CATEGORIES } from "../shared/camera-contract.js";
import type { EquipmentType, OrderCategory } from "../shared/types.js";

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
  /** The categories of the bindings behind the order. */
  categories: readonly (string | null | undefined)[];
  value: unknown;
}

/**
 * Spec 188 O9: a gate impulse, whatever the gate state. A relay behind a gate
 * takes `ON`, `true` or no value at all, and each one is an impulse: only OPEN
 * and CLOSE say where the gate must end.
 */
function isGateImpulse({ equipmentType, value }: OrderToRepeat): boolean {
  if (equipmentType !== "gate") return false;
  const word = typeof value === "string" ? value.trim().toUpperCase() : null;
  return word !== "OPEN" && word !== "CLOSE";
}

/**
 * Whether the order may be sent a second time right after a failure. Not a press
 * nor a gate impulse: the first one may have worked although the plugin says it
 * failed, and a second one undoes it.
 */
export function mayRetry(order: OrderToRepeat): boolean {
  return (
    !isGateImpulse(order) &&
    !order.categories.some((c) => c != null && PRESS_ORDER_CATEGORIES.has(c))
  );
}

/**
 * Whether the order may be sent again late, when the integration connects or
 * the device comes back. Nor a volume then (spec 256): it must not move by itself.
 */
export function mayReplayLate(order: OrderToRepeat): boolean {
  return mayRetry(order) && !order.categories.includes("set_volume");
}
