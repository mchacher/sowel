import { describe, expect, it } from "vitest";
import { type ModularLight, dimmerSends, lightIsOn, switchSends } from "./light-modules.js";
import { markPlugOrders } from "./own-on-off.js";

type Order = ModularLight["orderBindings"][number];
type Reading = ModularLight["dataBindings"][number];

const relay = (alias: string, deviceId: string, more: Partial<Order> = {}): Order => ({
  alias,
  deviceId,
  key: "state",
  type: "enum",
  category: "toggle_power",
  ...more,
});
const dimmer = (alias: string, deviceId: string, more: Partial<Order> = {}): Order => ({
  ...relay(alias, deviceId, { key: "brightness", type: "number", category: "set_brightness" }),
  ...more,
});
const reading = (deviceId: string, value: unknown, more: Partial<Reading> = {}): Reading => ({
  deviceId,
  key: "state",
  category: "on_off_state",
  value,
  ...more,
});
const light = (
  orderBindings: Order[],
  dataBindings: Reading[] = [],
  more: Partial<ModularLight> = {},
): ModularLight => ({ type: "light_onoff", orderBindings, dataBindings, ...more });

const two = [relay("state", "a"), relay("state_2", "b", { enumValues: ["on", "off"] })];
const ON = { alias: "state", value: "ON" };
const OFF = { alias: "state", value: "OFF" };

describe("switchSends", () => {
  it("sends today's order alone below two modules, and for another type", () => {
    const today = { alias: "state", value: false };
    expect(switchSends(light([two[0]]), today, false)).toEqual([today]);
    expect(switchSends(light([]), today, false)).toEqual([today]);
    expect(switchSends(light(two, [], { type: "switch" }), today, false)).toEqual([today]);
    // Without a category, nothing says it is a module.
    expect(
      switchSends(light([two[0], relay("x", "b", { category: undefined })]), ON, true),
    ).toEqual([ON]);
  });

  it("sends the same target to every module, each in its own word", () => {
    expect(switchSends(light(two), ON, true)).toEqual([ON, { alias: "state_2", value: "on" }]);
  });

  it("ends an OFF with the first one, which the recipes listen to", () => {
    expect(switchSends(light(two), OFF, false)).toEqual([{ alias: "state_2", value: "off" }, OFF]);
  });

  it("sends an alias once, whatever the devices behind it", () => {
    // A database from before 1.0: one alias, two device orders.
    expect(switchSends(light([two[0], relay("state", "b")]), ON, true)).toEqual([ON]);
    expect(switchSends(light([...two, relay("state_2", "c")]), ON, true)).toHaveLength(2);
  });

  it("leaves out a device that is gone, and keeps today's order when all are", () => {
    const gone = { missing: "device" };
    const [a, b] = two;
    expect(switchSends(light([{ ...a, ...gone }, b]), ON, true)).toEqual([
      { alias: "state_2", value: "on" },
    ]);
    expect(switchSends(light([a, { ...b, ...gone }]), ON, true)).toEqual([ON]);
    expect(switchSends(light(two.map((o) => ({ ...o, ...gone }))), ON, true)).toEqual([ON]);
  });
});

describe("a light beside the plug that meters it", () => {
  /** `plug`: a relay that measures. `lamp`: it dims. `meteringLamp`: both. `wall`: neither. */
  const device = (id: string) => ({
    measures: /^(plug|meteringLamp)/.test(id),
    dims: /^(lamp|meteringLamp)/.test(id),
  });
  /** One switch per device, in this order, and a dimmer on those that dim. */
  const on = (...ids: string[]) => {
    const alias = (name: string, i: number) => (i === 0 ? name : `${name}_${i + 1}`);
    const orders = [
      ...ids.filter((id) => device(id).dims).map((id, i) => dimmer(alias("brightness", i), id)),
      ...ids.map((id, i) => relay(alias("state", i), id)),
    ];
    return markPlugOrders("light_dimmable", orders, device);
  };
  const driven = (orders: Order[], first = OFF) =>
    switchSends(light(orders, [], { type: "light_dimmable" }), first, false)
      .map((s) => orders.find((o) => o.alias === s.alias)?.deviceId)
      .sort();

  it.each([
    // The plug first: today's order alone, whatever stands beside it.
    [["plug", "lamp"], ["plug"]],
    [["plug", "wall"], ["plug"]],
    [["plug", "lamp1", "lamp2"], ["plug"]],
    [["plug", "wall1", "wall2"], ["plug"]],
    [["plug", "meteringLamp"], ["plug"]],
    // The plug after: the modules without it.
    [["lamp", "plug"], ["lamp"]],
    [["meteringLamp", "plug"], ["meteringLamp"]],
    [
      ["lamp1", "lamp2", "plug"],
      ["lamp1", "lamp2"],
    ],
    // What dims is never the plug, even when it measures.
    [
      ["meteringLamp", "lamp1", "lamp2"],
      ["lamp1", "lamp2", "meteringLamp"],
    ],
    [
      ["lamp1", "meteringLamp"],
      ["lamp1", "meteringLamp"],
    ],
    // A relay that measures nothing is a lamp of its own.
    [
      ["lamp", "wall"],
      ["lamp", "wall"],
    ],
    // Relays alone: all of them measure, or none does.
    [
      ["plug1", "plug2"],
      ["plug1", "plug2"],
    ],
    [
      ["wall1", "wall2"],
      ["wall1", "wall2"],
    ],
  ])("%s: a press drives %s", (ids, expected) => {
    expect(driven(on(...ids))).toEqual(expected);
  });

  it("the plug first: the state and the level stay today's too", () => {
    const orders = on("plug", "lamp1", "lamp2");
    const lit = light(orders, [reading("plug", "ON"), reading("lamp1", "OFF")], {
      type: "light_dimmable",
    });
    const level = { alias: "brightness", value: 64 };
    expect(lightIsOn(lit)).toBeUndefined();
    expect(dimmerSends(lit, level)).toEqual([level]);
  });

  it("a dimmer that measures, first and alone lit, keeps the light on", () => {
    const readings = ["meteringLamp", "lamp1", "lamp2"].map((id, i) =>
      reading(id, i === 0 ? "ON" : "OFF"),
    );
    expect(lightIsOn(light(on("meteringLamp", "lamp1", "lamp2"), readings))).toBe(true);
  });

  it("marks nothing on another type, nor on a light with one device", () => {
    const orders = [relay("state", "plug"), relay("state_2", "lamp")];
    expect(markPlugOrders("switch", orders, device)).toEqual(orders);
    const alone = [relay("state", "plug"), relay("state_2", "plug", { key: "l2" })];
    expect(markPlugOrders("light_onoff", alone, device)).toEqual(alone);
  });
});

