/** #1499: a card of the Equipments page says when its equipment is offline. */
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test-utils";
import { EquipmentCard } from "./EquipmentCard";
import type { EquipmentType, EquipmentWithDetails } from "../../types";

const READINGS: Partial<Record<EquipmentType, object[]>> = {
  sensor: [
    { alias: "occupancy", category: "motion", value: true },
    { alias: "temperature", category: "temperature", value: 21.5, unit: "°C" },
    { alias: "battery", category: "battery", value: 9, unit: "%" },
  ],
  light_onoff: [{ alias: "state", category: "on_off_state", value: true }],
};
const TOGGLE = {
  id: "o",
  alias: "state",
  category: "light_toggle",
  type: "enum",
  enumValues: ["ON", "OFF"],
};

function show(type: EquipmentType, status: EquipmentWithDetails["status"]) {
  render(
    <MemoryRouter>
      <EquipmentCard
        equipment={
          {
            id: "e",
            name: "Corridor",
            zoneId: "z",
            type,
            enabled: true,
            status,
            dataBindings: (READINGS[type] ?? []).map((b, i) => ({
              id: String(i),
              deviceId: "dev",
              deviceName: "Device",
              lastUpdated: null,
              lastChanged: null,
              ...b,
            })),
            orderBindings: type === "light_onoff" ? [TOGGLE] : [],
          } as unknown as EquipmentWithDetails
        }
        onExecuteOrder={vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe("EquipmentCard availability", () => {
  it("shows the badge instead of an offline sensor's readings, and keeps its low battery", () => {
    show("sensor", "offline");
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.queryByText(/Detected|21[.,]5/)).toBeNull();
    expect(screen.getByText("9%")).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe("/equipments/e");
  });

  it("shows it on an offline light, whose control stays and whose icon is muted", () => {
    show("light_onoff", "offline");
    expect(document.querySelector(".opacity-55")).toBeTruthy();
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("does not call an equipment without data disconnected, though its status is offline", () => {
    show("gate", "offline");
    expect(screen.getByText(/No bindings/)).toBeTruthy();
    expect(screen.queryByText("Disconnected")).toBeNull();
  });

  it("marks a degraded sensor with the sign alone and keeps its readings", () => {
    show("sensor", "degraded");
    expect(screen.getByRole("status", { name: /Degraded/ }).textContent).toBe("");
    expect(screen.getByText(/21[.,]5/)).toBeTruthy();
  });

  it("marks nothing when online", () => {
    show("sensor", "online");
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.querySelector(".opacity-55")).toBeNull();
    expect(screen.getByText(/Detected/)).toBeTruthy();
  });
});
