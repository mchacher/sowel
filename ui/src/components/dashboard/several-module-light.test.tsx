/** Spec 266 (#1626) — a light on several modules, wherever it is pressed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "../../test-utils";
import { useIsMobile } from "../../hooks/useIsMobile";
import { LightControl } from "../equipments/LightControl";
import { WidgetGrid } from "./WidgetGrid";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

vi.mock("../../hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));

const module = (n: number, on: boolean) => {
  const alias = n === 1 ? "state" : `state_${n}`;
  const device = { deviceId: `d${n}`, deviceName: `Module ${n}`, key: "state", alias };
  return {
    data: { ...device, id: `b${n}`, category: "on_off_state", type: "boolean", value: on },
    order: {
      ...device,
      id: `o${n}`,
      category: "toggle_power",
      type: "enum",
      enumValues: ["ON", "OFF"],
    },
  };
};

function light(on: boolean[], over: Record<string, unknown> = {}) {
  const modules = on.map((value, i) => module(i + 1, value));
  return {
    id: "l",
    name: "Salon",
    zoneId: "z",
    type: "light_onoff",
    enabled: true,
    status: "online",
    dataBindings: modules.map((m) => m.data),
    orderBindings: modules.map((m) => m.order),
    ...over,
  } as unknown as EquipmentWithDetails;
}

const send = vi.fn();

function tile(equipment: EquipmentWithDetails): HTMLElement {
  const widgets = [{ id: "w", type: "equipment", equipmentId: "l" }];
  return render(
    <MemoryRouter>
      <WidgetGrid
        widgets={widgets as unknown as DashboardWidget[]}
        equipments={[equipment]}
        equipmentMap={new Map([["l", equipment]])}
        zoneMap={new Map()}
        zoneLabels={new Map()}
        equipmentZones={new Map()}
        editMode={false}
        onExecuteOrder={send}
        onDelete={vi.fn()}
        onReorder={vi.fn()}
      />
    </MemoryRouter>,
  ).container.querySelector(".card") as HTMLElement;
}

/** The orders one press sends, without the equipment's id the grid adds. */
const sent = () => send.mock.calls.map((call) => call.slice(-2));

beforeEach(() => {
  send.mockReset().mockResolvedValue(undefined);
  vi.mocked(useIsMobile).mockReturnValue(false);
});

describe("a light on two modules", () => {
  const surfaces: [string, (l: EquipmentWithDetails) => void][] = [
    [
      "page",
      (l) => {
        render(<LightControl equipment={l} onExecuteOrder={send} />);
        fireEvent.click(screen.getByRole("button"));
      },
    ],
    [
      "row",
      (l) => {
        render(<LightControl equipment={l} onExecuteOrder={send} compact />);
        fireEvent.click(screen.getByRole("button"));
      },
    ],
    ["tile", (l) => fireEvent.click(tile(l))],
    [
      "phone tile",
      (l) => {
        vi.mocked(useIsMobile).mockReturnValue(true);
        fireEvent.click(tile(l));
      },
    ],
  ];

  it.each(surfaces)(
    "%s: off, a press turns both on; one on, a press turns both off",
    (_, press) => {
      press(light([false, false]));
      expect(sent()).toEqual([
        ["state", "ON"],
        ["state_2", "ON"],
      ]);
      cleanup();
      send.mockClear();
      press(light([false, true]));
      expect(sent()).toEqual([
        ["state_2", "OFF"],
        ["state", "OFF"],
      ]);
    },
  );

  it.each(surfaces)(
    "%s: a module that is offline and frozen on does not keep it on",
    (_, press) => {
      const statusReason = { offlineDevices: ["Module 2"] };
      press(light([false, true], { status: "degraded", statusReason }));
      expect(sent()).toEqual([
        ["state", "ON"],
        ["state_2", "ON"],
      ]);
    },
  );

  it("the page's button comes back when one module refuses", async () => {
    const refuse = vi.fn(async (alias: string) => {
      if (alias === "state") throw new Error("offline");
    });
    // The button lets the failure through, as it does for a single order.
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      render(<LightControl equipment={light([false, false])} onExecuteOrder={refuse} />);
      const button = screen.getByRole("button") as HTMLButtonElement;
      fireEvent.click(button);
      expect(button.disabled).toBe(true);
      await waitFor(() => expect(button.disabled).toBe(false));
      expect(refuse).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(unhandled).toHaveBeenCalledTimes(1));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

it("a light's tile drives its relay, not the first yes/no it finds", () => {
  const one = light([false]);
  const lock = { id: "k", alias: "child_lock", key: "child_lock", deviceId: "d1", type: "boolean" };
  const orderBindings = [lock, ...one.orderBindings] as EquipmentWithDetails["orderBindings"];
  fireEvent.click(tile({ ...one, orderBindings }));
  expect(sent()).toEqual([["state", "ON"]]);
});
