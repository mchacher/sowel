import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FORMER_DATA_NAMES,
  FORMER_ORDER_NAMES,
  currentCategory,
  currentOrderCategory,
  formerEquipmentView,
  usesFormerNames,
  withCurrentNames,
} from "./former-names.js";

describe("currentCategory (specs 264 and 271)", () => {
  it.each([
    ["light_state", "boolean", "on_off_state"],
    ["light_state", "enum", "on_off_state"],
    ["power", "boolean", "on_off_state"],
    ["appliance_state", "boolean", "on_off_state"],
    ["pool_water_temperature", "number", "temperature_water"],
    ["pool_temperature_setpoint", "number", "setpoint"],
    ["home_battery_level", "number", "battery_level"],
    ["ev_battery_level", "number", "battery_level"],
    ["cycle_energy", "number", "session_energy"],
    ["ev_session_energy", "number", "session_energy"],
    ["gate_state", "boolean", "opening_state"],
    ["cover_state", "enum", "opening_state"],
    ["uv", "number", "generic"],
    ["solar_radiation", "number", "generic"],
    ["toString", "number", "toString"],
    ["power", "number", "power"],
    ["on_off_state", "boolean", "on_off_state"],
    ["appliance_state", "enum", "appliance_state"],
    ["media_mute", "boolean", "media_mute"],
    ["generic", "boolean", "generic"],
  ] as const)("%s, %s: %s", (declared, type, expected) => {
    expect(currentCategory(declared, type)).toBe(expected);
  });
});

describe("currentOrderCategory (specs 264 and 271)", () => {
  it.each([
    ["light_toggle", "toggle_power"],
    ["valve_toggle", "toggle_power"],
    ["pool_pump_toggle", "toggle_power"],
    ["set_pool_temperature_setpoint", "set_setpoint"],
    ["display_wake", "wake"],
    ["ev_wake", "wake"],
    ["toggle_power", "toggle_power"],
    ["solar_toggle", "solar_toggle"],
    ["toggle_mute", "toggle_mute"],
    [undefined, undefined],
  ])("%s: %s", (declared, expected) => {
    expect(currentOrderCategory(declared)).toBe(expected);
  });
});

describe("usesFormerNames (specs 264 and 271)", () => {
  it.each([
    [undefined, true],
    ["", true],
    ["1.92.0", true],
    [">=1.109.0", true],
    [">=1.110.0", false],
    ["1.110.0", false],
    [">= 2.0.0", false],
  ])("%s: %s", (version, expected) => {
    expect(usesFormerNames(version)).toBe(expected);
  });
});

describe("formerEquipmentView, before 1.109.0", () => {
  class Equipments {
    readonly #bindings = [
      { alias: "state", category: "on_off_state", value: true },
      { alias: "power", category: "power", value: 12 },
    ];
    readonly #orders = [{ alias: "state", type: "enum", category: "toggle_power", deviceId: "d" }];
    calls = 0;
    getDataBindingsWithValues(_id: string) {
      return this.#bindings;
    }
    getOrderBindingsWithDetails(_id: string) {
      return this.#orders;
    }
    getById(id: string) {
      return id === "gone" ? null : { type: "light_onoff" };
    }
    getByIdWithDetails(id: string) {
      return id === "gone" ? null : this.getAllWithDetails()[0];
    }
    getAllWithDetails() {
      return [
        {
          id: "a",
          type: "light_onoff",
          dataBindings: this.#bindings,
          orderBindings: this.#orders,
        },
      ];
    }
    executeOrder(id: string) {
      this.calls++;
      return `${id}:${this.#bindings.length}`;
    }
  }
  const real = new Equipments();
  const view = formerEquipmentView(real, "1.108.0");
  const former = [
    { alias: "state", category: "light_state", value: true },
    { alias: "power", category: "power", value: 12 },
  ];

  it("shows the former name in the four readers, and nothing else changes", () => {
    expect(view.getDataBindingsWithValues("a")).toEqual(former);
    expect(view.getByIdWithDetails("a")).toEqual({
      id: "a",
      type: "light_onoff",
      dataBindings: former,
      orderBindings: [{ alias: "state", type: "enum", category: "light_toggle", deviceId: "d" }],
    });
    expect(view.getByIdWithDetails("gone")).toBeNull();
    expect(view.getOrderBindingsWithDetails("a")).toMatchObject([{ category: "light_toggle" }]);
    expect(view.getAllWithDetails()[0].dataBindings).toEqual(former);
  });

  it("leaves the object it shows untouched, and its methods work", () => {
    view.getAllWithDetails();
    expect(real.getDataBindingsWithValues("a")[0].category).toBe("on_off_state");
    expect(view.executeOrder("a")).toBe("a:2");
    expect(real.calls).toBe(1);
  });

  it("gives the object back to Sowel's own helpers", () => {
    expect(withCurrentNames(view)).toBe(real);
    expect(withCurrentNames(real)).toBe(real);
  });
});

