/** Spec 258, slice F: the battery's share on the session screens, only when there is one. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "../../../test-utils";
import type { EquipmentWithDetails, EvChargeSession, EvVehicleMonthSummary } from "../../../types";
import { EvChargerSessionsSection } from "./EvChargerSessionsSection";
import { EvHomeChargingSection } from "./EvHomeChargingSection";
import { EvReassignSheet } from "./EvReassignSheet";

const api = vi.hoisted(() => ({
  getEvSessions: vi.fn(),
  getEvVehicleSummary: vi.fn(),
  getEvCurrentSessions: vi.fn(),
}));
vi.mock("../../../api", async (original) => ({ ...(await original<object>()), ...api }));

const session: EvChargeSession = {
  id: "s1",
  chargerId: "c",
  chargerName: "Garage",
  startedAt: new Date(2026, 5, 18, 20, 0).toISOString(),
  endedAt: new Date(2026, 5, 18, 23, 0).toISOString(),
  graceUntil: null,
  energyWh: 10_000,
  gridHcWh: 2000,
  gridHpWh: 1000,
  solarWh: 7000,
  costHpEur: 0.25,
  costHcEur: 0.32,
  costEur: 0.57,
  vehicleId: null,
  vehicleName: null,
  vehicleDeleted: false,
  attribution: "pending",
  attributionSource: null,
  attributionReason: null,
  batteryStart: null,
  batteryEnd: null,
  candidates: [],
  updatedAt: "",
};
const summary: EvVehicleMonthSummary = {
  vehicleId: "car",
  month: "2026-06",
  sessions: 1,
  energyWh: 10_000,
  gridHcWh: 2000,
  gridHpWh: 1000,
  solarWh: 7000,
  costHpEur: 0.25,
  costHcEur: 0.32,
  costEur: 0.57,
  homePriceEurPerKwh: 0.057,
  kWhPer100km: null,
  eurPer100km: null,
  eurPer100kmUnavailable: "not-learned",
};
/** 4 of the 7 kWh that were the sun's come from the battery. */
const battery = { batteryWh: 4000, solarWh: 3000 };

const car = {
  id: "car",
  name: "car",
  type: "electric_vehicle",
  enabled: true,
  dataBindings: [],
  orderBindings: [],
} as unknown as EquipmentWithDetails;

async function vehiclePage(over: object = {}) {
  api.getEvSessions.mockResolvedValue([{ ...session, ...over }]);
  api.getEvVehicleSummary.mockResolvedValue({ ...summary, ...over });
  api.getEvCurrentSessions.mockResolvedValue([]);
  const view = render(
    <EvHomeChargingSection equipment={car} isAdmin={false} onUpdated={() => {}} />,
  );
  await screen.findByText("Solar");
  return view.container;
}

async function chargerPage(over: object = {}) {
  api.getEvSessions.mockResolvedValue([{ ...session, ...over }]);
  const view = render(
    <EvChargerSessionsSection
      chargerId="c"
      usualVehicleId={undefined}
      isAdmin={false}
      onUpdated={() => {}}
    />,
  );
  await screen.findByText(/%\s(solar|battery)/);
  return view.container;
}

function sheet(over: object = {}) {
  render(
    <EvReassignSheet
      session={{ ...session, ...over }}
      vehicles={[]}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  return screen.getByRole("dialog");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 20, 12, 0) });
  return () => vi.useRealTimers();
});

describe("without a battery", () => {
  // Recorded with the code before the battery: these pages must not move.
  it("the three screens are the same markup as before", async () => {
    const html = [(await vehiclePage()).innerHTML];
    html.push((await chargerPage()).innerHTML);
    html.push(sheet().innerHTML);
    await expect(html.join("\n").replaceAll("><", ">\n<")).toMatchFileSnapshot(
      "./__fixtures__/sessions-without-battery.txt",
    );
  });
});

describe("with a battery", () => {
  it("the month states it apart, free, between the grid and the sun", async () => {
    const page = await vehiclePage(battery);
    const row = screen.getByText("Battery").parentElement!;
    expect(row.textContent).toMatch(/^Battery4\skWhfree$/);
    expect(row.querySelector(".bg-energy-battery")).not.toBeNull();
    expect(row.previousElementSibling!.textContent).toMatch(/^Grid, peak/);
    expect(row.nextElementSibling!.textContent).toMatch(/^Solar3\skWh/);

    const bar = screen.getByRole("img");
    expect(bar.getAttribute("aria-label")).toMatch(/4\skWh from the home battery, 3\skWh solar/);
    const parts = [...bar.children].map((c) => `${c.className} ${(c as HTMLElement).style.width}`);
    expect(parts).toEqual([
      "bg-energy-hc 20%",
      "bg-energy-hp 10%",
      "bg-energy-battery 40%",
      "bg-solar-auto 30%",
    ]);
    // The month's bar, its legend and the session's own bar.
    expect(page.querySelectorAll(".bg-energy-battery")).toHaveLength(3);
  });

  it("leaves out a share of zero", async () => {
    const view = await chargerPage({ batteryWh: 7000, solarWh: 20 });
    expect(screen.getByText("70% battery")).toBeTruthy();
    expect(view.textContent).not.toMatch(/solar/);
  });

  it("the charger's list and the sheet name it", async () => {
    await chargerPage(battery);
    expect(screen.getByText(/^40% battery, 30% solar$/)).toBeTruthy();
    expect(sheet(battery).textContent).toMatch(/of which 4\skWh from the home battery/);
  });
});
