import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import {
  GROUP_COLOR,
  bandInRange,
  curveRange,
  freeLabelSpot,
  groupReading,
  windowExtremes,
  gapSplit,
  stepValueAt,
  valueAtCursor,
  type BandLane,
  type CurveLane,
  type GroupKey,
  type Lane,
  type LaneGroup,
  type Point,
} from "./room-lanes";
import { cursorWord, formatGroupValue } from "./room-format";
import type { ZoneAggregatedData } from "../../types";
import { currentLocale, formatClockTime, formatNumber } from "../../lib/format";

/**
 * Spec 232 — the room history plot of the page: one shared time axis, curves
 * on top, bands below, one cursor across every lane. No value is printed over
 * the lanes: the page's tiles read the cursor. Custom SVG (a shared label
 * column, bands and one cursor across lanes do not fit Recharts' model).
 *
 * On a phone (amended 2026-12-22) there are no tiles: a lane's name line
 * carries its value at the cursor, the time axis sits on top and stays there
 * while the lanes scroll, and a lane holds its curve, the night and the
 * setpoint, nothing else.
 */
interface RoomHistoryPlotProps {
  groups: LaneGroup[];
  phone: boolean;
  /** The cursor is on now, on the current window: values are the live ones. */
  live: boolean;
  zoneData: ZoneAggregatedData | undefined;
  /** Groups whose « Detail » is open. */
  open: ReadonlySet<GroupKey>;
  onToggleDetail: (key: GroupKey) => void;
  from: number;
  to: number;
  /** Where the data stops: min(to, now). */
  end: number;
  nights: { start: string; end: string }[];
  /** Tick every this many ms. */
  tickMs: number;
  /** Day ticks (7 d): labelled with the weekday, cut at local midnight. */
  dayTicks: boolean;
  /** The cursor's time, always set (the page opens it on `end`). */
  cursor: number;
  onCursor: (t: number) => void;
}

/** One decimal for SVG coordinates (not a displayed number). */
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Curve heights at scale 1, before the room's scale. */
const CURVE_H: Partial<Record<GroupKey, number>> = {
  temp: 110,
  hum: 60,
  lux: 90,
  co2: 60,
  power: 70,
};
/** Curve heights on a phone; a room with few groups gets them taller. */
const PHONE_CURVE_H = 46;
const PHONE_TEMP_H = 72;
const PHONE_FEW_SCALE = 1.8;
const STEP_H = 36;
const HEAT_H = 22;
const BAND_H = 16;
/** Height of the name line above a lane, and above a detail lane (phones). */
const TOP_LABEL = 26;
const TOP_CHILD_LABEL = 16;
/** Below this plot width the lowest and highest values leave the name line. */
const READOUT_MIN_W = 290;
const AXIS_H = 26;
/** The phone's time axis, on top of the lanes. */
const AXIS_TOP_H = 34;