describe("the on/off order an older recipe sees (spec 264)", () => {
  const toggle = (deviceId: string, type = "boolean") => ({
    type,
    category: "toggle_power",
    deviceId,
  });
  const seen = (type: string, ...orderBindings: ReturnType<typeof toggle>[]) => {
    const equipment = { type, dataBindings: [], orderBindings };
    const view = formerEquipmentView(
      {
        getDataBindingsWithValues: () => [],
        getOrderBindingsWithDetails: () => orderBindings,
        getById: (_id: string) => equipment,
        getByIdWithDetails: (_id: string) => equipment,
        getAllWithDetails: () => [equipment],
      },
      undefined,
    );
    return view.getByIdWithDetails("a")!.orderBindings.map((o) => o.category);
  };

  it.each([
    ["light_onoff", ["light_toggle"]],
    ["switch", ["light_toggle"]],
    ["water_valve", ["light_toggle"]],
    ["ev_charger", ["toggle_power"]],
    ["thermostat", ["toggle_power"]],
    ["media_player", ["toggle_power"]],
  ])("%s: %s", (type, expected) => {
    expect(seen(type, toggle("d"))).toEqual(expected);
  });

  it("a pool pump: by the shape of its order, as Sowel named it", () => {
    expect(seen("pool_pump", toggle("d", "enum"))).toEqual(["pool_pump_toggle"]);
    expect(seen("pool_pump", toggle("d"))).toEqual(["light_toggle"]);
  });

  it("gives no name to an order that has none, like the relay of a TV's plug", () => {
    const relay = { type: "boolean", category: undefined as unknown as string, deviceId: "plug" };
    expect(seen("media_player", toggle("tv"), relay)).toEqual(["toggle_power", undefined]);
  });
});

