import { CHART_TICK_FONT } from "../../lib/chart-font";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { dateLocale } from "../../lib/locale";
import { formatHourLabel, formatHourRange } from "../../lib/hour-label";
import { localDateStr } from "../../lib/local-date";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import type { EnergyByUsageResponse } from "../../types";
import type { EnergyUnit } from "../../store/useUiState";
import { formatEur, formatKwhTick, formatKwhTooltip } from "./format";
import { byUsageSeriesColor } from "./submeterPalette";

interface Props {
  data: EnergyByUsageResponse;
  period: string;
  date?: string;
  height?: number;
  /** Spec 123 — Wh / € unit selector. */
  unit?: EnergyUnit;
  /** Spec 258: the house has a home battery, which takes violet from the meters. */
  hasBattery?: boolean;
  /** What the chart shows, and when, for a screen reader. */
  label?: string;
}

const OTHER_COLOR = "var(--color-energy-other)"; // same grey as the Live donut
const OTHER_KEY = "__other__";

/** SVG path for a rectangle with only top corners rounded — same helper
 *  as EnergyBarChart so the topmost segment of a stack matches the
 *  rounded look of the total view. */
function roundedTopRect(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.min(r, h, w / 2);
  return `M${x},${y + h} L${x},${y + radius} Q${x},${y} ${x + radius},${y} L${x + w - radius},${y} Q${x + w},${y} ${x + w},${y + radius} L${x + w},${y + h}Z`;
}

/** Returns the id of the topmost non-zero series in a datum's stack.
 *  Series array is rendered bottom→top, so the topmost is the LAST
 *  entry with value > 0. */
function topmostSeriesIdInStack(datum: Datum, series: Series[]): string | null {
  for (let i = series.length - 1; i >= 0; i--) {
    const v = datum[series[i].id];
    if (typeof v === "number" && v > 0) return series[i].id;
  }
  return null;
}

interface Series {
  id: string;
  name: string;
  color: string;
  /** Spec 173 — slice shown net of the meters declared inside this one. */
  netOfChildren?: boolean;
}

interface Datum {
  label: string;
  tooltipLabel: string;
  /** kWh per series id */
  [key: string]: string | number;
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function capitalizeFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function makeBuckets(
  period: string,
  locale: string,
  dateStr?: string,
): {
  keyOf: (time: string) => string | null;
  buckets: { key: string; label: string; tooltipLabel: string }[];
} {
  if (period === "day") {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      key: String(hour),
      label: formatHourLabel(hour, locale),
      tooltipLabel: formatHourRange(hour, locale),
    }));
    return {
      keyOf: (time) => String(new Date(time).getHours()),
      buckets,
    };
  }

  if (period === "week") {
    const ref = new Date((dateStr ?? localDateStr()) + "T12:00:00");
    const dayOfWeek = ref.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(ref);
    monday.setDate(monday.getDate() + mondayOffset);
    const buckets = Array.from({ length: 7 }, (_, i) => {
      const day = new Date(monday);
      day.setDate(day.getDate() + i);
      return {
        key: localDateKey(day),
        label: capitalizeFirst(
          day.toLocaleDateString(locale, { weekday: "short", day: "numeric" }),
        ),
        tooltipLabel: capitalizeFirst(
          day.toLocaleDateString(locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
        ),
      };
    });
    return { keyOf: (time) => localDateKey(new Date(time)), buckets };
  }

  if (period === "month") {
    const ref = new Date((dateStr ?? localDateStr()) + "T12:00:00");
    const year = ref.getFullYear();
    const month = ref.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const buckets = Array.from({ length: daysInMonth }, (_, i) => {
      const day = new Date(year, month, i + 1);
      return {
        key: localDateKey(day),
        label: String(i + 1),
        tooltipLabel: capitalizeFirst(
          day.toLocaleDateString(locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
        ),
      };
    });
    return { keyOf: (time) => localDateKey(new Date(time)), buckets };
  }

  // year
  const ref = new Date((dateStr ?? localDateStr()) + "T12:00:00");
  const year = ref.getFullYear();
  const buckets = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(year, i, 1);
    return {
      key: String(i),
      label: capitalizeFirst(d.toLocaleDateString(locale, { month: "short" })),
      tooltipLabel: capitalizeFirst(
        d.toLocaleDateString(locale, { month: "long", year: "numeric" }),
      ),
    };
  });
  return { keyOf: (time) => String(new Date(time).getMonth()), buckets };
}

