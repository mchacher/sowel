import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  gapSplit,
  latestValue,
  valueAtCursor,
  type BandLane,
  type CurveLane,
  type CursorValue,
  type GroupKey,
  type Lane,
  type LaneGroup,
} from "./room-lanes";
import {
  currentLocale,
  formatClockTime,
  formatNumber,
  formatPercent,
  formatPower,
  formatTemperature,
} from "../../lib/format";

/**
 * Spec 231 — the room history plot: one shared time axis, curves on top,
 * bands below, one cursor reading every lane. Custom SVG: a shared label
 * column, bands and one cursor across lanes do not fit Recharts' model.
 */
interface RoomHistoryPlotProps {
  groups: LaneGroup[];
  /** Groups whose « Detail » is open. */
  open: ReadonlySet<GroupKey>;
  onToggleDetail: (key: GroupKey) => void;
  from: number;
  to: number;
  nights: { start: string; end: string }[];
  /** Tick every this many ms. */
  tickMs: number;
  /** Day ticks (7 d): labelled with the weekday, cut at local midnight. */
  dayTicks: boolean;
  cursor: number | null;
  onCursor: (t: number | null) => void;
}

/** One decimal for SVG coordinates (not a displayed number). */
const r1 = (n: number) => Math.round(n * 10) / 10;

const CURVE_H: Partial<Record<GroupKey, number>> = {
  temp: 120,
  hum: 80,
  lux: 100,
  co2: 80,
  power: 90,
};

function formatValue(key: GroupKey, v: number): string {
  switch (key) {
    case "temp":
      return formatTemperature(v, { style: "compact" });
    case "hum":
    case "shutters":
      return formatPercent(v);
    case "lux":
      return `${formatNumber(v, { decimals: 0 })} lx`;
    case "co2":
      return `${formatNumber(v, { decimals: 0 })} ppm`;
    case "power":
      return formatPower(v);
    default:
      return formatNumber(v, { maxDecimals: 1 });
  }
}

