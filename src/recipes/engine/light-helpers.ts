// ============================================================
// Shared light helpers (used by Motion Light, Switch Light, etc.)
// ============================================================

import { findDataByCategory, findOrderByCategory } from "../../shared/binding-lookup.js";
import { withCurrentNames } from "../../shared/legacy-on-off.js";
import { dimmerSends, lightIsOn, switchSends } from "../../shared/light-modules.js";
import type { RecipeContext } from "./recipe.js";

/**
 * Check if any light in the list is currently ON. A light on several modules
 * is on when one of them is (spec 266).
 */
export function isAnyLightOn(lightIds: string[], ctx: RecipeContext): boolean {
  const equipments = withCurrentNames(ctx.equipmentManager);
  for (const lightId of lightIds) {
    const light = equipments.getByIdWithDetails(lightId);
    if (!light) continue;
    const reading = findDataByCategory(light.dataBindings, ["on_off_state"], ["state"])?.value;
    if (lightIsOn(light) ?? (reading === true || String(reading).toUpperCase() === "ON")) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the actual ON or OFF value from the order binding's enumValues.
 * Falls back to uppercase "ON"/"OFF" (Z2M convention) if no enum match found.
 */
function resolveEnumValue(
  stateOrder: { enumValues?: string[] } | undefined,
  target: "on" | "off",
): string {
  const match = stateOrder?.enumValues?.find((v) => v.toLowerCase() === target);
  return match ?? target.toUpperCase();
}

// NOTE: ctx.dispatchOrder returns a rejecting Promise, never throws
// synchronously. The returned errors[] therefore only captures
// equipment-not-found / no-binding-resolved cases — async dispatch failures
// are logged by the dispatcher and best-effort fire-and-forget here.
// Promoting the helpers to async + Promise<string[]> would surface real
// dispatch errors but breaks the public RecipeHelpers contract (see
// src/shared/types.ts:410) consumed by external recipe plugins. Tracked as
// a spec 110 follow-up.

/**
 * Switch every light via its toggle order binding, every module of a light that
 * has several. Category-first (`toggle_power`) so manually-rebound lights (alias
 * = device key) keep working; a light with no compatible binding is reported.
 */
function switchLights(lightIds: string[], ctx: RecipeContext, target: "on" | "off"): string[] {
  const equipments = withCurrentNames(ctx.equipmentManager);
  const errors: string[] = [];
  for (const lightId of lightIds) {
    const light = equipments.getByIdWithDetails(lightId);
    const order = light && findOrderByCategory(light.orderBindings, ["toggle_power"], ["state"]);
    if (!order) {
      errors.push(`${lightId}: no toggle order binding`);
      continue;
    }
    const first = { alias: order.alias, value: resolveEnumValue(order, target) };
    for (const { alias, value } of switchSends(light, first, target === "on")) {
      ctx.dispatchOrder(lightId, alias, value).catch(() => {});
    }
  }
  return errors;
}

/**
 * Turn on all lights via their toggle order binding.
 * Returns an array of error messages (empty if all succeeded).
 */
export function turnOnLights(lightIds: string[], ctx: RecipeContext): string[] {
  return switchLights(lightIds, ctx, "on");
}

/**
 * Turn off all lights via their toggle order binding.
 * Returns an array of error messages (empty if all succeeded).
 */
export function turnOffLights(lightIds: string[], ctx: RecipeContext): string[] {
  return switchLights(lightIds, ctx, "off");
}

/**
 * Set brightness on all lights that have a brightness order binding. The value
 * is on the scale of a light's first dimmer; its others take the same share.
 * Silently skips lights without brightness capability (light_onoff).
 * Returns an array of error messages (empty if all succeeded).
 */
export function setLightsBrightness(
  lightIds: string[],
  ctx: RecipeContext,
  brightness: number,
): string[] {
  const equipments = withCurrentNames(ctx.equipmentManager);
  const errors: string[] = [];
  for (const lightId of lightIds) {
    const equipment = equipments.getByIdWithDetails(lightId);
    if (!equipment) continue;
    const brightnessOrder = findOrderByCategory(
      equipment.orderBindings,
      ["set_brightness"],
      ["brightness"],
    );
    if (!brightnessOrder) continue;
    const first = { alias: brightnessOrder.alias, value: brightness };
    for (const { alias, value } of dimmerSends(equipment, first)) {
      ctx.dispatchOrder(lightId, alias, value).catch(() => {});
    }
  }
  return errors;
}
