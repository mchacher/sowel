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
    expect(screen.queryByText(/not commanded/)).toBeNull();
  });

  it("keeps the battery's rank when it saves", async () => {
    const user = userEvent.setup();
    await renderCard([GRID, HEATER, CAR, BATTERY], ["battery", "heater", "car"]);
    expect(lines()[0]).toBe("1.The batteryruns on its own, not commanded by Sowel");
    expect(saved()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Move The car up" }));
    expect(saved()).toEqual([["battery", "car", "heater"]]);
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
  ])("places a new battery %s, and saves it", async (_name, loads, stored, expected) => {
    await renderCard([GRID, BATTERY, ...loads], stored);
    await waitFor(() => expect(saved()).toEqual([expected]));
  });

  it("shows and saves the arbiter's own order: unlisted devices above the battery, a car below", async () => {
    const pump = eq("pump", "pool_pump", 1000);
    await renderCard([GRID, BATTERY, CAR, HEATER, pump], ["pump"]);
    await waitFor(() => expect(saved()).toEqual([["pump", "heater", "battery", "car"]]));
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
