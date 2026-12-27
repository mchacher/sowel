import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import { ArbiterSettings } from "./ArbiterSettings";
import { useEquipments } from "../../store/useEquipments";
import * as api from "../../api";
import type { EquipmentType, EquipmentWithDetails } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

const PRIORITY = "energy.arbiter.priority";
const saved = () =>
  vi.mocked(api.updateSettings).mock.calls.map(([p]) => JSON.parse(p[PRIORITY]) as string[]);

function eq(id: string, type: EquipmentType, watts?: number): EquipmentWithDetails {
  return {
    id,
    name: `The ${id}`,
    type,
    enabled: true,
    energyProfile: watts ? { class: "deferrable", nominalPowerW: watts } : undefined,
    dataBindings: [],
    orderBindings: [],
    status: "online",
  } as unknown as EquipmentWithDetails;
}

const GRID = eq("grid", "main_energy_meter");
const HEATER = eq("heater", "water_heater", 2000);
const CAR = eq("car", "ev_charger", 3680);
const BATTERY = eq("battery", "home_battery");

async function renderCard(equipments: EquipmentWithDetails[], priority?: string[]) {
  useEquipments.setState({ equipments, fetchEquipments: async () => {} });
  vi.mocked(api.getSettings).mockResolvedValue(
    priority ? { [PRIORITY]: JSON.stringify(priority) } : {},
  );
  const view = render(<ArbiterSettings />);
  await screen.findByText("Advanced thresholds");
  return view;
}

const lines = () =>
  screen.queryAllByRole("listitem").map((li) => li.textContent?.replace(/\s/g, " "));

describe("ArbiterSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.updateSettings).mockResolvedValue(undefined as never);
  });

  it("lists and saves the loads alone without a battery", async () => {
    await renderCard([GRID, HEATER, CAR], ["heater", "gone"]);
    expect(lines()).toEqual(["1.The heaterDeferrable – 2 kW", "2.The carDeferrable – 3.7 kW"]);
    await waitFor(() => expect(saved()).toEqual([["heater", "car"]]));
    expect(screen.queryByText(/Runs on its own/)).toBeNull();
  });

  it("keeps the battery's rank when it saves", async () => {
    const user = userEvent.setup();
    await renderCard([GRID, HEATER, CAR, BATTERY], ["battery", "heater", "car"]);
    expect(lines()[0]).toBe(
      "1.The batteryRuns on its own. Loads placed below it wait for what it leaves.",
    );
    expect(saved()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Move The car up" }));
    expect(saved()).toEqual([["battery", "car", "heater"]]);
  });

  it("keeps the focus on the arrow, and says where the row went", async () => {
    const user = userEvent.setup();
    let done = () => {};
    vi.mocked(api.updateSettings).mockImplementation(
      () => new Promise((resolve) => (done = () => resolve(undefined as never))),
    );
    await renderCard([GRID, HEATER, CAR, BATTERY], ["heater", "battery", "car"]);
    const up = () => screen.getByRole("button", { name: "Move The car up" });
    up().focus();
    await user.keyboard("{Enter}");
    // Saving: said, not taken away, and a second Enter does nothing.
    expect(up().getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(up());
    await user.keyboard("{Enter}");
    expect(saved()).toEqual([["heater", "car", "battery"]]);
    done();
    await screen.findByText("The car, position 2 of 3");
    expect(document.activeElement).toBe(up());
    await user.keyboard("{Enter}");
    done();
    await screen.findByText("The car, position 1 of 3");
    // At the top the arrow has nothing left to do, and still holds the focus.
    expect(document.activeElement).toBe(up());
    expect(up().getAttribute("aria-disabled")).toBe("true");
    await user.keyboard("{Enter}");
    expect(saved()).toHaveLength(2);
  });

  it("says nothing of a move that was not saved", async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateSettings).mockRejectedValue(new Error("refused"));
    await renderCard([GRID, HEATER, CAR], ["heater", "car"]);
    await user.click(screen.getByRole("button", { name: "Move The car up" }));
    await screen.findByText("refused");
    expect(screen.queryByText(/position/)).toBeNull();
    expect(lines()[1]).toContain("The car");
  });

  it("moves the battery like a load", async () => {
    const user = userEvent.setup();
    await renderCard([GRID, HEATER, CAR, BATTERY], ["heater", "battery", "car"]);
    await user.click(screen.getByRole("button", { name: "Move The battery up" }));
    expect(saved()).toEqual([["battery", "heater", "car"]]);
  });

  it.each([
    ["before the first charger", [HEATER, CAR], ["heater", "car"], ["heater", "battery", "car"]],
    ["last without one", [HEATER], ["heater"], ["heater", "battery"]],
  ])("shows a new battery %s, and saves nothing", async (_name, loads, stored, expected) => {
    await renderCard([GRID, BATTERY, ...loads], stored);
    expect(lines().map((l) => l!.match(/The \w+?(?=Runs|Deferrable)/)![0].slice(4))).toEqual(
      expected,
    );
    expect(saved()).toEqual([]);
  });

  it("does not place the battery by opening the page: a load declared later goes above it", async () => {
    const pump = eq("pump", "pool_pump", 1000);
    const first = await renderCard([GRID, BATTERY, HEATER]);
    await waitFor(() => expect(saved()).toEqual([["heater"]]));
    first.unmount();
    await renderCard([GRID, BATTERY, HEATER, pump], saved()[0]);
    expect(lines().map((l) => l!.slice(0, 9))).toEqual(["1.The hea", "2.The pum", "3.The bat"]);
    await waitFor(() => expect(saved().at(-1)).toEqual(["heater", "pump"]));
  });

  it("shows the arbiter's own order, and saves the loads: devices above the battery, a car below", async () => {
    const pump = eq("pump", "pool_pump", 1000);
    await renderCard([GRID, BATTERY, CAR, HEATER, pump], ["pump"]);
    await waitFor(() => expect(saved()).toEqual([["pump", "heater", "car"]]));
    expect(lines()[2]).toContain("The battery");
  });

  it("takes the whole order shown as the user's once any row moves", async () => {
    const user = userEvent.setup();
    const pump = eq("pump", "pool_pump", 1000);
    await renderCard([GRID, BATTERY, HEATER, pump, CAR], ["heater", "pump", "car"]);
    await user.click(screen.getByRole("button", { name: "Move The pump up" }));
    expect(saved()).toEqual([["pump", "heater", "battery", "car"]]);
  });

  it("gives no line to a disabled battery, and keeps the place it had", async () => {
    const off = { ...BATTERY, enabled: false };
    const view = await renderCard([GRID, off, HEATER, CAR], ["heater", "car"]);
    expect(lines()).toHaveLength(2);
    view.unmount();
    await renderCard([GRID, off, HEATER, CAR], ["battery", "heater", "car"]);
    expect(lines()).toHaveLength(3);
    expect(saved()).toEqual([]);
  });

  it("saves nothing for a battery without any load", async () => {
    await renderCard([GRID, BATTERY]);
    expect(screen.getByText(/No flexible loads declared yet/)).toBeTruthy();
    expect(saved()).toEqual([]);
  });
});
