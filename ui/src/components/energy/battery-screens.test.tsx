/** Spec 258 (FR8): the drawn charts of Consumption, Production and Costs in a
 *  house with a home battery. Recharts really draws here, at a fixed size. */
import { cloneElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import i18n from "../../i18n";
import "../../i18n/energy";
import * as api from "../../api";
import { useEnergy } from "../../store/useEnergy";
import { useUiState } from "../../store/useUiState";
import { localDateStr } from "../../lib/local-date";
import type {
  BilanPoint,
  EnergyByUsageResponse,
  EnergyHistoryResponse,
  EnergyPoint,
  EnergyTotals,
  EquipmentWithDetails,
} from "../../types";
import { BilanChart } from "./BilanChart";
import { EnergyBarChart } from "./EnergyBarChart";
import { EnergyPage } from "./EnergyPage";
import { ProductionBarChart } from "./ProductionBarChart";
import { buildSubmeterRows } from "./submeter-helpers";

vi.mock("recharts", async (orig) => ({
  ...(await orig<typeof import("recharts")>()),
  ResponsiveContainer: ({ children }: { children: ReactElement<object> }) =>
    cloneElement(children, { width: 800, height: 300 } as object),
}));
vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getEquipments: vi.fn(),
  getEnergyByUsage: vi.fn(),
}));

const VIOLET = "var(--color-energy-battery)";
const SUN = "var(--color-solar-auto)";
const HP = "var(--color-energy-hp)";
const HC = "var(--color-energy-hc)";
const EXPORT = "var(--color-solar-injection)";
const norm = (s: string | null | undefined) => (s ?? "").replace(/[\u00a0\u202f]/g, " ");

/** The drawn marks of a colour: their top and bottom, y growing downwards. */
function marks(fill: string): { top: number; bottom: number }[] {
  return [...document.querySelectorAll(`svg [fill="${fill}"]`)].flatMap((el) => {
    if (el.tagName === "rect") {
      const top = Number(el.getAttribute("y"));
      return [{ top, bottom: top + Number(el.getAttribute("height")) }];
    }
    const d = el.getAttribute("d");
    if (!d) return [];
    // Every path here is upright: the vertical extent is that of its points.
    const box = pathYs(d);
    return [{ top: Math.min(...box), bottom: Math.max(...box) }];
  });
}
function pathYs(d: string): number[] {
  const ys: number[] = [];
  let y = 0;
  for (const [, cmd, args] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const n = args
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === "V") y = n[0];
    else if (cmd === "v") y += n[0];
    else if (cmd === "A") y = n[6];
    else if (/[MLQ]/.test(cmd)) y = n[n.length - 1];
    ys.push(y);
  }
  return ys;
}

function point(hour: number, over: Partial<EnergyPoint>): EnergyPoint {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return {
    time: d.toISOString(),
    hp: 0,
    hc: 0,
    prod: 0,
    autoconso: 0,
    injection: 0,
    cost_hp: 0,
    cost_hc: 0,
    cost_total: 0,
    ...over,
  };
}
const EVENING = point(20, {
  hp: 4000,
  prod: 1000,
  autoconso: 1000,
  battery_to_house: 2000,
  battery_charged: 0,
  battery_from_grid: 0,
  grid_hp: 1000,
  grid_hc: 0,
});
const NOON = point(12, {
  hp: 1000,
  prod: 4000,
  autoconso: 1000,
  injection: 1000,
  battery_to_house: 0,
  battery_charged: 2000,
  battery_from_grid: 0,
  grid_hp: 0,
  grid_hc: 0,
});

