// ============================================================
// An equipment is written whole or not at all (spec 267)
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EquipmentError } from "./equipment-manager.js";
import type { EngineEvent, EquipmentType, EquipmentWithDetails } from "../shared/types.js";
import { CASES, type NetCase } from "../test-helpers/safety-net/cases.js";
import { House } from "../test-helpers/safety-net/house.js";
import { Listeners } from "../test-helpers/safety-net/listeners.js";
import type { NetDeviceName } from "../test-helpers/safety-net/devices.js";

const houses: House[] = [];
const listening: Listeners[] = [];
const open = (devices: readonly NetDeviceName[]): House => {
  const house = House.of(devices);
  houses.push(house);
  return house;
};
const listen = async (house: House): Promise<Listeners> => {
  const listeners = await Listeners.on(house);
  listening.push(listeners);
  return listeners;
};

const startClock = (): void => void vi.useFakeTimers({ now: new Date("2026-12-28T10:00:00Z") });
beforeEach(startClock);
afterEach(() => {
  for (const listeners of listening.splice(0)) listeners.stop();
  for (const house of houses.splice(0)) house.close();
  vi.useRealTimers();
});

const create = (house: House, name: string, type: EquipmentType): EquipmentWithDetails =>
  house.equipments.createWithAutoBindings({
    name,
    type,
    zoneId: house.zoneId,
    deviceIds: house.devices.getAll().map((d) => d.id),
  });

const rows = (house: House): unknown[] =>
  ["equipments", "data_bindings", "order_bindings"].map((table) =>
    house.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
  );

