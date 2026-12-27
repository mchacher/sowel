/**
 * Spec 258, FR5: where the home battery stands among the loads of
 * `energy.arbiter.priority`. One rule for the arbiter, the daily metrics and
 * the settings card. Pure TypeScript, bundled by the UI.
 */

/**
 * The battery's index in `order`, or the index it would be inserted at when the
 * user has not placed it yet: just before the first EV charger, last without
 * one. A water heater needs a few kWh and stops, a car can absorb the whole day.
 */
export function homeBatteryIndex(
  order: readonly string[],
  batteryId: string,
  isEvCharger: (id: string) => boolean,
): number {
  const placed = order.indexOf(batteryId);
  if (placed !== -1) return placed;
  const charger = order.findIndex(isEvCharger);
  return charger === -1 ? order.length : charger;
}

/**
 * Whether a load is ranked below the battery. A load absent from `order` comes
 * after every load in it, so it is below a placed battery. While the battery
 * itself is not placed, only an EV charger, or a load after one, is below it.
 */
export function isBelowHomeBattery(
  order: readonly string[],
  batteryId: string,
  loadId: string,
  isEvCharger: (id: string) => boolean,
): boolean {
  const battery = homeBatteryIndex(order, batteryId, isEvCharger);
  const load = order.indexOf(loadId);
  if (load !== -1) return load >= battery;
  return battery < order.length || isEvCharger(loadId);
}
