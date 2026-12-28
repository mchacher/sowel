// ============================================================
// Former names of the on/off category (spec 264), to be removed by #1615
//
// `on_off_state` says on or off on any equipment, and `toggle_power` switches
// it. Before them, a relay or a lamp declared `light_state` and `light_toggle`,
// some thermostats, TVs and washers a boolean `power`, and a valve or a pool
// pump had an order name of its own. Packages released before Sowel 1.109.0
// still use those names.
//
// They are known HERE and nowhere else in Sowel:
// - coming in, `currentCategory` and `currentOrderCategory` rename what a
//   plugin, an annex or a stored row declares;
// - going out, `legacyEquipmentView` gives a recipe written for an older Sowel
//   the names it looks for.
// ============================================================

import type { DataCategory, DataType, OrderCategory } from "./types.js";
import { satisfiesMinVersion } from "./version.js";

/** The first version of Sowel that knows `on_off_state` on every equipment. */
export const ON_OFF_STATE_SINCE = "1.109.0";

/** What a relay's or a lamp's on/off was called. */
const FORMER_ON_OFF = "light_state";

/** The category Sowel stores for the one declared. `power` is watts: a boolean there is on/off. */
export function currentCategory(declared: string, type: DataType): DataCategory {
  if (declared === FORMER_ON_OFF) return "on_off_state";
  if (declared === "power" && type === "boolean") return "on_off_state";
  return declared as DataCategory;
}

/** What the on/off order was called: a lamp's or a relay's, a valve's, a pool pump's. */
export const FORMER_TOGGLES: readonly string[] = [
  "light_toggle",
  "valve_toggle",
  "pool_pump_toggle",
];

/** The category Sowel stores for the order declared. */
export function currentOrderCategory(declared: string | undefined): OrderCategory | undefined {
  if (declared !== undefined && FORMER_TOGGLES.includes(declared)) return "toggle_power";
  return declared as OrderCategory | undefined;
}

/**
 * Whether a package was written for a Sowel older than `on_off_state`: its
 * manifest asks for less, or for nothing.
 */
export function predatesOnOffState(sowelVersion: string | undefined): boolean {
  return !sowelVersion || !satisfiesMinVersion(sowelVersion, ON_OFF_STATE_SINCE);
}

interface WithBindings {
  type: string;
  dataBindings: { category: string }[];
  orderBindings: { category?: string; type: string }[];
}
type Reader = {
  getDataBindingsWithValues(id: string): { category: string }[];
  getOrderBindingsWithDetails(id: string): { category?: string; type: string }[];
  getByIdWithDetails(id: string): WithBindings | null;
  getAllWithDetails(): WithBindings[];
};

const formerBinding = <B extends { category: string }>(b: B): B =>
  b.category === "on_off_state" ? { ...b, category: FORMER_ON_OFF } : b;
/** Types whose published plugins declared `toggle_power`; the others are relays. */
const FORMER_APPLIANCES: readonly string[] = ["thermostat", "media_player", "ev_charger"];

/** What the order was called on that equipment. Sowel itself renamed a pool pump's. */
function formerToggle(e: WithBindings, order: WithBindings["orderBindings"][number]): string {
  if (e.type === "pool_pump") return order.type === "enum" ? "pool_pump_toggle" : "light_toggle";
  return FORMER_APPLIANCES.includes(e.type) ? "toggle_power" : "light_toggle";
}
const formerEquipment = <E extends WithBindings>(e: E): E => ({
  ...e,
  dataBindings: e.dataBindings.map(formerBinding),
  orderBindings: e.orderBindings.map((o) =>
    o.category === "toggle_power" ? { ...o, category: formerToggle(e, o) } : o,
  ),
});

/** The views handed out, back to what they show: Sowel's own helpers read the current names. */
const viewed = new WeakMap<object, object>();

/**
 * The equipments as a recipe older than `on_off_state` expects them: the same
 * object, whose on/off has its former names. Everything else goes through.
 */
export function legacyEquipmentView<T extends Reader>(equipments: T): T {
  const view = new Proxy(equipments, {
    get(target, prop) {
      if (prop === "getDataBindingsWithValues") {
        return (id: string) => target.getDataBindingsWithValues(id).map(formerBinding);
      }
      if (prop === "getOrderBindingsWithDetails") {
        return (id: string) => {
          const equipment = target.getByIdWithDetails(id);
          return equipment ? formerEquipment(equipment).orderBindings : [];
        };
      }
      if (prop === "getByIdWithDetails") {
        return (id: string) => {
          const equipment = target.getByIdWithDetails(id);
          return equipment && formerEquipment(equipment);
        };
      }
      if (prop === "getAllWithDetails") {
        return () => target.getAllWithDetails().map(formerEquipment);
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  viewed.set(view, equipments);
  return view;
}

/** What a view shows, or the object itself when it is not one. */
export function withCurrentNames<T extends object>(equipments: T): T {
  return (viewed.get(equipments) as T | undefined) ?? equipments;
}
