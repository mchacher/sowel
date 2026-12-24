import type { TFunction } from "i18next";
import type { EquipmentWithDetails, ZoneWithChildren } from "../types";
import { flattenZonesWithPath } from "./zone-path";

/** Spec 248: a camera the house uses. A disabled one stays in its room only. */
export function isUsedCamera(e: Pick<EquipmentWithDetails, "type" | "enabled">): boolean {
  return e.type === "camera" && e.enabled;
}

export interface CameraEntry {
  camera: EquipmentWithDetails;
  /** Its room, told from its homonyms; null when the zone is not loaded. */
  room: string | null;
}

/** The cameras of the house, in the order of its rooms, then by name. */
export function listCameras(
  equipments: EquipmentWithDetails[],
  tree: ZoneWithChildren[],
): CameraEntry[] {
  const zones = flattenZonesWithPath(tree);
  const rank = new Map(zones.map((z, i) => [z.id, i]));
  return equipments
    .filter(isUsedCamera)
    .sort(
      (a, b) =>
        (rank.get(a.zoneId) ?? zones.length) - (rank.get(b.zoneId) ?? zones.length) ||
        a.name.localeCompare(b.name),
    )
    .map((camera) => ({ camera, room: zones.find((z) => z.id === camera.zoneId)?.label ?? null }));
}

/** Monitoring reported off. A camera that does not report it is not « off ». */
export function isMonitoringOff(equipment: Pick<EquipmentWithDetails, "dataBindings">): boolean {
  return equipment.dataBindings.find((b) => b.category === "camera_monitoring")?.value === false;
}

/** What a camera saw, in words; a kind Sowel does not know stays as sent. */
export function detectionLabel(value: unknown, t: TFunction): string {
  switch (value) {
    case "person":
    case "human":
      return t("cameras.detection.person");
    case "animal":
      return t("cameras.detection.animal");
    case "vehicle":
      return t("cameras.detection.vehicle");
    case "movement":
    case "motion":
      return t("cameras.detection.movement");
    default:
      return String(value);
  }
}
