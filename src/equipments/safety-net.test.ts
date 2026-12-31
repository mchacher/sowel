// ============================================================
// The equipment safety net, core side
//
// Freezes what an installation does today, for every type of equipment and
// with devices the published plugins declare: what the API binds, what each
// command sends to the plugin, what is read of each equipment. The interface's
// side is `ui/src/safety-net/safety-net.test.tsx`, on the same tables, in
// `src/test-helpers/safety-net/`.
//
// A failure here means that an existing installation changes. A refactor makes
// none. A fix changes the lines of its defect in `known-defects.ts`, no other.
// ============================================================

import { afterEach, describe, expect, it } from "vitest";
import { CASES, EQUIPMENTS } from "../test-helpers/safety-net/cases.js";
import { type CoreTable } from "../test-helpers/safety-net/core.js";
import { DEVICES, type NetDeviceName } from "../test-helpers/safety-net/devices.js";
import {
  expectedApiPlan,
  expectedCommands,
  expectedCore,
  expectedUiPlan,
  namesWithoutEquipment,
} from "../test-helpers/safety-net/expected.js";
import { House } from "../test-helpers/safety-net/house.js";
import {
  type State,
  deviceView,
  devicesIn,
  equipmentView,
} from "../test-helpers/safety-net/view.js";
import { NOTHING_TO_BIND } from "../shared/binding-plan.js";
import type { EquipmentType } from "../shared/types.js";

const STATES: readonly State[] = ["on", "off"];

/** Typed so that a new type does not compile until it is here, and then needs an equipment. */
const EVERY_TYPE: Record<EquipmentType, true> = {
  light_onoff: true,
  light_dimmable: true,
  light_color: true,
  shutter: true,
  awning: true,
  door: true,
  window: true,
  switch: true,
  sensor: true,
  button: true,
  thermostat: true,
  weather: true,
  weather_forecast: true,
  gate: true,
  heater: true,
  water_heater: true,
  energy_meter: true,
  main_energy_meter: true,
  energy_production_meter: true,
  solar_panel: true,
  media_player: true,
  appliance: true,
  washing_machine: true,
  water_valve: true,
  pool_pump: true,
  pool_cover: true,
  pool_heat_pump: true,
  display: true,
  camera: true,
  vmc: true,
  ups: true,
  home_battery: true,
  ev_charger: true,
  electric_vehicle: true,
};

let house: House | undefined;
const open = (devices: readonly string[]): House => (house = new House(devices));
afterEach(() => {
  house?.close();
  house = undefined;
});

/** Without what a database chooses, identifiers and dates, and the learned freshness budgets: every reading is fresh. */
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, v]) =>
          v !== undefined &&
          !/^(id|.*Id|createdAt|updatedAt|last[A-Z]\w*|freshnessBudgetMs)$/.test(key),
      )
      .map(([key, v]) => [key, comparable(v)]),
  );
}

describe("the net covers what it claims", () => {
  it("has an equipment of every type", () => {
    const covered = new Set<string>(EQUIPMENTS.map((e) => e.type));
    expect(Object.keys(EVERY_TYPE).filter((type) => !covered.has(type))).toEqual([]);
  });

  it("names each equipment once, and no other", () => {
    const names = EQUIPMENTS.map((e) => e.name);
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
    expect(namesWithoutEquipment()).toEqual([]);
  });
});

describe("the interface's tests get what the core returns", () => {
  it.each(Object.keys(DEVICES) as NetDeviceName[])("device %s", (name) => {
    const devices = open([name]);
    for (const state of STATES) {
      devices.play(state);
      expect(comparable(deviceView(name, state))).toEqual(
        comparable(devices.devices.getByIdWithDetails(devices.deviceId(name))),
      );
    }
  });

  it.each(EQUIPMENTS)("$name", (equipment) => {
    const { bindings, derived } = equipment;
    const installed = open(devicesIn(bindings));
    const id = installed.install(equipment);
    expect(installed.bindingsOf(installed.equipments.getByIdWithDetails(id)!)).toEqual(bindings);
    for (const [rank, state] of STATES.entries()) {
      installed.play(state);
      expect(comparable(equipmentView(equipment, bindings, state, derived?.[rank]))).toEqual(
        comparable(installed.equipments.getByIdWithDetails(id)),
      );
    }
  });
});

