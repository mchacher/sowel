/** Spec 258: the battery's word, power and level, on the tile, the row and the page. */
import { useBatteryControl } from "../store/useBatteryControl";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, userEvent, waitFor } from "../test-utils";
import { updateEquipment } from "../api";
import { EquipmentWidget } from "../components/dashboard/EquipmentWidget";
import { MobileWidgetCard } from "../components/dashboard/MobileWidgetCard";
import { IconPicker } from "../components/dashboard/IconPicker";
import { getWidgetIcon } from "../components/dashboard/widget-icons";
import { HomeBatteryDirection, HomeBatteryPanel } from "../components/equipments/HomeBatteryPanel";
import { mainHistoryAlias } from "../components/history/main-series";
import { CompactEquipmentCard } from "../components/home/CompactEquipmentCard";
import type { DashboardWidget, EquipmentWithDetails } from "../types";
import { findHomeBattery, readHomeBattery } from "./home-battery";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  updateEquipment: vi.fn().mockResolvedValue(undefined),
}));

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function battery(
  power: unknown,
  level: unknown = 64,
  opts: { ageMin?: number; extras?: [string, string, unknown, string?][] } = {},
): EquipmentWithDetails {
  // Named as a maker would: only the categories count.
  const points: [string, string, unknown, string?][] = [
    ["acPower", "battery_power", power, "W"],
    ["soc", "battery_level", level, "%"],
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
    expect(findHomeBattery([{ ...battery(0), enabled: false }])).toBeNull();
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
    expect(silent).toContain("No reading");
    expect(silent).toContain("25 min");
    expect(silent).not.toMatch(/1\.9|Charging/);
  });

  it.each(Object.keys(SURFACES))(
    "%s: shows neither a contradicted power nor its age",
    (surface) => {
      const lying = battery(1900, 64, { ageMin: 2 });
      lying.dataBindings[0].contradicted = true;
      const shown = text(surface, lying);
      expect(shown).toContain("No reading");
      expect(shown).toContain("64%");
      expect(shown).not.toMatch(/1\.9|min/);
      expect(shown.includes("the other meters contradict it")).toBe(surface === "page");
    },
  );

  it("with its meter offline, keeps the level alone", () => {
    const lost = battery(1900);
    lost.status = "degraded";
    lost.dataBindings[0].deviceOffline = true;
    expect(text(surface, lost)).toMatch(/No reading.*64%/);
    expect(text(surface, lost)).not.toMatch(/1\.9/);
  });

  it("with its own device offline, keeps the power", () => {
    const lost = battery(1900);
    lost.status = "degraded";
    lost.dataBindings[1].deviceOffline = true;
    expect(text(surface, lost)).toMatch(/1\.9/);
    expect(text(surface, lost)).not.toContain("64%");
  });

  it("is full at rest from 99.5 %, not while it still charges", () => {
    expect(text(surface, battery(0, 99.5))).toMatch(/Full.*100%/);
    expect(text(surface, battery(0, 99.4))).toContain("At rest");
    expect(text(surface, battery(300, 100))).toContain("Charging");
  });

  it("says a battery that never reported has no reading yet", () => {
    const e = battery(null, null);
    for (const b of e.dataBindings) b.lastUpdated = null;
    expect(text(surface, e)).toContain("No reading yet");
  });

  it("does without a level", () => {
    expect(text(surface, battery(1900, null))).not.toContain("%");
  });
});

describe("the battery's icon", () => {
  const bolt = (e: EquipmentWithDetails) => {
    cleanup();
    render(<HomeBatteryPanel equipment={e} />, { wrapper: MemoryRouter });
    return document.querySelector("svg.lucide-battery-charging") !== null;
  };

  it("carries a bolt only while the battery is known to charge", () => {
    expect(bolt(battery(1900))).toBe(true);
    expect(bolt(battery(-1140))).toBe(false);
    expect(bolt(battery(0))).toBe(false);
    expect(bolt(battery(1900, 64, { ageMin: 25 }))).toBe(false);
  });
});

