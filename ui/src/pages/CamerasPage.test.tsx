import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { render, screen, userEvent, within } from "../test-utils";
import i18n from "../i18n";
import type { EquipmentWithDetails, ZoneWithChildren } from "../types";
import { useEquipments } from "../store/useEquipments";
import { useZones } from "../store/useZones";

const snapshot = vi.hoisted(() => ({ failing: new Set<string>() }));
vi.mock("../hooks/useCameraSnapshot", () => ({
  useCameraSnapshot: (id: string) => ({
    url: snapshot.failing.has(id) ? null : `blob:${id}`,
    takenAt: new Date().toISOString(),
    error: snapshot.failing.has(id),
    refresh: () => {},
  }),
}));

import { CamerasPage } from "./CamerasPage";

const camera = (id: string, name: string, monitoring: boolean | null, order = true) =>
  ({
    id,
    name,
    type: "camera",
    enabled: true,
    zoneId: "out",
    dataBindings: [
      { category: "camera_snapshot_url", alias: "snapshot_url", value: "http://private.invalid" },
      { category: "camera_monitoring", alias: "monitoring", value: monitoring },
    ],
    orderBindings: order ? [{ category: "set_camera_monitoring", alias: "monitoring" }] : [],
  }) as unknown as EquipmentWithDetails;

function EquipmentPage() {
  const { pathname, state } = useLocation();
  return <p>{`${pathname} from ${state.from.to}`}</p>;
}

const show = () =>
  render(
    <MemoryRouter initialEntries={["/cameras"]}>
      <Routes>
        <Route path="/cameras" element={<CamerasPage />} />
        <Route path="/equipments/:id" element={<EquipmentPage />} />
      </Routes>
    </MemoryRouter>,
  );

const card = (name: string) => screen.getByRole("heading", { name }).closest("article")!;

describe("CamerasPage", () => {
  const executeOrder = vi.fn();

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    snapshot.failing.clear();
    executeOrder.mockReset().mockResolvedValue(undefined);
    useZones.setState({
      tree: [{ id: "out", name: "Outside", children: [] } as unknown as ZoneWithChildren],
    });
    useEquipments.setState({
      equipments: [camera("a", "Garage", true), camera("b", "Living room", false)],
      loading: false,
      error: null,
      executeOrder,
    });
  });

  it("shows each camera's picture and monitoring", () => {
    const { container } = show();
    expect(container.querySelector('img[src="blob:a"]')).toBeTruthy();
    expect(within(card("Garage")).getByText("Monitoring on")).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Garage, Monitoring" }).getAttribute("aria-checked"),
    ).toBe("true");
    // The private address stays out of the page.
    expect(container.innerHTML).not.toContain("private.invalid");
  });

  it("says monitoring is off instead of a fault when there is no picture", () => {
    snapshot.failing.add("a").add("b");
    show();
    expect(within(card("Living room")).getByText("Monitoring is off.")).toBeTruthy();
    expect(within(card("Garage")).getByText("Snapshot unavailable")).toBeTruthy();
  });

  it("hides the picture of a camera whose monitoring is off", () => {
    const { container } = show();
    expect(container.querySelector('img[src="blob:b"]')).toBeNull();
    expect(within(card("Living room")).getByText("Monitoring is off.")).toBeTruthy();
  });

  it("switches monitoring from the card, and says when the order fails", async () => {
    show();
    await userEvent.click(within(card("Living room")).getByRole("switch"));
    expect(executeOrder).toHaveBeenCalledWith("b", "monitoring", true);

    executeOrder.mockRejectedValueOnce(new Error("boom"));
    await userEvent.click(within(card("Garage")).getByRole("switch"));
    expect(executeOrder).toHaveBeenLastCalledWith("a", "monitoring", false);
    expect((await within(card("Garage")).findByRole("status")).textContent).toBeTruthy();
    expect(within(card("Garage")).getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  it("does not say off for a camera that does not report its monitoring", async () => {
    useEquipments.setState({ equipments: [camera("a", "Garage", null)] });
    show();
    const button = within(card("Garage")).getByRole("switch");
    expect(within(card("Garage")).getByText("Monitoring unknown")).toBeTruthy();
    await userEvent.click(button);
    expect(executeOrder).toHaveBeenLastCalledWith("a", "monitoring", true);
    await userEvent.click(button);
    expect(executeOrder).toHaveBeenLastCalledWith("a", "monitoring", false);
  });

  it("does not take a failed load for a house without a camera", () => {
    useEquipments.setState({ equipments: [], error: "Server unreachable" });
    show();
    expect(screen.getByText("Server unreachable")).toBeTruthy();
    expect(screen.queryByText("No camera")).toBeNull();
  });

  it("offers no switch on a camera without the order, and names its room", () => {
    useEquipments.setState({ equipments: [camera("a", "Garage", true, false)] });
    show();
    expect(within(card("Garage")).queryByRole("switch")).toBeNull();
    expect(within(card("Garage")).getByText("Outside")).toBeTruthy();
  });

  it("opens the camera's page from its picture, and says where it came from", async () => {
    show();
    await userEvent.click(screen.getByRole("link", { name: "Garage" }));
    expect(screen.getByText("/equipments/a from /cameras")).toBeTruthy();
  });

  it("says so when the house has no camera", () => {
    useEquipments.setState({ equipments: [] });
    show();
    expect(screen.getByText("No camera")).toBeTruthy();
  });
});
