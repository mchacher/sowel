import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent } from "../../test-utils";
import { EquipmentDetailSheet } from "./WidgetDetailSheet";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

// #1424: a thermostat tile opens its equipment page card, mode and extras included.

function open(
  type: string,
  data: object[],
  orders: object[],
  computed: object[] = [],
  enabled = true,
) {
  const send = vi.fn().mockResolvedValue(undefined);
  render(
    <MemoryRouter>
      <EquipmentDetailSheet
        widget={{ id: "w", type: "equipment", equipmentId: "t" } as DashboardWidget}
        equipment={
          {
            id: "t",
            name: "PAC",
            zoneId: "z",
            type,
            enabled,
            status: "online",
            dataBindings: data,
            orderBindings: orders,
            computedData: computed,
          } as unknown as EquipmentWithDetails
        }
        onExecuteOrder={send}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  return send;
}

const heatPumpData = [
  { id: "1", alias: "temperature", category: "temperature", value: 20 },
  { id: "2", alias: "setpoint", category: "setpoint", value: 20 },
  { id: "3", alias: "operationMode", category: "generic", value: "heat" },
  { id: "4", alias: "state", category: "appliance_state", value: true },
  { id: "5", alias: "fanSpeed", category: "generic", value: "auto" },
];
const heatPumpOrders = [
  { id: "a", alias: "setpoint", category: "set_setpoint", type: "number", min: 16, max: 30 },
  { id: "b", alias: "power", category: "toggle_power", type: "boolean" },
  { id: "c", alias: "operationMode", type: "enum", enumValues: ["auto", "cool", "heat"] },
  { id: "d", alias: "fanSpeed", type: "enum", enumValues: ["auto", "low", "high"] },
];

describe("thermostat sheet (#1424)", () => {
  // Opening « Other settings » is remembered per equipment in localStorage.
  beforeEach(() => localStorage.clear());

  it("offers the operation modes and sends the one tapped", async () => {
    const send = open("thermostat", heatPumpData, heatPumpOrders);
    await userEvent.click(screen.getByRole("button", { name: /Cool/ }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0].slice(-2)).toEqual(["operationMode", "cool"]);
  });

  it("folds the other settings, which open on a tap", async () => {
    open("thermostat", heatPumpData, heatPumpOrders);
    const fold = screen.getByRole("button", { name: /Other settings/ });
    expect(screen.queryByRole("button", { name: "Low" })).toBeNull();
    await userEvent.click(fold);
    expect(screen.getByRole("button", { name: "Low" })).toBeTruthy();
  });

  it("keeps the link to the equipment page", () => {
    open("thermostat", heatPumpData, heatPumpOrders);
    expect(screen.getByRole("link", { name: /Open the page/ })).toBeTruthy();
  });

  it("offers no control on a disabled thermostat, like its equipment page", () => {
    open("thermostat", heatPumpData, heatPumpOrders, [], false);
    expect(screen.queryByRole("button", { name: /Cool/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Raise the setpoint/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Open the page/ })).toBeTruthy();
  });

  it("leaves the pool heat pump on its own sheet, without mode buttons", () => {
    open(
      "pool_heat_pump",
      [
        { id: "1", alias: "mode", category: "generic", value: "heat" },
        { id: "2", alias: "setpoint", category: "setpoint", value: 28 },
      ],
      [
        { id: "a", alias: "setpoint", category: "set_setpoint", type: "number", min: 15, max: 35 },
        { id: "c", alias: "operationMode", type: "enum", enumValues: ["auto", "cool", "heat"] },
      ],
      [{ alias: "effective_water_temperature", value: 26.5 }],
    );
    expect(screen.queryByRole("button", { name: /Cool/ })).toBeNull();
    expect(screen.getByText(/26[.,]5/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Raise the setpoint/ })).toBeTruthy();
  });
});