function buildChart(
  data: EnergyByUsageResponse,
  period: string,
  locale: string,
  hasBattery: boolean,
  dateStr?: string,
): {
  data: Datum[];
  series: Series[];
} {
  const { keyOf, buckets } = makeBuckets(period, locale, dateStr);

  const otherKey = OTHER_KEY;
  const series: Series[] = [
    ...data.submeters.map((s) => ({
      id: s.id,
      name: s.name,
      color: byUsageSeriesColor(s, hasBattery),
      netOfChildren: s.netOfChildren,
    })),
    { id: otherKey, name: "Other", color: OTHER_COLOR },
  ];

  // Initialize all bars to zero for every series so missing data renders as gaps.
  const datums: Datum[] = buckets.map((b) => {
    const d: Datum = { label: b.label, tooltipLabel: b.tooltipLabel };
    for (const s of series) d[s.id] = 0;
    return d;
  });
  const indexByKey = new Map(buckets.map((b, i) => [b.key, i]));

  for (const sm of data.submeters) {
    for (const p of sm.points) {
      const k = keyOf(p.time);
      if (k === null) continue;
      const idx = indexByKey.get(k);
      if (idx === undefined) continue;
      datums[idx][sm.id] = (datums[idx][sm.id] as number) + p.wh / 1000;
    }
  }
  for (const p of data.other.points) {
    const k = keyOf(p.time);
    if (k === null) continue;
    const idx = indexByKey.get(k);
    if (idx === undefined) continue;
    datums[idx][otherKey] = (datums[idx][otherKey] as number) + p.wh / 1000;
  }

  return { data: datums, series };
}

export function EnergyByUsageChart({
  data,
  period,
  date,
  height = 300,
  unit = "wh",
  hasBattery = false,
  label,
}: Props) {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const { data: rows, series } = useMemo(
    () => buildChart(data, period, locale, hasBattery, date),
    [data, period, locale, hasBattery, date],
  );
  const isEur = unit === "eur";

  // Spec 123 — derive the period's blended €/kWh from the totals
  // already on the response. Each bucket's kWh is then multiplied by
  // this constant to display €. The user sees the same per-period
  // attribution skew documented on the backend (~5% for HC-only loads).
  const blendedRate = useMemo(() => {
    if (!isEur) return 0;
    if (data.totals.total <= 0) return 0;
    return data.totals.totalCost / (data.totals.total / 1000);
  }, [data, isEur]);

  // Re-label "Other" using i18n (we only know the t() at render time)
  const seriesWithI18n = useMemo(() => {
    return series.map((s) => (s.id === OTHER_KEY ? { ...s, name: t("energy.byUsage.other") } : s));
  }, [series, t]);

  const formatValue = (kwh: number): string =>
    isEur ? formatEur(kwh * blendedRate, locale) : formatKwhTooltip(kwh, locale);

  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart
          data={rows}
          margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
          aria-label={label}
        >
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
          <XAxis
            dataKey="label"
            tick={{ fill: "var(--color-text-secondary)", fontSize: CHART_TICK_FONT }}
          />
          <YAxis
            tickFormatter={
              isEur
                ? (kwh: number) => formatEur(kwh * blendedRate, locale)
                : (kwh: number) => formatKwhTick(kwh, locale)
            }
            tick={{ fill: "var(--color-text-secondary)", fontSize: CHART_TICK_FONT }}
          />
          <Tooltip
            cursor={{ fill: "var(--color-border-light)" }}
            content={({ active, payload, label }) => {
              if (!active || !payload || payload.length === 0) return null;
              const datum = payload[0].payload as Datum;
              const total = seriesWithI18n.reduce((acc, s) => acc + (datum[s.id] as number), 0);
              return (
                <div className="bg-surface border border-border rounded-md p-3 text-caption shadow-lg">
                  <div className="font-semibold text-text mb-1">{datum.tooltipLabel ?? label}</div>
                  {seriesWithI18n.map((s) => {
                    const v = datum[s.id] as number;
                    if (v <= 0) return null;
                    return (
                      <div key={s.id} className="flex items-center gap-2 text-text-secondary">
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-sm"
                          style={{ backgroundColor: s.color }}
                        />
                        <span>
                          {s.name}
                          {/* Spec 173 — this slice is smaller than the meter's
                              own card on purpose: say why, here, rather than
                              leave the reader to find the difference. */}
                          {s.netOfChildren && (
                            <span className="text-text-tertiary">
                              , {t("energy.byUsage.netOfChildren")}
                            </span>
                          )}
                        </span>
                        <span className="ml-auto tabular-nums">{formatValue(v)}</span>
                      </div>
                    );
                  })}
                  {total > 0 && (
                    <div className="mt-1 pt-1 border-t border-border flex items-center text-text">
                      <span className="font-semibold">{t("energy.total")}</span>
                      <span className="ml-auto tabular-nums font-semibold">
                        {formatValue(total)}
                      </span>
                    </div>
                  )}
                </div>
              );
            }}
          />
          {seriesWithI18n.map((s) => (
            <Bar
              key={s.id}
              dataKey={s.id}
              stackId="usage"
              fill={s.color}
              name={s.name}
              shape={(props: {
                x?: number;
                y?: number;
                width?: number;
                height?: number;
                payload?: Datum;
              }) => {
                const { x = 0, y = 0, width: w = 0, height: h = 0, payload } = props;
                if (h <= 0) return <g />;
                const isTop = payload
                  ? topmostSeriesIdInStack(payload, seriesWithI18n) === s.id
                  : false;
                if (isTop) return <path d={roundedTopRect(x, y, w, h, 4)} fill={s.color} />;
                return <rect x={x} y={y} width={w} height={h} fill={s.color} />;
              }}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
