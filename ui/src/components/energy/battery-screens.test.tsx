/** Spec 258 (FR8): the drawn charts of Consumption, Production and Costs in a
 *  house with a home battery. Recharts really draws here, at a fixed size. */
import { cloneElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, userEvent, waitFor } from "../../test-utils";
import i18n from "../../i18n";
import * as api from "../../api";
import { useEnergy } from "../../store/useEnergy";
import { useEquipments } from "../../store/useEquipments";
import { useUiState } from "../../store/useUiState";
import { formatHourRange } from "../../lib/hour-label";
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
import { ProductionPage } from "./ProductionPage";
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
/** A path whose corners are rounded by 4 px. */
const ROUND = /Q[\d.]+,[\d.]+ /;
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

const NO_BATTERY_FLOW = {
  battery_to_house: 0,
  battery_to_house_hp: 0,
  battery_to_house_hc: 0,
  battery_charged: 0,
  battery_from_grid: 0,
  battery_from_grid_hp: 0,
  battery_from_grid_hc: 0,
};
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
    // As the server sends them: all the battery's figures, or none.
    ...(over.grid_hp === undefined ? {} : NO_BATTERY_FLOW),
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
  // Used at 0.20 € a kWh, one of the four bought.
  cost_hp: 0.8,
  cost_total: 0.8,
  cost_grid_hp: 0.2,
  cost_grid_hc: 0,
});
/** 0.5 kWh used and 4 put in the battery, at 0.10 €. */
const NIGHT = point(3, {
  hc: 500,
  battery_to_house: 0,
  battery_charged: 4000,
  battery_from_grid: 4000,
  battery_from_grid_hp: 0,
  battery_from_grid_hc: 4000,
  grid_hp: 0,
  grid_hc: 4500,
  cost_hc: 0.05,
  cost_total: 0.05,
  cost_grid_hp: 0,
  cost_grid_hc: 0.45,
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
  total_battery_from_grid: 7000,
  total_battery_from_grid_hp: 0,
  total_battery_from_grid_hc: 7000,
  cost_hp: 0.86,
  cost_hc: 1.27,
  cost_total: 2.13,
};

async function openConsumption(
  equipments: EquipmentWithDetails[],
  totals: EnergyTotals = TOTALS,
  unit: "wh" | "eur" = "wh",
  points: EnergyPoint[] = [EVENING],
) {
  vi.mocked(api.getEquipments).mockResolvedValue(equipments);
  useUiState.setState({ energyUnit: unit });
  useEnergy.setState({
    history: {
      period: "day",
      from: "",
      to: "",
      resolution: "1h",
      points,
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
const height = (m: { top: number; bottom: number }) => m.bottom - m.top;

const spans = (row: Element) => [...row.children].map((c) => c.textContent);

/** The tooltip of an hour, one text per row. */
async function hover(hour: number): Promise<string[]> {
  const chart = document.querySelector(".recharts-wrapper")!;
  // 24 hours between the 70 px of the axis and the 10 px margin of an 800 px chart.
  const at = { clientX: 70 + ((hour + 0.5) / 24) * 720, clientY: 150 };
  fireEvent.mouseEnter(chart, at);
  fireEvent.mouseMove(chart, at);
  const box = await waitFor(() => {
    const el = document.querySelector(".recharts-tooltip-wrapper > div");
    // Recharts follows the mouse a frame later.
    const said = el?.children[0]?.textContent;
    if (!el || said !== formatHourRange(hour, "fr-FR")) throw new Error(`no tooltip: ${said}`);
    return el;
  });
  return [...box.children]
    .slice(1)
    .map((row) => norm(row.querySelector("span") ? spans(row).join(" ").trim() : row.textContent));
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

/** The edges of the parts of a bar drawn in one colour. */
const edges = (fill: string) =>
  [...document.querySelectorAll(`.recharts-bar path[fill="${fill}"]`)].map((p) =>
    p.getAttribute("stroke"),
  );

describe("The parts of a bar", () => {
  const CHARTS: [string, React.ReactNode, React.ReactNode][] = [
    [
      "Consumption",
      <EnergyBarChart points={[EVENING]} period="day" label="Le graphique" />,
      <EnergyBarChart points={[point(12, { hp: 1000 })]} period="day" />,
    ],
    [
      "Production",
      <ProductionBarChart points={[NOON]} period="day" label="Le graphique" />,
      <ProductionBarChart
        points={[point(12, { hp: 1000, prod: 4000, autoconso: 1000, injection: 3000 })]}
        period="day"
      />,
    ],
    [
      "Costs",
      <BilanChart
        points={[{ time: EVENING.time, paidHp: 0.2, paidHc: 0, avoided: 0.2, batteryAvoided: 0.4 }]}
        period="day"
        showAvoided
        previousYear={null}
        label="Le graphique"
      />,
      <BilanChart
        points={[{ time: EVENING.time, paidHp: 0.2, paidHc: 0, avoided: 0.2 }]}
        period="day"
        showAvoided
        previousYear={null}
      />,
    ],
  ];

  it.each(CHARTS)("%s: 1 px apart with a battery, untouched without", async (_n, one, other) => {
    const view = render(one);
    await waitFor(() => expect(edges(VIOLET)).toEqual(["var(--color-surface)"]));
    expect(edges(SUN)).toEqual(["var(--color-surface)"]);
    expect(document.querySelector('svg[aria-label="Le graphique"]')).toBeTruthy();
    view.unmount();
    render(other);
    await waitFor(() =>
      expect(document.querySelectorAll(".recharts-bar path").length).toBeGreaterThan(0),
    );
    expect(document.querySelectorAll('.recharts-bar [stroke="var(--color-surface)"]')).toHaveLength(
      0,
    );
  });
});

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
  it("keeps the switch in place in a home with a battery, and leaves the others alone", async () => {
    const words = () => screen.getByText("aujourd'hui").parentElement!.parentElement!.className;
    await openConsumption([...METERS, BATTERY]);
    expect(words()).toContain("sm:basis-0");
    cleanup();
    const without = { ...TOTALS, total_battery_to_house: undefined };
    await openConsumption(METERS, without);
    expect(words()).not.toContain("basis");
  });

  it("says what the battery gave, and what was bought to charge it", async () => {
    await openConsumption([...METERS, BATTERY]);
    expect(screen.getByText((_, el) => norm(el?.textContent) === "13 kWh")).toBeTruthy();
    expect(sentence()).toBe(
      "4 kWh en heures pleines – 1 kWh en heures creuses – 46 % depuis la batterie – 15 % autoconsommé",
    );
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === "P" &&
          norm(el.textContent) === "En plus, 7 kWh achetés pour charger la batterie.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Depuis la batterie")).toBeTruthy();
  });

  it("keeps showing the past of a battery deleted since, not in €", async () => {
    await openConsumption(METERS, TOTALS, "eur", [NIGHT, EVENING]);
    expect(
      screen.getByText(/^La facture comprend 7.kWh achetés pour charger la batterie\.$/),
    ).toBeTruthy();
    // The € bars are the bill: nothing in them comes from the battery or the sun.
    expect(screen.queryByText("Depuis la batterie")).toBeNull();
    expect(marks(VIOLET)).toHaveLength(0);
    expect(marks(SUN)).toHaveLength(0);
  });

  it("in €, draws the import: the night of the charge above the evening on the battery", async () => {
    render(<EnergyBarChart points={[NIGHT, EVENING]} period="day" unit="eur" />);
    // 0.45 € against 0.20 €; the prices of what the house used are 0.05 and 0.80.
    await waitFor(() => expect(height(marks(HC)[0])).toBeGreaterThan(50));
    expect(height(marks(HC)[0]) / height(marks(HP)[0])).toBeCloseTo(0.45 / 0.2);
    expect(await hover(3)).toEqual([
      "Consommation : 0,45 €",
      "H. pleines 0,00 €",
      "H. creuses 0,45 €",
    ]);
  });

  it("splits an hour in the tooltip into rows that add up to it", async () => {
    const late = point(23, { hc: 1000, battery_to_house: 600, grid_hp: 0, grid_hc: 400 });
    render(<EnergyBarChart points={[NIGHT, EVENING, late]} period="day" />);
    expect(await hover(20)).toEqual([
      "Consommation : 4 kWh",
      "H. pleines 1 kWh",
      "H. creuses 0 Wh",
      "Depuis la batterie 2 kWh",
      "Autoconsommation 1 kWh",
    ]);
    expect(await hover(23)).toEqual([
      "Consommation : 1 kWh",
      "H. pleines 0 Wh",
      "H. creuses 400 Wh",
      "Depuis la batterie 600 Wh",
    ]);
    // What charged the battery is not consumption.
    expect(await hover(3)).toEqual([
      "Consommation : 500 Wh",
      "H. pleines 0 Wh",
      "H. creuses 500 Wh",
    ]);
  });

  it("without a battery, draws the sun over the bar as it always did", async () => {
    const hour = point(12, { hc: 1000, prod: 1000, autoconso: 1000 });
    render(<EnergyBarChart points={[hour]} period="day" />);
    await waitFor(() => expect(marks(SUN)).toHaveLength(1));
    // Square, over the whole off-peak bar, even where it reaches the top.
    expect(document.querySelector(`svg rect[fill="${SUN}"]`)).toBeTruthy();
    expect(marks(HC)).toEqual(marks(SUN));
    expect(await hover(12)).toHaveLength(4);
  });

  it("draws nothing under the round corners of an hour on the battery", async () => {
    const hour = point(3, {
      hc: 2000,
      battery_to_house: 1997,
      battery_charged: 0,
      battery_from_grid: 0,
      grid_hp: 0,
      grid_hc: 3,
    });
    render(<EnergyBarChart points={[hour]} period="day" />);
    await waitFor(() => expect(marks(VIOLET)).toHaveLength(1));
    expect(marks(HC)).toHaveLength(0);
    expect(marks(HP)).toHaveLength(0);
    expect(document.querySelector(`svg [fill="${VIOLET}"]`)!.getAttribute("d")).toMatch(ROUND);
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

  /** Sun at noon, 3 kWh exported by the battery in the evening. */
  const SELLING = point(20, {
    ...EVENING,
    injection: 3000,
    prod: 0,
    autoconso: 0,
  });

  it("rounds the top part alone", async () => {
    // Everything that the house left went to the battery.
    const hour = { ...NOON, prod: 3000, injection: 0 };
    const { rerender } = render(<ProductionBarChart points={[hour]} period="day" />);
    await waitFor(() => expect(marks(VIOLET)).toHaveLength(1));
    const d = (fill: string) =>
      document.querySelector(`svg path[fill="${fill}"]`)!.getAttribute("d");
    expect(d(VIOLET)).toMatch(ROUND);
    expect(d(SUN)).not.toMatch(ROUND);
    // The meters disagree by 5 Wh: no line of another green over the corners.
    rerender(<ProductionBarChart points={[{ ...hour, prod: 3005 }]} period="day" />);
    await waitFor(() => expect(marks(EXPORT)).toHaveLength(0));
    expect(d(VIOLET)).toMatch(ROUND);
  });

  it("frames the stored sun in the axis, and draws no export of the battery", async () => {
    render(<ProductionBarChart points={[NOON, SELLING]} period="day" />);
    await waitFor(() => expect(marks(EXPORT)).toHaveLength(1));
    const plot = document.querySelector(".recharts-cartesian-grid-horizontal")!;
    const ys = [...plot.querySelectorAll("line")].map((l) => Number(l.getAttribute("y1")));
    // The bar of 4 kWh is the largest one and the axis stops there.
    expect(marks(EXPORT)[0].top).toBeCloseTo(Math.min(...ys));
    expect(ys).toHaveLength(9);
    expect(await hover(12)).toEqual([
      "Production solaire : 4 kWh",
      "Autoconsommation 1 kWh",
      "Vers la batterie 2 kWh",
      "Injection réseau 1 kWh",
    ]);
  });

  function openProduction(points: EnergyPoint[], over: Partial<EnergyTotals>) {
    useEquipments.setState({ equipments: [], fetchEquipments: async () => {} });
    useEnergy.setState({
      history: {
        period: "day",
        from: "",
        to: "",
        resolution: "1h",
        points,
        totals: { ...TOTALS, ...over },
      },
      period: "day",
      date: localDateStr(),
      loading: false,
      fetchHistory: async () => {},
    });
    render(<ProductionPage />, { wrapper: MemoryRouter });
  }

  it("the headline is what the panels made, and its parts add up to it", () => {
    openProduction([NIGHT, NOON, SELLING], {
      total_production: 4000,
      total_autoconso: 1000,
      total_injection: 4000,
    });
    expect(norm(document.querySelector(".card")!.textContent)).toMatch(/^4 kWh/);
    expect(sentence()).toBe("1 kWh autoconsommés – 2 kWh vers la batterie – 1 kWh injectés");
    expect(screen.getByText("Vers la batterie")).toBeTruthy();
  });

  it("a day whose sun all went to the battery is split, in the chart and under it", async () => {
    const hour = { ...NOON, hp: 0, autoconso: 0, prod: 2000, injection: 0 };
    openProduction([hour], { total_production: 2000, total_autoconso: 0, total_injection: 0 });
    expect(sentence()).toBe("0 kWh autoconsommés – 2 kWh vers la batterie – 0 kWh injectés");
    await waitFor(() => expect(marks(VIOLET)).toHaveLength(1));
    // Not the single series of a house whose split is unknown.
    expect(marks("var(--color-solar-production)")).toHaveLength(0);
  });

  it("says nothing of a battery in a house without one", () => {
    openProduction([point(12, { prod: 4000, autoconso: 1000, injection: 3100 })], {
      total_production: 4000,
      total_autoconso: 1000,
      total_injection: 3100,
    });
    expect(sentence()).toBe("1 kWh autoconsommés – 3,1 kWh injectés");
    expect(document.body.textContent).not.toMatch(/batterie/i);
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
    rerender(chart(cost(20, { paidHp: 1, avoided: 1, batteryAvoided: 2 })));
    const [paid] = marks(HP);
    const [battery] = marks(VIOLET);
    const [sun] = marks(SUN);
    expect(battery.bottom).toBeCloseTo(paid.top);
    expect(sun.bottom).toBeCloseTo(battery.top);
    expect(screen.getByText("Évité grâce à la batterie")).toBeTruthy();
  });

  it("says the saving of an hour in the tooltip, a loss included", async () => {
    render(
      chart(
        cost(3, { paidHc: 1, batteryAvoided: -0.8 }),
        cost(20, { paidHp: 1, avoided: 0.5, batteryAvoided: 2 }),
      ),
    );
    expect((await hover(20)).join()).toContain("batterie 2,00 €");
    expect((await hover(3)).join()).toContain("batterie −0,80 €");
  });

  it("hangs a night charge below zero, and hides nothing of what was paid", () => {
    render(
      chart(
        cost(3, { paidHc: 1, avoided: 0.5, batteryAvoided: -0.8 }),
        cost(20, { batteryAvoided: 1 }),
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
