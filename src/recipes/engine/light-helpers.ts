// ============================================================
// Shared light helpers (used by Motion Light, Switch Light, etc.)
// ============================================================

import { findDataByCategory, findOrderByCategory } from "../../shared/binding-lookup.js";
import { withCurrentNames } from "../../shared/legacy-on-off.js";
import { dimmerSends, lightIsOn, switchSends, type Send } from "../../shared/light-modules.js";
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

type Light = NonNullable<ReturnType<RecipeContext["equipmentManager"]["getByIdWithDetails"]>>;

/** The light's name and, when it has several modules, the one behind this order. */
function nameOf(light: Light, { alias, category }: Light["orderBindings"][number]): string {
  const several =
    category && light.orderBindings.some((o) => o.category === category && o.alias !== alias);
  if (!several) return light.name;
  const devices = light.orderBindings.filter((o) => o.alias === alias).map((o) => o.deviceName);
  return `${light.name} (${[...new Set(devices)].join(", ")}, ${alias})`;
}

/**
 * Send one order without waiting for its outcome, and write a refusal in the
 * log of the recipe instance (#1648).
 *
 * The helpers are not async: published recipes read the `string[]` they return
 * at once (`RecipeHelpers` in src/shared/types.ts), so these errors only name
 * the lights without a usable order. What happens to an order is known later,
 * and in two ways: the promise resolves with `success: false` when a connected
 * integration refuses, and rejects when the order cannot be sent.
 *
 * The last catch is for the log itself: by then the instance may be stopped or
 * deleted, or the database closed.
 */
function send(light: Light, { alias, value }: Send, ctx: RecipeContext, action: string): void {
  const order = light.orderBindings.find((o) => o.alias === alias);
  const name = order ? nameOf(light, order) : light.name;
  const refused = (reason: string) => ctx.log(`${name} could not be ${action}: ${reason}`, "error");
  ctx
    .dispatchOrder(light.id, alias, value)
    .then(
      ({ success, error }) => {
        if (!success) refused(error ?? "order refused");
      },
      (err: unknown) => refused(err instanceof Error ? err.message : String(err)),
    )
    .catch(() => {});
}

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
    for (const sent of switchSends(light, first, target === "on")) {
      send(light, sent, ctx, `turned ${target}`);
    }
  }
  return errors;
}

/**
 * Turn on all lights via their toggle order binding.
 * Returns one message per light without one, not the refusals (see `send`).
 */
export function turnOnLights(lightIds: string[], ctx: RecipeContext): string[] {
  return switchLights(lightIds, ctx, "on");
}

/**
 * Turn off all lights via their toggle order binding.
 * Returns one message per light without one, not the refusals (see `send`).
 */
export function turnOffLights(lightIds: string[], ctx: RecipeContext): string[] {
  return switchLights(lightIds, ctx, "off");
}

/**
 * Set brightness on all lights that have a brightness order binding. The value
 * is on the scale of a light's first dimmer; its others take the same share.
 * Silently skips lights without brightness capability (light_onoff).
 * Always returns an empty array, refusals included (see `send`).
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
    for (const sent of dimmerSends(equipment, first)) {
      send(equipment, sent, ctx, `set to brightness ${sent.value}`);
    }
  }
  return errors;
}
