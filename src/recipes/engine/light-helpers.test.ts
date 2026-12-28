import { describe, expect, it, vi } from "vitest";
import { legacyEquipmentView } from "../../shared/legacy-on-off.js";
import { isAnyLightOn, setLightsBrightness, turnOffLights, turnOnLights } from "./light-helpers.js";
import type { RecipeContext } from "./recipe.js";

// Spec 266 (#1626) — the recipes drive every module of a light, as the zone orders do.

interface Module {
  on: unknown;
  words?: string[];
  max?: number;
  extra?: object;
}

function light(modules: Module[], over: object = {}) {
  const suffix = (i: number) => (i === 0 ? "" : `_${i + 1}`);
  const at = (i: number) => ({ deviceId: `d${i}`, deviceName: `Module ${i + 1}` });
  return {
    id: "l",
    type: "light_dimmable",
    dataBindings: modules.map(({ on }, i) => ({
      ...at(i),
      alias: `state${suffix(i)}`,
      key: "state",
      category: "on_off_state",
      value: on,
    })),
    orderBindings: modules.flatMap(({ words = ["ON", "OFF"], max, extra }, i) => [
      {
        ...at(i),
        alias: `state${suffix(i)}`,
        key: "state",
        category: "toggle_power",
        type: "enum",
        enumValues: words,
        ...extra,
      },
      ...(max === undefined
        ? []
        : [
            {
              ...at(i),
              alias: `brightness${suffix(i)}`,
              key: "brightness",
              category: "set_brightness",
              type: "number",
              min: 0,
              max,
            },
          ]),
    ]),
    ...over,
  };
}

function context(equipment: object, legacy = false) {
  const manager = {
    getByIdWithDetails: (id: string) => (id === "l" ? equipment : null),
    getDataBindingsWithValues: (id: string) =>
      id === "l" ? (equipment as { dataBindings: object[] }).dataBindings : [],
  };
  const dispatchOrder = vi.fn(async (_id: string, alias: string) => {
    if (alias === "state") throw new Error("offline");
  });
  const ctx = {
    equipmentManager: legacy ? legacyEquipmentView(manager as never) : manager,
    dispatchOrder,
  } as unknown as RecipeContext;
  return { ctx, sent: () => dispatchOrder.mock.calls.map((call) => call.slice(1)) };
}

describe.each([
  ["a recipe of today", false],
  ["a recipe older than on_off_state", true],
])("a light on two modules, %s", (_, legacy) => {
  it("turns both on, each in its own word, though the first refuses", () => {
    const { ctx, sent } = context(
      light([{ on: "OFF" }, { on: "off", words: ["on", "off"] }]),
      legacy,
    );
    expect(turnOnLights(["l"], ctx)).toEqual([]);
    expect(sent()).toEqual([
      ["state", "ON"],
      ["state_2", "on"],
    ]);
  });

  it("turns the first off last: its « off » then finds the other one off", () => {
    const { ctx, sent } = context(light([{ on: "ON" }, { on: "ON" }]), legacy);
    expect(turnOffLights(["l"], ctx)).toEqual([]);
    expect(sent()).toEqual([
      ["state_2", "OFF"],
      ["state", "OFF"],
    ]);
  });

  it("is on when one is, unless that one is offline", () => {
    const on = (values: unknown[], over?: object) =>
      isAnyLightOn(
        ["l"],
        context(
          light(
            values.map((v) => ({ on: v })),
            over,
          ),
          legacy,
        ).ctx,
      );
    expect(on(["OFF", "ON"])).toBe(true);
    expect(on(["OFF", "OFF"])).toBe(false);
    expect(on(["OFF", "ON"], { statusReason: { offlineDeviceIds: ["d1"] } })).toBe(false);
  });
});

it("dims every module by the same share of its own scale", () => {
  const { ctx, sent } = context(
    light([
      { on: "ON", max: 254 },
      { on: "ON", max: 100 },
    ]),
  );
  expect(setLightsBrightness(["l"], ctx, 127)).toEqual([]);
  expect(sent()).toEqual([
    ["brightness", 127],
    ["brightness_2", 50],
  ]);
});

it.each([false, true])(
  "the metering plug first: its order alone, and one dimmer (older recipe: %s)",
  (legacy) => {
    const plug = { on: "ON", max: 254, extra: { ofPlug: true } };
    const { ctx, sent } = context(light([plug, { on: "OFF", max: 100 }, { on: "OFF" }]), legacy);
    turnOffLights(["l"], ctx);
    setLightsBrightness(["l"], ctx, 127);
    expect(sent()).toEqual([
      ["state", "OFF"],
      ["brightness", 127],
    ]);
    expect(isAnyLightOn(["l"], ctx)).toBe(true);
  },
);

describe("what does not change", () => {
  it("one module: one order", () => {
    const { ctx, sent } = context(light([{ on: "ON", max: 254 }]));
    turnOnLights(["l"], ctx);
    turnOffLights(["l"], ctx);
    setLightsBrightness(["l"], ctx, 12);
    expect(sent()).toEqual([
      ["state", "ON"],
      ["state", "OFF"],
      ["brightness", 12],
    ]);
  });

  it("a light beside the plug that meters it: the first order alone", () => {
    const { ctx, sent } = context(light([{ on: "OFF", extra: { ofPlug: true } }, { on: "ON" }]));
    turnOnLights(["l"], ctx);
    expect(sent()).toEqual([["state", "ON"]]);
    expect(isAnyLightOn(["l"], ctx)).toBe(false);
  });

  it("a light with no on/off, or unknown, is reported and the others go on", () => {
    const { ctx, sent } = context(light([{ on: "ON" }]));
    expect(turnOnLights(["gone", "l"], ctx)).toEqual(["gone: no toggle order binding"]);
    expect(sent()).toHaveLength(1);
    expect(isAnyLightOn(["gone"], ctx)).toBe(false);
  });
});
