import type { EquipmentWithDetails } from "../../types";
import { coverPositionBinding } from "../equipments/bindingUtils";
import { shutterLevel } from "./widget-icons";

/** Where a cover says it is, read as its own tile reads it; null when it does not say. */
export function positionOf(equipment: EquipmentWithDetails): number | null {
  const value = coverPositionBinding(equipment.dataBindings)?.value;
  return typeof value === "number" ? value : null;
}

/**
 * The mean position of a zone's shutters, for its tile and its sheet. Null when
 * none is known, and when the known ones would draw it closed while another does not
 * say where it is: that one may be open, so the zone does not look closed (#1768).
 */
export function shuttersPosition(equipments: readonly EquipmentWithDetails[]): number | null {
  const known = equipments.map(positionOf).filter((p) => p !== null);
  if (known.length === 0) return null;
  const mean = Math.round(known.reduce((a, b) => a + b, 0) / known.length);
  return shutterLevel(mean) === 0 && known.length < equipments.length ? null : mean;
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
  const positions = equipments.map(positionOf);
  const deployed = positions.filter((p) => p !== 0).length;
  const total = equipments.length;
  const allOut = total > 0 && positions.every((p) => p !== null && p > 0);
  const labelKey =
    total > 0 && deployed === 0 ? "controls.retracted" : allOut ? "controls.deployed" : null;
  return { deployed, total, labelKey };
}
