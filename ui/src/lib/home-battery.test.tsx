/** Spec 258: the battery's word, power and level, on the tile, the row and the page. */
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen } from "../test-utils";
import { EquipmentWidget } from "../components/dashboard/EquipmentWidget";
import { MobileWidgetCard } from "../components/dashboard/MobileWidgetCard";
import { getWidgetIcon } from "../components/dashboard/widget-icons";
import { HomeBatteryPanel } from "../components/equipments/HomeBatteryPanel";
import { mainHistoryAlias } from "../components/history/main-series";
import { CompactEquipmentCard } from "../components/home/CompactEquipmentCard";
import type { DashboardWidget, EquipmentWithDetails } from "../types";
import { findHomeBattery, readHomeBattery } from "./home-battery";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function battery(
  power: unknown,
  level: unknown = 64,
  opts: { ageMin?: number; extras?: [string, string, unknown, string?][] } = {},
): EquipmentWithDetails {
  // Named as a maker would: only the categories count.
  const points: [string, string, unknown, string?][] = [
    ["acPower", "battery_power", power, "W"],
    ["soc", "home_battery_level", level, "%"],
    ...(opts.extras ?? []),
  ];
  return {
    id: "bat",
    name: "Garage battery",
    type: "home_battery",
    zoneId: "z",
    enabled: true,
    status: "online",
    dataBindings: points.map(([alias, category, value, unit]) => ({
      id: alias,
      alias,
      category,
      value,
      unit,
      type: typeof value,
      lastUpdated: ago(opts.ageMin ?? 0),
      lastChanged: ago(opts.ageMin ?? 0),
    })),
    orderBindings: [],
    computedData: [],
  } as unknown as EquipmentWithDetails;
}

const widget = { id: "w", type: "equipment", equipmentId: "bat" } as unknown as DashboardWidget;
const SURFACES: Record<string, (e: EquipmentWithDetails) => React.ReactNode> = {
  tile: (e) => <EquipmentWidget widget={widget} equipment={e} onExecuteOrder={vi.fn()} />,
  "phone tile": (e) => <MobileWidgetCard widget={widget} equipment={e} />,
  row: (e) => <CompactEquipmentCard equipment={e} onExecuteOrder={vi.fn()} />,
  page: (e) => <HomeBatteryPanel equipment={e} />,
};
const text = (surface: string, e: EquipmentWithDetails) => {
  cleanup();
  const { container } = render(<MemoryRouter>{SURFACES[surface](e)}</MemoryRouter>);
  return container.textContent!.replace(/\s/g, " ");
};

describe("readHomeBattery", () => {
  it("reads the sign: positive charges, negative discharges, under 5 W rests", () => {
    const stateOf = (w: unknown) => readHomeBattery(battery(w)).state;
    expect([1900, -1140, 0, 4, -4, null].map(stateOf)).toEqual([
      "charging",
      "discharging",
      "idle",
      "idle",
      "idle",
      null,
    ]);
  });

  it("holds the level to 0..100 and leaves out one that is not a number", () => {
    expect(readHomeBattery(battery(0, 104)).level).toBe(100);
    expect(readHomeBattery(battery(0, null)).level).toBeNull();
  });

  it("finds the enabled battery only", () => {
    expect(findHomeBattery([{ ...battery(0), enabled: false }])).toBeUndefined();
    expect(findHomeBattery([battery(0)])?.id).toBe("bat");
  });
});

describe.each(Object.keys(SURFACES))("the home battery on the %s", (surface) => {
  it("says charging or discharging, the unsigned power and the level", () => {
    const charging = text(surface, battery(1900));
    expect(charging).toMatch(/(^|[^s])Charging/);
    expect(charging).toContain("1.9 kW");
    expect(charging).toContain("64%");
    const discharging = text(surface, battery(-1140, 81));
    expect(discharging).toContain("Discharging");
    expect(discharging).toContain("1.1 kW");
    expect(discharging).not.toMatch(/[-−]1\.1/);
    expect(discharging).toContain("81%");
  });

  it("says at rest while 0 W is reported, and no longer once it is not", () => {
    expect(text(surface, battery(0, 10))).toContain("At rest");
    expect(text(surface, battery(0, 10, { ageMin: 600 }))).not.toContain("At rest");
  });

  it("shows the age of a silent battery instead of its last power", () => {
    const silent = text(surface, battery(1900, 64, { ageMin: 25 }));
    expect(silent).toContain("25 min");
    expect(silent).not.toMatch(/1\.9|Charging/);
  });

  it("does without a level", () => {
    expect(text(surface, battery(1900, null))).not.toContain("%");
  });
});

describe("the battery's icon", () => {
  const bolt = (e: EquipmentWithDetails) => {
    cleanup();
    render(<HomeBatteryPanel equipment={e} />);
    return document.querySelector("svg.lucide-battery-charging") !== null;
  };

  it("carries a bolt only while the battery is known to charge", () => {
    expect(bolt(battery(1900))).toBe(true);
    expect(bolt(battery(-1140))).toBe(false);
    expect(bolt(battery(0))).toBe(false);
    expect(bolt(battery(1900, 64, { ageMin: 25 }))).toBe(false);
  });
});

describe("the home battery's page", () => {
  it("lists what the maker adds, and never the two contract points twice", () => {
    const page = text(
      "page",
      battery(1900, 64, {
        extras: [
          ["temperature", "temperature_device", 24.4, "°C"],
          ["cycles", "generic", 112],
        ],
      }),
    );
    expect(page).toMatch(/Cycles112Temperature24\.4/);
    expect(page).not.toMatch(/acPower|Ac power|Soc/i);
    expect(page.match(/64%/g)).toHaveLength(1);
    expect(screen.getByTestId("home-battery-power").textContent).toMatch(/^1\.9.kW$/);
  });

  it("says how to spot a wrong sign", () => {
    expect(text("page", battery(1900))).toContain("Opposite direction in the maker's app?");
  });
});

describe("the type's entries in the UI tables", () => {
  it("has a widget icon of its own, not the fallback house", () => {
    expect(getWidgetIcon(undefined, "home_battery")).toBe(getWidgetIcon("BatteryCharging", "ups"));
  });

  it("opens its chart on the power, else nothing", () => {
    const series = (alias: string, category: string) =>
      ({ alias, category, effectiveOn: true }) as never;
    const level = series("soc", "home_battery_level");
    expect(mainHistoryAlias("home_battery", [level, series("acPower", "battery_power")])).toBe(
      "acPower",
    );
    expect(mainHistoryAlias("home_battery", [level])).toBeUndefined();
  });
});
