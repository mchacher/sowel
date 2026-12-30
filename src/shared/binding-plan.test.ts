import { describe, expect, it } from "vitest";
import { derivesEnergyFromPower } from "../equipments/metering.js";
import type { NetDeviceName } from "../test-helpers/safety-net/devices.js";
import { deviceView, equipmentView } from "../test-helpers/safety-net/view.js";
import {
  computeBindingPlan,
  computeMissingBindings,
  readingsOfOthers,
  type PlannableDevice,
} from "./binding-plan.js";
import type { DeviceData, DeviceOrder, EquipmentType } from "./types.js";

/**
 * A made-up device, `key: category of its order`. An on/off order is a yes/no,
 * the others are numbers; each has its reading, without a category or as given.
 */
const device = (
  points: Record<string, string | undefined>,
  reading: object = {},
): PlannableDevice => {
  const rows = Object.entries(points).map(([key, category]) => ({
    key,
    category,
    type: category === "toggle_power" ? "boolean" : "number",
  }));
  return {
    id: "module",
    name: "Module",
    data: rows.map((r) => ({
      ...r,
      id: `data/${r.key}`,
      category: "generic",
      ...reading,
    })) as unknown as DeviceData[],
    orders: rows.map((r) => ({ ...r, id: `order/${r.key}` })) as unknown as DeviceOrder[],
  };
};

/** The orders the plan of the form takes, `alias <- key`. */
const orders = (type: EquipmentType, d: PlannableDevice, channel?: string): string[] =>
  computeBindingPlan([d], type, channel ? { candidateByDevice: { [d.id]: channel } } : {})
    .filter((p) => p.kind === "order")
    .map((p) => `${p.alias} <- ${p.key}`);

/** « New bindings available » for an equipment bound to these points. */
const offered = (
  type: EquipmentType,
  device: NetDeviceName,
  data: string[],
  orders: string[] = [],
): string[] => {
  const view = equipmentView({ name: "mine", type }, { data, orders }, "on");
  return computeMissingBindings(
    [deviceView(device)],
    type,
    view.dataBindings,
    view.orderBindings,
  ).map((p) => `${p.kind} ${p.key}`);
};

describe("the channel an equipment owns", () => {
  it("is not told by a reading every channel has", () => {
    const temperature = "temperature <- apsystemsInverter.inverter_temp (temperature_device)";
    expect(offered("solar_panel", "apsystemsInverter", [temperature])).toEqual([]);
  });

  it("is the one that has most of the keys no other has", () => {
    const own = "power <- apsystemsInverter.ch2_power (power)";
    const temperature = "temperature <- apsystemsInverter.inverter_temp (temperature_device)";
    const found = offered("solar_panel", "apsystemsInverter", [own, temperature]);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((line) => !line.includes(" ch2_"))).toEqual([]);
  });

  it("is told by any key on a device with a single channel", () => {
    const contact = "RS1 <- loraGate.RS1 (generic)";
    expect(offered("gate", "loraGate", [contact])).toContain("order R1");
  });
});

describe("the brightness of a dimmer with several channels", () => {
  const relay = "toggle_power";

  it("goes with the channel of its name", () => {
    const board = device({
      luce_a: relay,
      luce_a_brightness: undefined,
      luce_b: relay,
      luce_b_brightness: undefined,
    });
    expect(orders("light_dimmable", board, "luce_a")).toEqual([
      "state <- luce_a",
      "brightness <- luce_a_brightness",
    ]);
    expect(orders("light_color", board, "luce_b")).toEqual([
      "state <- luce_b",
      "brightness <- luce_b_brightness",
    ]);
  });

  it("goes with the longest name", () => {
    const board = device({
      luce: relay,
      luce_brightness: undefined,
      luce_2: relay,
      luce_2_brightness: undefined,
    });
    expect(orders("light_dimmable", board, "luce")).toContain("brightness <- luce_brightness");
    expect(orders("light_dimmable", board, "luce_2")).toEqual([
      "state <- luce_2",
      "brightness <- luce_2_brightness",
    ]);
  });

  it("stays with both when nothing says whose it is", () => {
    const board = device({ state_l1: relay, state_l2: relay, brightness: "set_brightness" });
    for (const channel of ["state_l1", "state_l2"]) {
      expect(orders("light_dimmable", board, channel)).toEqual([
        `state <- ${channel}`,
        "brightness <- brightness",
      ]);
    }
  });

  it("keeps its name on a light with a single channel", () => {
    const bulb = device({ state: relay, brightness_step: undefined });
    expect(orders("light_dimmable", bulb)).toEqual([
      "state <- state",
      "brightness_step <- brightness_step",
    ]);
  });
});

