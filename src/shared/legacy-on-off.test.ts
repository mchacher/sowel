import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  currentCategory,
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
    calls = 0;
    getDataBindingsWithValues(_id: string) {
      return this.#bindings;
    }
    getByIdWithDetails(id: string) {
      return id === "gone" ? null : { id, dataBindings: this.#bindings, orderBindings: ["o"] };
    }
    getAllWithDetails() {
      return [{ id: "a", dataBindings: this.#bindings, orderBindings: ["o"] }];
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

  it("shows the former name in the three readers, and nothing else changes", () => {
    expect(view.getDataBindingsWithValues("a")).toEqual(former);
    expect(view.getByIdWithDetails("a")).toEqual({
      id: "a",
      dataBindings: former,
      orderBindings: ["o"],
    });
    expect(view.getByIdWithDetails("gone")).toBeNull();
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

it("the former name is written in legacy-on-off.ts alone", () => {
  const root = resolve(import.meta.dirname, "../..");
  const files = ["src", "ui/src"].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf-8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => join(dir, f)),
  );
  expect(files.length).toBeGreaterThan(500);
  const users = files.filter((f) => readFileSync(join(root, f), "utf-8").includes("light_state"));
  expect(users).toEqual([join("src", "shared", "legacy-on-off.ts")]);
});
