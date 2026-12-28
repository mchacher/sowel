import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  currentCategory,
  currentOrderCategory,
  legacyEquipmentView,
  predatesOnOffState,
  withCurrentNames,
} from "./legacy-on-off.js";

describe("currentCategory (spec 264)", () => {
  it.each([
    ["light_state", "boolean", "on_off_state"],
    ["light_state", "enum", "on_off_state"],
    ["power", "boolean", "on_off_state"],
    ["power", "number", "power"],
    ["on_off_state", "boolean", "on_off_state"],
    ["appliance_state", "enum", "appliance_state"],
    ["media_mute", "boolean", "media_mute"],
    ["generic", "boolean", "generic"],
  ] as const)("%s, %s: %s", (declared, type, expected) => {
    expect(currentCategory(declared, type)).toBe(expected);
  });
});

describe("currentOrderCategory (spec 264)", () => {
  it.each([
    ["light_toggle", "toggle_power"],
    ["valve_toggle", "toggle_power"],
    ["pool_pump_toggle", "toggle_power"],
    ["toggle_power", "toggle_power"],
    ["solar_toggle", "solar_toggle"],
    ["toggle_mute", "toggle_mute"],
    [undefined, undefined],
  ])("%s: %s", (declared, expected) => {
    expect(currentOrderCategory(declared)).toBe(expected);
  });
});

describe("predatesOnOffState (spec 264)", () => {
  it.each([
    [undefined, true],
    ["", true],
    ["1.92.0", true],
    [">=1.108.0", true],
    [">=1.109.0", false],
    ["1.109.0", false],
    [">= 2.0.0", false],
  ])("%s: %s", (version, expected) => {
    expect(predatesOnOffState(version)).toBe(expected);
  });
});

describe("legacyEquipmentView (spec 264)", () => {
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
  const view = legacyEquipmentView(real);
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
    expect(view.getOrderBindingsWithDetails("gone")).toEqual([]);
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
    const view = legacyEquipmentView({
      getDataBindingsWithValues: () => [],
      getOrderBindingsWithDetails: () => orderBindings,
      getByIdWithDetails: (_id: string) => equipment,
      getAllWithDetails: () => [equipment],
    });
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

it("the former names are written in legacy-on-off.ts alone", () => {
  const root = resolve(import.meta.dirname, "../..");
  const files = ["src", "ui/src"].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf-8" })
      // The tests' own files excepted: some declare what older packages send.
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|^test-helpers\b/.test(f))
      .map((f) => join(dir, f)),
  );
  expect(files.length).toBeGreaterThan(500);
  const users = files.filter((f) =>
    /light_state|light_toggle|valve_toggle|pool_pump_toggle/.test(
      readFileSync(join(root, f), "utf-8"),
    ),
  );
  expect(users).toEqual([join("src", "shared", "legacy-on-off.ts")]);
});