export function RoomHistoryPlot(props: RoomHistoryPlotProps) {
  const { groups, open, onToggleDetail, from, to, nights, tickMs, dayTicks, cursor, onCursor } =
    props;
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const compact = width > 0 && width < 560;
  const LW = compact ? 118 : 150;
  const X0 = LW;
  const X1 = Math.max(width - 8, X0 + 10);
  const xs = (tm: number) => X0 + ((tm - from) / (to - from)) * (X1 - X0);

  // ── Rows ───────────────────────────────────────────────────
  interface Row {
    group: LaneGroup;
    lane: Lane;
    child: boolean;
    y: number;
    h: number;
  }
  const rows: Row[] = [];
  let y = 6;
  for (const group of groups) {
    const lanes: { lane: Lane; child: boolean }[] = [{ lane: group.aggregate, child: false }];
    if (open.has(group.key)) for (const d of group.detail) lanes.push({ lane: d, child: true });
    lanes.forEach(({ lane, child }, i) => {
      const base =
        lane.kind === "line" ? (CURVE_H[group.key] ?? 80) : lane.kind === "step" ? 34 : 24;
      const h = child
        ? lane.kind === "band"
          ? 16
          : Math.round(base * 0.6)
        : compact && lane.kind === "line"
          ? Math.round(base * 0.8)
          : base;
      rows.push({ group, lane, child, y, h });
      const last = i === lanes.length - 1;
      y += h + (last ? 12 : 3);
    });
  }
  const plotH = y + 18;

  // ── Ticks ──────────────────────────────────────────────────
  const ticks: number[] = [];
  if (dayTicks) {
    const d = new Date(from);
    d.setHours(0, 0, 0, 0);
    for (d.setDate(d.getDate() + 1); d.getTime() < to; d.setDate(d.getDate() + 1))
      ticks.push(d.getTime());
  } else {
    const d = new Date(from);
    d.setMinutes(0, 0, 0);
    const stepH = tickMs / 3_600_000;
    while (d.getTime() <= from || d.getHours() % stepH !== 0) d.setHours(d.getHours() + 1);
    for (; d.getTime() < to; d.setHours(d.getHours() + stepH)) ticks.push(d.getTime());
  }
  const tickLabel = (tm: number) =>
    dayTicks
      ? new Date(tm).toLocaleDateString(currentLocale(), { weekday: "short", day: "numeric" })
      : formatClockTime(tm).replace(/:00$/, " h");

  // ── Cursor ─────────────────────────────────────────────────
  const onMove = (clientX: number) => {
    const r = hostRef.current?.getBoundingClientRect();
    if (!r) return;
    const cx = clientX - r.left;
    if (cx < X0 || cx > X1) return;
    onCursor(from + ((cx - X0) / (X1 - X0)) * (to - from));
  };

  const stateWord = (key: GroupKey, v: CursorValue): string => {
    if (!v) return "";
    if (v.kind === "noHistory") return t("roomHistory.noHistory");
    if (v.kind === "number") return formatValue(key, v.value);
    const word =
      key === "heating" ? t(`controls.heater.${v.state}`) : t(`roomHistory.state.${v.state}`);
    if (v.of > 1 && v.on > 0) {
      if (key === "heating") return t("roomHistory.someOf", { word, on: v.on, total: v.of });
      if (key === "lights") return t("roomHistory.lightsOn", { count: v.on });
      if (key === "openings") return t("aggregation.open", { count: v.on });
    }
    return word;
  };

  return (
    <div
      ref={hostRef}
      className="w-full select-none touch-pan-y"
      onMouseMove={(e) => onMove(e.clientX)}
      onMouseLeave={() => onCursor(null)}
      onTouchStart={(e) => onMove(e.touches[0].clientX)}
      onTouchMove={(e) => onMove(e.touches[0].clientX)}
    >
      {width > 0 && (
        <svg width={width} height={plotH} viewBox={`0 0 ${width} ${plotH}`} className="block">
          <defs>
            <pattern
              id="room-hatch"
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="5" height="5" fill="var(--color-background)" />
              <rect width="2" height="5" fill="var(--color-border)" />
            </pattern>
          </defs>
          {nights.map((n) => {
            const a = xs(Date.parse(n.start));
            const b = xs(Date.parse(n.end));
            return (
              <rect
                key={n.start}
                x={a}
                y={0}
                width={Math.max(b - a, 0)}
                height={y}
                fill="var(--color-background)"
              />
            );
          })}
          {ticks.map((tm) => (
            <g key={tm}>
              <line
                x1={xs(tm)}
                x2={xs(tm)}
                y1={0}
                y2={y}
                stroke="var(--color-border-light)"
                strokeDasharray="2 3"
              />
              <text
                x={xs(tm)}
                y={y + 14}
                textAnchor="middle"
                className="fill-text-tertiary text-micro"
              >
                {tickLabel(tm)}
              </text>
            </g>
          ))}
          {rows.map((row) => {
            const { group, lane, child, y: ry, h } = row;
            const v = cursor !== null ? valueAtCursor(lane, cursor) : latestValue(lane);
            const label = child ? (lane.name ?? "") : t(`roomHistory.group.${group.key}`);
            const labY = lane.kind === "line" ? ry + 14 : ry + h / 2 + 4;
            return (
              <g key={`${group.key}:${lane.id}`}>
                <text
                  x={child ? 12 : 0}
                  y={labY}
                  className={
                    child
                      ? "fill-text-secondary text-caption"
                      : "fill-text text-small font-semibold"
                  }
                >
                  {label.length > 18 && compact ? `${label.slice(0, 16)}…` : label}
                </text>
                {!child && group.detail.length > 0 && (
                  <text
                    x={LW - 12}
                    y={labY}
                    textAnchor="end"
                    role="button"
                    tabIndex={0}
                    aria-expanded={open.has(group.key)}
                    className="fill-primary text-caption font-medium cursor-pointer"
                    onClick={() => onToggleDetail(group.key)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onToggleDetail(group.key);
                      }
                    }}
                  >
                    {compact
                      ? open.has(group.key)
                        ? "⌃"
                        : "⌄"
                      : `${t("roomHistory.detail")} ${open.has(group.key) ? "▾" : "▸"}`}
                  </text>
                )}
                {lane.kind === "line" && (
                  <text
                    x={child ? 12 : 0}
                    y={labY + (child ? 18 : 24)}
                    className={`fill-text font-semibold ${child ? "text-small" : compact ? "text-lead" : "text-title"}`}
                  >
                    {stateWord(group.key, v)}
                  </text>
                )}
                {lane.kind === "line" && (
                  <CurveLaneSvg
                    lane={lane}
                    y={ry}
                    h={h}
                    xs={xs}
                    X0={X0}
                    X1={X1}
                    from={from}
                    child={child}
                    groupKey={group.key}
                  />
                )}
                {lane.kind === "step" && (
                  <StepLaneSvg lane={lane} y={ry} h={h} xs={xs} X0={X0} X1={X1} to={to} />
                )}
                {lane.kind === "step" && !compact && (
                  <text
                    x={child ? 12 : 0}
                    y={ry + h / 2 + 18}
                    className="fill-text-secondary text-caption"
                  >
                    {stateWord(group.key, v)}
                  </text>
                )}
                {lane.kind === "band" && (
                  <BandLaneSvg
                    lane={lane}
                    y={ry}
                    h={h}
                    xs={xs}
                    X0={X0}
                    X1={X1}
                    from={from}
                    child={child}
                    groupKey={group.key}
                  />
                )}
                {lane.kind === "band" && cursor !== null && (
                  <text
                    x={X1 - 4}
                    y={ry + h / 2 + 4}
                    textAnchor="end"
                    className="fill-text text-micro font-semibold"
                    style={{ paintOrder: "stroke", stroke: "var(--color-surface)", strokeWidth: 3 }}
                  >
                    {stateWord(group.key, v)}
                  </text>
                )}
              </g>
            );
          })}
          {cursor !== null && (
            <line
              x1={xs(cursor)}
              x2={xs(cursor)}
              y1={0}
              y2={y}
              stroke="var(--color-text)"
              strokeWidth={1}
            />
          )}
        </svg>
      )}
    </div>
  );
}

