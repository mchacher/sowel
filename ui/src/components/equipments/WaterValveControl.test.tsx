import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "../../test-utils";
import { WaterValveControl } from "./WaterValveControl";
import type { EquipmentWithDetails } from "../../types";

// Issue #1310 — the core accepts the timed watering composite only on the bound
// order's own key, because z2m publishes the object as the whole payload. A
// valve on a multi-channel relay is keyed `state_l1`, not `state`.
function valve(key: string): EquipmentWithDetails {
  return {
    id: "v-1",
    name: "Vanne",
    zoneId: "z-1",
    type: "water_valve",
    enabled: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    status: "online",
    dataBindings: [] as EquipmentWithDetails["dataBindings"],
    orderBindings: [
      {
        id: "o1",
        equipmentId: "v-1",
        deviceOrderId: "do1",
        alias: "state",
        deviceId: "dev-1",
        deviceName: "Relay",
        key,
        type: "enum",
        category: "toggle_power",
        enumValues: ["ON", "OFF"],
      },
    ] as EquipmentWithDetails["orderBindings"],
  };
}

describe("WaterValveControl — timed watering", () => {
  it.each(["state", "state_l1"])("keys the composite by the bound order key (%s)", async (key) => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(<WaterValveControl equipment={valve(key)} onExecuteOrder={onExecuteOrder} />);
    fireEvent.click(screen.getByRole("button", { name: /Water for 10 min/ }));
    await waitFor(() => expect(onExecuteOrder).toHaveBeenCalledOnce());
    expect(onExecuteOrder).toHaveBeenCalledWith("state", { [key]: "ON", on_time: 600 });
  });
});

// Only Zigbee2MQTT takes the object of a timed command. Tasmota publishes
// « [OBJECT OBJECT] »: the valve would not open, and nobody would know.
describe("WaterValveControl, a valve that knows no timed command", () => {
  it.each(["power1", "R1", "on", "switch_1", "relay"])("offers the switch alone (%s)", (key) => {
    render(<WaterValveControl equipment={valve(key)} onExecuteOrder={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Closed" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Water for/ })).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });
});

describe("WaterValveControl — offline (#1585)", () => {
  const open = (status: string, value = "ON") =>
    ({
      ...valve("state"),
      status,
      dataBindings: [
        { id: "s", alias: "state", category: "on_off_state", value },
        { id: "f", alias: "flow", category: "generic", value: 1.2 },
      ],
    }) as unknown as EquipmentWithDetails;

  it.each([
    ["offline", "ON", "Close", false],
    ["offline", "OFF", "Open", false],
    ["online", "ON", "Open", true],
    ["online", "OFF", "Closed", false],
  ])("page, %s, last known %s: reads « %s », amber: %s", async (status, value, text, live) => {
    const send = vi.fn().mockResolvedValue(undefined);
    render(<WaterValveControl equipment={open(status, value)} onExecuteOrder={send} />);
    const button = screen.getByRole("button", { name: text });
    expect(button.className.includes("bg-active ")).toBe(live);
    expect(screen.queryByText("1.2") !== null).toBe(live);
    // The offline status can be wrong: the order still goes.
    fireEvent.click(button);
    await waitFor(() => expect(send).toHaveBeenCalledWith("state", value === "ON" ? "OFF" : "ON"));
  });

  it.each([
    ["offline", false],
    ["online", true],
  ])("list, %s, last known open: amber and flow: %s", (status, live) => {
    render(<WaterValveControl equipment={open(status)} onExecuteOrder={vi.fn()} compact />);
    expect(screen.getByTitle("Close").className.includes("bg-active ")).toBe(live);
    expect(screen.queryByText("1.2") !== null).toBe(live);
  });
});
