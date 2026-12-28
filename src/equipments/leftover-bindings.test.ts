// What `POST /equipments` keeps for a client that names no channel (spec 267).
import { afterEach, describe, expect, it } from "vitest";
import type { DeviceWithDetails, EquipmentType } from "../shared/types.js";
import { computeBindingCandidates } from "../shared/binding-candidates.js";
import { computeBindingPlan } from "../shared/binding-plan.js";
import { House } from "../test-helpers/safety-net/house.js";
import type { NetDeviceName } from "../test-helpers/safety-net/devices.js";
import { leftoverBindings } from "./leftover-bindings.js";

const houses: House[] = [];
const open = (...devices: NetDeviceName[]): House => {
  const house = House.of(devices);
  houses.push(house);
  return house;
};
afterEach(() => {
  for (const house of houses.splice(0)) house.close();
});

type Point = [key: string, category?: string];
const point = (id: string, [key, category]: Point, otherwise?: string) => ({
  id: `${id}.${key}`,
  key,
  category: category ?? otherwise,
  type: category === "on_off_state" || category === "toggle_power" ? "boolean" : "text",
});
const device = (
  id: string,
  data: Point[],
  orders: Point[],
  extra: Partial<DeviceWithDetails> = {},
): DeviceWithDetails =>
  ({
    id,
    name: id,
    data: data.map((p) => point(id, p, "generic")),
    orders: orders.map((p) => point(id, p)),
    ...extra,
  }) as DeviceWithDetails;

const left = (type: EquipmentType, devices: DeviceWithDetails[], refused: string[] = []) => {
  const candidateByDevice = Object.fromEntries(
    devices.flatMap(({ id, data, orders }) =>
      computeBindingCandidates(type, data, orders)
        .slice(0, 1)
        .map((c) => [id, c.id]),
    ),
  );
  const plan = computeBindingPlan(devices, type, { candidateByDevice });
  return leftoverBindings(type, devices, plan, new Set(refused)).map(
    (b) => `${b.kind} ${b.alias} <- ${b.sourceId}`,
  );
};

const contact = device("contact", [["contact", "contact_door"]], []);
const relay = device("relay", [["state", "on_off_state"]], [["state", "toggle_power"], ["boot"]]);

describe("leftovers", () => {
  it("a heater on several relays keeps every order, as before", () => {
    const four = device(
      "four",
      [["power1", "on_off_state"]],
      [
        ["power1", "toggle_power"],
        ["power2", "toggle_power"],
      ],
    );
    expect(left("heater", [four])).toEqual([
      "order power1 <- four.power1",
      "order power2 <- four.power2",
    ]);
  });

  it("a heater on several relays keeps what they measure together", () => {
    const two = device(
      "two",
      [["left", "on_off_state"], ["power", "power"], ["energy", "energy"], ["boot"]],
      [["left", "toggle_power"], ["right", "toggle_power"], ["boot"]],
    );
    const measures = (refused?: string[]) =>
      left("heater", [two], refused).filter((b) => b.startsWith("data"));
    expect(measures()).toEqual(["data power <- two.power", "data energy <- two.energy"]);
    expect(measures(["two.power"])).toEqual(["data energy <- two.energy"]);
  });

  it("a heater keeps what its plug measures, as before, unless it is counted elsewhere", () => {
    const plug = device(
      "plug",
      [["state", "on_off_state"], ["power", "power"], ["energy", "energy"], ["boot"]],
      [["state", "toggle_power"], ["boot"]],
    );
    expect(left("heater", [plug])).toEqual([
      "data power <- plug.power",
      "data energy <- plug.energy",
    ]);
    expect(left("heater", [plug], ["plug.power", "plug.energy"])).toEqual([]);
  });

  it.each(["heater", "water_valve", "ev_charger"] as const)(
    "a %s never takes the order that moves a shutter or a gate",
    (type) => {
      const shutter = device("s", [], [["state", "shutter_move"], ["boot"]]);
      const gate = device("g", [], [["R1", "gate_trigger"]]);
      expect(left(type, [shutter, gate])).toEqual(["order boot <- s.boot"]);
    },
  );

  it("a second name is numbered, and never takes one of the plan", () => {
    const clamp = (id: string) => device(id, [["state"], ["flow"]], []);
    expect(left("water_heater", [relay, clamp("a"), clamp("b")])).toEqual([
      "data state_2 <- a.state",
      "data flow <- a.flow",
      "data state_3 <- b.state",
      "data flow_2 <- b.flow",
    ]);
  });

  it("nothing of a device in measures only but its measures", () => {
    const unknown = device("unknown", [["flow"]], [["reset"]], { measuresOnly: true });
    expect(left("water_heater", [relay, unknown])).toEqual(["data flow <- unknown.flow"]);
  });

  it("nothing for a type that only takes its contract", () => {
    const unknown = device("unknown", [["flow"]], [["reset"]]);
    for (const type of ["washing_machine", "appliance", "media_player", "home_battery"] as const) {
      expect(left(type, [unknown])).toEqual([]);
    }
  });

  describe("the command of a gate", () => {
    const module = (id: string, ...orders: string[]) =>
      device(
        id,
        [],
        orders.map((key) => [key]),
      );

    it("is the single order of an unknown module", () => {
      expect(left("gate", [module("m", "pulse")])).toEqual(["order command <- m.pulse"]);
      expect(left("gate", [contact, module("m", "pulse")])).toEqual(["order command <- m.pulse"]);
    });
    it("is nobody's when several are unknown", () => {
      expect(left("gate", [module("m", "pulse", "boot")])).toEqual([
        "order pulse <- m.pulse",
        "order boot <- m.boot",
      ]);
    });
    it("is the only order that opens and closes, on a cover's module", () => {
      const cover = (id: string, ...moves: string[]) =>
        device(
          id,
          [],
          [["position", "set_shutter_position"], ...moves.map((k): Point => [k, "shutter_move"])],
        );
      expect(left("gate", [cover("m", "state")])).toEqual([
        "order command <- m.state",
        "order position <- m.position",
      ]);
      // Which of two motors is the gate: nobody knows.
      expect(left("gate", [cover("m", "left", "right")])).toEqual([
        "order position <- m.position",
        "order left <- m.left",
        "order right <- m.right",
      ]);
      expect(left("gate", [relay, cover("m", "state")])).toEqual([
        "order position <- m.position",
        "order state <- m.state",
      ]);
    });
    it("stays the relay's beside a module with a setting", () => {
      expect(left("gate", [relay, module("m", "boot")])).toEqual(["order boot <- m.boot"]);
      expect(left("gate", [module("m", "boot"), relay])).toEqual(["order boot <- m.boot"]);
    });
  });
});

