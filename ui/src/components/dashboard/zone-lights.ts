import { executeEquipmentOrder } from "../../api";
import {
  brightnessPercent,
  brightnessRaw,
  brightnessScale,
  type BrightnessScale,
} from "../../lib/brightness";
import { dimmerSends, sendAll } from "../../lib/light-modules";
import type { EquipmentWithDetails } from "../../types";
import { countsAsLit, findDataByCategory, findOrderByCategory } from "../equipments/bindingUtils";
import { zoneOrderBinding } from "./zone-orders";

const PERCENT: BrightnessScale = { min: 0, max: 100 };

export interface ZoneLights {
  onCount: number;
  allDimmable: boolean;
  /** The scale of the zone's slider: the one its dimmers share, else a percentage. */
  scale: BrightnessScale;
  /** The dimmers count differently: one value cannot suit them all. */
  mixed: boolean;
  /** The mean level, on `scale`. */
  avgBrightness: number | null;
}

/** Of its first dimmer, gone or not: its last reading is on that scale. */
const scaleOf = (light: EquipmentWithDetails): BrightnessScale =>
  brightnessScale(findOrderByCategory(light.orderBindings, ["set_brightness"]));

/** How a zone's lights read on its tile and in its sheet (#1642). */
export function zoneLights(lights: readonly EquipmentWithDetails[]): ZoneLights {
  const dimmable = lights.filter((l) => l.type === "light_dimmable" || l.type === "light_color");
  const scales = dimmable.map(scaleOf);
  const first = scales[0] ?? brightnessScale();
  const mixed = scales.some((s) => s.min !== first.min || s.max !== first.max);
  const levels = dimmable.flatMap((light, i) => {
    const value = findDataByCategory(light.dataBindings, ["light_brightness"])?.value;
    if (typeof value !== "number") return [];
    return [mixed ? brightnessPercent(value, scales[i]) : value];
  });
  return {
    onCount: lights.filter(countsAsLit).length,
    allDimmable: lights.length > 0 && dimmable.length === lights.length,
    scale: mixed ? PERCENT : first,
    mixed,
    avgBrightness:
      levels.length > 0 ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : null,
  };
}

/**
 * Dims the zone. The zone order carries one value, which each light takes on the
 * scale of its first dimmer. When the scales differ, each light gets its own order,
 * as its own slider sends it.
 */
export async function dimZone(
  lights: readonly EquipmentWithDetails[],
  { mixed }: ZoneLights,
  value: number,
  onCommand: (orderKey: string, value?: unknown) => void | Promise<void>,
): Promise<void> {
  if (!mixed) {
    await onCommand("allLightsBrightness", value);
    return;
  }
  await Promise.allSettled(
    lights.map(async (light) => {
      const order = light.enabled ? zoneOrderBinding(light, "set_brightness") : undefined;
      if (!order) return;
      const scale = brightnessScale(order);
      const raw = brightnessRaw(value, scale);
      // As `dimmerSends`: a dimmed light does not go out.
      const level = value > 0 ? Math.max(scale.min + 1, raw) : raw;
      await sendAll(dimmerSends(light, { alias: order.alias, value: level }), (alias, v) =>
        executeEquipmentOrder(light.id, alias, v),
      );
    }),
  );
}
