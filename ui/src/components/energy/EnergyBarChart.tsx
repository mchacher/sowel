import { CHART_TICK_FONT, CHART_TOOLTIP_FONT } from "../../lib/chart-font";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { dateLocale } from "../../lib/locale";
import { formatHourLabel, formatHourRange } from "../../lib/hour-label";
import { localDateStr } from "../../lib/local-date";
import { xTickInterval, ENERGY_CHART_Y_AXIS_PX } from "../../lib/chart-ticks";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import type { EnergyPoint } from "../../types";
import type { EnergyUnit } from "../../store/useUiState";
import { formatEur, formatKwhTick, formatKwhTooltip } from "./format";
import { TooltipSeriesRow } from "./TooltipSeriesRow";
import { HOME_BATTERY_COLOR } from "../../lib/home-battery";
import {
  addPoint,
  barFigures,
  emptyBar,
  pricedPoints,
  type BarFigures,
  type BarTotals,
} from "./consumption-bars";

interface EnergyBarChartProps {
  points: EnergyPoint[];
  period: string;
  /** Current date string "YYYY-MM-DD" — used to compute week start */
  date?: string;
  height?: number;
  /** Spec 123 — Wh / € unit selector. */
  unit?: EnergyUnit;
}

interface ChartDatum extends BarFigures {
  label: string;
  tooltipLabel?: string;
}

// Spec 148 — energy palette tokens (dark-mode correct), shared across energy UI.
const HP_COLOR = "var(--color-energy-hp)";
const HC_COLOR = "var(--color-energy-hc)";
const AUTOCONSO_COLOR = "var(--color-solar-auto)";

// ============================================================
// Aggregation: collapse raw points into period-appropriate bars
// ============================================================

/** Day view: always 24 bars (00:00–23:00) */
function aggregateDay(points: EnergyPoint[], locale: string): ChartDatum[] {
  const byHour = new Map<number, BarTotals>();
  for (let h = 0; h < 24; h++) byHour.set(h, emptyBar());
  for (const p of points) {
    const acc = byHour.get(new Date(p.time).getHours());
    if (acc) addPoint(acc, p);
  }
  return Array.from({ length: 24 }, (_, hour) => {
    return {
      label: formatHourLabel(hour, locale),
      tooltipLabel: formatHourRange(hour, locale),
      ...barFigures(byHour.get(hour)!),
    };
  });
}

/** Week view: always 7 bars (Mon–Sun) */
function aggregateWeek(points: EnergyPoint[], locale: string, dateStr?: string): ChartDatum[] {
  const byDay = new Map<string, BarTotals>();
  for (const p of points) {
    const key = localDateKey(new Date(p.time));
    const a = byDay.get(key) ?? emptyBar();
    addPoint(a, p);
    byDay.set(key, a);
  }

  const ref = new Date((dateStr ?? localDateStr()) + "T12:00:00");
  const dayOfWeek = ref.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(ref);
  monday.setDate(monday.getDate() + mondayOffset);

  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(monday);
    day.setDate(day.getDate() + i);
    const key = localDateKey(day);
    return {
      label: capitalizeFirst(day.toLocaleDateString(locale, { weekday: "short", day: "numeric" })),
      tooltipLabel: capitalizeFirst(
        day.toLocaleDateString(locale, {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }),
      ),
      ...barFigures(byDay.get(key) ?? emptyBar()),
    };
  });
}

/** Month view: always N bars (1 per day of the month) */
function aggregateMonth(points: EnergyPoint[], locale: string, dateStr?: string): ChartDatum[] {
  const byDay = new Map<string, BarTotals>();
  for (const p of points) {
    const key = localDateKey(new Date(p.time));
    const a = byDay.get(key) ?? emptyBar();
    addPoint(a, p);
    byDay.set(key, a);
  }

  const ref = new Date((dateStr ?? localDateStr()) + "T12:00:00");
  const year = ref.getFullYear();
  const month = ref.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  return Array.from({ length: daysInMonth }, (_, i) => {
    const day = new Date(year, month, i + 1);
    const key = localDateKey(day);
    return {
      label: String(i + 1),
      tooltipLabel: capitalizeFirst(
        day.toLocaleDateString(locale, {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }),
      ),
      ...barFigures(byDay.get(key) ?? emptyBar()),
    };
  });
}

