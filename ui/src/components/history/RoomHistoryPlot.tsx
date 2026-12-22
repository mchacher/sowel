import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import {
  CURVE_RULE,
  GROUP_COLOR,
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
 * on top, bands below, one cursor across every lane. Custom SVG (bands and one
 * cursor across lanes do not fit Recharts' model).
 *
 * Each lane carries its own value at the cursor (amended 2026-12-22: there are
 * no tiles), on the name line above it, so the plot takes the full width.
 * The time axis sits on top and stays there while the lanes scroll. Nothing is
 * written over a curve but the setpoint's name, where the curve leaves room;
 * the scale has its own gutter on the right.
 */
interface RoomHistoryPlotProps {
  groups: LaneGroup[];
  /** Below lg: lower curves, no scale, values at the right end of the name line. */
  compact: boolean;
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
  /** Day ticks (7 d): labelled with the weekday, cut at local midnight. */
  dayTicks: boolean;
  /** The cursor's time, always set (the page opens it on `end`). */
  cursor: number;
  onCursor: (t: number) => void;
}

/** One decimal for SVG coordinates (not a displayed number). */
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Curve heights, before the room's scale. */
const CURVE_H = 60;
const TEMP_H = 104;
const FEW_SCALE = 1.5;
/** The same, compact. */
const COMPACT_CURVE_H = 46;
const COMPACT_TEMP_H = 72;
const COMPACT_FEW_SCALE = 1.8;
const STEP_H = 36;
const HEAT_H = 22;
const BAND_H = 16;
/** Height of the name line of a lane, and of a detail lane. */
const NAME_H = 26;
const CHILD_NAME_H = 20;
/** The scale's gutter, on the right (from lg). */
const SCALE_GUTTER = 52;
/** From lg the values line up: the width kept for the names before them. */
const NAME_W = 112;
/** The same with a detail open, whose names are the installer's. */
const NAME_MAX_W = 240;
/** Below this plot width the lowest and highest values leave the name line. */
const READOUT_MIN_W = 290;
/** Below this plot width, a tick every 6 h rather than 3, and weekdays without their number. */
const WIDE_PLOT = 520;
/** The time axis, on top of the lanes. */
const AXIS_H = 34;

export function RoomHistoryPlot(props: RoomHistoryPlotProps) {
  const { groups, compact, live, zoneData, open, onToggleDetail, from, to, end, nights } = props;
  const { dayTicks, cursor, onCursor } = props;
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

  const X0 = 0;
  const X1 = Math.max(width - (compact ? 2 : SCALE_GUTTER), 10);
  const wide = X1 >= WIDE_PLOT;
  const xs = (tm: number) => X0 + ((tm - from) / (to - from)) * (X1 - X0);
  // A room with few groups gets taller curves.
  const few = groups.length <= 3;
  const curveH = (key: GroupKey) => {
    const temp = compact ? COMPACT_TEMP_H : TEMP_H;
    const other = compact ? COMPACT_CURVE_H : CURVE_H;
    return (key === "temp" ? temp : other) * (few ? (compact ? COMPACT_FEW_SCALE : FEW_SCALE) : 1);
  };

  // The temperature group's setpoint, written in the heating band's segments.
  const tempGroup = groups.find((g) => g.key === "temp");
  const setpoint =
    tempGroup && tempGroup.aggregate.kind === "line" ? tempGroup.aggregate.overlay : undefined;

  // ── Rows ───────────────────────────────────────────────────
  interface Row {
    group: LaneGroup;
    lane: Lane;
    child: boolean;
    /** Top of the lane's own drawing (under its name line). */
    y: number;
    h: number;
  }
  const gap = compact ? 10 : 16;
  const rows: Row[] = [];
  let y = 8;
  for (const group of groups) {
    const lanes: { lane: Lane; child: boolean }[] = [{ lane: group.aggregate, child: false }];
    if (open.has(group.key)) for (const d of group.detail) lanes.push({ lane: d, child: true });
    lanes.forEach(({ lane, child }) => {
      let h: number;
      if (lane.kind === "line") h = Math.round(curveH(group.key) * (child ? 0.5 : 1));
      else if (lane.kind === "step") h = Math.round(STEP_H * (child ? 0.5 : few ? 1.4 : 1));
      else h = child ? 10 : group.key === "heating" ? HEAT_H : BAND_H;
      y += child ? CHILD_NAME_H : NAME_H;
      rows.push({ group, lane, child, y, h });
      y += h + (child ? 6 : 0);
    });
    y += gap;
  }
  const svgH = y - gap + 4;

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
    const stepH = wide ? 3 : 6;
    while (d.getTime() <= from || d.getHours() % stepH !== 0) d.setHours(d.getHours() + 1);
    for (; d.getTime() < to; d.setHours(d.getHours() + stepH)) ticks.push(d.getTime());
  }
  const tickLabel = (tm: number) =>
    dayTicks
      ? // Seven « mer. 16 » do not fit a phone; the weekday is enough over seven days.
        new Date(tm).toLocaleDateString(currentLocale(), {
          weekday: "short",
          ...(wide && { day: "numeric" }),
        })
      : formatClockTime(tm).replace(/:00$/, " h");

  // ── Cursor ─────────────────────────────────────────────────
  const cx = xs(cursor);
  const onMove = (clientX: number) => {
    const r = hostRef.current?.getBoundingClientRect();
    if (!r) return;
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
  /** The rule the value follows when several equipments make it. */
  const subLine = (g: LaneGroup): string => {
    if (g.count < 2) return "";
    // Counted in series, not detail lines (one per sub-zone under a parent, spec 235).
    return t(`roomHistory.${CURVE_RULE[g.key] ?? "mean"}Of`, { count: g.count });
  };

  // One width for the page, so every value stays in line when a detail opens.
  const nameWidth = Math.min(
    Math.max(
      NAME_W,
      ...groups
        .filter((g) => open.has(g.key))
        .flatMap((g) => g.detail.map((d) => Math.round((d.name ?? "").length * 6.6) + 20)),
    ),
    NAME_MAX_W,
  );

  // Two sizes on a name line from lg, the name and its value alike; below lg the
  // value alone is larger, it is read at arm's length.
  const nameSize = compact ? "text-small" : "text-body";
  const noteSize = compact ? "text-micro" : "text-caption";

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
      {width > 0 && (
        <TimeAxis
          ticks={ticks.map((tm) => ({ x: xs(tm), label: tickLabel(tm) }))}
          cursorX={cx}
          cursorLabel={cursorTime}
          left={X0}
          right={X1}
        />
      )}
      {width > 0 && (
        <svg
          width={width}
          height={svgH}
          viewBox={`0 0 ${width} ${svgH}`}
          className="block overflow-visible"
        >
          {rows.map((row) => {
            const { group, lane, child, y: ry, h } = row;
            return (
              <g key={`${group.key}:${lane.id}`}>
                {nightRects.map((n) => (
                  <rect
                    key={n.key}
                    x={n.x}
                    y={ry}
                    width={n.width}
                    height={h}
                    fill="var(--color-room-night)"
                  />
                ))}
                {/* The cursor stays inside the lanes, off the names; under a curve, so its
                    dot stays whole, over a band, which would hide it. */}
                {lane.kind === "line" && cursorLine(ry, ry + h)}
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
                    // The detail's lanes share one scale: 19° and 23° must not look alike.
                    siblings={child ? group.detail : undefined}
                    scale={!compact}
                    groupKey={group.key}
                    cursor={child ? null : cursor}
                  />
                )}
                {lane.kind === "step" && (
                  <StepLaneSvg lane={lane} y={ry} h={h} xs={xs} X0={X0} X1={X1} end={end} />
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
                {lane.kind !== "line" && cursorLine(ry, ry + h)}
              </g>
            );
          })}
        </svg>
      )}
      {width > 0 &&
        rows.map(({ group, lane, child, y: ry }) => {
          const name = child ? (lane.name ?? "") : t(`roomHistory.group.${group.key}`);
          const expandable = !child && group.detail.length > 0;
          const isOpen = open.has(group.key);
          const ex =
            !child && lane.kind === "line" && !(compact && width < READOUT_MIN_W)
              ? windowExtremes(lane.points, from, end, lane.stepped)
              : null;
          // The name line, above the lane.
          const nameH = child ? CHILD_NAME_H : NAME_H;
          const boxTop = AXIS_H + ry - nameH;
          const readName = (w: "min" | "max") =>
            ex
              ? t(w === "min" ? "roomHistory.lowestAt" : "roomHistory.highestAt", {
                  value: formatGroupValue(group.key, ex[w][1]),
                  time: timeWord(ex[w][0]),
                })
              : "";
          const readout = ex && (
            <span
              className={`inline-flex flex-shrink-0 items-center gap-x-1 ${noteSize} text-text-tertiary tabular-nums`}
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
              className={`inline-flex max-w-full items-center gap-0.5 h-6 rounded-sm ${nameSize} text-text-secondary hover:text-text hover:bg-border-light cursor-pointer min-w-0`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleDetail(group.key);
              }}
            >
              <span className="truncate">{name}</span>
              {chevron}
            </button>
          ) : (
            <span
              className={`max-w-full truncate ${
                child ? `${noteSize} text-text-tertiary pl-3` : `${nameSize} text-text-secondary`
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
          const value = (
            <span
              className={`flex-shrink-0 tabular-nums whitespace-nowrap ${compact ? "ml-auto" : ""} ${
                child
                  ? `${noteSize} text-text-secondary`
                  : `font-semibold text-text ${compact ? "text-lead" : nameSize}`
              }`}
            >
              {cursorWord(
                t,
                group.key,
                child ? valueAtCursor(lane, cursor) : groupReading(group, cursor, live, zoneData),
              )}
            </span>
          );
          return (
            <div
              key={`l:${group.key}:${lane.id}`}
              className={`absolute flex gap-2 ${compact ? "items-center" : "items-baseline"}`}
              style={{ left: 0, top: boxTop, width: X1, height: nameH }}
              onMouseMove={(e) => e.stopPropagation()}
            >
              {compact ? (
                <>
                  {title}
                  {readout}
                  {value}
                </>
              ) : (
                <>
                  <span className="flex-shrink-0 flex" style={{ width: nameWidth }}>
                    {title}
                  </span>
                  {value}
                  {readout && <span className="ml-2">{readout}</span>}
                  {!child && lane.kind !== "band" && (
                    <span className="ml-1 text-caption text-text-tertiary whitespace-nowrap">
                      {subLine(group)}
                    </span>
                  )}
                </>
              )}
            </div>
          );
        })}
    </div>
  );
}

/**
 * The time axis: on top of the lanes, and held under the top bar while they
 * scroll, so the time read is always on screen.
 */
function TimeAxis({
  ticks,
  cursorX,
  cursorLabel,
  left,
  right,
}: {
  ticks: { x: number; label: string }[];
  cursorX: number;
  cursorLabel: string;
  /** The plot's ends, which no label passes. */
  left: number;
  right: number;
}) {
  // Rough half widths, at 12 px semibold with the chip's inset, and 11 px.
  const half = (text: string, char: number, inset: number) => (text.length * char) / 2 + inset;
  const chipHalf = half(cursorLabel, 7, 8);
  const place = (x: number, h: number) => Math.min(Math.max(x, left + h), right - h);
  const chipX = place(cursorX, chipHalf);
  return (
    <div
      className="sticky top-0 z-10 -mx-3 px-3 lg:-mx-4 lg:px-4 bg-surface rounded-t-md border-b border-border-light"
      style={{ height: AXIS_H }}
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
  siblings,
  scale,
  groupKey,
  cursor,
}: LaneSvgProps & {
  lane: CurveLane;
  from: number;
  end: number;
  child: boolean;
  /** The lanes this one is scaled with, when it is compared to them. */
  siblings?: Lane[];
  /** Gridlines, with their values in the gutter on the right. */
  scale: boolean;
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
  const scaled = siblings
    ? siblings.flatMap((l) =>
        l.kind === "band" ? [] : l.points.filter((p) => p[0] >= from && p[0] <= end),
      )
    : [...pts, ...(lane.overlay ?? [])];
  const vals = [...pts, ...scaled].map((p) => f(p[1]));
  // #1385 — scaled on the data alone.
  const [lo, hi] = curveRange(vals);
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
  const grid =
    !scale || child
      ? []
      : lane.log
        ? [1, 10, 100, 1000, 10000].filter((g) => f(g) > lo && f(g) < hi)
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
    // On the current setpoint's own stretch, wherever the curve leaves room.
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
      {grid.map((g) => (
        <line key={g} x1={X0} x2={X1} y1={ys(g)} y2={ys(g)} stroke="var(--color-border-light)" />
      ))}
      {segments.map((seg, i) => {
        const d = path(seg, !!lane.stepped);
        return (
          <g key={i}>
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={child ? 1.2 : 2}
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
        <text key={g} x={X1 + 8} y={ys(g) + 4} className="fill-text-tertiary text-micro">
          {lane.log ? formatNumber(g) : formatGroupValue(groupKey, g, true)}
        </text>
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
}: LaneSvgProps & { lane: CurveLane; end: number }) {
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
  return (
    <g>
      <path d={d} fill="none" stroke="var(--color-room-shutter)" strokeWidth={2} />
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