describe("a heater or a valve on a relay", () => {
  it.each(["heater", "water_valve"] as const)("%s: takes the only on/off order", (type) => {
    expect(orders(type, device({ relay_x: "toggle_power", setting: undefined }))).toEqual([
      "state <- relay_x",
    ]);
  });

  it.each(["heater", "water_valve"] as const)("%s: chooses none of several", (type) => {
    expect(orders(type, device({ power1: "toggle_power", power2: "toggle_power" }))).toEqual([]);
    expect(orders(type, device({ state: "toggle_power", power2: "toggle_power" }))).toEqual([
      "state <- state",
    ]);
  });

  it("leaves a pilot-wire module as it is", () => {
    const wire = deviceView("z2mPilotWire");
    const relay = { ...wire.orders[0]!, id: "relay", key: "power1", category: "toggle_power" };
    const withRelay = { ...wire, orders: [...wire.orders, relay as DeviceOrder] };
    expect(orders("heater", withRelay)).toEqual(orders("heater", wire));
  });
});

describe("the reading beside an on/off order, without a category", () => {
  const relay = { rele: "toggle_power" };
  const readings = (type: EquipmentType, d: PlannableDevice): string[] =>
    computeBindingPlan([d], type)
      .filter((p) => p.kind === "data")
      .map((p) => `${p.alias} <- ${p.key}`);

  it.each(["light_onoff", "light_dimmable", "switch", "water_heater", "pool_pump"] as const)(
    "%s: is its state",
    (type) => expect(readings(type, device(relay))).toEqual(["state <- rele"]),
  );

  it("is its state as an ON/OFF enum, not as anything else", () => {
    const words = (enumValues: string[]) => device(relay, { type: "enum", enumValues });
    expect(readings("switch", words(["ON", "OFF"]))).toEqual(["state <- rele"]);
    expect(readings("switch", words(["ON", "OFF", "FAULT"]))).toEqual(["rele <- rele"]);
    expect(readings("switch", device(relay, { type: "text" }))).toEqual(["rele <- rele"]);
  });

  it("is never the state of a gate", () => {
    expect(readings("gate", device(relay))).toEqual([]);
  });
});

