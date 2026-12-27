/**
 * Spec 258, FR5: the order the surplus is shared in, home battery included.
 *
 * One function for everybody who needs that order: the arbiter's decisions, its
 * roster, the daily metrics and the settings card. What is displayed is then what
 * is decided, and saving the displayed order moves nobody. Pure TypeScript,
 * bundled by the UI.
 */

export interface RankedLoad {
  id: string;
  isEvCharger: boolean;
}

/** The enabled home battery, the only one a house can have. */
export function findHomeBattery<T extends { type: string; enabled: boolean }>(
  equipments: readonly T[],
): T | null {
  return equipments.find((eq) => eq.type === "home_battery" && eq.enabled) ?? null;
}

/** The loads the surplus is shared between: the equipments declared flexible. */
export function rankedLoads(
  equipments: readonly { id: string; type: string; energyProfile?: unknown }[],
): RankedLoad[] {
  return equipments
    .filter((eq) => eq.energyProfile)
    .map((eq) => ({ id: eq.id, isEvCharger: eq.type === "ev_charger" }));
}

/** The ids of `energy.arbiter.priority`, null when the setting is not JSON. */
export function parseArbiterPriority(raw: string | null | undefined): string[] | null {
  if (!raw) return [];
  try {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return null;
  }
}

/**
 * The effective order, from `energy.arbiter.priority` and the declared flexible
 * loads. The listed ids keep their order; the loads the list does not hold are
 * added to it.
 *
 * - Without a battery, or with one the user has placed: they come last.
 * - With a battery the user has not placed: it stands just before the first EV
 *   charger, after the other devices. A water heater needs a few kWh and stops, a
 *   car can absorb the whole day. So an unlisted charger comes last, below it, and
 *   any other unlisted load just above it.
 */
export function arbiterOrder(
  priority: readonly string[],
  loads: readonly RankedLoad[],
  batteryId: string | null,
): string[] {
  const unlisted = loads.filter((l) => !priority.includes(l.id));
  const ids = (list: readonly RankedLoad[]) => list.map((l) => l.id);
  if (batteryId === null || priority.includes(batteryId)) return [...priority, ...ids(unlisted)];
  const chargers = new Set(ids(loads.filter((l) => l.isEvCharger)));
  const first = priority.findIndex((id) => chargers.has(id));
  const place = first === -1 ? priority.length : first;
  return [
    ...priority.slice(0, place),
    ...ids(unlisted.filter((l) => !l.isEvCharger)),
    batteryId,
    ...priority.slice(place),
    ...ids(unlisted.filter((l) => l.isEvCharger)),
  ];
}

/** Whether a load comes after the battery in an `arbiterOrder`. A load the order
 *  does not hold comes after everything. */
export function isBelowHomeBattery(
  order: readonly string[],
  batteryId: string,
  loadId: string,
): boolean {
  const load = order.indexOf(loadId);
  return load === -1 || load > order.indexOf(batteryId);
}