describe.each([
  ["tile", EquipmentWidget],
  ["phone tile", MobileWidgetCard],
])("the house battery drawing picked on the %s (spec 260)", (_surface, Tile) => {
  const tile = (e: EquipmentWithDetails, icon?: string) =>
    render(
      <MemoryRouter>
        <Tile widget={{ ...widget, icon }} equipment={e} onExecuteOrder={vi.fn()} />
      </MemoryRouter>,
    ).container;

  it.each([
    ["charging", battery(1900, 64), "charging", "64"],
    ["discharging", battery(-1140, 81), "discharging", "81"],
    ["at rest under 5 W", battery(-4, 100), "idle", "100"],
    ["silent: its level, no direction", battery(1900, 64, { ageMin: 25 }), "idle", "64"],
    ["without a level", battery(1900, null), "charging", null],
  ])("follows the battery: %s", async (_name, e, state, level) => {
    const container = tile(e, "house_battery");
    await waitFor(() => expect(container.querySelector("svg[data-state]")).toBeTruthy());
    const svg = container.querySelector("svg[data-state]")!;
    expect(svg.getAttribute("data-state")).toBe(state);
    expect(svg.getAttribute("data-level")).toBe(level);
    expect(container.querySelector("svg.lucide")).toBeNull();
  });

  it("lights any other drawing while the battery works", () => {
    expect(tile(battery(1900), "plug").querySelector("svg.text-active")).toBeTruthy();
    expect(tile(battery(0), "plug").querySelector("svg.text-active")).toBeNull();
  });

  it("keeps its own icon when nothing, or nothing known, is picked", () => {
    for (const icon of [undefined, "no_such_icon"]) {
      const container = tile(battery(1900), icon);
      expect(container.querySelector("svg.lucide-battery-charging")).toBeTruthy();
      expect(container.querySelector("[data-part], svg[data-state]")).toBeNull();
    }
  });
});

it("offers the house battery first on a home battery (spec 260)", () => {
  render(<IconPicker equipmentType="home_battery" onSelect={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getAllByRole("button")[0].title).toBe("Batterie maison");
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

  it("links to what the battery saves, a house of its own only", () => {
    text("page", battery(1900));
    const link = screen.getByRole("link", { name: "What it saves: see Costs" });
    expect(link.getAttribute("href")).toBe("/energy/bilan");
    text("page", { ...battery(1900), annexId: "annex" });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    [undefined, true],
    [true, false],
  ])("turns the direction from the configuration (%s to %s), at rest too", async (now, next) => {
    const onUpdated = vi.fn();
    const equipment = { ...battery(0), invertDirection: now };
    render(<HomeBatteryDirection equipment={equipment} onUpdated={onUpdated} />);
    screen.getByText("Does the battery's own app say the opposite?");
    expect(screen.queryByText("The direction is already reversed.") !== null).toBe(now === true);
    await userEvent.click(screen.getByRole("button", { name: "Reverse the direction" }));
    expect(updateEquipment).toHaveBeenLastCalledWith("bat", { invertDirection: next });
    expect(onUpdated).toHaveBeenCalled();
  });

  it("names the device its power is read from, once there are two", () => {
    const from = (...devices: string[]) => {
      const e = battery(1900);
      e.dataBindings.forEach((b, i) => {
        b.deviceId = b.deviceName = devices[i];
      });
      return text("page", e);
    };
    expect(from("Clamp", "Pack")).toContain("Power read from “Clamp”");
    expect(from("Pack", "Pack")).not.toContain("Power read from");
  });
});

describe("the type's entries in the UI tables", () => {
  it("has a widget icon of its own, not the fallback house", () => {
    expect(getWidgetIcon(undefined, "home_battery")).toBe(getWidgetIcon("BatteryMedium", "ups"));
  });

  it("opens its chart on the power, else nothing", () => {
    const series = (alias: string, category: string) =>
      ({ alias, category, effectiveOn: true }) as never;
    const level = series("soc", "battery_level");
    expect(mainHistoryAlias("home_battery", [level, series("acPower", "battery_power")])).toBe(
      "acPower",
    );
    expect(mainHistoryAlias("home_battery", [level])).toBeUndefined();
  });
});

describe("run by Sowel (spec 273)", () => {
  const running = (over: object) =>
    useBatteryControl.setState({
      control: {
        enabled: true,
        missing: null,
        reason: "following",
        batteryId: "bat",
        settings: { fullChargeDays: 14 },
        fullCharge: { lastAt: "2026-06-01T12:00:00Z", dueAt: null, missed: false },
        ...over,
      } as never,
      fetch: async () => {},
    });
  const page = (id: string) =>
    render(<HomeBatteryPanel equipment={{ ...battery(-400, 60), id }} />, {
      wrapper: MemoryRouter,
    });

  it("its page says how", () => {
    running({});
    page("bat");
    screen.getByText("Run by Sowel, follows the house");
  });

  it("nothing on another battery, nor while the option is off", () => {
    running({});
    page("other");
    running({ enabled: false });
    page("bat");
    expect(screen.queryByText(/Run by Sowel/)).toBeNull();
  });
});
