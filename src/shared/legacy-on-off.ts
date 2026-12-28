// ============================================================
// Former names of the on/off category (spec 264), to be removed by #1615
//
// `on_off_state` says on or off on any equipment. Before it, a relay or a lamp
// declared `light_state`, and some thermostats, TVs and washers a boolean
// `power`. Packages released before Sowel 1.109.0 still use those names.
//
// They are known HERE and nowhere else in Sowel:
// - coming in, `currentCategory` renames what a plugin, an annex or a stored
//   row declares;
// - going out, `legacyEquipmentView` gives a recipe written for an older Sowel
//   the name it looks for.
// ============================================================

import type { DataCategory, DataType } from "./types.js";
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

/**
 * Whether a package was written for a Sowel older than `on_off_state`: its
 * manifest asks for less, or for nothing.
 */
export function predatesOnOffState(sowelVersion: string | undefined): boolean {
  return !sowelVersion || !satisfiesMinVersion(sowelVersion, ON_OFF_STATE_SINCE);
}

interface WithBindings {
  dataBindings: { category: string }[];
}
type Reader = {
  getDataBindingsWithValues(id: string): { category: string }[];
  getByIdWithDetails(id: string): WithBindings | null;
  getAllWithDetails(): WithBindings[];
};

const formerBinding = <B extends { category: string }>(b: B): B =>
  b.category === "on_off_state" ? { ...b, category: FORMER_ON_OFF } : b;
const formerEquipment = <E extends WithBindings>(e: E): E => ({
  ...e,
  dataBindings: e.dataBindings.map(formerBinding),
});

/** The views handed out, back to what they show: Sowel's own helpers read the current names. */
const viewed = new WeakMap<object, object>();

/**
 * The equipments as a recipe older than `on_off_state` expects them: the same
 * object, whose readings say `light_state`. Everything else goes through.
 */
export function legacyEquipmentView<T extends Reader>(equipments: T): T {
  const view = new Proxy(equipments, {
    get(target, prop) {
      if (prop === "getDataBindingsWithValues") {
        return (id: string) => target.getDataBindingsWithValues(id).map(formerBinding);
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