// ============================================================
// Lanes
// ============================================================

interface LaneSvgProps {
  y: number;
  h: number;
  xs: (t: number) => number;
  X0: number;
  X1: number;
}

function CurveLaneSvg({
  lane,
  y,
  h,
  xs,
  X0,
  X1,
  from,
  child,
  groupKey,
}: LaneSvgProps & { lane: CurveLane; from: number; child: boolean; groupKey: GroupKey }) {
  const { t } = useTranslation();
  // An hour of margin on the left (hourly means sit mid-hour); nothing past the window end.
  const pts = lane.points.filter((p) => p[0] >= from - 3_600_000 && xs(p[0]) <= X1 + 0.5);
  if (!pts.length) {
    return (
      <text
        x={(X0 + X1) / 2}
        y={y + h / 2}
        textAnchor="middle"
        className="fill-text-tertiary text-caption"
      >
        {t("roomHistory.noData")}
      </text>
    );
  }
  const f = lane.log ? (v: number) => Math.log10(Math.max(v, 1)) : (v: number) => v;
  const vals = [...pts, ...(lane.overlay ?? [])].map((p) => f(p[1]));
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (lane.comfort) {
    lo = Math.min(lo, lane.comfort[0]);
    hi = Math.max(hi, lane.comfort[1]);
  }
  const pad = (hi - lo) * 0.12 || 1;
  lo -= pad;
  hi += pad;
  const ys = (v: number) => y + h - ((f(v) - lo) / (hi - lo)) * h;
  const path = (seg: [number, number][]) =>
    seg.map((p, i) => `${i ? "L" : "M"}${r1(Math.max(xs(p[0]), X0))} ${r1(ys(p[1]))}`).join(" ");
  const segments = gapSplit(pts);
  const mx = pts.reduce((a, b) => (b[1] > a[1] ? b : a));
  const mn = pts.reduce((a, b) => (b[1] < a[1] ? b : a));
  const clampX = (x: number) => Math.min(Math.max(x, X0 + 20), X1 - 20);

  return (
    <g>
      {lane.comfort && (
        <>
          <rect
            x={X0}
            y={ys(lane.comfort[1])}
            width={X1 - X0}
            height={ys(lane.comfort[0]) - ys(lane.comfort[1])}
            fill="var(--color-success)"
            opacity={0.09}
          />
          {!child && (
            <text
              x={X1 - 4}
              y={ys(lane.comfort[1]) + 12}
              textAnchor="end"
              className="fill-text-tertiary text-micro"
            >
              {t("roomHistory.comfortBand")}
            </text>
          )}
        </>
      )}
      {lane.log &&
        [1, 10, 100, 1000, 10000].map((g) =>
          f(g) > lo && f(g) < hi ? (
            <g key={g}>
              <line x1={X0} x2={X1} y1={ys(g)} y2={ys(g)} stroke="var(--color-border-light)" />
              <text x={X0 + 3} y={ys(g) - 2} className="fill-text-tertiary text-micro">
                {formatNumber(g)}
              </text>
            </g>
          ) : null,
        )}
      {segments.map((seg, i) => {
        const d = path(seg);
        const first = Math.max(xs(seg[0][0]), X0);
        const last = xs(seg[seg.length - 1][0]);
        return (
          <g key={i}>
            <path
              d={`${d} L${last} ${y + h} L${first} ${y + h} Z`}
              fill="var(--color-primary)"
              opacity={0.08}
            />
            <path
              d={d}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth={child ? 1.5 : 2}
              strokeLinejoin="round"
              opacity={child ? 0.7 : 1}
            />
          </g>
        );
      })}
      {lane.overlay && lane.overlay.length > 0 && (
        <path
          d={path([
            ...lane.overlay,
            [Math.max(...pts.map((p) => p[0])), lane.overlay[lane.overlay.length - 1][1]],
          ])}
          fill="none"
          stroke="var(--color-text-secondary)"
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
      )}
      {!lane.log && !child && groupKey !== "power" && (
        <>
          <text
            x={clampX(xs(mx[0]))}
            y={ys(mx[1]) - 6}
            textAnchor="middle"
            className="fill-text-tertiary text-micro"
          >
            {t("roomHistory.max", { value: formatValue(groupKey, mx[1]) })}
          </text>
          <text
            x={clampX(xs(mn[0]))}
            y={ys(mn[1]) + 14}
            textAnchor="middle"
            className="fill-text-tertiary text-micro"
          >
            {t("roomHistory.min", { value: formatValue(groupKey, mn[1]) })}
          </text>
        </>
      )}
    </g>
  );
}

