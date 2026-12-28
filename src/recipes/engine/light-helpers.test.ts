import { describe, expect, it, vi } from "vitest";
import { formerEquipmentView } from "../../shared/former-names.js";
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
    name: "Ceiling",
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
    return { success: true };
  });
  const ctx = {
    equipmentManager: legacy ? formerEquipmentView(manager as never, undefined) : manager,
    dispatchOrder,
    log: vi.fn(),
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

describe("a refused order (#1648)", () => {
  type Answer = () => Promise<{ success: boolean; error?: string }>;
  const accepted: Answer = async () => ({ success: true });
  /** The integration is connected and says no: the order resolves, it does not reject. */
  const refused: Answer = async () => ({ success: false, error: "Device timeout" });
  /** The order could not be sent. */
  const notSent: Answer = async () => {
    throw new Error("Integration z2m not connected");
  };

  function answering(modules: Module[], answers: Record<string, Answer>) {
    const { ctx } = context(light(modules));
    const log = vi.fn();
    const sent: string[] = [];
    ctx.log = log;
    ctx.dispatchOrder = (_id, alias) => {
      sent.push(alias);
      return (answers[alias] ?? accepted)();
    };
    return { ctx, log, sent };
  }
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  it.each([
    ["on", turnOnLights, "Ceiling could not be turned on"],
    ["off", turnOffLights, "Ceiling could not be turned off"],
  ])("%s: the recipe's log names the light and the reason", async (_, act, message) => {
    const { ctx, log } = answering([{ on: "ON" }], { state: refused });
    expect(act(["l"], ctx)).toEqual([]);
    expect(log).not.toHaveBeenCalled();
    await settled();
    expect(log.mock.calls).toEqual([[`${message}: Device timeout`, "error"]]);
  });

  it("brightness: the same", async () => {
    const { ctx, log } = answering([{ on: "ON", max: 254 }], { brightness: refused });
    expect(setLightsBrightness(["l"], ctx, 127)).toEqual([]);
    await settled();
    expect(log.mock.calls).toEqual([
      ["Ceiling could not be set to brightness 127: Device timeout", "error"],
    ]);
  });

  it("an order that could not be sent is written too", async () => {
    const { ctx, log } = answering([{ on: "ON" }], { state: notSent });
    turnOnLights(["l"], ctx);
    await settled();
    expect(log.mock.calls).toEqual([
      ["Ceiling could not be turned on: Integration z2m not connected", "error"],
    ]);
  });

  it("several modules: the one that refuses is named, the others are driven", async () => {
    const three = [{ on: "OFF" }, { on: "OFF" }, { on: "OFF" }];
    const { ctx, log, sent } = answering(three, { state_2: refused });
    expect(turnOnLights(["l"], ctx)).toEqual([]);
    expect(sent).toEqual(["state", "state_2", "state_3"]);
    await settled();
    expect(log.mock.calls).toEqual([
      ["Ceiling (Module 2, state_2) could not be turned on: Device timeout", "error"],
    ]);
  });

  it("several modules, all refused: one line each", async () => {
    const two = [
      { on: "ON", max: 254 },
      { on: "ON", max: 100 },
    ];
    const { ctx, log } = answering(two, { brightness: notSent, brightness_2: refused });
    setLightsBrightness(["l"], ctx, 127);
    await settled();
    expect(log.mock.calls).toEqual([
      [
        "Ceiling (Module 1, brightness) could not be set to brightness 127: Integration z2m not connected",
        "error",
      ],
      [
        "Ceiling (Module 2, brightness_2) could not be set to brightness 50: Device timeout",
        "error",
      ],
    ]);
  });

  it("an accepted order writes nothing", async () => {
    const { ctx, log } = answering([{ on: "ON", max: 254 }], {});
    turnOnLights(["l"], ctx);
    setLightsBrightness(["l"], ctx, 12);
    await settled();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ["refused", refused],
    ["not sent", notSent],
  ])("a log that throws goes nowhere, order %s", async (_, answer) => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { ctx, log } = answering([{ on: "ON" }], { state: answer });
      log.mockImplementation(() => {
        throw new Error("The database connection is not open");
      });
      expect(turnOffLights(["l"], ctx)).toEqual([]);
      await settled();
      await settled();
      expect(log).toHaveBeenCalledOnce();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
