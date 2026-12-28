import type { TFunction } from "i18next";
import type { EquipmentWithDetails, RecipeInfo, ZoneModeImpactAction } from "../types";
import { heaterModeKey } from "../components/equipments/heaterMode";
import { brightnessPercent, brightnessScale } from "./brightness";
import { formatPercent, formatTemperature } from "./format";
import {
  isPilotWireMode,
  PILOT_WIRE_ORDER_CATEGORY,
  relayToggle,
  resolveHeaterState,
  type PilotWireMode,
} from "./heater-contract";
import { recipeName } from "./recipe-i18n";
import { instanceEquipmentNames, shortNameList } from "./recipe-slots";

// What a mode does, in words: the mode's page and the zone's modes panel both
// read it here, so they cannot say it differently (#1566).

const SETPOINT_CATEGORIES = new Set(["set_setpoint", "set_pool_temperature_setpoint"]);

type OrderAction = ZoneModeImpactAction & { type: "order" };

/** The mode an order puts a heater in, or null when it is not a mode order. */
function heaterOrderMode(action: OrderAction, eq: EquipmentWithDetails): PilotWireMode | null {
  const order = eq.orderBindings.find((o) => o.alias === action.orderAlias);
  if (order?.category === PILOT_WIRE_ORDER_CATEGORY) {
    return isPilotWireMode(action.value) ? action.value : null;
  }
  const { wiring } = resolveHeaterState(eq.dataBindings, eq.orderBindings);
  if (wiring !== "relay" || action.orderAlias !== relayToggle(eq.orderBindings)?.alias) return null;
  // An order carries the value the relay then reports: ON is eco, OFF comfort.
  return resolveHeaterState([{ alias: "state", value: action.value }], []).mode;
}

/** What an order asks of its equipment, without the equipment's name. */
export function orderDetail(
  action: OrderAction,
  eq: EquipmentWithDetails | undefined,
  t: TFunction,
): string {
  const { orderAlias: alias, value } = action;

  // Spec 190: a door takes the same Open / Close orders as a shutter. Spec 257: a window too.
  if (eq?.type === "shutter" || eq?.type === "door" || eq?.type === "window") {
    if (alias === "state" && value === "OPEN") return t("controls.open");
    if (alias === "state" && value === "CLOSE") return t("controls.close");
    if (alias === "position") return `${t("controls.position")} ${formatPercent(Number(value))}`;
  }
  if (eq?.type === "heater") {
    const mode = heaterOrderMode(action, eq);
    if (mode) return t(heaterModeKey(mode));
  }
  if (eq?.type.startsWith("light_") && alias === "brightness") {
    const scale = brightnessScale(eq.orderBindings.find((o) => o.alias === "brightness"));
    return `${t("controls.brightness")} ${formatPercent(brightnessPercent(Number(value), scale))}`;
  }
  // The alias is the contract of a thermostat, the category that of a pool.
  const category = eq?.orderBindings.find((o) => o.alias === alias)?.category;
  const isSetpoint = alias === "setpoint" || SETPOINT_CATEGORIES.has(category ?? "");
  if (isSetpoint && isNumeric(value)) {
    return `${t("category.setpoint")} ${formatTemperature(Number(value))}`;
  }
  if (alias === "state" && (value === "ON" || value === "OFF")) {
    return t(value === "ON" ? "controls.on" : "controls.off");
  }
  if (alias === "turn_on" && typeof value === "boolean") {
    return t(value ? "controls.on" : "controls.off");
  }
  return `${alias} = ${JSON.stringify(value)}`;
}

function isNumeric(value: unknown): boolean {
  return (
    typeof value === "number" ||
    (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
  );
}

/** A recipe instance by name, with what it acts on: « Presence thermostat, Stove ». */
export function impactInstanceLabel(
  instanceId: string,
  instances: readonly { id: string; recipeId: string; params: Record<string, unknown> }[],
  recipes: readonly RecipeInfo[],
  equipments: readonly { id: string; name: string }[],
  lang: string,
): string {
  const instance = instances.find((i) => i.id === instanceId);
  if (!instance) return instanceId;
  const recipe = recipes.find((r) => r.id === instance.recipeId);
  if (!recipe) return instance.recipeId;
  const names = shortNameList(instanceEquipmentNames(recipe.slots, instance.params, equipments));
  const more = names.more > 0 ? ` +${names.more}` : "";
  return [recipeName(recipe, lang), names.text].filter(Boolean).join(", ") + more;
}