const meter = (id: string) =>
  ({
    id,
    name: id,
    type: "energy_meter",
    zoneId: "z",
    enabled: true,
    status: "online",
    dataBindings: [{ id, alias: "power", category: "power", value: 100 }],
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;
const METERS = ["a", "b", "c", "d", "e"].map(meter);
const BATTERY = { ...meter("bat"), type: "home_battery", dataBindings: [] } as EquipmentWithDetails;

const TOTALS: EnergyTotals = {
  total_consumption: 12_000,
  total_hp: 4000,
  total_hc: 8000,
  total_production: 2000,
  total_autoconso: 2000,
  total_injection: 0,
  total_battery_to_house: 6000,
  total_battery_charged: 7000,
  total_battery_from_grid: 7000,
  cost_hp: 0.86,
  cost_hc: 1.27,
  cost_total: 2.13,
};

async function openConsumption(
  equipments: EquipmentWithDetails[],
  totals: EnergyTotals = TOTALS,
  unit: "wh" | "eur" = "wh",
) {
  vi.mocked(api.getEquipments).mockResolvedValue(equipments);
  useUiState.setState({ energyUnit: unit });
  useEnergy.setState({
    history: {
      period: "day",
      from: "",
      to: "",
      resolution: "1h",
      points: [EVENING],
      totals,
    } satisfies EnergyHistoryResponse,
    period: "day",
    date: localDateStr(),
    loading: false,
    hasProduction: true,
    tariffConfigured: true,
    fetchHistory: async () => {},
    checkAvailability: async () => {},
  });
  render(<EnergyPage />, { wrapper: MemoryRouter });
  await screen.findByRole("button", { name: "Par usage" });
}
const sentence = () => norm(document.querySelector(".card p")?.textContent);

beforeEach(async () => {
  vi.clearAllMocks();
  // Recharts then draws the bars at once: jsdom runs no animation.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  await i18n.changeLanguage("fr");
});

afterEach(() => vi.unstubAllGlobals());

describe("By usage colours", () => {
  const usage: EnergyByUsageResponse = {
    period: "day",
    from: "",
    to: "",
    resolution: "1h",
    submeters: METERS.map((m, colorIndex) => ({
      id: m.id,
      name: m.name,
      color: "#000000",
      colorIndex,
      points: [{ time: EVENING.time, wh: 500 }],
      cost: 0,
    })),
    separateSupply: [
      {
        id: "apart",
        name: "apart",
        color: "#000000",
        colorIndex: 3,
        points: [{ time: EVENING.time, wh: 500 }],
        cost: 0,
      },
    ],
    other: { points: [] },
    totals: {
      byEquipment: {},
      other: 0,
      total: 2500,
      costByEquipment: {},
      otherCost: 0,
      totalCost: 0,
    },
  };

  /** The colours the page drew, per meter, against those of the Live donut. */
  async function drawn(equipments: EquipmentWithDetails[]) {
    vi.mocked(api.getEnergyByUsage).mockResolvedValue(usage);
    await openConsumption(equipments);
    await userEvent.click(screen.getByRole("button", { name: "Par usage" }));
    const live = buildSubmeterRows(equipments);
    await waitFor(() => {
      for (const s of live) expect(marks(s.color)).toHaveLength(1);
    });
    const apart = screen.getByText(/^apart/).querySelector("span")!;
    return { live: live.map((s) => s.color), apart: apart.style.backgroundColor };
  }

  it("are Live's in a house with a battery: no violet on a meter", async () => {
    const { live, apart } = await drawn([...METERS, BATTERY]);
    expect(live).toHaveLength(5);
    expect(marks("var(--color-series-4)")).toHaveLength(0);
    expect(apart).toBe("var(--color-series-7)");
  });

  it("are Live's in a house without one: the fourth meter keeps violet", async () => {
    const { live, apart } = await drawn(METERS);
    expect(live[3]).toBe("var(--color-series-4)");
    expect(apart).toBe("var(--color-series-4)");
  });
});

describe("Consumption", () => {
  it("says what the battery gave, and what was bought to charge it", async () => {
    await openConsumption([...METERS, BATTERY]);
    expect(screen.getByText((_, el) => norm(el?.textContent) === "13 kWh")).toBeTruthy();
    expect(sentence()).toBe(
      "4 kWh en heures pleines – 8 kWh en heures creuses – dont 7 kWh achetés pour la batterie – 15 % autoconsommé – 46 % depuis la batterie",
    );
    expect(screen.getByText("Depuis la batterie")).toBeTruthy();
  });

  it("without a tariff split, the charge comes on top of the Wh total", async () => {
    await openConsumption(METERS, { ...TOTALS, total_hp: 12_000, total_hc: 0 });
    expect(sentence()).toBe(
      "7 kWh de plus achetés pour la batterie – 15 % autoconsommé – 46 % depuis la batterie",
    );
  });

  it("keeps showing the past of a battery deleted since, not in €", async () => {
    await openConsumption(METERS, TOTALS, "eur");
    expect(sentence()).toContain("dont 7 kWh achetés pour la batterie");
    // The € bars are the bill: nothing in them comes from the battery.
    expect(screen.queryByText("Depuis la batterie")).toBeNull();
    expect(marks(VIOLET)).toHaveLength(0);
  });

  it("stacks the sun, the battery, then what was bought", async () => {
    render(<EnergyBarChart points={[EVENING]} period="day" />);
    await waitFor(() => expect(marks(VIOLET)[0].bottom - marks(VIOLET)[0].top).toBeGreaterThan(50));
    const [sun] = marks(SUN);
    const [battery] = marks(VIOLET);
    const [bought] = marks(HP);
    expect(battery.bottom).toBeCloseTo(sun.top);
    expect(battery.top).toBeCloseTo(bought.bottom);
    // 1 kWh of sun, 2 from the battery, 1 bought.
    const height = (m: { top: number; bottom: number }) => m.bottom - m.top;
    expect(height(battery) / height(sun)).toBeCloseTo(2);
    expect(height(bought) / height(sun)).toBeCloseTo(1);
  });
});

describe("Production", () => {
  it("draws the stored sun between the house and the grid, also after a period without", async () => {
    const before = point(12, { hp: 1000, prod: 4000, autoconso: 1000, injection: 3000 });
    const { rerender } = render(<ProductionBarChart points={[before]} period="day" />);
    expect(marks(VIOLET)).toHaveLength(0);
    rerender(<ProductionBarChart points={[NOON]} period="day" />);
    await waitFor(() => expect(marks(VIOLET)).toHaveLength(1));
    await waitFor(() => {
      const [house] = marks(SUN);
      const [battery] = marks(VIOLET);
      const [exported] = marks(EXPORT);
      expect(battery.bottom).toBeCloseTo(house.top);
      expect(exported.bottom).toBeCloseTo(battery.top);
      expect((battery.bottom - battery.top) / (house.bottom - house.top)).toBeCloseTo(2);
    });
  });
});

describe("Costs chart", () => {
  const cost = (hour: number, over: Partial<BilanPoint>): BilanPoint => ({
    time: point(hour, {}).time,
    paidHp: 0,
    paidHc: 0,
    avoided: 0,
    ...over,
  });
  const chart = (...points: BilanPoint[]) => (
    <BilanChart points={points} period="day" showAvoided previousYear={null} />
  );

  it("draws the saving between what was paid and the sun, also after a day without", () => {
    const { rerender } = render(chart(cost(20, { paidHp: 1, avoided: 1 })));
    expect(marks(VIOLET)).toHaveLength(0);
    expect(screen.queryByText("Évité grâce à la batterie")).toBeNull();
    rerender(chart(cost(20, { paidHp: 1, avoided: 1, avoidedBattery: 2 })));
    const [paid] = marks(HP);
    const [battery] = marks(VIOLET);
    const [sun] = marks(SUN);
    expect(battery.bottom).toBeCloseTo(paid.top);
    expect(sun.bottom).toBeCloseTo(battery.top);
    expect(screen.getByText("Évité grâce à la batterie")).toBeTruthy();
  });

  it("hangs a night charge below zero, and hides nothing of what was paid", () => {
    render(
      chart(
        cost(3, { paidHc: 1, avoided: 0.5, avoidedBattery: -0.8 }),
        cost(20, { avoidedBattery: 1 }),
      ),
    );
    const [paid] = marks(HC);
    const [charge, evening] = marks(VIOLET);
    const [sun] = marks(SUN);
    expect(charge.top).toBeCloseTo(paid.bottom);
    expect(evening.bottom).toBeCloseTo(paid.bottom);
    expect(charge.bottom - charge.top).toBeCloseTo((paid.bottom - paid.top) * 0.8);
    // Stacked on what was paid, not pulled down over it by the negative part.
    expect(sun.bottom).toBeCloseTo(paid.top);
    expect(document.querySelector("svg")!.textContent).toMatch(/−\d/);
  });
});
