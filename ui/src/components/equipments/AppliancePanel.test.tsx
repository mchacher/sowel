/** Spec 246 — what a machine shows on its page and in the panel its tile opens. */

import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test-utils";
import { ApplianceDetails } from "./AppliancePanel";
import { EquipmentDetailSheet } from "../dashboard/WidgetDetailSheet";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

const machine = (...points: [string, string, unknown, string?][]): EquipmentWithDetails =>
  ({
    id: "eq",
    name: "Lave-linge",
    type: "washing_machine",
    enabled: true,
    status: "online",
    dataBindings: points.map(([alias, category, value, unit]) => ({
      id: alias,
      alias,
      category,
      value,
      unit,
    })),
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;

const show = (...points: [string, string, unknown, string?][]) =>
  render(<ApplianceDetails equipment={machine(...points)} />);

describe("ApplianceDetails", () => {
  it("shows the cycle while it runs", () => {
    show(
      ["state", "appliance_state", "running"],
      ["phase", "cycle_phase", "spin"],
      ["progress", "cycle_progress", 80],
      ["remaining_time", "cycle_remaining_time", 12],
      ["door", "appliance_door", "closed"],
    );
    for (const text of ["Running", "Spin", "80%", "Closed"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByText(/^12\smin$/)).toBeTruthy();
  });

  it("keeps the detergent and the last cycle in sight on a machine switched off", () => {
    show(
      ["state", "appliance_state", "off"],
      ["phase", "cycle_phase", "spin"],
      ["remaining_time", "cycle_remaining_time", 12],
      ["cycle_water", "cycle_water", 47],
      ["detergent_level_1", "generic", 35, "%"],
      ["maker_word", "generic", "abc"],
    );
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByText("Detergent, container 1")).toBeTruthy();
    expect(screen.getByText(/^35\s?%$/)).toBeTruthy();
    expect(screen.getByText(/^47\sL$/)).toBeTruthy();
    // A maker's point no dictionary knows: its name in words.
    expect(screen.getByText("Maker word")).toBeTruthy();
    // Nothing left over from the cycle.
    expect(screen.queryByText("Spin")).toBeNull();
    expect(screen.queryByText("Time remaining")).toBeNull();
  });

  it("shows a state and a phase it does not know as sent", () => {
    show(["state", "appliance_state", "delayWash"], ["phase", "cycle_phase", "weightSensing"]);
    expect(screen.getByText("delayWash")).toBeTruthy();
    expect(screen.getByText("weightSensing")).toBeTruthy();
  });

  it("shows the cycle's energy rather than the last increment", () => {
    const { unmount } = show(["state", "appliance_state", "running"], ["energy", "energy", 250]);
    expect(screen.getByText("Energy")).toBeTruthy();
    unmount();
    show(
      ["state", "appliance_state", "running"],
      ["energy", "energy", 250],
      ["cycle_energy", "session_energy", 0.7],
    );
    expect(screen.queryByText("Energy")).toBeNull();
    expect(screen.getByText("Energy of the cycle")).toBeTruthy();
  });
});

it("is what the machine's tile opens", async () => {
  render(
    <MemoryRouter>
      <EquipmentDetailSheet
        widget={{ id: "w", type: "equipment", equipmentId: "eq" } as DashboardWidget}
        equipment={machine(
          ["state", "appliance_state", "off"],
          ["detergent_level_2", "generic", 60, "%"],
        )}
        onExecuteOrder={vi.fn()}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Detergent, container 2")).toBeTruthy();
});
