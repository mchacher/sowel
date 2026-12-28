import { describe, expect, it } from "vitest";
import type { NetDeviceName } from "../test-helpers/safety-net/devices.js";
import { deviceView, equipmentView } from "../test-helpers/safety-net/view.js";
import { computeMissingBindings } from "./binding-plan.js";
import type { EquipmentType } from "./types.js";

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
