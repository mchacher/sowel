import { isReservedOrder } from "../../../src/shared/home-battery-contract";
import type { EquipmentWithDetails } from "../types";

export { freeCandidates } from "../../../src/shared/binding-candidates";

/** The minimal shape `allSupportStop` needs — deliberately looser than
 *  `EquipmentWithDetails` so callers with a narrower/local equipment type
 *  (e.g. a button-action form's own prop shape) don't need to cast. */
interface EquipmentLikeForStopCheck {
  orderBindings: readonly { alias: string; category?: string; enumValues?: string[] }[];
}

/**
 * True unless at least one of the given equipments' shutter/pool-cover
 * move order signals "no real Stop" by omitting "STOP" from its
 * enumValues (see ShutterControl.tsx's own per-equipment `hasStop`
 * check for the underlying convention — some bridges, e.g. Bubendorff
 * shutters via an "iDiamant with Netatmo" bridge, cannot actually stop
 * the motor mid-travel). Used to gate bulk "Stop all shutters"/"Stop
 * all awnings" commands (zone toolbar, dashboard zone widget, zone
 * widget detail sheet, and the button-action zone-order picker): if any
 * one shutter in the group can't really stop, the bulk button/option is
 * hidden entirely rather than silently failing for that one equipment
 * while working for the rest.
 */
export function allSupportStop(equipments: readonly EquipmentLikeForStopCheck[]): boolean {
  for (const eq of equipments) {
    const moveBinding =
      eq.orderBindings.find(
        (ob) => ob.category === "pool_cover_move" || ob.category === "shutter_move",
      ) ?? eq.orderBindings.find((ob) => ob.alias === "state" || /shutter\d*_state/.test(ob.alias));
    if (!moveBinding) continue; // no move order at all — irrelevant to Stop
    if (moveBinding.enumValues && !moveBinding.enumValues.some((v) => v.toUpperCase() === "STOP")) {
      return false;
    }
  }
  return true;
}

/** The orders a mode or a button may send: not those Sowel keeps for itself (spec 273). */
export function pickableOrders<T extends { category?: string | null }>(eq: {
  orderBindings: readonly T[];
}): T[] {
  return eq.orderBindings.filter((o) => !isReservedOrder(o));
}

/** Build { deviceId → Set<device_order.key> } from all existing equipments.
 * Used by DeviceSelector to hide candidates whose order keys are already
 * consumed by another equipment. */
export function buildBoundOrderKeysByDevice(
  equipments: EquipmentWithDetails[],
): Record<string, Set<string>> {
  const map: Record<string, Set<string>> = {};
  for (const eq of equipments) {
    for (const ob of eq.orderBindings) {
      const s = map[ob.deviceId] ?? (map[ob.deviceId] = new Set<string>());
      s.add(ob.key);
    }
  }
  return map;
}

/** Build { deviceId → Set<device_data.key> } from all existing equipments.
 * Used by DeviceSelector to hide data-only candidates (e.g. a solar inverter
 * channel) whose channel-specific keys are already bound by another
 * equipment — so a 2-channel inverter only offers its free channel. */
export function buildBoundDataKeysByDevice(
  equipments: EquipmentWithDetails[],
): Record<string, Set<string>> {
  const map: Record<string, Set<string>> = {};
  for (const eq of equipments) {
    for (const db of eq.dataBindings) {
      const s = map[db.deviceId] ?? (map[db.deviceId] = new Set<string>());
      s.add(db.key);
    }
  }
  return map;
}
