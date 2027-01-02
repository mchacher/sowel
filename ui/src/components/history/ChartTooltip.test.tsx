import { describe, it, expect } from "vitest";
import { render, screen } from "../../test-utils";
import { ChartTooltip } from "./ChartTooltip";
import { calendarBuckets } from "./calendar-buckets";
import type { TooltipSeries } from "./tooltip-format";

// Matches the Recharts-injected payload shape ChartTooltip consumes.
type Entry = {
  name?: string;
  value?: number | string | number[];
  payload?: Record<string, number>;
};

const TS = Date.UTC(2026, 6, 21, 2, 0); // fixed timestamp for the header

const temp: TooltipSeries = {
  id: "eq1:temp",
  alias: "temp",
  category: "temperature",
  deviceName: "Thermo",
  sameCategoryCount: 1,
  equipmentName: "Thermostat",
  zoneName: "Salon",
  color: "#123456",
};

const state: TooltipSeries = {
  id: "eq2:state",
  alias: "state",
  category: "on_off_state",
  deviceName: "Relay",
  sameCategoryCount: 1,
  equipmentName: "Chauffe-eau",
  zoneName: "",
  color: "#abcdef",
};

// A realistic Recharts payload for a mixed chart with the envelope band on:
// the mean Line (name = series id), the band Area (name = "id:band", value is a
// [lo, hi] tuple), and a state Line.
const payload: Entry[] = [
  { name: "eq1:temp", value: 20.5, payload: { time: TS, "eq1:temp:min": 19, "eq1:temp:max": 22 } },
  { name: "eq1:temp:band", value: [19, 22], payload: { time: TS } },
  { name: "eq2:state", value: 1, payload: { time: TS } },
];

describe("ChartTooltip (#498, point 4)", () => {
  it("renders one row per real series and skips the envelope band entry", () => {
    render(<ChartTooltip active payload={payload} series={[temp, state]} />);
    // Two data series → exactly two rows; the ":band" tuple entry is dropped.
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    // The band tuple must never surface as text.
    expect(screen.queryByText(/19\s*,\s*22/)).toBeNull();
  });

  it("formats the measurement value with unit and band inline", () => {
    render(<ChartTooltip active payload={payload} series={[temp, state]} />);
    expect(screen.getByText(/20\.5\s*°C\s*\(19\.0 \/ 22\.0\s*°C\)/)).toBeTruthy();
    expect(screen.getByText(/Salon \/ Thermostat/)).toBeTruthy();
  });

  it("renders nothing when inactive or empty", () => {
    const { container: c1 } = render(
      <ChartTooltip active={false} payload={payload} series={[temp]} />,
    );
    expect(c1.firstChild).toBeNull();
    const { container: c2 } = render(<ChartTooltip active payload={[]} series={[temp]} />);
    expect(c2.firstChild).toBeNull();
  });

  it("drops rows whose value is not finite", () => {
    const p: Entry[] = [{ name: "eq1:temp", value: undefined, payload: { time: TS } }];
    const { container } = render(<ChartTooltip active payload={p} series={[temp]} />);
    // No finite value → no rows → whole card returns null.
    expect(container.firstChild).toBeNull();
  });

  describe("with bars (spec 277)", () => {
    const rain: TooltipSeries = { ...temp, id: "eq1:rain", alias: "rain", category: "rain" };
    const buckets = calendarBuckets("2026-07-21", "week");
    const tuesday = new Date(2026, 6, 21, 13, 30).getTime();
    const bars = (curveResolution: "1h" | "1d") => ({
      period: "week" as const,
      buckets,
      values: { "eq1:rain": [null, 12, null, null, null, null, null] },
      curveResolution,
    });
    const hover: Entry[] = [{ name: "eq1:temp", value: 20, payload: { time: tuesday } }];
    const clean = (s: string | null) => (s ?? "").replace(/[\u00A0\u202F]/g, " ");

    it("adds the day's rain to an hour of temperature, and says it is the day's", () => {
      const { container } = render(
        <ChartTooltip active payload={hover} series={[rain, temp]} bars={bars("1h")} />,
      );
      const content = clean(container.textContent);
      expect(content).toContain("13:00 – 14:00");
      expect(content).toContain("20.0 °C");
      expect(content).toContain("12 mm (Tue, Jul 21)");
    });

    it("says the day once when curve and bar both cover it", () => {
      const { container } = render(
        <ChartTooltip active payload={hover} series={[rain, temp]} bars={bars("1d")} />,
      );
      expect(clean(container.textContent)).toContain("12 mm");
      expect(clean(container.textContent).match(/Jul 21/g)).toHaveLength(1);
    });

    it("shows a bar alone under its day", () => {
      const row: Entry[] = [{ name: "eq1:rain", value: 12, payload: { time: tuesday } }];
      render(<ChartTooltip active payload={row} series={[rain]} bars={bars("1h")} />);
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByText("Tue, Jul 21")).toBeTruthy();
    });
  });
});
