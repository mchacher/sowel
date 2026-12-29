import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render, screen, waitFor, within } from "../../test-utils";
import i18n from "../../i18n";
import type { EquipmentWithDetails } from "../../types";
import { useEnergy } from "../../store/useEnergy";
import { useEquipments } from "../../store/useEquipments";
import { useWebSocket } from "../../store/useWebSocket";
import { AppLayout } from "./AppLayout";

// #1685 — the Energy entry follows the meters of the house, without a reload.

function equipment(id: string, type: string, value = 0): EquipmentWithDetails {
  return {
    id,
    name: id,
    type,
    enabled: true,
    zoneId: "z",
    dataBindings: [{ id: `${id}-power`, alias: "power", category: "power", value }],
    orderBindings: [],
  } as unknown as EquipmentWithDetails;
}

/** What the server answers on /energy/status, and how often it was asked. */
let server = { available: false, hasProduction: false };
let statusCalls = 0;

const inBar = () =>
  within(screen.getByRole("navigation", { name: "Main navigation" })).queryByRole("link", {
    name: "Energy",
  });
const inSidebar = () =>
  within(document.querySelector("aside")!).queryByRole("link", { name: "Energy" });

function setHouse(equipments: EquipmentWithDetails[]) {
  server = {
    available: equipments.some((e) => e.type === "main_energy_meter"),
    hasProduction: equipments.some((e) => e.type === "energy_production_meter"),
  };
  act(() => useEquipments.setState({ equipments }));
}

async function show(equipments: EquipmentWithDetails[]) {
  setHouse(equipments);
  render(
    <MemoryRouter initialEntries={["/dashboard"]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="*" element={<p>page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(useEnergy.getState().available).toBe(server.available));
}

describe("the Energy entry follows the meters (#1685)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    statusCalls = 0;
    vi.stubGlobal("fetch", (url: string) => {
      if (!String(url).endsWith("/energy/status")) return new Promise(() => {});
      statusCalls++;
      const body = { ...server, sources: [], lastDataAt: null, tariffConfigured: false };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    useWebSocket.setState({ connect: () => {}, disconnect: () => {} });
    useEnergy.setState({ available: null, hasProduction: false, tariffConfigured: false });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    useEquipments.setState({ equipments: [] });
  });

  it("appears when the first meter is created, in the sidebar and in the phone bar", async () => {
    await show([equipment("lamp", "light_onoff")]);
    expect(inSidebar()).toBeNull();
    expect(inBar()).toBeNull();

    setHouse([equipment("lamp", "light_onoff"), equipment("grid", "main_energy_meter")]);
    await waitFor(() => expect(inSidebar()).toBeTruthy());
    expect(inBar()).toBeTruthy();
  });

  it("disappears when the meter is removed", async () => {
    await show([equipment("grid", "main_energy_meter")]);
    expect(inSidebar()).toBeTruthy();

    setHouse([]);
    await waitFor(() => expect(inSidebar()).toBeNull());
    expect(inBar()).toBeNull();
  });

  it("follows an equipment that becomes a meter, and a production meter added later", async () => {
    await show([equipment("plug", "energy_meter")]);

    setHouse([equipment("plug", "main_energy_meter")]);
    await waitFor(() => expect(inSidebar()).toBeTruthy());
    expect(useEnergy.getState().hasProduction).toBe(false);

    setHouse([equipment("plug", "main_energy_meter"), equipment("pv", "energy_production_meter")]);
    await waitFor(() => expect(useEnergy.getState().hasProduction).toBe(true));
  });

  it("asks the server nothing when only values or other equipments change", async () => {
    await show([equipment("grid", "main_energy_meter")]);
    const asked = statusCalls;

    setHouse([equipment("grid", "main_energy_meter", 1200)]);
    setHouse([equipment("grid", "main_energy_meter", 1300), equipment("lamp", "light_onoff")]);
    await act(async () => {});
    expect(statusCalls).toBe(asked);
  });
});
