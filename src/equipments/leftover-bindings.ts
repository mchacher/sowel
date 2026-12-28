// ============================================================
// What an API creation keeps beside the plan of the form (spec 267)
//
// `POST /equipments` with `deviceIds` used to bind every point of every device.
// It now follows the plan of the form, which takes nothing from some devices: a
// clamp beside a relay, a module without categories. A client written before
// that gets their points as it did, under the device's own keys.
// ============================================================

import type { PlannedBinding } from "../shared/binding-plan.js";
import { METERING_CATEGORIES } from "../shared/constants.js";
import { isCycleMachine } from "../shared/cycle-machine-contract.js";
import { bindsOnOffOf } from "../shared/own-on-off.js";
import type { DeviceWithDetails, EquipmentType, OrderCategory } from "../shared/types.js";

/** A binding to write. */
export type NewBinding = Pick<PlannedBinding, "kind" | "sourceId" | "alias">;

/** Types that only ever took what their contract lists: nothing is left beside it. */
const hasClosedContract = (type: EquipmentType): boolean =>
  isCycleMachine(type) || type === "media_player" || type === "home_battery";

/**
 * Types whose plan may read a device and leave its commands, or the consumption
 * of the plug that switches it: they would be lost.
 */
const KEEPS_THE_REST: ReadonlySet<EquipmentType> = new Set<EquipmentType>([
  "heater",
  "water_valve",
  "ev_charger",
]);

/** Orders that move something: never the command of a radiator, a valve or a charger. */
const MOVING: ReadonlySet<string> = new Set<OrderCategory>([
  "shutter_move",
  "pool_cover_move",
  "gate_trigger",
]);

/**
 * The points the plan leaves of these devices and an API creation keeps. They
 * come after the plan and never take a name from it: one that is taken is
 * numbered. `refused`: points nothing may bind.
 */
export function leftoverBindings(
  type: EquipmentType,
  devices: readonly DeviceWithDetails[],
  plan: readonly PlannedBinding[],
  refused: ReadonlySet<string>,
): NewBinding[] {
  if (hasClosedContract(type)) return [];
  const left: NewBinding[] = [];
  const taken = {
    data: new Set(plan.filter((p) => p.kind === "data").map((p) => p.alias)),
    order: new Set(plan.filter((p) => p.kind === "order").map((p) => p.alias)),
  };
  const add = (kind: "data" | "order", sourceId: string, name: string) => {
    let alias = name;
    for (let n = 2; taken[kind].has(alias); n++) alias = `${name}_${n}`;
    taken[kind].add(alias);
    left.push({ kind, sourceId, alias });
  };

  for (const device of devices) {
    const mine = plan.filter((p) => p.deviceId === device.id);
    const metered = device.data.filter((d) => METERING_CATEGORIES.has(d.category));
    if (mine.length === 0) {
      for (const data of device.data) {
        if (refused.has(data.id)) continue;
        // Spec 264 — not the relay of the plug that meters it.
        if (data.category === "on_off_state" && !bindsOnOffOf(type, device, devices)) continue;
        add("data", data.id, data.key);
      }
    } else if (
      KEEPS_THE_REST.has(type) &&
      !mine.some((p) => metered.some((d) => d.id === p.sourceId))
    ) {
      for (const data of metered) if (!refused.has(data.id)) add("data", data.id, data.key);
    }
    // Spec 263 — no command of a device in measures only.
    if (device.measuresOnly || mine.some((p) => p.kind === "order")) continue;
    // What works a gate on a module the form does not know: the one order that
    // opens and closes (a cover's module), else the only order there is.
    const moves = device.orders.filter((o) => o.category === "shutter_move");
    const [command, ...others] = moves.length > 0 ? moves : device.orders;
    const isGateCommand =
      type === "gate" && command && others.length === 0 && !taken.order.has("command");
    if (isGateCommand) add("order", command.id, "command");
    if (mine.length === 0 || KEEPS_THE_REST.has(type)) {
      for (const order of device.orders) {
        if (KEEPS_THE_REST.has(type) && order.category && MOVING.has(order.category)) continue;
        if (!isGateCommand || order !== command) add("order", order.id, order.key);
      }
    }
  }
  return left;
}