function StepLaneSvg({
  lane,
  y,
  h,
  xs,
  X0,
  X1,
  to,
}: LaneSvgProps & { lane: CurveLane; to: number }) {
  const pts = lane.points;
  if (!pts.length) return null;
  const all = [...pts, [Math.min(to, Date.now()), pts[pts.length - 1][1]] as [number, number]];
  let d = "";
  for (let i = 0; i < all.length - 1; i++) {
    const a = Math.max(xs(all[i][0]), X0);
    const b = Math.min(xs(all[i + 1][0]), X1);
    const yy = y + h - (all[i][1] / 100) * h;
    d += `${i ? "L" : "M"}${a} ${yy} L${b} ${yy} `;
  }
  const xEnd = Math.min(xs(all[all.length - 1][0]), X1);
  const xStart = Math.max(xs(all[0][0]), X0);
  return (
    <g>
      <path
        d={`${d} L${xEnd} ${y + h} L${xStart} ${y + h} Z`}
        fill="var(--color-text-tertiary)"
        opacity={0.22}
      />
      <path d={d} fill="none" stroke="var(--color-text-tertiary)" strokeWidth={1.5} />
    </g>
  );
}

function BandLaneSvg({
  lane,
  y,
  h,
  xs,
  X0,
  X1,
  from,
  child,
  groupKey,
}: LaneSvgProps & { lane: BandLane; from: number; child: boolean; groupKey: GroupKey }) {
  // Amber is for « on / running » only; motion and openings use the primary ink.
  const color =
    groupKey === "heating" || groupKey === "lights"
      ? "var(--color-active)"
      : "var(--color-primary)";
  const hatchTo = lane.firstKnown === null ? X1 : Math.min(xs(lane.firstKnown), X1);
  return (
    <g>
      <rect x={X0} y={y} width={X1 - X0} height={h} rx={3} fill="var(--color-background)" />
      {lane.firstKnown === null || lane.firstKnown > from ? (
        <rect x={X0} y={y} width={Math.max(hatchTo - X0, 0)} height={h} fill="url(#room-hatch)" />
      ) : null}
      {lane.segments.map((g) => {
        if (g.level === "empty") return null;
        const xa = Math.max(xs(g.from), X0);
        const xb = Math.max(Math.min(xs(g.to), X1), xa + 2);
        const base = g.level === "light" ? 0.4 : 1;
        return (
          <rect
            key={g.from}
            x={xa}
            y={y + 2}
            width={xb - xa}
            height={h - 4}
            rx={2}
            fill={color}
            opacity={base * (child ? 0.6 : 1)}
          />
        );
      })}
    </g>
  );
}