describe("POST /equipments", () => {
  it("counts what a relay measures once, in the first equipment that uses it", async () => {
    const house = open("z2mPlug");
    const post = async (type: EquipmentType) => {
      const { body } = await house.request("POST", "/equipments", {
        name: type,
        type,
        zoneId: house.zoneId,
        deviceIds: [house.deviceId("z2mPlug")],
      });
      return body as { id: string; dataBindings: { alias: string }[] };
    };
    const measures = ({ dataBindings }: { dataBindings: { alias: string }[] }) =>
      dataBindings
        .map((b) => b.alias)
        .filter((a) => /^(power|energy|voltage|current)(_\d+)?$/.test(a))
        .sort();
    const four = ["current", "energy", "power", "voltage"];
    const pump = await post("pool_pump");
    expect(measures(pump)).toEqual(four);
    for (const type of ["light_onoff", "vmc", "water_valve"] as const) {
      expect(measures(await post(type)), type).toEqual([]);
    }
    // A type whose job is to measure takes them, as it did.
    expect(measures(await post("switch"))).toEqual(four);
  });

  const bound = (e: { orderBindings: { alias: string; key: string }[] }) =>
    e.orderBindings.map((b) => `${b.alias} <- ${b.key}`);

  it("gives each light its own relay when no channel is named", async () => {
    const house = open("tasmotaFourRelays");
    const post = (extra: object = {}) =>
      house.request("POST", "/equipments", {
        name: "Lamp",
        type: "light_onoff",
        zoneId: house.zoneId,
        deviceIds: [house.deviceId("tasmotaFourRelays")],
        ...extra,
      });
    const four = house.deviceId("tasmotaFourRelays");
    expect(bound((await post()).body)).toEqual(["state <- power1"]);
    expect(bound((await post()).body)).toEqual(["state <- power2"]);
    expect(bound((await post({ channels: { [four]: "power3" } })).body)).toEqual([
      "state <- power3",
    ]);

    const count = house.equipments.getAll().length;
    for (const channels of [{ [four]: "power9" }, { [four]: 1 }, "power1", [four]]) {
      expect((await post({ channels })).status).toBe(400);
    }
    expect(house.equipments.getAll()).toHaveLength(count);
  });

  it("opens and closes a gate made on a cover's module", async () => {
    const house = open("legrandShutter");
    const { body } = await house.request("POST", "/equipments", {
      name: "Gate",
      type: "gate",
      zoneId: house.zoneId,
      deviceIds: [house.deviceId("legrandShutter")],
    });
    expect(bound(body)).toContain("command <- state");
  });

  it("follows the relay of the filtration pump, else the first, for a heat pump", async () => {
    const house = open("poolHeatPump", "tasmotaFourRelays");
    const four = house.deviceId("tasmotaFourRelays");
    const make = async (type: EquipmentType, deviceIds: string[], channels?: object) => {
      const { body } = await house.request("POST", "/equipments", {
        name: type,
        type,
        zoneId: house.zoneId,
        deviceIds,
        ...(channels && { channels }),
      });
      const read = body.dataBindings.find((b) => b.deviceId === four)?.key;
      if (type === "pool_heat_pump") house.equipments.delete(body.id);
      return read;
    };
    const heatPump = (channels?: object) =>
      make("pool_heat_pump", [house.deviceId("poolHeatPump"), four], channels);
    // Whatever else uses the relays: it only listens to them.
    await make("switch", [four], { [four]: "power1" });
    expect(await heatPump()).toBe("power1");
    await make("pool_pump", [four], { [four]: "power2" });
    expect(await heatPump()).toBe("power2");
    expect(await heatPump({ [four]: "power3" })).toBe("power3");
    expect(await heatPump({})).toBe("power2");
  });

  it("refuses a channel for a type that takes none", async () => {
    const house = open("tasmotaFourRelays");
    const four = house.deviceId("tasmotaFourRelays");
    const make = (channels: object) =>
      house.request("POST", "/equipments", {
        name: "Heater",
        type: "heater",
        zoneId: house.zoneId,
        deviceIds: [four],
        channels,
      });
    const refused = await make({ [four]: "power2" });
    expect([refused.status, refused.body.error]).toEqual([
      400,
      "This type of equipment takes no channel (heater). Leave tasmotaFourRelays out of `channels`.",
    ]);
    expect(house.equipments.getAll()).toEqual([]);
    expect((await make({})).status).toBe(201);
  });

  it("ignores an unknown device, as before", async () => {
    const house = open("z2mRelay");
    const { status, body } = await house.request("POST", "/equipments", {
      name: "Lamp",
      type: "light_onoff",
      zoneId: house.zoneId,
      deviceIds: ["gone", house.deviceId("z2mRelay")],
    });
    expect([status, ...bound(body)]).toEqual([201, "state <- state"]);
  });
});
