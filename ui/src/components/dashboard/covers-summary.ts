import type { EquipmentWithDetails } from "../../types";

const positionOf = (equipment: EquipmentWithDetails) =>
  equipment.dataBindings.find((b) => b.category === "shutter_position");

/**
 * The mean position of a zone's shutters, for its tile and its sheet. Null when
 * none is known, and when every known one is closed but another does not say
 * where it is: that one may be open, so the zone does not read closed (#1768).
 */
export function shuttersPosition(equipments: readonly EquipmentWithDetails[]): number | null {
  const bindings = equipments.flatMap((eq) => positionOf(eq) ?? []);
  const known = bindings.flatMap((b) => (typeof b.value === "number" ? [b.value] : []));
  if (known.length === 0) return null;
  const mean = Math.round(known.reduce((a, b) => a + b, 0) / known.length);
  return mean === 0 && known.length < bindings.length ? null : mean;
}

export interface AwningsSummary {
  /** Awnings not proven retracted: one that does not say may be out in the wind (#1768). */
  deployed: number;
  total: number;
  /** The word for all of them, or null when the deployed / total count speaks instead. */
  labelKey: string | null;
}

/** How a zone's awnings read on its tile and in its sheet. */
export function awningsSummary(equipments: readonly EquipmentWithDetails[]): AwningsSummary {
  const positions = equipments.map((eq) => positionOf(eq)?.value);
  const deployed = positions.filter((p) => p !== 0).length;
  const total = equipments.length;
  const allOut = total > 0 && positions.every((p) => typeof p === "number" && p > 0);
  const labelKey =
    total > 0 && deployed === 0 ? "controls.retracted" : allOut ? "controls.deployed" : null;
  return { deployed, total, labelKey };
}