/** Year view: always 12 bars (Jan–Dec) */
function aggregateYear(points: EnergyPoint[], locale: string, dateStr?: string): ChartDatum[] {
  const ref = new Date((dateStr ?? localDateStr()) + "T12:00:00");
  const year = ref.getFullYear();

  const accs = Array.from({ length: 12 }, () => emptyBar());
  for (const p of points) {
    addPoint(accs[new Date(p.time).getMonth()], p);
  }

  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(year, i, 1);
    return {
      label: capitalizeFirst(d.toLocaleDateString(locale, { month: "short" })),
      tooltipLabel: capitalizeFirst(
        d.toLocaleDateString(locale, { month: "long", year: "numeric" }),
      ),
      ...barFigures(accs[i]),
    };
  });
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function capitalizeFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildChartData(
  raw: EnergyPoint[],
  period: string,
  locale: string,
  date?: string,
): ChartDatum[] {
  const points = pricedPoints(raw);
  switch (period) {
    case "day":
      return aggregateDay(points, locale);
    case "week":
      return aggregateWeek(points, locale, date);
    case "month":
      return aggregateMonth(points, locale, date);
    case "year":
      return aggregateYear(points, locale, date);
    default:
      return aggregateDay(points, locale);
  }
}

// ============================================================
// SVG path helper: rectangle with only top corners rounded
// ============================================================

function roundedTopRect(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.min(r, h, w / 2);
  return `M${x},${y + h} L${x},${y + radius} Q${x},${y} ${x + radius},${y} L${x + w - radius},${y} Q${x + w},${y} ${x + w},${y + radius} L${x + w},${y + h}Z`;
}

// ============================================================
// Component
// ============================================================

