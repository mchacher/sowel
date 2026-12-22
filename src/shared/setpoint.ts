import type { EquipmentType } from "./types.js";

/**
 * The range a setpoint may take. Bounds and step come from the order, else
 * 16–30 °C (10–30 °C for the pool) by 0.5. Shared by the UI steppers and the
 * `set_setpoint` intent (spec 239).
 */
export const SETPOINT_STEP = 0.5;

export function setpointRange(
  type: EquipmentType,
  order?: { min?: number; max?: number; step?: number },
): { min: number; max: number; step: number } {
  return {
    min: order?.min ?? (type === "pool_heat_pump" ? 10 : 16),
    max: order?.max ?? 30,
    // Spec 236 — the device's own resolution when its integration declares one.
    step: order?.step !== undefined && order.step > 0 ? order.step : SETPOINT_STEP,
  };
}
