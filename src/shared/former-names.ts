// ============================================================
// Former names of categories (specs 264 and 271), to be removed by #1615
//
// Packages, satellite boxes and backups older than a renaming go on using the
// names they were written with. Those names are known HERE and nowhere else in
// Sowel:
// - coming in, `currentCategory` and `currentOrderCategory` rename what a
//   plugin, an annex or a stored row declares;
// - what only the type of the equipment tells (a heat pump's mode, a door's end
//   state) is corrected by `inferDataBindingCategory`;
// - going out, `formerEquipmentView` gives a recipe written for an older Sowel
//   the names of its time.
//
// 1.109.0 (spec 264): `on_off_state` says on or off on any equipment, and
// `toggle_power` switches it.
// 1.110.0 (spec 271): a category no longer repeats its equipment, and
// `appliance_state` is a machine's state only.
//
// A role (the alias of a binding) is never renamed: there is nothing here for it.
// ============================================================

import type { DataCategory, DataType, OrderCategory } from "./types.js";
import { satisfiesMinVersion } from "./version.js";

const ON_OFF_STATE_SINCE = "1.109.0";
const EQUIPMENT_FREE_NAMES_SINCE = "1.110.0";

// ============================================================
// Coming in
// ============================================================

/** Former name of a reading, whatever its equipment. */
const DATA_NAMES: Readonly<Record<string, DataCategory>> = {
  // 1.109.0
  light_state: "on_off_state",
  // 1.110.0
  pool_water_temperature: "temperature_water",
  pool_temperature_setpoint: "setpoint",
  home_battery_level: "battery_level",
  ev_battery_level: "battery_level",
  cycle_energy: "session_energy",
  ev_session_energy: "session_energy",
  gate_state: "opening_state",
  cover_state: "opening_state",
  // Nothing published them, nothing read them.
  uv: "generic",
  solar_radiation: "generic",
};

/** A boolean is on or off, where the name now means something else: watts, a machine's state. */
const FORMER_ON_OFF_BOOLEANS: readonly string[] = ["power", "appliance_state"];

const ORDER_NAMES: Readonly<Record<string, OrderCategory>> = {
  // 1.109.0
  light_toggle: "toggle_power",
  valve_toggle: "toggle_power",
  pool_pump_toggle: "toggle_power",
  // 1.110.0
  set_pool_temperature_setpoint: "set_setpoint",
  display_wake: "wake",
  ev_wake: "wake",
};

export const FORMER_DATA_NAMES: readonly string[] = Object.keys(DATA_NAMES);
export const FORMER_ORDER_NAMES: readonly string[] = Object.keys(ORDER_NAMES);

/** The category Sowel stores for the one declared. */
export function currentCategory(declared: string, type: DataType): DataCategory {
  if (type === "boolean" && FORMER_ON_OFF_BOOLEANS.includes(declared)) return "on_off_state";
  return Object.hasOwn(DATA_NAMES, declared) ? DATA_NAMES[declared] : (declared as DataCategory);
}

/** The category Sowel stores for the order declared. */
export function currentOrderCategory(declared: string | undefined): OrderCategory | undefined {
  return declared !== undefined && Object.hasOwn(ORDER_NAMES, declared)
    ? ORDER_NAMES[declared]
    : (declared as OrderCategory | undefined);
}

// ============================================================
// Going out
// ============================================================

interface DataPoint {
  category: string;
}
interface OrderPoint {
  category?: string;
  type: string;
}
interface WithBindings {
  type: string;
  dataBindings: DataPoint[];
  orderBindings: OrderPoint[];
  computedData?: { category?: string }[];
}

/** One renaming, undone: what each name was before that version of Sowel. */
interface Step {
  since: string;
  data(category: string, equipment: WithBindings): string;
  order(order: OrderPoint, equipment: WithBindings): string | undefined;
}

type ByType = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Category, then equipment type: what it was called there. */
const DATA_BEFORE_1_110: ByType = {
  temperature_water: { pool_heat_pump: "pool_water_temperature" },
  setpoint: { pool_heat_pump: "pool_temperature_setpoint" },
  operation_mode: { pool_heat_pump: "appliance_state" },
  battery_level: {
    electric_vehicle: "ev_battery_level",
    home_battery: "home_battery_level",
    // An annex's home battery is mirrored as a sensor.
    sensor: "home_battery_level",
  },
  session_energy: {
    ev_charger: "ev_session_energy",
    washing_machine: "cycle_energy",
    appliance: "cycle_energy",
  },
  opening_state: {
    gate: "gate_state",
    pool_cover: "cover_state",
    door: "generic",
    window: "generic",
  },
  water_flow: { water_valve: "generic" },
};
const ORDERS_BEFORE_1_110: ByType = {
  set_setpoint: { pool_heat_pump: "set_pool_temperature_setpoint" },
  wake: { display: "display_wake", electric_vehicle: "ev_wake" },
};

