import type { EquipmentWithDetails } from "../../types";
import { doorState, isDoorOpenForCount } from "../../../../src/shared/door-state";

export interface WindowsSummary {
  open: number;
  total: number;
  /**
   * What to say when no window is known to be open: "all closed" only when each
   * one is proven closed, since an unknown window may be letting the rain in.
   * Null when the open / total count speaks instead.
   */
  labelKey: string | null;
}

/** Spec 257 — how a zone's motorised windows read on its tile and in its sheet. */
export function windowsSummary(equipments: readonly EquipmentWithDetails[]): WindowsSummary {
  const states = equipments.map((eq) => doorState(eq.dataBindings));
  const open = states.filter(isDoorOpenForCount).length;
  const labelKey =
    open > 0
      ? null
      : states.includes("unknown")
        ? "controls.windowsUnknown"
        : "controls.windowsAllClosed";
  return { open, total: equipments.length, labelKey };
}
