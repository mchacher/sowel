import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render, screen, userEvent, within } from "../../test-utils";
import i18n from "../../i18n";
import type { EquipmentWithDetails } from "../../types";
import { useEnergy } from "../../store/useEnergy";
import { useEquipments } from "../../store/useEquipments";
import { useWebSocket } from "../../store/useWebSocket";
import { AppLayout } from "./AppLayout";

// Spec 248 — the Cameras tab, and where Modes goes when the bar is full.

const camera = {
  id: "cam",
  name: "Garage",
  type: "camera",
  enabled: true,
  zoneId: "out",
  dataBindings: [],
  orderBindings: [],
} as unknown as EquipmentWithDetails;

type Entry = string | { pathname: string; state: unknown };
function show(entry: Entry = "/dashboard") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/modes" element={<p>modes page</p>} />
          <Route path="*" element={<p>page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const bar = () => screen.getByRole("navigation", { name: "Main navigation" });
const tabs = () =>
  within(bar())
    .getAllByRole("link")
    .map((a) => a.textContent);

describe("phone bar and sidebar with cameras (spec 248)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    useWebSocket.setState({ connect: () => {}, disconnect: () => {} });
    useEnergy.setState({ available: true });
    useEquipments.setState({ equipments: [camera] });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("changes nothing without a camera", async () => {
    useEquipments.setState({ equipments: [] });
    show();
    expect(tabs()).toEqual(["Dashboard", "Home", "Energy", "Modes"]);
    expect(screen.queryByRole("link", { name: "Cameras" })).toBeNull();
    await userEvent.click(within(bar()).getByRole("button", { name: "More" }));
    expect(screen.queryByRole("button", { name: "Modes" })).toBeNull();
  });

  it("keeps Modes in the bar when there is room", () => {
    useEnergy.setState({ available: false });
    show();
    expect(tabs()).toEqual(["Dashboard", "Home", "Cameras", "Modes"]);
  });

  it("moves Modes to the More menu when energy and cameras are both there", async () => {
    show();
    expect(tabs()).toEqual(["Dashboard", "Home", "Energy", "Cameras"]);
    await userEvent.click(within(bar()).getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("button", { name: "Modes" }));
    expect(screen.getByText("modes page")).toBeTruthy();
  });

  it("has the entry in the sidebar too, beside Modes", () => {
    show();
    const aside = within(document.querySelector("aside")!);
    expect(aside.getByRole("link", { name: "Cameras" }).getAttribute("href")).toBe("/cameras");
    expect(aside.getByRole("link", { name: "Modes" })).toBeTruthy();
  });

  it("keeps the tab selected on a camera opened from it", () => {
    show({ pathname: "/equipments/cam", state: { from: { label: "Cameras", to: "/cameras" } } });
    const link = within(bar()).getByRole("link", { name: "Cameras" });
    expect(link.className).toContain("font-semibold");
  });

  it("does not select it on a camera opened from its room", () => {
    show({ pathname: "/equipments/cam", state: { from: { label: "Outside", to: "/home/out" } } });
    const link = within(bar()).getByRole("link", { name: "Cameras" });
    expect(link.className).not.toContain("font-semibold");
  });
});