export function EnergyBarChart({
  points,
  period,
  date,
  height = 300,
  unit = "wh",
}: EnergyBarChartProps) {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const data = useMemo(
    () => buildChartData(points, period, locale, date),
    [points, period, locale, date],
  );

  // Spec 123 — when unit==="eur", bars show cost_hp / cost_hc instead
  // of hp / hc kWh. Autoconso has no billed cost so its overlay is
  // hidden in € mode to keep the bar height = "what you pay".
  const isEur = unit === "eur";
  const hasBattery = useMemo(() => data.some((d) => d.battery > 0), [data]);
  const hasOwnEnergy = useMemo(
    () => !isEur && (hasBattery || data.some((d) => d.autoconso > 0)),
    [data, isEur, hasBattery],
  );

  // Fixed gridline intervals per period — only meaningful in kWh mode.
  // In € mode let recharts auto-pick (cost distributions vary too much
  // across tariffs for hard-coded ticks to look right).
  const yTicks = useMemo(() => {
    if (isEur) return undefined;
    const stepByPeriod: Record<string, number> = {
      day: 1,
      week: 10,
      month: 25,
      year: 500,
    };
    const step = stepByPeriod[period] ?? 1;
    const max = Math.ceil(Math.max(...data.map((d) => d.hp + d.hc), step) / step) * step;
    return Array.from({ length: max / step + 1 }, (_, i) => i * step);
  }, [data, period, isEur]);

  // Store HC bar baseline positions (bottom y of each HC bar = bottom of full stack)
  // Populated during HC shape render, consumed during HP shape render for autoconso overlay
  // Measured chart width, for the X tick density (spec 196). 0 until measured.
  const [chartWidth, setChartWidth] = useState(0);

  const hcBaselinesRef = useRef<Array<{ x: number; width: number; baseline: number }>>([]);
  const hcBaselines = hcBaselinesRef.current;

  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-text-tertiary text-small"
        style={{ height }}
      >
        {t("energy.noDataPeriod")}
      </div>
    );
  }

  const tickInterval = xTickInterval(period, data.length, chartWidth - ENERGY_CHART_Y_AXIS_PX);
  const maxBarSize = period === "day" ? 20 : 40;

  return (
    <ResponsiveContainer width="100%" height={height} onResize={(w) => setChartWidth(w)}>
      <BarChart data={data} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-light)" vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: CHART_TICK_FONT, fill: "var(--color-text-tertiary)" }}
          interval={tickInterval}
          tickLine={false}
          axisLine={{ stroke: "var(--color-border)" }}
        />
        <YAxis
          tick={{ fontSize: CHART_TICK_FONT, fill: "var(--color-text-tertiary)" }}
          tickLine={false}
          axisLine={false}
          tickFormatter={
            isEur
              ? (eur: number) => formatEur(eur, locale)
              : (kwh: number) => formatKwhTick(kwh, locale)
          }
          width={70}
          domain={isEur ? [0, "auto"] : [0, yTicks?.[yTicks.length - 1] ?? "dataMax"]}
          ticks={isEur ? undefined : yTicks}
        />
        <Tooltip
          cursor={false}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const datum = payload[0]?.payload as ChartDatum | undefined;
            if (!datum) return null;
            // The tariff rows are the grid's part only (`barFigures`), so that
            // they add up with the sun and the battery to the bar's height.
            const consoTotal = datum.hp + datum.hc;
            const costTotal = datum.cost_hp + datum.cost_hc;
            return (
              <div
                style={{
                  backgroundColor: "var(--color-surface)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "6px",
                  fontSize: CHART_TOOLTIP_FONT,
                  padding: "8px 12px",
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{datum.tooltipLabel}</div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  {t("energy.consumption")}
                  {t("common.colon")}
                  {isEur ? formatEur(costTotal, locale) : formatKwhTooltip(consoTotal, locale)}
                </div>
                <TooltipSeriesRow
                  color={HP_COLOR}
                  label={t("energy.peakHours")}
                  value={
                    isEur
                      ? formatEur(datum.cost_hp, locale)
                      : formatKwhTooltip(datum.gridHp, locale)
                  }
                />
                <TooltipSeriesRow
                  color={HC_COLOR}
                  label={t("energy.offPeakHours")}
                  value={
                    isEur
                      ? formatEur(datum.cost_hc, locale)
                      : formatKwhTooltip(datum.gridHc, locale)
                  }
                />
                {!isEur && datum.battery > 0 && (
                  <TooltipSeriesRow
                    color={HOME_BATTERY_COLOR}
                    label={t("energy.fromBattery")}
                    value={formatKwhTooltip(datum.battery, locale)}
                  />
                )}
                {!isEur && datum.autoconso > 0 && (
                  <TooltipSeriesRow
                    color={AUTOCONSO_COLOR}
                    label={t("energy.autoconsumption")}
                    value={formatKwhTooltip(datum.autoconso, locale)}
                  />
                )}
              </div>
            );
          }}
        />
        {/* HC (light blue) at bottom — captures baseline for autoconso overlay */}
        <Bar
          dataKey={isEur ? "cost_hc" : "hc"}
          stackId="consumption"
          fill={HC_COLOR}
          maxBarSize={maxBarSize}
          name="hc"
          shape={(props: {
            x?: number;
            y?: number;
            width?: number;
            height?: number;
            index?: number;
            payload?: ChartDatum;
          }) => {
            const { x = 0, y = 0, width: w = 0, height: h = 0, index = 0, payload } = props;
            // Record baseline for autoconso overlay
            hcBaselines[index] = { x, width: w, baseline: y + h };
            if (!h || h <= 0) return null;
            const topValue = payload ? (isEur ? payload.cost_hp : payload.hp) : 0;
            const rounded = topValue <= 0;
            if (!rounded) return <rect x={x} y={y} width={w} height={h} fill={HC_COLOR} />;
            return <path d={roundedTopRect(x, y, w, h, 4)} fill={HC_COLOR} />;
          }}
        />
        {/* HP (dark blue) on top — also draws autoconso green overlay */}
        <Bar
          dataKey={isEur ? "cost_hp" : "hp"}
          stackId="consumption"
          fill={HP_COLOR}
          radius={[4, 4, 0, 0]}
          maxBarSize={maxBarSize}
          name="hp"
          shape={(props: {
            x?: number;
            y?: number;
            width?: number;
            height?: number;
            index?: number;
            payload?: ChartDatum;
          }) => {
            const { x = 0, y = 0, width: w = 0, height: h = 0, index = 0, payload } = props;
            const hpRect =
              h > 0 ? <path d={roundedTopRect(x, y, w, h, 4)} fill={HP_COLOR} /> : null;

            // What the house did not buy, from the baseline upward: the sun,
            // then the battery (spec 258). `y` is the top of the whole stack,
            // also when HP is 0: recharts positions it there.
            const overlay: { color: string; y: number; h: number }[] = [];
            const geo = hcBaselines[index];
            const total = payload ? payload.hp + payload.hc : 0;
            const stackH = geo ? geo.baseline - y : 0;
            if (hasOwnEnergy && payload && total > 0 && stackH > 0) {
              let bottom = geo.baseline;
              for (const [kwh, color] of [
                [payload.autoconso, AUTOCONSO_COLOR],
                [payload.battery, HOME_BATTERY_COLOR],
              ] as const) {
                if (kwh <= 0) continue;
                const partH = stackH * (kwh / total);
                bottom -= partH;
                overlay.push({ color, y: bottom, h: partH });
              }
            }

            return (
              <g>
                {hpRect}
                {overlay.map((o) =>
                  // With a battery, a part that reaches the top takes the round corners.
                  hasBattery && o.y - y < 0.5 ? (
                    <path
                      key={o.color}
                      d={roundedTopRect(geo.x, o.y, geo.width, o.h, 4)}
                      fill={o.color}
                    />
                  ) : (
                    <rect
                      key={o.color}
                      x={geo.x}
                      y={o.y}
                      width={geo.width}
                      height={o.h}
                      fill={o.color}
                    />
                  ),
                )}
              </g>
            );
          }}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