describe("what the API binds when it is given devices", () => {
  it.each(CASES)("$name", async ({ name, type, devices, pick }) => {
    house = House.of(devices);
    const first = house.firstChannels(type);
    // Nobody names the channel the form picked: it is the first one.
    const expected =
      pick && !Object.values(first).includes(pick)
        ? await House.of(devices).createByApi(name, type, first)
        : expectedApiPlan(name);
    expect(await house.createByApi(name, type)).toEqual(expected);
  });
});

describe("what the API binds when it is given devices and channels", () => {
  it.each(CASES)("$name", async ({ name, type, devices, pick }) => {
    house = House.of(devices);
    const { channels } = house.choice(type, pick);
    expect(await house.createByApi(name, type, channels)).toEqual(expectedUiPlan(name));
  });
});

describe("what a change of devices binds, asked by the interface", () => {
  it.each(CASES)("$name", async ({ name, type, devices, pick }) => {
    house = House.of(devices);
    const { id } = house.equipments.create({ name, type, zoneId: house.zoneId });
    const { status, body } = await house.request(
      "PUT",
      `/equipments/${id}/devices`,
      house.choice(type, pick),
    );
    const expected = expectedUiPlan(name);
    if (expected.data.length + expected.orders.length === 0) {
      expect([status, body.error]).toEqual([400, NOTHING_TO_BIND]);
    } else expect(house.bindingsOf(body)).toEqual(expected);
  });
});

describe("what the core sends and reads", () => {
  it.each(EQUIPMENTS)("$name", async (equipment) => {
    const { name, type, bindings } = equipment;
    const names = devicesIn(bindings);
    /** Each look in a house of its own: no command disturbs the next reading. */
    const look = async <T>(state: State, act: (h: House, id: string) => T | Promise<T>) => {
      const fresh = new House(names);
      try {
        const id = fresh.install(equipment);
        fresh.play(state);
        return await act(fresh, id);
      } finally {
        fresh.close();
      }
    };
    const totals = [
      await look("on", (h) => h.zoneTotals()),
      await look("off", (h) => h.zoneTotals()),
    ] as const;
    const seen: Required<Omit<CoreTable, "lightHelpers" | "arbiterBattery" | "arbiterGrid">> &
      CoreTable = {
      orders: await look("on", async (h, id) => {
        const lines: string[] = [];
        for (const command of expectedCommands(name)) lines.push(await h.order(id, command));
        return lines.sort();
      }),
      zoneOrders: await look("on", (h) => h.zoneOrders()),
      intents: await House.intents(equipment),
      ...(type.startsWith("light_") && {
        lightHelpers: await look("on", (h, id) => h.lightHelpers(id)),
      }),
      zoneTotals: totals[0] === totals[1] ? totals[0] : totals,
      arbiter: await look("off", (h, id) => h.arbiterOnLoad(id)),
      ...(type === "home_battery" && {
        arbiterBattery: await look("off", (h) => h.arbiterOnBattery()),
      }),
      ...(type === "main_energy_meter" && {
        arbiterGrid: await look("off", (h) => h.arbiterOnGrid()),
      }),
      energy: await look("on", (h, id) => h.energy(id)),
    };
    const { orders = [], zoneOrders = [], intents = [], ...expected } = expectedCore(name);
    expect(seen).toEqual({ ...expected, orders: [...orders].sort(), zoneOrders, intents });
  });
});

describe("the maker's readings on a meter (spec 272)", () => {
  const METER = ["energy <- z2mClamp.energy (energy)", "power <- z2mClamp.power (power)"];
  const EXTRAS = [
    "energy_flow <- z2mClamp.energy_flow (generic)",
    "power_factor <- z2mClamp.power_factor (generic)",
  ];

  it.each(["main_energy_meter", "energy_production_meter", "energy_meter"] as const)(
    "move no figure of a %s",
    async (type) => {
      const figures = async (data: string[]) => {
        /** As above, a house for each look. */
        const look = async <T>(act: (h: House, id: string) => T | Promise<T>) => {
          const house = new House(["z2mClamp"]);
          try {
            const id = house.install({
              name: "meter",
              type,
              bindings: { data, orders: [] },
            });
            house.play("on");
            return await act(house, id);
          } finally {
            house.close();
          }
        };
        return {
          zone: await look((h) => h.zoneTotals()),
          energy: await look((h, id) => h.energy(id)),
          grid: type === "main_energy_meter" && (await look((h) => h.arbiterOnGrid())),
        };
      };
      expect(await figures([...METER, ...EXTRAS])).toEqual(await figures(METER));
    },
  );
});
