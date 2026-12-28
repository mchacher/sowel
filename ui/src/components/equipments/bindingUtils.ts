import { getDevice, addDataBinding, addOrderBinding } from "../../api";
import type {
  DataBindingWithValue,
  DataCategory,
  DeviceWithDetails,
  EquipmentWithDetails,
  OrderBindingWithDetails,
  OrderCategory,
} from "../../types";
import {
  computeBindingPlan,
  computeMissingBindings,
  isRelevantData,
  isRelevantOrder,
  ORDER_CATEGORY_ALIASES,
  readingsOfOthers,
  resolveAlias,
  type PlannedBinding,
} from "../../lib/binding-plan";
import { findDataByCategory, findOrderByCategory } from "../../lib/binding-lookup";
import { isLight, lightIsOn } from "../../lib/light-modules";

// ============================================================
// Read-side resolvers (category-first, alias fallback)
// ============================================================

export { findDataByCategory, findOrderByCategory };
export {
  computeBindingPlan,
  computeMissingBindings,
  isRelevantData,
  isRelevantOrder,
  ORDER_CATEGORY_ALIASES,
  readingsOfOthers,
  resolveAlias,
  type PlannedBinding,
};

interface MinimalOrderBinding {
  alias: string;
  category?: OrderCategory;
}
interface MinimalDataBinding {
  alias: string;
  category?: DataCategory;
}

/**
 * Spec 152 — resolve the MAIN on/off command of a light/switch/water_heater,
 * mirroring exactly what `LightControl` binds to (category-first, then the loose
 * boolean/`state`-enum fallback), while never matching the dedicated solar
 * channel. Callers use it as the render gate for the main toggle so the gate and
 * the control resolve identically (no "gate hides a toggle LightControl would
 * still render" regression for legacy uncategorized bindings).
 */
export function findMainOnOffOrder<T extends MinimalOrderBinding & { type?: string }>(
  bindings: readonly T[],
): T | undefined {
  return (
    findOrderByCategory(bindings, ["toggle_power"], ["state"]) ??
    bindings.find(
      (b) =>
        b.alias !== "solar" &&
        b.category !== "solar_toggle" &&
        (b.type === "boolean" || (b.alias === "state" && b.type === "enum")),
    )
  );
}

// ============================================================
// Writing a plan (the plan itself: src/shared/binding-plan.ts, spec 267)
// ============================================================

/**
 * Write a plan, one binding at a time. A binding that cannot be written (alias
 * conflict, already bound) does not abort the rest; the aliases that failed are
 * returned so a caller acting on an explicit confirmation can say so instead of
 * reporting a success that did not happen.
 */
export async function applyBindingPlan(
  equipmentId: string,
  plan: PlannedBinding[],
): Promise<{ added: number; failed: string[] }> {
  let added = 0;
  const failed: string[] = [];
  for (const item of plan) {
    try {
      if (item.kind === "data") {
        await addDataBinding(equipmentId, { deviceDataId: item.sourceId, alias: item.alias });
      } else {
        await addOrderBinding(equipmentId, { deviceOrderId: item.sourceId, alias: item.alias });
      }
      added++;
    } catch {
      failed.push(item.alias);
    }
  }
  return { added, failed };
}

/** Fetch the devices behind a set of ids, skipping any that cannot be read. */
export async function fetchDevices(deviceIds: string[]): Promise<DeviceWithDetails[]> {
  const devices: DeviceWithDetails[] = [];
  for (const deviceId of deviceIds) {
    try {
      devices.push(await getDevice(deviceId));
    } catch {
      // Skip failed device
    }
  }
  return devices;
}

/** The on/off reading of a relay-style equipment: the first named `state` or of the category. */
export const relayStateBinding = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  // eslint-disable-next-line no-restricted-syntax -- name or category, whichever comes first
  bindings.find((b) => b.alias === "state" || b.category === "on_off_state");

