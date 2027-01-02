import { cloneElement, type ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import i18n from "../../i18n";
import * as api from "../../api";
import type { HistoryPoint, HistoryQueryResult, SavedChartConfig } from "../../types";
import { AnalyseView } from "./AnalyseView";

// Spec 277: the bars follow the calendar of the period, curves are laid over them.

const WIDTH = 900;
// jsdom has no layout: the chart is given its size.
vi.mock("recharts", async (orig) => ({
  ...(await orig<typeof import("recharts")>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children as ReactElement<{ width: number; height: number }>, {
      width: WIDTH,
      height: 400,
    }),
}));

const CATEGORIES: Record<string, string> = {
  rain: "rain",
  temperature: "temperature_outdoor",
  energy: "energy",
  relay: "on_off_state",
};

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getZones: vi.fn(async () => [{ id: "z", name: "Garden", parentId: null, children: [] }]),
  getEquipments: vi.fn(async () => [{ id: "eq", name: "Station", zoneId: "z" }]),
  getCharts: vi.fn(async () => []),
  getChart: vi.fn(),
  getHistoryBindings: vi.fn(),
  getHistoryData: vi.fn(),
}));

const NOW = new Date(2026, 10, 10, 15, 0);
const at = (d: Date, value: number): HistoryPoint => ({ time: d.toISOString(), value });

/** « rain », or « gone:rain » for a series whose equipment was deleted. */
function seriesOf(name: string) {
  const [alias, equipmentId = "eq"] = name.split(":").reverse();
  return { equipmentId, alias };
}

function open(period: SavedChartConfig["period"], aliases: string[]) {
  vi.mocked(api.getChart).mockResolvedValue({
    id: "c",
    name: "Chart",
    config: { period, series: aliases.map(seriesOf) },
  } as unknown as Awaited<ReturnType<typeof api.getChart>>);
  return render(
    <MemoryRouter initialEntries={["/analyse/c"]}>
      <Routes>
        <Route path="/analyse/:chartId" element={<AnalyseView />} />
      </Routes>
    </MemoryRouter>,
  );
}

function answer(points: Record<string, HistoryPoint[]>) {
  vi.mocked(api.getHistoryData).mockImplementation(async (_id, alias, params) => {
    const aggregation = params?.aggregation;
    const resolution = aggregation === "1h" || aggregation === "1d" ? aggregation : "1h";
    return { points: points[alias] ?? [], resolution } as HistoryQueryResult;
  });
}

const barsOf = (container: HTMLElement) =>
  [...container.querySelectorAll<SVGPathElement>("path.calendar-bar")].map((path) => ({
    x: Number(path.getAttribute("x")),
    width: Number(path.getAttribute("width")),
  }));

const text = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

