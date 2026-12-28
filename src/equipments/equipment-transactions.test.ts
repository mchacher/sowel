// ============================================================
// An equipment is written whole or not at all (spec 267)
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/** As before 1.109: one event per binding, on the way. */
const createPointByPoint = (house: House, name: string, type: EquipmentType, like: House): void => {
  const model = like.equipments.getAllWithDetails()[0]!;
  const source = like.bindingsOf(model);
  house.install(name, type, source);
};

const live = async (house: House, listeners: Listeners): Promise<unknown[]> => {
  const states: unknown[] = [];
  for (const state of ["on", "off", "on"] as const) {
    await vi.advanceTimersByTimeAsync(90_000);
    house.play(state);
    await vi.advanceTimersByTimeAsync(5_000);
    states.push(listeners.state());
  }
  return states;
};

describe("one event instead of one per binding leaves every listener in the same state", () => {
  it.each(CASES)("$name", async ({ name, type, devices }: NetCase) => {
    const model = open(devices);
    create(model, name, type);

    const run = async (make: (house: House) => void): Promise<unknown[]> => {
      vi.useRealTimers();
      startClock();
      const house = open(devices);
      house.play("on");
      const listeners = await listen(house);
      make(house);
      await vi.advanceTimersByTimeAsync(5_000);
      const after = listeners.state();
      listeners.clear();
      const states = [after, ...(await live(house, listeners))];
      listeners.stop();
      return states;
    };
    const strip = (states: unknown[]) =>
      states.map((s, i) => (i === 0 ? { ...(s as object), emitted: undefined } : s));

    const now = await run((house) => void create(house, name, type));
    const before = await run((house) => createPointByPoint(house, name, type, model));
    expect(strip(now)).toEqual(strip(before));
  });
});