/** The brightness reading of a light: the first of that name or of the category. */
export const brightnessBindingOf = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  // eslint-disable-next-line no-restricted-syntax -- name or category, whichever comes first
  bindings.find((b) => b.alias === "brightness" || b.category === "light_brightness");

/** The position of a cover: by category, then by the names its orders have without one. */
export const coverPositionBinding = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  findDataByCategory(bindings, ["shutter_position"], ["position"], [/^shutter\d*_position$/]);

/** The same for the surfaces that take the first of the category or named `position`. */
export const namedPositionBinding = <T extends MinimalDataBinding>(
  bindings: readonly T[],
): T | undefined =>
  bindings.find((b) => b.category === "shutter_position" || b.alias === "position") ??
  coverPositionBinding(bindings);

/**
 * Whether a relay-style equipment (light, heater, plug, valve, pump) is on:
 * `true` or « ON » in any case. The controls and the row's tile (spec 208) read
 * it here, so they never disagree. False when there is no such binding.
 */
export function relayStateOn(
  bindings: readonly (MinimalDataBinding & { value?: unknown })[],
): boolean {
  return saysOn(relayStateBinding(bindings));
}

const saysOn = (reading?: { value?: unknown }): boolean =>
  reading?.value === true || reading?.value === 1 || String(reading?.value).toUpperCase() === "ON";

/**
 * The reading of the channel an order drives: same device, same key. The last
 * resort of an equipment bound before the categories, under another name than
 * `state` (spec 266).
 */
export const readingBehind = (
  order: { deviceId: string; key: string } | undefined,
  readings: readonly DataBindingWithValue[],
): DataBindingWithValue | undefined =>
  order && readings.find((d) => d.deviceId === order.deviceId && d.key === order.key);

/**
 * The channel a water heater's tile shows and switches, and its reading: the main
 * relay, or the solar one when it is alone (spec 152). Without any order, the
 * reading there is. The computer and the phone both ask here, so what is shown is
 * always what a press changes.
 */
export function waterHeaterChannel({
  dataBindings,
  orderBindings,
}: Pick<EquipmentWithDetails, "dataBindings" | "orderBindings">): {
  order: OrderBindingWithDetails | undefined;
  isOn: boolean;
} {
  const solar = findOrderByCategory(orderBindings, ["solar_toggle"], ["solar"]);
  // An unnamed yes/no may be a setting of the relay: the solar order goes first.
  const main =
    findOrderByCategory(orderBindings, ["toggle_power"], ["state"]) ??
    (solar ? undefined : findMainOnOffOrder(orderBindings));
  const order = main ?? solar;
  const mainReading = relayStateBinding(dataBindings);
  const solarReading = findDataByCategory(dataBindings, ["solar_state"], ["solar_state"]);
  const named = main ? mainReading : order ? solarReading : (mainReading ?? solarReading);
  return { order, isOn: saysOn(named ?? readingBehind(order, dataBindings)) };
}

type Light = Pick<EquipmentWithDetails, "type" | "dataBindings" | "orderBindings" | "statusReason">;

/** What `readingBehind` finds for a light's own on/off, and nothing for another type. */
export const lightReading = ({
  type,
  dataBindings,
  orderBindings,
}: Light): DataBindingWithValue | undefined =>
  isLight(type) ? readingBehind(findMainOnOffOrder(orderBindings), dataBindings) : undefined;

/**
 * Whether the main on/off shown by `LightControl`, a tile or a row is on. A light
 * on several modules is on when one of them is.
 */
export const isSwitchedOn = (equipment: Light): boolean =>
  lightIsOn(equipment) ??
  saysOn(relayStateBinding(equipment.dataBindings) ?? lightReading(equipment));

/** Whether a zone counts a light as on: by category only, as the zone orders reach it. */
export function countsAsLit(light: Light): boolean {
  const value = findDataByCategory(light.dataBindings, ["on_off_state"])?.value;
  return lightIsOn(light) ?? (value === true || value === "ON" || value === 1);
}
