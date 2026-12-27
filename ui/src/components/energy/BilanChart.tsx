import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DotItemDotProps } from "recharts/types/util/types";
import { CHART_TICK_FONT, CHART_TOOLTIP_FONT } from "../../lib/chart-font";
import { ENERGY_CHART_Y_AXIS_PX, xTickInterval } from "../../lib/chart-ticks";
import { dateLocale } from "../../lib/locale";
import type { BilanPeriod, BilanPoint } from "../../types";
import { HOME_BATTERY_COLOR } from "../../lib/home-battery";
import { PART_EDGE } from "./battery-figures";
import { batteryRange, changeMarkerLayout, toData, type Datum } from "./bilan-chart-data";
import { formatEur } from "./format";
import { TooltipSeriesRow } from "./TooltipSeriesRow";

// Spec 200 (FR6) — the Bilan's cost bars: paid at peak, paid off-peak, and what
// solar avoided on top. The year view adds the previous year's bill for the
// same month as a dashed tick. Spec 205: a dashed marker where a price change
// starts, on its day (month view) or its month (year view). Spec 258: what the
// home battery saved, between the two. An hour or a day that charged it from the
// grid costs more than it saves: its part then hangs below the zero line.

const HP_COLOR = "var(--color-energy-hp)";
const HC_COLOR = "var(--color-energy-hc)";
const AVOIDED_COLOR = "var(--color-solar-auto)";
const PREVIOUS_COLOR = "var(--color-text-tertiary)";

/** The marker's label, beside the line's top (recharts passes the line's viewBox). */
function MarkerLabel(props: {
  viewBox?: { x?: number; y?: number };
  text: string;
  side: "right" | "left";
  row: number;
}) {
  const { viewBox, text, side, row } = props;
  if (viewBox?.x === undefined || viewBox.y === undefined) return null;
  return (
    <text
      x={side === "right" ? viewBox.x + 4 : viewBox.x - 4}
      y={viewBox.y + CHART_TICK_FONT + row * (CHART_TICK_FONT + 3)}
      textAnchor={side === "right" ? "start" : "end"}
      fontSize={CHART_TICK_FONT}
      fill="var(--color-text-secondary)"
    >
      {text}
    </text>
  );
}

/** A short dashed line across the bar, at the previous year's bill. */
function PreviousTick(props: { cx?: number; cy?: number; payload?: Datum; halfWidth: number }) {
  const { cx, cy, payload, halfWidth } = props;
  if (cx === undefined || cy === undefined || payload?.previousYearBill == null) return null;
  return (
    <line
      x1={cx - halfWidth}
      x2={cx + halfWidth}
      y1={cy}
      y2={cy}
      stroke={PREVIOUS_COLOR}
      strokeWidth={2}
      strokeDasharray="4 3"
    />
  );
}

