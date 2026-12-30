import { describe, it, expect } from "vitest";
import {
  allSupportStop,
  buildBoundDataKeysByDevice,
  freeCandidates,
  pickableOrders,
} from "./binding-utils";
import type { BindingCandidate } from "./binding-candidates";
import type { EquipmentWithDetails } from "../types";

/** Two PV channel candidates sharing `inverter_temp` (spec 125 shape). */
const SOLAR: BindingCandidate[] = [
  {
    id: "ch1",
    label: "Panel 1",
    dataKeys: ["ch1_voltage", "ch1_current", "ch1_power", "ch1_energy", "inverter_temp"],
    orderKeys: [],
  },
  {
    id: "ch2",
    label: "Panel 2",
    dataKeys: ["ch2_voltage", "ch2_current", "ch2_power", "ch2_energy", "inverter_temp"],
    orderKeys: [],
  },
];

describe("freeCandidates", () => {
  it("nothing bound → both channels free", () => {
    expect(freeCandidates(SOLAR, undefined, undefined).map((c) => c.id)).toEqual(["ch1", "ch2"]);
  });

  it("channel 1 taken → only channel 2 offered (shared inverter_temp ignored)", () => {
    const bound = new Set([
      "ch1_voltage",
      "ch1_current",
      "ch1_power",
      "ch1_energy",
      "inverter_temp",
    ]);
    const free = freeCandidates(SOLAR, undefined, bound);
    expect(free.map((c) => c.id)).toEqual(["ch2"]);
  });

  it("both channels taken → none offered", () => {
    const bound = new Set([
      "ch1_voltage",
      "ch1_current",
      "ch1_power",
      "ch1_energy",
      "ch2_voltage",
      "ch2_current",
      "ch2_power",
      "ch2_energy",
      "inverter_temp",
    ]);
    expect(freeCandidates(SOLAR, undefined, bound)).toHaveLength(0);
  });

  it("shared inverter_temp bound alone does NOT consume a channel", () => {
    const bound = new Set(["inverter_temp"]);
    expect(freeCandidates(SOLAR, undefined, bound).map((c) => c.id)).toEqual(["ch1", "ch2"]);
  });

  it("order-based candidates: dropped only when all their order keys are bound", () => {
    const relays: BindingCandidate[] = [
      { id: "R1", label: "R1", dataKeys: ["R1"], orderKeys: ["R1"] },
      { id: "R2", label: "R2", dataKeys: ["R2"], orderKeys: ["R2"] },
    ];
    const free = freeCandidates(relays, new Set(["R1"]), undefined);
    expect(free.map((c) => c.id)).toEqual(["R2"]);
  });
});

describe("buildBoundDataKeysByDevice", () => {
  it("collects bound data keys per device across equipments", () => {
    const equipments = [
      {
        dataBindings: [
          { deviceId: "inv", key: "ch1_power" },
          { deviceId: "inv", key: "inverter_temp" },
        ],
      },
    ] as unknown as EquipmentWithDetails[];
    const map = buildBoundDataKeysByDevice(equipments);
    expect([...map.inv].sort()).toEqual(["ch1_power", "inverter_temp"]);
  });
});

describe("allSupportStop", () => {
  it("true when no equipment has a move order at all", () => {
    const equipments = [{ orderBindings: [] }] as unknown as EquipmentWithDetails[];
    expect(allSupportStop(equipments)).toBe(true);
  });

  it("true when every move order's enumValues includes STOP", () => {
    const equipments = [
      {
        orderBindings: [
          { alias: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      },
      {
        orderBindings: [
          { alias: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      },
    ] as unknown as EquipmentWithDetails[];
    expect(allSupportStop(equipments)).toBe(true);
  });

  it("true when enumValues is undefined (legacy/no-declaration integrations default to supporting Stop)", () => {
    const equipments = [
      { orderBindings: [{ alias: "state", category: "shutter_move" }] },
    ] as unknown as EquipmentWithDetails[];
    expect(allSupportStop(equipments)).toBe(true);
  });

  it("false when at least one equipment's enumValues omits STOP (e.g. Bubendorff/NBR)", () => {
    const equipments = [
      {
        orderBindings: [
          { alias: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE", "STOP"] },
        ],
      },
      {
        orderBindings: [
          { alias: "state", category: "shutter_move", enumValues: ["OPEN", "CLOSE"] },
        ],
      },
    ] as unknown as EquipmentWithDetails[];
    expect(allSupportStop(equipments)).toBe(false);
  });

  it("resolves the move binding by alias/regex fallback when no shutter_move category is set", () => {
    const equipments = [
      { orderBindings: [{ alias: "shutter2_state", enumValues: ["OPEN", "CLOSE"] }] },
    ] as unknown as EquipmentWithDetails[];
    expect(allSupportStop(equipments)).toBe(false);
  });
});

describe("pickableOrders", () => {
  it("leaves out the power of the home battery, whatever its name (spec 273)", () => {
    const orders = [
      { alias: "power", category: "set_battery_power" },
      { alias: "state", category: "toggle_power" },
      { alias: "led" },
    ];
    expect(pickableOrders({ orderBindings: orders }).map((o) => o.alias)).toEqual(["state", "led"]);
  });
});