/** Types whose published plugins declared `toggle_power`; the others are relays. */
const FORMER_APPLIANCES: readonly string[] = ["thermostat", "media_player", "ev_charger"];

/** The newest first: each step gives the names the next one starts from. */
const STEPS: readonly Step[] = [
  {
    since: EQUIPMENT_FREE_NAMES_SINCE,
    data(category, equipment) {
      // A charger that sees its car said so of its own on/off. A metered one shows a plug's.
      if (
        category === "on_off_state" &&
        equipment.type === "ev_charger" &&
        equipment.dataBindings.some((b) => b.category === "ev_vehicle_state")
      ) {
        return "appliance_state";
      }
      return DATA_BEFORE_1_110[category]?.[equipment.type] ?? category;
    },
    order: ({ category }, { type }) =>
      category && (ORDERS_BEFORE_1_110[category]?.[type] ?? category),
  },
  {
    since: ON_OFF_STATE_SINCE,
    data: (category) => (category === "on_off_state" ? "light_state" : category),
    order(order, { type }) {
      if (order.category !== "toggle_power") return order.category;
      // Sowel itself renamed a pool pump's, by the shape of the order.
      if (type === "pool_pump") {
        return order.type === "enum" ? "pool_pump_toggle" : "light_toggle";
      }
      return FORMER_APPLIANCES.includes(type) ? "toggle_power" : "light_toggle";
    },
  },
];

const stepsFor = (sowelVersion: string | undefined): readonly Step[] =>
  STEPS.filter((s) => !sowelVersion || !satisfiesMinVersion(sowelVersion, s.since));

/**
 * Whether a package was written before a renaming: its manifest asks for an
 * older Sowel, or for none.
 */
export function usesFormerNames(sowelVersion: string | undefined): boolean {
  return stepsFor(sowelVersion).length > 0;
}

const former = <P extends { category?: string }>(point: P, category: string): P =>
  category === point.category ? point : { ...point, category };

function formerEquipment<E extends WithBindings>(equipment: E, steps: readonly Step[]): E {
  return steps.reduce<E>(
    (e, step) => ({
      ...e,
      dataBindings: e.dataBindings.map((b) => former(b, step.data(b.category, e))),
      ...(e.computedData && {
        computedData: e.computedData.map((c) =>
          c.category ? former(c, step.data(c.category, e)) : c,
        ),
      }),
      orderBindings: e.orderBindings.map((o) => {
        const category = step.order(o, e);
        return category === o.category ? o : { ...o, category };
      }),
    }),
    equipment,
  );
}

type Reader = {
  getById(id: string): { type: string } | null;
  getDataBindingsWithValues(id: string): DataPoint[];
  getOrderBindingsWithDetails(id: string): OrderPoint[];
  getByIdWithDetails(id: string): WithBindings | null;
  getAllWithDetails(): WithBindings[];
};

/** The views handed out, back to what they show: Sowel's own helpers read the current names. */
const viewed = new WeakMap<object, object>();

/**
 * The equipments as a recipe written for that version of Sowel expects them:
 * the same object, whose categories have the names of the time. Everything else
 * goes through.
 */
export function formerEquipmentView<T extends Reader>(
  equipments: T,
  sowelVersion: string | undefined,
): T {
  const steps = stepsFor(sowelVersion);
  if (steps.length === 0) return equipments;
  const one = (id: string) => {
    const equipment = equipments.getByIdWithDetails(id);
    return equipment && formerEquipment(equipment, steps);
  };
  // Read on each event: the type and the bindings, without the rest of the equipment.
  const bindings = (id: string, points: Pick<WithBindings, "dataBindings" | "orderBindings">) =>
    formerEquipment({ type: equipments.getById(id)?.type ?? "", ...points }, steps);
  const readers: Partial<Record<string | symbol, unknown>> = {
    getDataBindingsWithValues: (id: string) =>
      bindings(id, { dataBindings: equipments.getDataBindingsWithValues(id), orderBindings: [] })
        .dataBindings,
    getOrderBindingsWithDetails: (id: string) =>
      bindings(id, { dataBindings: [], orderBindings: equipments.getOrderBindingsWithDetails(id) })
        .orderBindings,
    getByIdWithDetails: one,
    getAllWithDetails: () => equipments.getAllWithDetails().map((e) => formerEquipment(e, steps)),
  };
  const view = new Proxy(equipments, {
    get(target, prop) {
      if (Object.hasOwn(readers, prop)) return readers[prop];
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
