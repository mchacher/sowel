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

  it.each(["heater", "water_valve"] as const)("a %s keeps what its plug measures", (type) => {
    const plug = device(
      "plug",
      [["state", "on_off_state"], ["power", "power"], ["energy", "energy"], ["boot"]],
      [["state", "toggle_power"], ["boot"]],
    );
    expect(left(type, [plug])).toEqual(["data power <- plug.power", "data energy <- plug.energy"]);
    expect(left(type, [plug], ["plug.power"])).toEqual(["data energy <- plug.energy"]);
  });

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
    it("stays the relay's beside a module with a setting", () => {
      expect(left("gate", [relay, module("m", "boot")])).toEqual(["order boot <- m.boot"]);
      expect(left("gate", [module("m", "boot"), relay])).toEqual(["order boot <- m.boot"]);
    });
  });
});

describe("POST /equipments", () => {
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