export function RoomHistoryPlot(props: RoomHistoryPlotProps) {
  const { groups, phone, live, zoneData, open, onToggleDetail, from, to, end, nights } = props;
  const { tickMs, dayTicks, cursor, onCursor } = props;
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

  // Room for a long group name (« Température », « Luminosité ») and « Détail »
  // right-aligned beside it, without the two touching.
  const LW = phone ? 0 : 150;
  const X0 = LW;
  const X1 = Math.max(width - 2, X0 + 10);
  const xs = (tm: number) => X0 + ((tm - from) / (to - from)) * (X1 - X0);
  // A room with few groups gets taller curves.
  const few = groups.length <= 3;
  const anyDetail = groups.some((g) => g.detail.length > 0);
  const curveH = (key: GroupKey) =>
    phone
      ? (key === "temp" ? PHONE_TEMP_H : PHONE_CURVE_H) * (few ? PHONE_FEW_SCALE : 1)
      : (CURVE_H[key] ?? 70) * (few ? 1.5 : 1);

  // The temperature group's setpoint, written in the heating band's segments.
  const tempGroup = groups.find((g) => g.key === "temp");
  const setpoint =
    tempGroup && tempGroup.aggregate.kind === "line" ? tempGroup.aggregate.overlay : undefined;

  // ── Rows ───────────────────────────────────────────────────
  interface Row {
    group: LaneGroup;
    lane: Lane;
    child: boolean;
    /** Top of the lane's own drawing (under its name line on a phone). */
    y: number;
    h: number;
  }
  const rows: Row[] = [];
  let y = phone ? 8 : 4;
  for (const group of groups) {
    const lanes: { lane: Lane; child: boolean }[] = [{ lane: group.aggregate, child: false }];
    if (open.has(group.key)) for (const d of group.detail) lanes.push({ lane: d, child: true });
    lanes.forEach(({ lane, child }) => {
      let h: number;
      if (lane.kind === "line") h = Math.round(curveH(group.key) * (child ? 0.5 : 1));
      else if (lane.kind === "step") h = Math.round(STEP_H * (child ? 0.5 : few ? 1.4 : 1));
      else h = child ? 10 : group.key === "heating" ? HEAT_H : BAND_H;
      if (phone) y += child ? TOP_CHILD_LABEL : TOP_LABEL;
      rows.push({ group, lane, child, y, h });
      // A band's detail lines start below its name (desktop), not on it.
      y += h + (child ? 6 : lane.kind === "band" && open.has(group.key) && !phone ? 8 : 0);
    });
    y += phone ? 10 : 12;
  }
  const plotBottom = y - (phone ? 10 : 12);
  const axisY = plotBottom + 16;
  const svgH = plotBottom + (phone ? 4 : AXIS_H);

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
      ? // Seven « mer. 16 » do not fit a phone's width; the weekday is enough over seven days.
        new Date(tm).toLocaleDateString(currentLocale(), {
          weekday: "short",
          ...(!phone && { day: "numeric" }),
        })
      : formatClockTime(tm).replace(/:00$/, " h");

  // ── Cursor ─────────────────────────────────────────────────
  const cx = xs(cursor);
  const onMove = (clientX: number) => {
    const r = hostRef.current?.getBoundingClientRect();
    if (!r) return;
    // The label column (« Detail ») does not move the cursor.
    if (clientX - r.left < X0) return;
    const px = Math.min(clientX - r.left, X1);
    onCursor(Math.min(from + ((px - X0) / (X1 - X0)) * (to - from), end));
  };
  // A finger moves the cursor only when it goes sideways: scrolling the page
  // over the plot leaves it where it is. A tap places it (click).
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchMove = (e: React.TouchEvent) => {
    const s = touchStart.current;
    const p = e.touches[0];
    if (!s || Math.abs(p.clientX - s.x) <= Math.abs(p.clientY - s.y)) return;
    onMove(p.clientX);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = dayTicks ? 3_600_000 : 5 * 60_000;
    if (e.key === "ArrowLeft") onCursor(Math.max(cursor - step, from));
    else if (e.key === "ArrowRight") onCursor(Math.min(cursor + step, end));
    else return;
    e.preventDefault();
  };
  const timeWord = (tm: number) =>
    dayTicks
      ? `${new Date(tm).toLocaleDateString(currentLocale(), { weekday: "short" })} ${formatClockTime(tm)}`
      : formatClockTime(tm);
  const cursorTime = timeWord(cursor);
  const chipW = dayTicks ? 78 : 48;
  const chipX = Math.min(Math.max(cx - chipW / 2, X0), X1 - chipW);

  const nightRects = nights.map((n) => {
    const a = Math.max(xs(Date.parse(n.start)), X0);
    const b = Math.min(xs(Date.parse(n.end)), X1);
    return { key: n.start, x: a, width: Math.max(b - a, 0) };
  });
  const cursorLine = (y1: number, y2: number) => (
    <line x1={cx} x2={cx} y1={y1} y2={y2} stroke="var(--color-primary)" strokeWidth={1.5} />
  );

  return (
    <div
      ref={hostRef}
      className="relative w-full select-none touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
      tabIndex={0}
      role="group"
      aria-label={t("roomHistory.cursorHint")}
      onMouseMove={(e) => onMove(e.clientX)}
      onClick={(e) => onMove(e.clientX)}
      onTouchStart={(e) => {
        touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchMove={onTouchMove}
      onKeyDown={onKey}
    >
      {phone && width > 0 && (
        <PhoneAxis
          ticks={ticks.map((tm) => ({ x: xs(tm), label: tickLabel(tm) }))}
          cursorX={cx}
          cursorLabel={cursorTime}
          width={width}
        />
      )}
      {width > 0 && (
        <svg
          width={width}
          height={svgH}
          viewBox={`0 0 ${width} ${svgH}`}
          className={`block ${phone ? "overflow-visible" : ""}`}
        >
          {!phone &&
            nightRects.map((n) => (
              <rect
                key={n.key}
                x={n.x}
                y={0}
                width={n.width}
                height={plotBottom}
                fill="var(--color-room-night)"
              />
            ))}
          {!phone &&
            ticks.map((tm) => {
              const x = xs(tm);
              const underChip = x > chipX - 14 && x < chipX + chipW + 14;
              return (
                <g key={tm}>
                  <line
                    x1={x}
                    x2={x}
                    y1={0}
                    y2={plotBottom}
                    stroke="var(--color-border-light)"
                    strokeDasharray="2 3"
                  />
                  {!underChip && (
                    <text
                      x={x}
                      y={axisY}
                      textAnchor={x > X1 - 14 ? "end" : "middle"}
                      className="fill-text-tertiary text-micro"
                    >
                      {tickLabel(tm)}
                    </text>
                  )}
                </g>
              );
            })}
          {rows.map((row) => {
            const { group, lane, child, y: ry, h } = row;
            return (
              <g key={`${group.key}:${lane.id}`}>
                {phone ? (
                  nightRects.map((n) => (
                    <rect
                      key={n.key}
                      x={n.x}
                      y={ry}
                      width={n.width}
                      height={h}
                      fill="var(--color-room-night)"
                    />
                  ))
                ) : (
                  <rect
                    x={X0}
                    y={ry}
                    width={X1 - X0}
                    height={h}
                    fill="var(--color-background)"
                    opacity={0.55}
                  />
                )}
                {/* On a phone the cursor stays inside the lanes, off the names; under a
                    curve, so its dot stays whole, over a band, which would hide it. */}
                {phone && lane.kind === "line" && cursorLine(ry, ry + h)}
                {lane.kind === "line" && (
                  <CurveLaneSvg
                    lane={lane}
                    y={ry}
                    h={h}
                    xs={xs}
                    X0={X0}
                    X1={X1}
                    from={from}
                    end={end}
                    child={child}
                    plain={phone}
                    groupKey={group.key}
                    cursor={child ? null : cursor}
                  />
                )}
                {lane.kind === "step" && (
                  <StepLaneSvg
                    lane={lane}
                    y={ry}
                    h={h}
                    xs={xs}
                    X0={X0}
                    X1={X1}
                    end={end}
                    plain={phone}
                  />
                )}
                {lane.kind === "band" && (
                  <BandLaneSvg
                    lane={lane}
                    y={ry}
                    h={h}
                    xs={xs}
                    X0={X0}
                    X1={X1}
                    child={child}
                    groupKey={group.key}
                    setpoint={setpoint}
                  />
                )}
                {phone && lane.kind !== "line" && cursorLine(ry, ry + h)}
              </g>
            );
          })}
          {!phone && (
            <>
              {cursorLine(0, plotBottom)}
              <rect
                x={chipX}
                y={axisY - 12}
                width={chipW}
                height={17}
                rx={4}
                fill="var(--color-primary-fill)"
              />
              <text
                x={chipX + chipW / 2}
                y={axisY + 1}
                textAnchor="middle"
                className="text-micro font-semibold"
                fill="var(--color-on-primary)"
              >
                {cursorTime}
              </text>
            </>
          )}
        </svg>
      )}
      {width > 0 &&
        rows.map(({ group, lane, child, y: ry, h }) => {
          const name = child ? (lane.name ?? "") : t(`roomHistory.group.${group.key}`);
          const expandable = !child && group.detail.length > 0;
          const isOpen = open.has(group.key);
          const ex =
            !child && lane.kind === "line" && !(phone && width < READOUT_MIN_W)
              ? windowExtremes(lane.points, from, end, lane.stepped)
              : null;
          // The name line: above the lane on a phone, in the label column otherwise.
          const boxTop = phone
            ? AXIS_TOP_H + ry - (child ? TOP_CHILD_LABEL : TOP_LABEL)
            : lane.kind === "band"
              ? ry + h / 2 - (child ? 8 : 10)
              : ry;
          const readName = (w: "min" | "max") =>
            ex
              ? t(w === "min" ? "roomHistory.lowestAt" : "roomHistory.highestAt", {
                  value: formatGroupValue(group.key, ex[w][1]),
                  time: timeWord(ex[w][0]),
                })
              : "";
          const readout = ex && (
            <span
              className={`inline-flex items-center text-micro tabular-nums ${
                phone
                  ? "flex-shrink-0 gap-x-1 text-text-tertiary"
                  : "max-w-full flex-wrap gap-x-2.5 text-text-secondary"
              }`}
            >
              {(["min", "max"] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  // A tap takes the cursor to the point.
                  title={readName(w)}
                  aria-label={readName(w)}
                  className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-sm px-0.5 hover:text-text hover:bg-border-light cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCursor(ex[w][0]);
                  }}
                >
                  {w === "min" ? (
                    <ArrowDown size={11} strokeWidth={1.5} />
                  ) : (
                    <ArrowUp size={11} strokeWidth={1.5} />
                  )}
                  {formatGroupValue(group.key, ex[w][1], true)}
                </button>
              ))}
            </span>
          );
          const chevron = (
            <ChevronRight
              size={14}
              strokeWidth={1.5}
              className={`flex-shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`}
            />
          );
          const title = expandable ? (
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={t("roomHistory.detailOf", { name, count: group.detail.length })}
              title={isOpen ? t("roomHistory.collapse") : t("roomHistory.detail")}
              className={`inline-flex max-w-full items-center rounded-sm text-text-secondary hover:text-text hover:bg-border-light cursor-pointer min-w-0 ${
                phone ? "gap-0.5 h-6 text-small" : "gap-1 -ml-1 pl-0.5 pr-1.5 h-5 text-caption"
              }`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleDetail(group.key);
              }}
            >
              {phone ? (
                <>
                  <span className="truncate">{name}</span>
                  {chevron}
                </>
              ) : (
                <>
                  {chevron}
                  <span className="truncate">{name}</span>
                  <span className="flex-shrink-0 rounded-full bg-border-light px-1.5 text-micro text-text-tertiary tabular-nums">
                    {group.detail.length}
                  </span>
                </>
              )}
            </button>
          ) : (
            <span
              className={`max-w-full truncate ${
                child
                  ? `text-micro text-text-tertiary ${phone ? "pl-3" : "pl-5"}`
                  : phone
                    ? "text-small text-text-secondary"
                    : `text-caption text-text-secondary ${anyDetail ? "pl-4" : ""}`
              }`}
            >
              {child && lane.zoneId ? (
                // Spec 235 — a sub-zone's line opens that sub-zone's history.
                <Link
                  to={`/home/${lane.zoneId}/history?group=${group.key}`}
                  className="hover:text-text hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  {name}
                </Link>
              ) : (
                name
              )}
            </span>
          );
          return (
            <div
              key={`l:${group.key}:${lane.id}`}
              className={`absolute flex ${phone ? "items-center gap-2" : "flex-col items-start gap-0.5"}`}
              style={{
                left: 0,
                top: boxTop,
                width: phone ? X1 : LW - 8,
                ...(phone && { height: child ? TOP_CHILD_LABEL : TOP_LABEL }),
              }}
              onMouseMove={(e) => e.stopPropagation()}
            >
              {title}
              {readout &&
                (phone ? readout : <span className={anyDetail ? "pl-4" : ""}>{readout}</span>)}
              {phone && !child && (
                <span className="ml-auto flex-shrink-0 text-lead font-semibold text-text tabular-nums whitespace-nowrap">
                  {cursorWord(t, group.key, groupReading(group, cursor, live, zoneData))}
                </span>
              )}
            </div>
          );
        })}
    </div>
  );
}