describe("dimmerSends", () => {
  const dimmers = [
    dimmer("brightness", "a", { min: 0, max: 254 }),
    dimmer("brightness_2", "b", { min: 0, max: 100 }),
  ];
  const second = (value: unknown, orders = dimmers) =>
    dimmerSends(light(orders, [], { type: "light_dimmable" }), { alias: "brightness", value }).find(
      (s) => s.alias === "brightness_2",
    )?.value;

  it("sends the first as it is, and the same share of its scale to the other", () => {
    expect(
      dimmerSends(light(dimmers, [], { type: "light_dimmable" }), {
        alias: "brightness",
        value: 64,
      }),
    ).toEqual([
      { alias: "brightness", value: 64 },
      { alias: "brightness_2", value: 25 },
    ]);
    expect([0, 1, 254, 400, -3].map((v) => second(v))).toEqual([0, 1, 100, 100, 0]);
  });

  it("reads a dimmer without a range on 0 to 254, and keeps a minimum of 1 for the minimum", () => {
    expect(second(127, [dimmer("brightness", "a"), dimmers[1]])).toBe(50);
    const fromOne = dimmer("brightness_2", "b", { min: 1, max: 254 });
    expect(second(0, [dimmers[0], fromOne])).toBe(1);
    expect(second(1, [dimmers[0], fromOne])).toBe(2);
  });

  it("sends today's order alone with one dimmer, or without a number", () => {
    const first = { alias: "brightness", value: 64 };
    expect(dimmerSends(light([dimmers[0], ...two]), first)).toEqual([first]);
    expect(second("half")).toBeUndefined();
    expect(second(64, [dimmers[0], { ...dimmers[1], type: "enum" }])).toBeUndefined();
  });
});

describe("lightIsOn", () => {
  it("is on when one module is", () => {
    expect(lightIsOn(light(two, [reading("a", "OFF"), reading("b", true)]))).toBe(true);
    expect(lightIsOn(light(two, [reading("a", "OFF"), reading("b", false)]))).toBe(false);
  });

  it("says nothing below two modules, or without a reading", () => {
    expect(lightIsOn(light([two[0]], [reading("a", "ON")]))).toBeUndefined();
    expect(lightIsOn(light(two))).toBeUndefined();
  });

  it("finds a reading that has not the key of its order, when the device has one", () => {
    const named = reading("b", "ON", { key: "power1" });
    expect(lightIsOn(light(two, [reading("a", "OFF"), named]))).toBe(true);
  });

  it("does not count an offline module, unless all are", () => {
    const readings = [reading("a", "OFF"), reading("b", "ON")];
    const offline = (...ids: string[]) =>
      light(two, readings, { statusReason: { offlineDeviceIds: ids } });
    expect(lightIsOn(offline("b"))).toBe(false);
    expect(lightIsOn(offline("a"))).toBe(true);
    expect(lightIsOn(offline("a", "b"))).toBe(true);
  });

  it("does not count a device that is gone", () => {
    const orders = [two[0], { ...two[1], missing: "device" }];
    expect(lightIsOn(light(orders, [reading("a", "OFF"), reading("b", "ON")]))).toBe(false);
  });

  it("does not count a device used for its measures only (spec 263)", () => {
    expect(
      lightIsOn(light(two, [reading("a", "OFF"), reading("b", "OFF"), reading("plug", "ON")])),
    ).toBe(false);
  });

  it("reads each channel of one device under its own key", () => {
    const channels = [relay("state", "r", { key: "l1" }), relay("state_2", "r", { key: "l2" })];
    const readings = [
      reading("r", "OFF", { key: "l1" }),
      reading("r", "ON", { key: "l2" }),
      reading("r", "ON", { key: "l3" }),
    ];
    expect(lightIsOn(light(channels, readings))).toBe(true);
    // The second channel has no reading here: the third one's is not taken for it.
    expect(lightIsOn(light(channels, [readings[0], readings[2]]))).toBe(false);
    expect(lightIsOn(light(channels, [readings[0], { ...readings[1], value: "OFF" }]))).toBe(false);
  });
});