describe("AnalyseView with cumulative series", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.mocked(api.getHistoryData).mockReset();
    vi.mocked(api.getHistoryBindings).mockImplementation(async (id) => {
      if (id !== "eq") throw new Error("404");
      return Object.entries(CATEGORIES).map(([alias, category]) => ({
        bindingId: alias,
        alias,
        category,
        deviceName: "Dev",
        type: "number",
        historize: null,
        effectiveOn: true,
      })) as Awaited<ReturnType<typeof api.getHistoryBindings>>;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("draws a week of hourly rain as one bar per day, in place, with the total", async () => {
    answer({
      rain: [
        at(new Date(2026, 10, 9, 0), 1), // Monday
        at(new Date(2026, 10, 9, 23), 2),
        at(new Date(2026, 10, 15, 23), 4.5), // Sunday
      ],
    });
    const { container } = open("week", ["rain"]);

    await waitFor(() => expect(barsOf(container)).toHaveLength(2));
    expect(api.getHistoryData).toHaveBeenCalledWith("eq", "rain", {
      from: new Date(2026, 10, 9).toISOString(),
      to: new Date(2026, 10, 16).toISOString(),
      aggregation: "1h",
    });
    const total = screen.getByText("Total for the period").closest("div")!;
    expect(text(total.textContent!)).toContain("7.5 mm");

    // Six days apart, inside the plot: one bar against each edge, none over an axis.
    const [monday, sunday] = barsOf(container);
    const grid = container.querySelector(".recharts-cartesian-grid line")!;
    const left = Number(grid.getAttribute("x1"));
    const right = Number(grid.getAttribute("x2"));
    const day = (right - left) / 7;
    expect(monday.x).toBeGreaterThan(left);
    expect(sunday.x + sunday.width).toBeLessThan(right);
    expect(sunday.x - monday.x).toBeCloseTo(6 * day, 3);
  });

  it("asks a year for days and draws months", async () => {
    answer({ rain: [at(new Date(2026, 0, 1), 3), at(new Date(2026, 0, 20), 4)] });
    const { container } = open("year", ["rain"]);
    await waitFor(() => expect(barsOf(container)).toHaveLength(1));
    expect(vi.mocked(api.getHistoryData).mock.calls[0][2]).toMatchObject({ aggregation: "1d" });
    // The empty months are on the axis.
    expect(container.querySelector(".recharts-xAxis-tick-labels")!.textContent).toContain("Jan");
    expect(container.querySelector(".recharts-xAxis-tick-labels")!.textContent).toContain("Dec");
  });

  it("lays a temperature curve over the rain, each on its axis", async () => {
    answer({
      rain: [at(new Date(2026, 10, 9, 8), 6)],
      temperature: [at(new Date(2026, 10, 9, 9), 10), at(new Date(2026, 10, 9, 10), 12)],
    });
    const { container } = open("week", ["rain", "temperature"]);
    await waitFor(() => expect(barsOf(container)).toHaveLength(1));
    await waitFor(() => expect(container.querySelector(".recharts-line-curve")).toBeTruthy());

    expect(screen.getByText("Measurements + cumulative")).toBeTruthy();
    const ticks = [...container.querySelectorAll(".recharts-yAxis-tick-labels")].map((a) =>
      text(a.textContent!),
    );
    expect(ticks.some((t) => t.includes("°C") && !t.includes("mm"))).toBe(true);
    expect(ticks.some((t) => t.includes("mm") && !t.includes("°C"))).toBe(true);
    // The curves keep their own resolution, and the fit is theirs.
    expect(
      vi.mocked(api.getHistoryData).mock.calls.find((c) => c[1] === "temperature")![2],
    ).toMatchObject({ aggregation: "1h" });
    expect(screen.getByTitle("Fitted Y axis")).toBeTruthy();
  });

  it("gives a deleted equipment neither axis nor total", async () => {
    answer({
      rain: [at(new Date(2026, 10, 9, 8), 6)],
      temperature: [at(new Date(2026, 10, 9, 9), 10), at(new Date(2026, 10, 9, 10), 12)],
    });
    const { container } = open("week", ["gone:temperature", "rain", "temperature"]);
    await waitFor(() => expect(container.querySelector(".recharts-line-curve")).toBeTruthy());
    const ticks = [...container.querySelectorAll(".recharts-yAxis-tick-labels")].map((a) =>
      text(a.textContent!),
    );
    expect(ticks).toHaveLength(2);
    expect(ticks.some((t) => t.includes("°C"))).toBe(true);
    expect(container.querySelectorAll("dl dd")).toHaveLength(1);
  });

  it("reads the energy in kWh: the history gives Wh", async () => {
    answer({ energy: [at(new Date(2026, 10, 9), 9000), at(new Date(2026, 10, 10), 5300)] });
    open("month", ["energy"]);
    const total = (await screen.findByText("Total for the period")).closest("div")!;
    await waitFor(() => expect(text(total.textContent!)).toContain("14.3 kWh"));
  });

  it("offers measurements beside the rain, not states", async () => {
    answer({});
    open("day", ["rain"]);
    await userEvent.click(await screen.findByRole("button", { name: "Add" }));
    await userEvent.selectOptions(screen.getAllByRole("combobox")[1], "eq");
    const button = async (name: RegExp) =>
      (await screen.findByRole("button", { name })) as HTMLButtonElement;
    expect((await button(/^Temperature/i)).disabled).toBe(false);
    expect(
      (await screen.findByTitle("Incompatible family. Clear the chart to mix series.")).tagName,
    ).toBe("BUTTON");
  });

  it("drops the answer of a period left meanwhile", async () => {
    let late: (r: HistoryQueryResult) => void = () => {};
    vi.mocked(api.getHistoryData).mockImplementationOnce(
      () => new Promise((resolve) => (late = resolve)),
    );
    const { container } = open("day", ["rain"]);
    await waitFor(() => expect(api.getHistoryData).toHaveBeenCalledTimes(1));
    answer({ rain: [at(new Date(2026, 10, 9, 8), 6)] });
    await userEvent.click(screen.getByRole("button", { name: "Week" }));
    await waitFor(() => expect(barsOf(container)).toHaveLength(1));
    late({ points: [at(new Date(2026, 10, 10, 8), 99)], resolution: "1h" } as HistoryQueryResult);
    await Promise.resolve();
    const total = screen.getByText("Total for the period").closest("div")!;
    expect(text(total.textContent!)).toContain("6 mm");
  });
});