/**
 * The phone's time axis: on top of the lanes, and held under the top bar while
 * they scroll, so the time read is always on screen.
 */
function PhoneAxis({
  ticks,
  cursorX,
  cursorLabel,
  width,
}: {
  ticks: { x: number; label: string }[];
  cursorX: number;
  cursorLabel: string;
  width: number;
}) {
  // Rough half widths, at 12 px semibold with the chip's inset, and 11 px.
  const half = (text: string, char: number, inset: number) => (text.length * char) / 2 + inset;
  const chipHalf = half(cursorLabel, 7, 8);
  const place = (x: number, h: number) => Math.min(Math.max(x, h), width - h);
  const chipX = place(cursorX, chipHalf);
  return (
    <div
      className="sticky top-0 z-10 -mx-3 px-3 bg-surface rounded-t-md border-b border-border-light"
      style={{ height: AXIS_TOP_H }}
    >
      <div className="relative h-full tabular-nums whitespace-nowrap">
        {ticks.map(({ x, label }) => {
          const h = half(label, 6, 0);
          const at = place(x, h);
          if (Math.abs(at - chipX) < h + chipHalf + 4) return null;
          return (
            <span
              key={x}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-micro text-text-tertiary"
              style={{ left: at }}
            >
              {label}
            </span>
          );
        })}
        <span
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded-sm bg-primary-fill text-on-primary text-caption font-semibold"
          style={{ left: chipX }}
        >
          {cursorLabel}
        </span>
      </div>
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

/** Two or three round values inside [lo, hi], for a curve's gridlines. */
function niceTicks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 3;
  if (!(raw > 0)) return [];
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v < hi && out.length < 3; v += step) out.push(v);
  return out;
}