/** The disk refuses the binding that comes after `done` others. */
const failAfter = (house: House, done: number): void => {
  for (const table of ["data_bindings", "order_bindings"]) {
    house.db.exec(`CREATE TEMP TRIGGER fail_${table} BEFORE INSERT ON main.${table}
      WHEN (SELECT COUNT(*) FROM data_bindings) + (SELECT COUNT(*) FROM order_bindings) = ${done}
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  }
};
const repair = (house: House): void =>
  void house.db.exec("DROP TRIGGER fail_data_bindings; DROP TRIGGER fail_order_bindings");

const events = (house: House): { type: string; committed: boolean }[] => {
  const seen: { type: string; committed: boolean }[] = [];
  house.bus.on(
    (e: EngineEvent) => void seen.push({ type: e.type, committed: !house.db.inTransaction }),
  );
  return seen;
};

describe("a creation with devices", () => {
  it("leaves nothing, wherever it fails", async () => {
    const devices = ["z2mRelay", "loraRelay"] as const;
    const whole = create(open(devices), "Lamp", "light_onoff");
    const count = whole.dataBindings.length + whole.orderBindings.length;
    expect(count).toBeGreaterThan(2);

    for (let done = 0; done < count; done++) {
      const house = open(devices);
      const listeners = await listen(house);
      house.play("on");
      const [before, state, seen] = [rows(house), listeners.state(), events(house)];
      failAfter(house, done);
      expect(() => create(house, "Lamp", "light_onoff")).toThrow("disk full");
      expect(rows(house)).toEqual(before);
      expect(seen).toEqual([]);
      expect(listeners.state()).toEqual(state);

      repair(house);
      expect(create(house, "Lamp", "light_onoff").dataBindings).toHaveLength(
        whole.dataBindings.length,
      );
    }
  });

  it("is announced once written: created, then updated once", () => {
    const house = open(["z2mRelay"]);
    const seen = events(house);
    create(house, "Lamp", "light_onoff");
    expect(seen).toEqual([
      { type: "equipment.created", committed: true },
      { type: "equipment.updated", committed: true },
    ]);
  });
});

describe("a change of devices", () => {
  /** A light on the first device; the second is what it gets. */
  const lamp = (devices: readonly [NetDeviceName, NetDeviceName]) => {
    const house = open(devices);
    const [from, to] = devices.map((name) => house.deviceId(name)) as [string, string];
    const { id } = house.equipments.createWithAutoBindings({
      name: "Lamp",
      type: "light_onoff",
      zoneId: house.zoneId,
      deviceIds: [from],
    });
    return { house, id, from, to };
  };
  const refusal = (act: () => unknown): string => {
    try {
      act();
    } catch (err) {
      return `${(err as EquipmentError).status} ${(err as EquipmentError).message}`;
    }
    return "accepted";
  };

  it("replaces every binding", () => {
    const { house, id, to } = lamp(["z2mRelay", "loraRelay"]);
    const changed = house.equipments.replaceDevices(id, { deviceIds: [to], channels: {} });
    expect(house.bindingsOf(changed)).toEqual({
      data: ["state <- loraRelay.R1 (on_off_state)"],
      orders: ["state <- loraRelay.R1 (toggle_power)"],
    });
  });

  it("leaves the former bindings, wherever it fails", async () => {
    for (let done = 0; done < 2; done++) {
      const { house, id, to } = lamp(["z2mRelay", "loraRelay"]);
      const listeners = await listen(house);
      house.play("on");
      const [before, state, seen] = [rows(house), listeners.state(), events(house)];
      failAfter(house, done);
      const change = () =>
        house.equipments.replaceDevices(id, {
          deviceIds: [to],
          channels: {},
          invertDirection: true,
        });
      expect(change).toThrow("disk full");
      expect(rows(house)).toEqual(before);
      expect(seen).toEqual([]);
      expect(listeners.state()).toEqual(state);
      repair(house);
      expect(change().invertDirection).toBe(true);
    }
  });

  it("is announced once, once written", () => {
    const { house, id, to } = lamp(["z2mRelay", "loraRelay"]);
    const seen = events(house);
    house.equipments.replaceDevices(id, { deviceIds: [to] });
    expect(seen).toEqual([{ type: "equipment.updated", committed: true }]);
  });

  it("is refused before any write when it cannot be done", () => {
    const { house, id, from, to } = lamp(["z2mRelay", "z2mClimate"]);
    const before = rows(house);
    const change = (deviceIds: string[], channels: Record<string, string> = {}) =>
      refusal(() => house.equipments.replaceDevices(id, { deviceIds, channels }));
    house.db.exec(`CREATE TEMP TRIGGER untouched BEFORE DELETE ON main.data_bindings
      BEGIN SELECT RAISE(ABORT, 'a binding was removed'); END`);
    expect(change([to])).toBe(
      "400 The chosen devices give nothing this equipment can use, so nothing was changed. Choose another device.",
    );
    expect(change([])).toContain("400 The chosen devices give nothing");
    expect(change([from, "gone"])).toBe("404 Device not found: gone");
    expect(change([from], { [from]: "state_l9" })).toBe(
      '400 No channel "state_l9" on z2mRelay for this type of equipment. Its channels: state',
    );
    expect(refusal(() => house.equipments.replaceDevices("gone", { deviceIds: [to] }))).toBe(
      "404 Equipment not found",
    );
    expect(rows(house)).toEqual(before);
  });

  it("takes the channel named, else the first free one, its own aside", () => {
    const { house, id, to } = lamp(["z2mRelay", "tasmotaFourRelays"]);
    const other = (channel: string) =>
      house.equipments.replaceDevices(
        house.equipments.create({ name: channel, type: "switch", zoneId: house.zoneId }).id,
        { deviceIds: [to], channels: { [to]: channel } },
      );
    const channel = (channels: Record<string, string> = {}) =>
      house.equipments.replaceDevices(id, { deviceIds: [to], channels }).orderBindings[0]?.key;
    other("power1");
    expect(channel()).toBe("power2");
    // Its own channel is free for itself.
    expect(channel()).toBe("power2");
    expect(channel({ [to]: "power3" })).toBe("power3");
    other("power2");
    expect(channel()).toBe("power3");
    // None is free: the first one, as before.
    other("power3");
    house.equipments.replaceDevices(id, { deviceIds: [house.deviceId("z2mRelay")] });
    expect(channel()).toBe("power1");
  });
});

describe("PUT /equipments/:id/devices", () => {
  it("checks its body, and answers with the equipment", async () => {
    vi.useRealTimers();
    const house = open(["z2mRelay", "loraRelay"]);
    const { id } = create(house, "Lamp", "light_onoff");
    const [, to] = house.choice("light_onoff").deviceIds as [string, string];
    const put = (body: object, equipment = id) =>
      house.request("PUT", `/equipments/${equipment}/devices`, body);
    for (const body of [
      {},
      { deviceIds: [] },
      { deviceIds: to },
      { deviceIds: [to], channels: [to] },
      { deviceIds: [to], channels: { [to]: 1 } },
      { deviceIds: [to], invertDirection: "yes" },
    ]) {
      expect((await put(body)).status).toBe(400);
    }
    expect((await put({ deviceIds: [to] }, "gone")).status).toBe(404);
    expect((await put({ deviceIds: ["gone"] })).status).toBe(404);
    const { status, body } = await put({ deviceIds: [to] });
    expect(status).toBe(200);
    expect(body.orderBindings.map((b) => b.deviceId)).toEqual([to]);
  });
});

/** As before 1.109: one event per binding, on the way. */
const createPointByPoint = (house: House, name: string, type: EquipmentType, like: House): void => {
  house.install({
    name,
    type,
    bindings: like.bindingsOf(like.equipments.getAllWithDetails()[0]!),
  });
};
const changePointByPoint = (house: House, id: string, like: House): void => {
  const { dataBindings, orderBindings } = house.equipments.getByIdWithDetails(id)!;
  for (const b of dataBindings) if (b.deviceId) house.equipments.removeDataBinding(id, b.id);
  for (const b of orderBindings) house.equipments.removeOrderBinding(id, b.id);
  house.bind(id, like.bindingsOf(like.equipments.getAllWithDetails()[0]!));
};

/** What every listener holds after `make`, then through a few minutes of life. */
const statesAfter = async (
  devices: readonly NetDeviceName[],
  make: (house: House) => void,
  before: (house: House) => void = () => {},
): Promise<unknown[]> => {
  vi.useRealTimers();
  startClock();
  const house = open(devices);
  house.play("on");
  before(house);
  const listeners = await listen(house);
  listeners.clear();
  make(house);
  await vi.advanceTimersByTimeAsync(5_000);
  // Fewer events is the point: what they left is what counts.
  const states: unknown[] = [{ ...(listeners.state() as object), emitted: undefined }];
  listeners.clear();
  for (const state of ["on", "off", "on"] as const) {
    await vi.advanceTimersByTimeAsync(90_000);
    house.play(state);
    await vi.advanceTimersByTimeAsync(5_000);
    states.push(listeners.state());
  }
  listeners.stop();
  return states;
};

/**
 * All but the water of a pool heat pump. Point by point, the equipment is for a
 * moment without the relay of its filtration pump: the probe is then believed,
 * and its reading kept for 24 h. One replacement has no such moment (#1642).
 */
const withoutPoolWater = (states: unknown[]): unknown =>
  JSON.parse(
    JSON.stringify(states, (_, value) =>
      value?.alias === "effective_water_temperature" ? { ...value, value: "any" } : value,
    ),
  );

describe("one event instead of one per binding leaves every listener in the same state", () => {
  const first = (house: House): string => house.equipments.getAll()[0]!.id;

  it.each(CASES)("creation: $name", async ({ name, type, devices }: NetCase) => {
    const like = open(devices);
    create(like, name, type);
    expect(await statesAfter(devices, (house) => void create(house, name, type))).toEqual(
      await statesAfter(devices, (house) => createPointByPoint(house, name, type, like)),
    );
  });

  it.each(CASES)("change of devices: $name", async ({ name, type, devices }: NetCase) => {
    const replace = (house: House) =>
      void house.equipments.replaceDevices(first(house), {
        deviceIds: house.devices.getAll().map((d) => d.id),
      });
    const before = (house: House) => void create(house, name, type);
    const like = open(devices);
    before(like);
    replace(like);
    const pointByPoint = (house: House) => changePointByPoint(house, first(house), like);
    const compared = type === "pool_heat_pump" ? withoutPoolWater : (states: unknown[]) => states;
    expect(compared(await statesAfter(devices, replace, before))).toEqual(
      compared(await statesAfter(devices, pointByPoint, before)),
    );
  });
});
