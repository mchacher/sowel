import { describe, it, expect, vi } from "vitest";
import { render, screen, userEvent } from "../../test-utils";
import { GateControl } from "./GateControl";
import type { EquipmentWithDetails } from "../../types";

// Spec 196 — the Maison row and the equipment page found the command by its alias
// `command` only, while the dashboard resolves it by category: a gate bound under
// another alias had a button on the dashboard and none here.

function gate(state: string | null): EquipmentWithDetails {
  return {
    id: "g-1",
    name: "Portail",
    type: "gate",
    zoneId: "z-1",
    enabled: true,
    createdAt: "",
    updatedAt: "",
    status: "online",
    dataBindings:
      state === null
        ? []
        : [{ id: "d-1", alias: "contact", category: "opening_state", value: state }],
    orderBindings: [{ id: "o-1", alias: "relay", category: "gate_trigger" }],
  } as unknown as EquipmentWithDetails;
}

describe("GateControl", () => {
  it("finds the command by category and sends it under its own alias", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(<GateControl equipment={gate("open")} onExecuteOrder={onExecuteOrder} />);

    expect(screen.getByText("Open")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Operate/ }));
    expect(onExecuteOrder).toHaveBeenCalledWith("relay", null);
  });

  // #1621 — the row's button sent null, resolved to the first value of the list.
  const multi = (state: string | null, enumValues = ["OPEN", "CLOSE", "STOP"]) => {
    const g = gate(state);
    g.orderBindings = [
      { ...g.orderBindings[0], type: "enum", enumValues },
    ] as EquipmentWithDetails["orderBindings"];
    return g;
  };

  it.each([
    ["open", "CLOSE"],
    ["closed", "OPEN"],
  ])("compact, %s with open / close / stop: sends %s", async (state, sent) => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(<GateControl equipment={multi(state)} onExecuteOrder={onExecuteOrder} compact />);
    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).toHaveBeenCalledWith("relay", sent);
  });

  it("compact, unknown state with open / close / stop: sends nothing", async () => {
    const onExecuteOrder = vi.fn();
    render(<GateControl equipment={multi(null)} onExecuteOrder={onExecuteOrder} compact />);
    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).not.toHaveBeenCalled();
  });

  it.each(["open", "closed", null])(
    "compact, gate on an ON / OFF relay at %s: still sends the impulse",
    async (state) => {
      const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
      render(
        <GateControl
          equipment={multi(state, ["ON", "OFF"])}
          onExecuteOrder={onExecuteOrder}
          compact
        />,
      );
      await userEvent.click(screen.getByRole("button"));
      expect(onExecuteOrder).toHaveBeenCalledWith("relay", null);
    },
  );

  it("compact, impulse gate: still sends the impulse, whatever the state", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(<GateControl equipment={gate(null)} onExecuteOrder={onExecuteOrder} compact />);
    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).toHaveBeenCalledWith("relay", null);
  });

  it("draws an unknown state open and writes no state (#1768)", () => {
    const { container } = render(<GateControl equipment={gate(null)} onExecuteOrder={vi.fn()} />);
    expect(screen.getByRole("img", { name: "Unknown state" })).toBeTruthy();
    expect(container.querySelector(".lucide-door-closed")).toBeNull();
    expect(screen.queryByText(/Unknown state|Open|Closed|Moving/)).toBeNull();
  });
});