describe("what a recipe sees, by the version it asks for (spec 271)", () => {
  const seen = (version: string, type: string, data: string[], orders: string[] = []) => {
    const equipment = {
      type,
      dataBindings: data.map((category) => ({ category })),
      orderBindings: orders.map((category) => ({ category, type: "boolean" })),
    };
    const view = formerEquipmentView(
      {
        getDataBindingsWithValues: (_id: string) => equipment.dataBindings,
        getOrderBindingsWithDetails: (_id: string) => equipment.orderBindings,
        getById: (_id: string) => equipment,
        getByIdWithDetails: (_id: string) => equipment,
        getAllWithDetails: () => [equipment],
      },
      version,
    );
    const { dataBindings, orderBindings } = view.getByIdWithDetails("a")!;
    expect(view.getDataBindingsWithValues("a")).toEqual(dataBindings);
    expect(view.getOrderBindingsWithDetails("a")).toEqual(orderBindings);
    return [...dataBindings, ...orderBindings].map((b) => b.category);
  };

  it.each([
    [
      "pool_heat_pump",
      ["temperature_water", "setpoint", "operation_mode", "on_off_state"],
      ["set_setpoint"],
      [
        "pool_water_temperature",
        "pool_temperature_setpoint",
        "appliance_state",
        "on_off_state",
        "set_pool_temperature_setpoint",
      ],
    ],
    [
      "thermostat",
      ["temperature", "setpoint", "operation_mode"],
      ["set_setpoint", "toggle_power"],
      ["temperature", "setpoint", "operation_mode", "set_setpoint", "toggle_power"],
    ],
    [
      "electric_vehicle",
      ["battery_level", "ev_range"],
      ["wake"],
      ["ev_battery_level", "ev_range", "ev_wake"],
    ],
    [
      "home_battery",
      ["battery_power", "battery_level"],
      [],
      ["battery_power", "home_battery_level"],
    ],
    ["sensor", ["battery_level"], [], ["home_battery_level"]],
    ["display", ["display_brightness"], ["wake"], ["display_brightness", "display_wake"]],
    [
      "washing_machine",
      ["appliance_state", "session_energy"],
      [],
      ["appliance_state", "cycle_energy"],
    ],
    [
      "ev_charger",
      ["on_off_state", "ev_vehicle_state", "session_energy"],
      ["toggle_power"],
      ["appliance_state", "ev_vehicle_state", "ev_session_energy", "toggle_power"],
    ],
    // A metered charger: the on/off is the plug's.
    ["ev_charger", ["on_off_state", "power"], [], ["on_off_state", "power"]],
    ["gate", ["opening_state"], ["gate_trigger"], ["gate_state", "gate_trigger"]],
    ["pool_cover", ["opening_state"], [], ["cover_state"]],
    ["door", ["opening_state"], ["shutter_move"], ["generic", "shutter_move"]],
    ["window", ["opening_state"], [], ["generic"]],
    ["water_valve", ["on_off_state", "water_flow"], [], ["on_off_state", "generic"]],
    ["water_heater", ["temperature_water"], [], ["temperature_water"]],
  ])("%s %s %s", (type, data, orders, expected) => {
    expect(seen("1.109.0", type, data, orders)).toEqual(expected);
    // A recipe of today sees the names of today.
    expect(seen("1.110.0", type, data, orders)).toEqual([...data, ...orders]);
  });

  it("goes back through both renamings for an older one", () => {
    const pump = ["temperature_water", "on_off_state"];
    expect(seen("1.108.0", "pool_heat_pump", pump)).toEqual([
      "pool_water_temperature",
      "light_state",
    ]);
    expect(seen("1.108.0", "ev_charger", ["on_off_state", "ev_vehicle_state"])).toEqual([
      "appliance_state",
      "ev_vehicle_state",
    ]);
  });

  it("the values Sowel computes too", () => {
    const pump = {
      type: "pool_heat_pump",
      dataBindings: [],
      orderBindings: [],
      computedData: [{ alias: "effective_water_temperature", category: "temperature_water" }],
    };
    const view = formerEquipmentView(
      {
        getDataBindingsWithValues: () => [],
        getOrderBindingsWithDetails: () => [],
        getById: (_id: string) => pump,
        getByIdWithDetails: (_id: string) => pump,
        getAllWithDetails: () => [pump],
      },
      "1.109.0",
    );
    expect(view.getByIdWithDetails("a")!.computedData[0].category).toBe("pool_water_temperature");
    expect(view.getAllWithDetails()[0].computedData[0].category).toBe("pool_water_temperature");
  });

  it("is the object itself for a recipe of today", () => {
    const real = {
      getDataBindingsWithValues: () => [],
      getOrderBindingsWithDetails: () => [],
      getById: () => null,
      getByIdWithDetails: () => null,
      getAllWithDetails: () => [],
    };
    expect(formerEquipmentView(real, "1.110.0")).toBe(real);
  });
});

it("the former names are written in former-names.ts alone", () => {
  const root = resolve(import.meta.dirname, "../..");
  const files = ["src", "ui/src"].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf-8" })
      // The tests' own files excepted: some declare what older packages send.
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|^test-helpers\b/.test(f))
      .map((f) => join(dir, f)),
  );
  expect(files.length).toBeGreaterThan(500);
  // Two former names live on as roles, and as keys of what Sowel computes.
  const roles = ["cycle_energy", "cover_state", "gate_state"];
  // And two are the fields of a weather forecast.
  const fields = ["uv", "solar_radiation"];
  const names = [...FORMER_DATA_NAMES, ...FORMER_ORDER_NAMES].filter(
    (n) => ![...roles, ...fields].includes(n),
  );
  const quoted = new RegExp(`["'\`.](${names.join("|")})["'\`]|^\\s*(${names.join("|")}):`, "m");
  const asCategory = new RegExp(`category[^\\n]{0,20}"(${[...roles, ...fields].join("|")})"`);
  const users = files.filter((f) => {
    const text = readFileSync(join(root, f), "utf-8");
    return quoted.test(text) || asCategory.test(text);
  });
  expect(users).toEqual([join("src", "shared", "former-names.ts")]);
});
