import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, waitFor } from "../../test-utils";
import { EquipmentDetailSheet } from "./WidgetDetailSheet";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

// Spec 272: the sheet that the tile of a home battery or a meter opens.

type Point = [alias: string, category: string, value: unknown, unit?: string];

const send = vi.fn();
afterEach(() => send.mockReset());

async function open(
  type: string,
  points: Point[],
  over: Partial<EquipmentWithDetails> = {},
): Promise<string> {
  render(
    <MemoryRouter>
      <EquipmentDetailSheet
        widget={{ id: "w", type: "equipment", equipmentId: "e" } as DashboardWidget}
        equipment={
          {
            id: "e",
            name: "Mine",
            zoneId: "z",
            type,
            enabled: true,
            status: "online",
            dataBindings: points.map(([alias, category, value, unit]) => ({
              id: alias,
              alias,
              category,
              value,
              unit,
              type: typeof value,
              lastUpdated: new Date().toISOString(),
              deviceId: "dev",
            })),
            orderBindings: [],
            ...over,
          } as unknown as EquipmentWithDetails
        }
        onExecuteOrder={send}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  await waitFor(() => expect(document.querySelector(".animate-spin")).toBeNull());
  expect(send).not.toHaveBeenCalled();
  return document.body.textContent!.replace(/\s/g, " ");
}

const totals = {
  computedData: [{ alias: "energy_day", value: 420 }],
} as unknown as Partial<EquipmentWithDetails>;
const grid: Point[] = [
  ["power", "power", 38, "W"],
  ["voltage", "voltage", 231, "V"],
  ["power_factor", "generic", 0.98],
  ["frequency", "generic", 50, "Hz"],
  ["some_mode", "generic", "auto"],
];

describe.each(["main_energy_meter", "energy_production_meter", "energy_meter"])(
  "the sheet of a %s",
  (type) => {
    it("shows the live measures, the totals, then the other readings", async () => {
      const text = await open(type, grid, totals);
      const order = ["38", "231", "0.98", "420", "Other readings", "Frequency50 Hz"];
      const at = order.map((s) => text.indexOf(s));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(text).toContain("Some modeauto");
      expect(text.match(/0\.98/g)).toHaveLength(1);
      expect(screen.getByRole("link", { name: /Open the page/ })).toBeTruthy();
    });

    it("shows a power alone without empty sections", async () => {
      const text = await open(type, grid.slice(0, 1));
      expect(text).toContain("38");
      expect(text).not.toContain("Other readings");
    });

    it("says when there is no reading yet", async () => {
      expect(await open(type, [["power", "power", null, "W"]])).toContain("No reading yet");
    });

    it("offline: dashes, and the totals stay", async () => {
      const text = await open(type, grid, { ...totals, status: "offline" });
      expect(text).toContain("Disconnected");
      expect(text).toContain("420");
      expect(text).not.toContain("50 Hz");
      expect(text).not.toContain("38");
    });
  },
);

it("lists the other readings before their first value, as the page does", async () => {
  const text = await open("main_energy_meter", [
    ["power", "power", null, "W"],
    ["frequency", "generic", null, "Hz"],
  ]);
  expect(text).toContain("Frequency–");
  expect(text).not.toContain("No reading yet");
});

it("shows a yes/no in words, and a reading without a value as a dash", async () => {
  const text = await open("energy_meter", [
    ["child_lock", "generic", false],
    ["frequency", "generic", null, "Hz"],
  ]);
  expect(text).toContain("Child lockOff");
  expect(text).toContain("Frequency–");
});

describe("the sheet of a home battery", () => {
  const points: Point[] = [
    ["battery_power", "battery_power", -540, "W"],
    ["battery_level", "battery_level", 81, "%"],
    ["cell_temperature", "temperature_device", 14.5, "°C"],
    ["battery_voltage", "generic", 352, "V"],
  ];

  it("shows its state, power, level and what the maker adds, and no control", async () => {
    const text = await open("home_battery", points);
    for (const s of ["Discharging", "540 W", "81", "Cell temperature14.5", "Battery voltage352"]) {
      expect(text).toContain(s);
    }
    expect(screen.queryByRole("button", { name: /Reverse|Turn/ })).toBeNull();
  });

  it("offline: opens, with its last level and dashes", async () => {
    const text = await open("home_battery", points, { status: "offline" });
    expect(text).toContain("Disconnected");
    expect(text).toContain("81");
    expect(text).not.toContain("352");
  });
});