// Spec 271: what the equipment draws.
describe("a relay that measures", () => {
  const relay = (...channels: string[]): PlannableDevice => {
    const readings = [
      ...channels.map((key) => [key, "on_off_state"]),
      ...["power", "energy", "voltage", "current"].map((key) => [key, key]),
    ];
    return {
      id: "module",
      name: "Module",
      data: readings.map(([key, category]) => ({
        id: `data/${key}`,
        key,
        category,
        type: category === "on_off_state" ? "boolean" : "number",
      })) as unknown as DeviceData[],
      orders: channels.map((key) => ({
        id: `order/${key}`,
        key,
        category: "toggle_power",
        type: "boolean",
      })) as unknown as DeviceOrder[],
    };
  };
  const FOUR = ["power", "energy", "voltage", "current"];
  const measures = (type: EquipmentType, d: PlannableDevice, readElsewhere?: ReadonlySet<string>) =>
    computeBindingPlan([d], type, { candidateByDevice: { module: d.orders[0].key }, readElsewhere })
      .map((p) => p.alias)
      .filter((alias) => FOUR.includes(alias));
  const DRAWING = [
    "light_onoff",
    "vmc",
    "pool_pump",
    "water_valve",
  ] as const satisfies readonly EquipmentType[];

  it.each(DRAWING)("gives a %s its four measures", (type) => {
    expect(measures(type, relay("state"))).toEqual(FOUR);
  });

  it.each(DRAWING)("keeps them all from a %s when another equipment counts them", (type) => {
    const reads = (id: string, key: string) => ({ id, dataBindings: [{ deviceDataId: key }] });
    // One of the two is enough: Sowel derives the energy from the power.
    for (const key of ["data/power", "data/energy"]) {
      const others = readingsOfOthers([reads("mine", "data/state"), reads("other", key)], "mine");
      expect(measures(type, relay("state"), others)).toEqual([]);
    }
    // A voltage is counted nowhere, and what the equipment has itself is its own.
    const mine = readingsOfOthers(
      [reads("other", "data/voltage"), reads("me", "data/power")],
      "me",
    );
    expect(measures(type, relay("state"), mine)).toEqual(FOUR);
  });

  it("leaves a radiator what its relay measures: it only drives the pilot wire", () => {
    expect(measures("heater", relay("state"))).toEqual([]);
    const clamp = computeBindingPlan([relay()], "heater").map((p) => p.alias);
    expect(clamp).toEqual(FOUR);
  });

  it.each(["light_onoff", "pool_pump", "water_valve"] as const)(
    "gives a %s none of them on one channel of several",
    (type) => {
      expect(measures(type, relay("left", "right"))).toEqual([]);
    },
  );

  it("gives a ventilation the measures of its two speeds, not of four relays", () => {
    const all = (d: PlannableDevice) =>
      computeBindingPlan([d], "vmc", { candidateByDevice: { module: "vmc" } })
        .map((p) => p.alias)
        .filter((alias) => FOUR.includes(alias));
    expect(all(relay("low", "high"))).toEqual(FOUR);
    expect(all(relay("a", "b", "c", "d"))).toEqual([]);
  });

  it("does not offer the relay of a module read only for its consumption", () => {
    const view = (sourceIds: string[]) =>
      sourceIds.map((id) => ({
        id,
        deviceId: "module",
        deviceDataId: `data/${id}`,
        key: id,
        alias: id,
      })) as unknown as Parameters<typeof computeMissingBindings>[2];
    for (const type of ["light_onoff", "pool_pump"] as const) {
      expect(computeMissingBindings([relay("state")], type, view(["power"]), [])).toEqual([]);
      expect(
        computeMissingBindings([relay("state")], type, view(["state"]), []).map((p) => p.key),
      ).toEqual([...FOUR, "state"]);
    }
  });

  describe("the maker's readings on a meter (spec 272)", () => {
    const reads = (id: string, points: Record<string, string>): PlannableDevice => ({
      id,
      name: id,
      data: Object.entries(points).map(([key, category]) => ({
        id: `${id}/${key}`,
        key,
        category,
        type: "number",
      })) as unknown as DeviceData[],
      orders: [],
    });
    const grid = reads("grid", {
      ...Object.fromEntries(FOUR.map((c) => [c, c])),
      hertz: "generic",
    });
    const METERS = ["main_energy_meter", "energy_production_meter", "energy_meter"] as const;

    it.each(METERS)("%s binds them, out of the history", (type) => {
      const plan = computeBindingPlan([grid], type);
      expect(plan.map((p) => p.alias)).toEqual([...FOUR, "hertz"]);
      expect(plan.find((p) => p.key === "hertz")?.historized).toBe(false);
    });

    it("offers them to a meter that has its four roles, and nothing else", () => {
      const bound = FOUR.map((key) => ({
        id: key,
        deviceId: "grid",
        deviceDataId: `grid/${key}`,
        key,
        alias: key,
      })) as unknown as Parameters<typeof computeMissingBindings>[2];
      expect(
        computeMissingBindings([grid], "main_energy_meter", bound, []).map((p) => p.key),
      ).toEqual(["hertz"]);
    });

    it("leaves a plug as it was", () => {
      const aliases = computeBindingPlan([relay("state")], "switch").map((p) => p.alias);
      expect(aliases).not.toContain("hertz");
      const plug = { ...relay("state"), data: [...relay("state").data, ...grid.data.slice(-1)] };
      expect(computeBindingPlan([plug], "switch").map((p) => p.alias)).toEqual(aliases);
    });

    it("never gives an extra the name the energy totals are read by", () => {
      const other = reads("other", { energy: "generic" });
      const names = computeBindingPlan([other, grid], "main_energy_meter").map(
        (p) => `${p.alias} <- ${p.sourceId}`,
      );
      expect(names).toContain("energy <- grid/energy");
      expect(names).toContain("energy_2 <- other/energy");
    });

    it.each(METERS)("never gives an extra of a %s the name of a figure Sowel works out", (type) => {
      const computed = ["energy_hour", "energy_day", "energy_month", "energy_year", "production"];
      const plug = reads("plug", {
        energy: "energy",
        ...Object.fromEntries(computed.map((key) => [key, "generic"])),
      });
      expect(computeBindingPlan([plug], type).map((p) => p.alias)).toEqual([
        "energy",
        ...computed.map((key) => `${key}_2`),
      ]);
    });

    const powerOnly = reads("clamp", { power: "power", energy: "generic", energy_day: "generic" });

    it("keeps counting the energy of a meter that only reports power", () => {
      const odd = reads("odd", { power: "generic" });
      const plan = computeBindingPlan([odd, powerOnly], "energy_meter");
      expect(plan.map((p) => `${p.alias} <- ${p.sourceId}`).sort()).toEqual([
        "energy_2 <- clamp/energy",
        "energy_day_2 <- clamp/energy_day",
        "power <- clamp/power",
        "power_2 <- odd/power",
      ]);
      const categories = new Map([odd, powerOnly].flatMap((d) => d.data).map((d) => [d.id, d]));
      const bound = plan.map((p) => ({
        alias: p.alias,
        category: categories.get(p.sourceId)!.category,
      }));
      expect(derivesEnergyFromPower("energy_meter", bound)).toBe(true);
    });

    it.each(METERS)("offers them to an existing %s without a reserved name", (type) => {
      const bound = [
        { id: "b", deviceId: "clamp", deviceDataId: "clamp/power", key: "power", alias: "power" },
      ] as unknown as Parameters<typeof computeMissingBindings>[2];
      expect(computeMissingBindings([powerOnly], type, bound, []).map((p) => p.alias)).toEqual([
        "energy_2",
        "energy_day_2",
      ]);
    });
  });

  it("always gives them to a plug and a meter, whose job they are", () => {
    const others = new Set(["data/power", "data/energy", "data/voltage", "data/current"]);
    expect(measures("switch", relay("state"), others)).toEqual(FOUR);
    expect(measures("energy_meter", relay("state"), others)).toEqual(FOUR);
  });
});
