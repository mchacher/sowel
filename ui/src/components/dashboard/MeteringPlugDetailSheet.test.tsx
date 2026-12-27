import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import { useAnnexes } from "../../store/useAnnexes";
import { EquipmentDetailSheet } from "./WidgetDetailSheet";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

// Spec 255: the panel a metering plug's tile opens.

const now = () => new Date().toISOString();
const state = { id: "s", alias: "state", category: "on_off_state", type: "boolean", value: true };
const measure = (category: string, value: number, unit: string, lastUpdated = now()) => ({
  id: category,
  alias: category,
  category,
  type: "number",
  value,
  unit,
  lastUpdated,
  deviceId: "dev",
});
const toggle = { id: "t", alias: "state", category: "light_toggle", type: "boolean" };

async function open(data: object[], over: Partial<EquipmentWithDetails> = {}) {
  const send = vi.fn().mockResolvedValue(undefined);
  render(
    <MemoryRouter>
      <EquipmentDetailSheet
        widget={{ id: "w", type: "equipment", equipmentId: "p" } as DashboardWidget}
        equipment={
          {
            id: "p",
            name: "Pump",
            zoneId: "z",
            type: "switch",
            enabled: true,
            status: "online",
            dataBindings: [state, ...data],
            orderBindings: [toggle],
            ...over,
          } as unknown as EquipmentWithDetails
        }
        onExecuteOrder={send}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  // The measures come from their own chunk.
  await waitFor(() => expect(document.querySelector(".animate-spin")).toBeNull());
  return send;
}

const all = [
  measure("power", 38, "W"),
  measure("voltage", 231, "V"),
  measure("current", 0.17, "A"),
];

describe("metering plug sheet (spec 255)", () => {
  it("shows the measures, then the energy totals, and the way to the page", async () => {
    await open(all, {
      computedData: [{ alias: "energy_day", value: 420 }],
    } as unknown as Partial<EquipmentWithDetails>);
    const power = screen.getByText("38");
    const energy = screen.getByText("420");
    expect(screen.getByText("231")).toBeTruthy();
    expect(power.compareDocumentPosition(energy)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole("link", { name: /Open the page/ })).toBeTruthy();
  });

  it("switches the plug off, once", async () => {
    const send = await open(all);
    await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(send.mock.calls).toEqual([["p", "state", "OFF"]]);
  });

  it.each([
    ["disabled", { enabled: false }],
    ["without an order", { orderBindings: [] }],
  ])("%s: the measures, no button", async (_name, over) => {
    await open(all, over);
    expect(screen.getByText("38")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Turn o/ })).toBeNull();
  });

  it("offline: no state that reads as current, and the button stays (#1578)", async () => {
    const send = await open(all, { status: "offline" });
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.queryByText("On")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says that the annex of the plug is unreachable (spec 230)", async () => {
    useAnnexes.setState({
      loaded: true,
      annexes: [{ id: "a", status: "unreachable" }] as never,
    });
    await open(all, { annexId: "a" } as Partial<EquipmentWithDetails>);
    // The badge beside the title, as on the tile (#1585), and the note under the button.
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.getByText("Solite unreachable")).toBeTruthy();
    useAnnexes.setState({ loaded: false, annexes: [] });
  });

  it("shows only what is bound, and dates an old reading instead of drawing it", async () => {
    await open([measure("power", 38, "W", new Date(Date.now() - 3 * 3_600_000).toISOString())]);
    expect(screen.queryByText("Voltage")).toBeNull();
    expect(screen.queryByText("38")).toBeNull();
    expect(screen.getByText(/3 h ago/)).toBeTruthy();
  });
});