/** A label on a gridline, haloed so a curve passing by never hides it. */
function GridLabel({ x, y, text }: { x: number; y: number; text: string }) {
  return (
    <text
      x={x}
      y={y}
      className="fill-text-tertiary text-micro"
      style={{ paintOrder: "stroke", stroke: "var(--color-surface)", strokeWidth: 3 }}
    >
      {text}
    </text>
  );
}

function CurveLaneSvg({
  lane,
  y,
  h,
  xs,
  X0,
  X1,
  from,
  end,
  child,
  plain,
  groupKey,
  cursor,
}: LaneSvgProps & {
  lane: CurveLane;
  from: number;
  end: number;
  child: boolean;
  /** Phones: the curve and its setpoint alone (no fill, gridline or comfort band). */
  plain: boolean;
  groupKey: GroupKey;
  cursor: number | null;
}) {
  const { t } = useTranslation();
  const color = GROUP_COLOR[groupKey];
  // An hour of margin on the left (hourly means sit mid-hour); nothing past the data end.
  let pts = lane.points.filter((p) => p[0] >= from - 3_600_000 && p[0] <= end);
  if (!pts.length) {
    return (
      <text
        x={(X0 + X1) / 2}
        y={y + h / 2 + 4}
        textAnchor="middle"
        className="fill-text-tertiary text-micro"
      >
        {t("roomHistory.noData")}
      </text>
    );
  }
  // A stepped series (written on change) holds its value from the window start
  // to the data end.
  if (lane.stepped) {
    const before = stepValueAt(lane.points, from);
    pts = [
      ...(before !== null ? [[from, before] as Point] : []),
      ...pts.filter((p) => p[0] >= from),
      [end, pts[pts.length - 1][1]] as Point,
    ];
  }
  const f = lane.log ? (v: number) => Math.log10(Math.max(v, 1)) : (v: number) => v;
  const vals = [...pts, ...(lane.overlay ?? [])].map((p) => f(p[1]));
  // #1385 — scaled on the data alone: the comfort band is drawn only where it
  // falls inside, so a dry room's curve is not squeezed against the bottom.
  const [lo, hi] = curveRange(vals);
  const comfort = lane.comfort && !plain ? bandInRange(lane.comfort, [lo, hi]) : null;
  const ys = (v: number) => y + h - ((f(v) - lo) / (hi - lo)) * h;
  const cx = (tm: number) => r1(Math.min(Math.max(xs(tm), X0), X1));
  const path = (seg: Point[], stepped: boolean) =>
    seg
      .map((p, i) =>
        i === 0
          ? `M${cx(p[0])} ${r1(ys(p[1]))}`
          : stepped
            ? `L${cx(p[0])} ${r1(ys(seg[i - 1][1]))} L${cx(p[0])} ${r1(ys(p[1]))}`
            : `L${cx(p[0])} ${r1(ys(p[1]))}`,
      )
      .join(" ");
  const segments = lane.stepped ? [pts] : gapSplit(pts);
  const grid = plain
    ? []
    : lane.log
      ? [1, 10, 100, 1000, 10000].filter((g) => f(g) > lo && f(g) < hi)
      : child || h < 50
        ? []
        : niceTicks(lo, hi);
  const cursorValue = cursor !== null ? valueAtCursor(lane, cursor) : null;
  const extremes = windowExtremes(lane.points, from, end, lane.stepped);

  const overlay = !child && lane.overlay?.length ? lane.overlay : null;
  const setpointName = overlay
    ? t("roomHistory.setpoint", {
        value: formatGroupValue(groupKey, overlay[overlay.length - 1][1], true),
      })
    : "";
  const setpointSpot = (() => {
    if (!overlay) return null;
    const last = overlay[overlay.length - 1];
    if (!plain) {
      // At the right end; under the line when it runs near the lane top (the name line sits above).
      const sy = r1(ys(last[1]));
      return { right: cx(end) - 10, baseline: sy - y < 14 ? sy + 11 : sy - 4 };
    }
    // Phones: on the current setpoint's own stretch, wherever the curve leaves room.
    const px = (p: Point): Point => [xs(p[0]), ys(p[1])];
    const since = [...overlay].reverse().find((p) => p[1] !== last[1]);
    const start = since ? overlay[overlay.indexOf(since) + 1][0] : from;
    return freeLabelSpot(
      pts.map(px),
      overlay.map(px),
      { left: cx(start) + 4, right: cx(end) - 4, top: y, bottom: y + h },
      setpointName.length * 5.8,
    );
  })();

  return (
    <g>
      {comfort && (
        <rect
          x={X0}
          y={ys(comfort[1])}
          width={X1 - X0}
          height={ys(comfort[0]) - ys(comfort[1])}
          fill="var(--color-success)"
          opacity={0.09}
        />
      )}
      {grid.map((g) => (
        <line
          key={g}
          x1={X0}
          x2={X1}
          y1={ys(g)}
          y2={ys(g)}
          stroke="var(--color-border)"
          strokeDasharray="2 3"
        />
      ))}
      {segments.map((seg, i) => {
        const d = path(seg, !!lane.stepped);
        const first = cx(seg[0][0]);
        const last = cx(seg[seg.length - 1][0]);
        return (
          <g key={i}>
            {!plain && (
              <path d={`${d} L${last} ${y + h} L${first} ${y + h} Z`} fill={color} opacity={0.1} />
            )}
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={child ? 1.2 : plain ? 2 : 1.6}
              strokeLinejoin="round"
              opacity={child ? 0.75 : 1}
            />
          </g>
        );
      })}
      {lane.overlay && lane.overlay.length > 0 && (
        <path
          d={path([...lane.overlay, [end, lane.overlay[lane.overlay.length - 1][1]]], true)}
          fill="none"
          stroke={color}
          strokeWidth={1.2}
          strokeDasharray="4 3"
          opacity={0.65}
        />
      )}
      {/* Named, so the dashed line is not read as a min. */}
      {setpointSpot && (
        <text
          x={setpointSpot.right}
          y={setpointSpot.baseline}
          textAnchor="end"
          className="text-micro"
          style={{
            fill: color,
            paintOrder: "stroke",
            stroke: "var(--color-surface)",
            strokeWidth: 3,
          }}
        >
          {setpointName}
        </text>
      )}
      {grid.map((g) => (
        <GridLabel
          key={g}
          x={X0 + 4}
          y={ys(g) - 3}
          text={lane.log ? formatNumber(g) : formatGroupValue(groupKey, g, true)}
        />
      ))}
      {/* The window's lowest and highest points; their values sit by the lane's name. */}
      {!child &&
        extremes &&
        (["max", "min"] as const).map((which) => {
          const [tm, v] = extremes[which];
          const px = cx(tm);
          const py = r1(ys(v));
          return (
            <circle
              key={which}
              cx={px}
              cy={py}
              r={2.6}
              fill="var(--color-surface)"
              stroke={color}
              strokeWidth={1.4}
            />
          );
        })}
      {cursorValue && cursorValue.kind === "number" && (
        <circle
          cx={cx(cursor!)}
          cy={ys(cursorValue.value)}
          r={3.5}
          fill={color}
          stroke="var(--color-surface)"
          strokeWidth={1.5}
        />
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
  end,
  plain,
}: LaneSvgProps & { lane: CurveLane; end: number; plain: boolean }) {
  const pts = lane.points.filter((p) => p[0] <= end);
  if (!pts.length) return null;
  const all = [...pts, [end, pts[pts.length - 1][1]] as Point];
  const sy = (v: number) => y + h - (v / 100) * (h - 4);
  let d = "";
  for (let i = 0; i < all.length - 1; i++) {
    const a = Math.max(xs(all[i][0]), X0);
    const b = Math.min(xs(all[i + 1][0]), X1);
    d += `${i ? "L" : "M"}${r1(a)} ${r1(sy(all[i][1]))} L${r1(b)} ${r1(sy(all[i][1]))} `;
  }
  const xEnd = Math.min(xs(end), X1);
  const xStart = Math.max(xs(all[0][0]), X0);
  return (
    <g>
      {!plain && (
        <path
          d={`${d} L${r1(xEnd)} ${y + h} L${r1(xStart)} ${y + h} Z`}
          fill="var(--color-room-shutter)"
          opacity={0.18}
        />
      )}
      <path d={d} fill="none" stroke="var(--color-room-shutter)" strokeWidth={plain ? 2 : 1.5} />
    </g>
  );
}

/** Rough width of an 11 px label, with its 6 px inset on each side. */
const fits = (text: string, w: number) => text.length * 6.2 + 12 <= w;
/** The mode, with the setpoint when there is room and the mode does not carry its own. */
function label(word: string, sp: number | null, w: number): string {
  if (sp === null || word.includes("°")) return word;
  const full = `${word} ${formatGroupValue("temp", sp, true)}`;
  return fits(full, w) ? full : word;
}

function BandLaneSvg({
  lane,
  y,
  h,
  xs,
  X0,
  X1,
  child,
  groupKey,
  setpoint,
}: LaneSvgProps & {
  lane: BandLane;
  child: boolean;
  groupKey: GroupKey;
  setpoint?: Point[];
}) {
  const { t } = useTranslation();
  const heating = groupKey === "heating";
  return (
    <g>
      {lane.segments.map((g) => {
        if (g.level === "empty") return null;
        const xa = Math.max(xs(g.from), X0);
        const xb = Math.max(Math.min(xs(g.to), X1), xa + 1.5);
        const w = xb - xa;
        if (heating) {
          const eco = g.level === "light";
          const sp = setpoint ? stepValueAt(setpoint, g.from) : null;
          const word = t(`controls.heater.${g.state}`);
          return (
            <g key={g.from}>
              <rect
                x={xa + 0.5}
                y={y}
                width={Math.max(w - 1, 1)}
                height={h}
                rx={3}
                fill={eco ? "var(--color-room-eco-bg)" : "var(--color-room-comfort-bg)"}
              />
              {!child && h >= 16 && fits(label(word, sp, w), w) && (
                <text
                  x={xa + 6}
                  y={y + h / 2 + 4}
                  className="text-micro"
                  fill={eco ? "var(--color-room-eco-ink)" : "var(--color-room-comfort-ink)"}
                >
                  {label(word, sp, w)}
                </text>
              )}
            </g>
          );
        }
        return (
          <rect
            key={g.from}
            x={xa}
            y={y}
            width={w}
            height={h}
            rx={2}
            fill={GROUP_COLOR[groupKey]}
            opacity={child ? 0.6 : 0.85}
          />
        );
      })}
    </g>
  );
}