export function BilanChart({
  points,
  period,
  showAvoided,
  previousYear,
  changes = [],
  height = 260,
  label,
}: {
  points: BilanPoint[];
  period: BilanPeriod;
  showAvoided: boolean;
  /** Spec 205 — the day or month keys where new prices start (none on the day view). */
  changes?: string[];
  /** The previous year, for the year view's legend; null elsewhere. */
  previousYear: number | null;
  height?: number;
  /** What the chart shows, and when, for a screen reader. */
  label?: string;
}) {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const data = useMemo(() => toData(points, period, locale), [points, period, locale]);
  const battery = batteryRange(data);
  const edge = battery.shown ? PART_EDGE : undefined;
  const [chartWidth, setChartWidth] = useState(0);

  const tickInterval = xTickInterval(period, data.length, chartWidth - ENERGY_CHART_Y_AXIS_PX);
  const plotWidth = Math.max(0, chartWidth - ENERGY_CHART_Y_AXIS_PX);
  const halfTick = data.length > 0 ? Math.max(4, Math.min(16, plotWidth / data.length / 2 - 2)) : 8;
  const hasPrevious = previousYear !== null && data.some((d) => d.previousYearBill !== null);
  const newPrices = t("energy.bilan.chart.newPrices");
  // About 6 px per character at the tick font, plus the gap to the line.
  const markers = changeMarkerLayout(data, changes, plotWidth, newPrices.length * 6 + 8);

  return (
    <div>
      <ResponsiveContainer width="100%" height={height} onResize={(w) => setChartWidth(w)}>
        <ComposedChart
          data={data}
          margin={{ top: 5, right: 10, left: 0, bottom: 5 }}
          aria-label={label}
          stackOffset={battery.negative ? "sign" : "none"}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--color-border-light)"
            vertical={false}
          />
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
            tickFormatter={(eur: number) => formatEur(eur, locale)}
            width={70}
            domain={[0, "auto"]}
          />
          {battery.negative && <ReferenceLine y={0} stroke="var(--color-border)" />}
          <Tooltip
            cursor={false}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0]?.payload as Datum | undefined;
              if (!d) return null;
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
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{d.tooltipLabel}</div>
                  <TooltipSeriesRow
                    color={HP_COLOR}
                    label={t("energy.bilan.chart.paidHp")}
                    value={formatEur(d.paidHp, locale)}
                  />
                  <TooltipSeriesRow
                    color={HC_COLOR}
                    label={t("energy.bilan.chart.paidHc")}
                    value={formatEur(d.paidHc, locale)}
                  />
                  {battery.shown && (
                    <TooltipSeriesRow
                      color={HOME_BATTERY_COLOR}
                      label={t("energy.bilan.chart.batteryAvoided")}
                      value={formatEur(d.batteryAvoided, locale)}
                    />
                  )}
                  {showAvoided && (
                    <TooltipSeriesRow
                      color={AVOIDED_COLOR}
                      label={t("energy.bilan.chart.avoided")}
                      value={formatEur(d.avoided, locale)}
                    />
                  )}
                  {hasPrevious && d.previousYearBill !== null && (
                    <TooltipSeriesRow
                      color={PREVIOUS_COLOR}
                      label={t("energy.bilan.chart.previousYear", { year: previousYear })}
                      value={formatEur(d.previousYearBill, locale)}
                    />
                  )}
                </div>
              );
            }}
          />
          <Bar
            dataKey="paidHp"
            stackId="cost"
            stroke={edge}
            fill={HP_COLOR}
            maxBarSize={40}
            isAnimationActive={false}
          />
          <Bar
            dataKey="paidHc"
            stackId="cost"
            stroke={edge}
            fill={HC_COLOR}
            maxBarSize={40}
            isAnimationActive={false}
          />
          {/* Always mounted: a bar added later would stack above the sun's. */}
          <Bar
            dataKey="batteryAvoided"
            stackId="cost"
            stroke={edge}
            fill={HOME_BATTERY_COLOR}
            maxBarSize={40}
            hide={!battery.shown}
            isAnimationActive={false}
          />
          {showAvoided && (
            <Bar
              dataKey="avoided"
              stackId="cost"
              stroke={edge}
              fill={AVOIDED_COLOR}
              maxBarSize={40}
              radius={[2, 2, 0, 0]}
              isAnimationActive={false}
            />
          )}
          {markers.map((m) => (
            <ReferenceLine
              key={`change-${m.label}`}
              x={m.label}
              position="start"
              stroke={PREVIOUS_COLOR}
              strokeWidth={1.5}
              strokeDasharray="4 3"
              label={<MarkerLabel text={newPrices} side={m.side} row={m.row} />}
            />
          ))}
          {hasPrevious && (
            <Line
              dataKey="previousYearBill"
              stroke="none"
              isAnimationActive={false}
              connectNulls={false}
              activeDot={false}
              dot={(p: DotItemDotProps) => (
                <PreviousTick
                  key={`prev-${p.index}`}
                  cx={p.cx}
                  cy={p.cy}
                  payload={p.payload as Datum | undefined}
                  halfWidth={halfTick}
                />
              )}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      <div className="flex items-center justify-center gap-4 mt-3 text-small text-text-secondary flex-wrap">
        <LegendSwatch color={HP_COLOR} label={t("energy.bilan.chart.paidHp")} />
        <LegendSwatch color={HC_COLOR} label={t("energy.bilan.chart.paidHc")} />
        {battery.shown && (
          <LegendSwatch color={HOME_BATTERY_COLOR} label={t("energy.bilan.chart.batteryAvoided")} />
        )}
        {showAvoided && (
          <LegendSwatch color={AVOIDED_COLOR} label={t("energy.bilan.chart.avoided")} />
        )}
        {hasPrevious && (
          <span className="flex items-center gap-1.5">
            <svg width="14" height="4" aria-hidden>
              <line
                x1="0"
                x2="14"
                y1="2"
                y2="2"
                stroke={PREVIOUS_COLOR}
                strokeWidth={2}
                strokeDasharray="4 3"
              />
            </svg>
            {t("energy.bilan.chart.previousYear", { year: previousYear })}
          </span>
        )}
      </div>
    </div>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        aria-hidden
        className="inline-block w-2.5 h-2.5 rounded-xs"
        style={{ backgroundColor: color }}
      />
      {label}
    </span>
  );
}
