/**
 * Spec 231 — the room history sheet's lanes, pure.
 *
 * Every series of the zone falls in a group (T°, RH, Lux…). Each group draws
 * one aggregated lane by default, computed with the zone's own rules (mean,
 * OR, sum, warmest heater mode…), and keeps one lane per equipment for its
 * « Detail ». No i18n here: lanes carry keys, the component words them.
 */
import type { ZoneAggregatedData, ZoneHistoryResult, ZoneHistorySeries } from "../../types";
import { findDataByCategory } from "../../lib/binding-lookup";
import { PILOT_WIRE_MODES } from "../../lib/heater-contract";
import { OPERATION_MODE_VALUES } from "../../lib/thermostat-contract";

export type GroupKey =
  | "temp"
  | "hum"
  | "lux"
  | "co2"
  | "power"
  | "presence"
  | "climate"
  | "lights"
  | "openings"
  | "shutters";

/** Spec §Lanes order. The first five are curves, the rest states. */
export const GROUP_ORDER: readonly GroupKey[] = [
  "temp",
  "hum",
  "lux",
  "co2",
  "power",
  "presence",
  "climate",
  "lights",
  "openings",
  "shutters",
];
const CURVE_GROUPS: ReadonlySet<GroupKey> = new Set(["temp", "hum", "lux", "co2", "power"]);

export type Point = [number, number];

/** How a band segment is filled: full (on, comfort, motion, open), light (eco), empty. */
export type BandLevel = "full" | "light" | "empty";

/** A state word key: motion, calm, on, off, open, closed, or a pilot-wire mode. */
export type BandState = string;

export interface BandSegment {
  from: number;
  to: number;
  level: BandLevel;
  state: BandState;
}

export interface CurveLane {
  kind: "line" | "step";
  id: string;
  /** Equipment name on a detail lane, null on the group's aggregate. */
  name: string | null;
  /** Spec 235 — on a sub-zone's detail line, the sub-zone it opens. */
  zoneId?: string;
  points: Point[];
  /** Thermostat and heater setpoints, dashed over the temperature. */
  overlay?: Point[];
  unit: string | null;
  decimals: number;
  log?: boolean;
  /** Spec 232 — holds its last value until the next point (a series written on change only). */
  stepped?: boolean;
}

export interface BandLane {
  kind: "band";
  id: string;
  name: string | null;
  /** Spec 235 — on a sub-zone's detail line, the sub-zone it opens. */
  zoneId?: string;
  segments: BandSegment[];
  /** First time a state is known; before it the lane is hatched. Null: no state at all. */
  firstKnown: number | null;
  /** On an aggregate, its members, read at the cursor for « 2 on ». */
  members?: BandLane[];
}

export type Lane = CurveLane | BandLane;

export interface LaneGroup {
  key: GroupKey;
  aggregate: Lane;
  /** One lane per equipment (per sub-zone under a parent, spec 235); empty when there is a single one. */
  detail: Lane[];
  /** Spec 235 — how many series the aggregate is computed over (« mean of N »). */
  count: number;
}

// ============================================================
// Grouping
// ============================================================

export function groupOf(s: Pick<ZoneHistorySeries, "category" | "equipmentType">): GroupKey | null {
  switch (s.category) {
    case "temperature":
    case "setpoint":
      return "temp";
    case "humidity":
      return "hum";
    case "luminosity":
      return "lux";
    case "co2":
      return "co2";
    case "power":
      return "power";
    case "motion":
      return "presence";
    case "pilot_wire_mode":
    case "operation_mode":
      return "climate";
    case "on_off_state":
      return s.equipmentType === "heater" || s.equipmentType === "thermostat"
        ? "climate"
        : "lights";
    case "contact_door":
    case "contact_window":
      return "openings";
    case "shutter_position":
      return "shutters";
    default:
      return null;
  }
}

const toPoints = (s: ZoneHistorySeries): Point[] =>
  s.points.map((p) => [Date.parse(p.time), p.value] as Point).sort((a, b) => a[0] - b[0]);

// ============================================================
// Bands
// ============================================================

const RUNNING_MODES = new Set(["comfort", "comfort_minus_1", "comfort_minus_2"]);

/** The state word and fill of one recorded value of a band series. */
export function bandStateOf(
  s: ZoneHistorySeries,
  value: number,
): { state: BandState; level: BandLevel } {
  switch (groupOf(s)) {
    case "presence":
      return value >= 1 ? { state: "motion", level: "full" } : { state: "calm", level: "empty" };
    case "openings":
      // A contact reads true when closed: 0 is open (zone aggregator rule).
      return value >= 1 ? { state: "closed", level: "empty" } : { state: "open", level: "full" };
    case "lights":
      return value >= 1 ? { state: "on", level: "full" } : { state: "off", level: "empty" };
    case "climate": {
      let mode: string;
      if (s.category === "pilot_wire_mode") {
        const values = s.enumValues && s.enumValues.length > 2 ? s.enumValues : PILOT_WIRE_MODES;
        mode = values[Math.round(value)] ?? "off";
      } else {
        // A relay on the pilot wire: ON is eco, OFF is comfort (spec 217).
        mode = value >= 1 ? "eco" : "comfort";
      }
      const level: BandLevel = RUNNING_MODES.has(mode)
        ? "full"
        : mode === "eco"
          ? "light"
          : "empty";
      return { state: mode, level };
    }
    default:
      return { state: value >= 1 ? "on" : "off", level: value >= 1 ? "full" : "empty" };
  }
}

/**
 * Segments of a stepped series: each recorded state holds until the next one.
 * The API carries the state at the window start and extends the last one to
 * min(to, now), so the last point closes the band. `firstKnown` is the first
 * point: a series that started recording inside the window is hatched before.
 */
export function bandIntervals(s: ZoneHistorySeries): {
  segments: BandSegment[];
  firstKnown: number | null;
} {
  const pts = toPoints(s);
  const segments: BandSegment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i + 1][0] <= pts[i][0]) continue;
    const { state, level } = bandStateOf(s, pts[i][1]);
    const last = segments[segments.length - 1];
    if (last && last.state === state && last.to === pts[i][0]) last.to = pts[i + 1][0];
    else segments.push({ from: pts[i][0], to: pts[i + 1][0], level, state });
  }
  return { segments, firstKnown: pts.length ? pts[0][0] : null };
}

function segmentAt(lane: BandLane, t: number): BandSegment | null {
  return lane.segments.find((g) => t >= g.from && t < g.to) ?? null;
}

/**
 * The segment a reading at `t` falls in. The last segment ends at the data end
 * (min(to, now)), exclusive: a cursor parked there reads it too (spec 232).
 */
function segmentRead(lane: BandLane, t: number): BandSegment | null {
  const seg = segmentAt(lane, t);
  if (seg) return seg;
  const last = lane.segments[lane.segments.length - 1];
  return last && t >= last.to ? last : null;
}

/**
 * One thermostat's band (#1381): its run state says when it runs, its mode what
 * it does then. A mode with no run state beside it (a radiator valve) runs as
 * long as it is not `off`. No mode at all is a stove, which only heats; a mode
 * known to exist but not recorded yet leaves « running » alone.
 */
function thermostatIntervals(
  state: ZoneHistorySeries | undefined,
  mode: ZoneHistorySeries | undefined,
): Pick<BandLane, "segments" | "firstKnown"> {
  const values = mode?.enumValues?.length ? mode.enumValues : OPERATION_MODE_VALUES;
  const modePts = mode ? toPoints(mode) : [];
  const modeAt = (t: number): string | null => {
    const v = stepValueAt(modePts, t);
    return v === null ? null : (values[Math.round(v)] ?? null);
  };
  const runs = toPoints((state ?? mode)!);
  const end = runs.length ? runs[runs.length - 1][0] : 0;
  const cuts = [...new Set([...runs, ...modePts].map((p) => p[0]))]
    .filter((t) => runs.length > 0 && t >= runs[0][0] && t <= end)
    .sort((a, b) => a - b);
  const segments: BandSegment[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const at = modeAt(cuts[i]);
    const running = state ? (stepValueAt(runs, cuts[i]) ?? 0) >= 1 : at !== null && at !== "off";
    const word = !running ? "off" : !mode ? "heat" : at === null || at === "off" ? "on" : at;
    const last = segments[segments.length - 1];
    if (last && last.state === word) last.to = cuts[i + 1];
    else
      segments.push({
        from: cuts[i],
        to: cuts[i + 1],
        level: running ? "full" : "empty",
        state: word,
      });
  }
  return { segments, firstKnown: runs.length ? runs[0][0] : null };
}

/** The bands of a group, one per series; a thermostat's run state and mode make one. */
function bandLanes(series: ZoneHistorySeries[]): { s: ZoneHistorySeries; lane: BandLane }[] {
  const out: { s: ZoneHistorySeries; lane: BandLane }[] = [];
  const seen = new Set<string>();
  for (const s of series) {
    const thermostat = s.equipmentType === "thermostat" && groupOf(s) === "climate";
    if (thermostat && seen.has(s.equipmentId)) continue;
    let band: Pick<BandLane, "segments" | "firstKnown">;
    if (thermostat) {
      seen.add(s.equipmentId);
      const own = series.filter((x) => x.equipmentId === s.equipmentId);
      band = thermostatIntervals(
        findDataByCategory(own, ["on_off_state"]),
        findDataByCategory(own, ["operation_mode"]),
      );
    } else band = bandIntervals(s);
    out.push({
      s,
      lane: { kind: "band", id: `${s.equipmentId}:${s.alias}`, name: s.equipmentName, ...band },
    });
  }
  return out;
}

/** What a climate segment is painted as: it warms the room, cools it, or neither for sure. */
export type ClimateTone = "warm" | "cool" | "neutral";

export function climateTone(state: BandState): ClimateTone {
  if (state === "heat" || RUNNING_MODES.has(state)) return "warm";
  return state === "cool" ? "cool" : "neutral";
}

const LEVEL_RANK: Record<BandLevel, number> = { full: 2, light: 1, empty: 0 };
/** Warmest heater mode first, then a running thermostat, then the modes that hold back. */
const CLIMATE_ORDER: readonly string[] = [
  ...PILOT_WIRE_MODES.filter((m) => RUNNING_MODES.has(m)),
  "heat",
  "cool",
  "auto",
  "dry",
  "fan",
  "on",
  ...PILOT_WIRE_MODES.filter((m) => !RUNNING_MODES.has(m)),
];
const MODE_RANK = (state: string) => {
  const i = CLIMATE_ORDER.indexOf(state);
  return i < 0 ? CLIMATE_ORDER.indexOf("on") : i; // a maker's own mode runs too
};

/**
 * The group's band: OR for presence, lights and openings; the warmest mode
 * for the climate. Recomputed on every member boundary.
 */
export function aggregateBands(key: GroupKey, members: BandLane[]): BandLane {
  const cuts = [...new Set(members.flatMap((m) => m.segments.flatMap((g) => [g.from, g.to])))].sort(
    (a, b) => a - b,
  );
  const segments: BandSegment[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const t = cuts[i];
    const states = members.map((m) => segmentAt(m, t)).filter((g): g is BandSegment => g !== null);
    if (!states.length) continue;
    let pick: BandSegment;
    if (key === "climate") {
      pick = states.reduce((a, b) => (MODE_RANK(b.state) < MODE_RANK(a.state) ? b : a));
    } else {
      pick = states.reduce((a, b) => (LEVEL_RANK[b.level] > LEVEL_RANK[a.level] ? b : a));
    }
    const last = segments[segments.length - 1];
    if (last && last.state === pick.state && last.to === t) last.to = cuts[i + 1];
    else segments.push({ from: t, to: cuts[i + 1], level: pick.level, state: pick.state });
  }
  const known = members.map((m) => m.firstKnown).filter((x): x is number => x !== null);
  return {
    kind: "band",
    id: `agg:${key}`,
    name: null,
    segments,
    firstKnown: known.length ? Math.min(...known) : null,
    members,
  };
}

// ============================================================
// Curves
// ============================================================

export type CurveRule = "mean" | "sum" | "max";

export const CURVE_RULE: Partial<Record<GroupKey, CurveRule>> = {
  temp: "mean",
  hum: "mean",
  lux: "mean",
  co2: "max", // the worst reading is the one that matters
  power: "sum",
};

/**
 * Combine several curves on a common grid: each series is bucketed (mean in
 * the bucket), then the buckets are combined with `rule`. A series with no
 * point in a bucket holds its last value there; before its first point it is
 * left out.
 */
export function aggregateCurves(series: Point[][], rule: CurveRule, bucketMs: number): Point[] {
  if (series.length === 1) return series[0];
  // Each series' mean per bucket.
  const own = series.map((pts) => {
    const m = new Map<number, { sum: number; n: number }>();
    for (const [t, v] of pts) {
      const b = Math.floor(t / bucketMs) * bucketMs;
      const cur = m.get(b) ?? { sum: 0, n: 0 };
      cur.sum += v;
      cur.n += 1;
      m.set(b, cur);
    }
    return m;
  });
  const buckets = [...new Set(own.flatMap((m) => [...m.keys()]))].sort((a, b) => a - b);
  // A series only writes on change (deadband, intervals): between two points
  // it holds its last value, so it is carried into the buckets it skipped.
  const held: (number | null)[] = series.map(() => null);
  const out: Point[] = [];
  for (const b of buckets) {
    own.forEach((m, i) => {
      const cur = m.get(b);
      if (cur) held[i] = cur.sum / cur.n;
    });
    const vals = held.filter((v): v is number => v !== null);
    const v =
      rule === "sum"
        ? vals.reduce((x, y) => x + y, 0)
        : rule === "max"
          ? Math.max(...vals)
          : vals.reduce((x, y) => x + y, 0) / vals.length;
    out.push([b + bucketMs / 2, v]);
  }
  return out;
}

/** Stepped curves (shutters): the mean of the members' current values at every change. */
export function aggregateSteps(series: Point[][]): Point[] {
  if (series.length === 1) return series[0];
  const cuts = [...new Set(series.flatMap((s) => s.map((p) => p[0])))].sort((a, b) => a - b);
  const out: Point[] = [];
  for (const t of cuts) {
    const vals = series.map((s) => stepValueAt(s, t)).filter((v): v is number => v !== null);
    if (vals.length) out.push([t, vals.reduce((a, b) => a + b, 0) / vals.length]);
  }
  return out;
}

/** The value a stepped series holds at `t`, null before its first point. */
export function stepValueAt(pts: Point[], t: number): number | null {
  let v: number | null = null;
  for (const [x, y] of pts) {
    if (x > t) break;
    v = y;
  }
  return v;
}

const DECIMALS: Partial<Record<GroupKey, number>> = { temp: 1 };

// ============================================================
// Building the sheet
// ============================================================

/** Spec 235 — the detail line a series belongs to (its equipment, or a sub-zone). */
export interface DetailLine {
  id: string;
  name: string;
  zoneId?: string;
  /** Display order: the zone's own equipments first, then the sub-zones in tree order. */
  order?: number;
}

export type DetailOf = (s: ZoneHistorySeries) => DetailLine;

/**
 * Spec 235 — fold per-series detail lanes into detail lines: one per sub-zone
 * (its members computed with the group's rule), one per series of the zone's
 * own equipments. A line with one member keeps that member's drawing.
 */
function foldDetail<L extends Lane>(
  pairs: { s: ZoneHistorySeries; lane: L }[],
  detailOf: DetailOf | undefined,
  merge: (members: L[]) => L,
): Lane[] {
  if (!detailOf) return pairs.map((p) => p.lane);
  const lines = new Map<string, { line: DetailLine; members: L[] }>();
  for (const { s, lane } of pairs) {
    const line = detailOf(s);
    const entry = lines.get(line.id) ?? { line, members: [] };
    entry.members.push(lane);
    lines.set(line.id, entry);
  }
  return [...lines.values()]
    .sort((a, b) => (a.line.order ?? -1) - (b.line.order ?? -1))
    .map(({ line, members }) => ({
      ...(members.length === 1 ? members[0] : merge(members)),
      id: `detail:${line.id}`,
      name: line.name,
      ...(line.zoneId !== undefined && { zoneId: line.zoneId }),
    }));
}

/**
 * The page's groups, in the spec's order, the highlighted group first. Groups
 * with no series are not returned.
 * `detailOf` (spec 235) groups the detail lines by sub-zone; without it, one
 * line per series.
 */
export function buildRoomLanes(
  result: ZoneHistoryResult,
  highlight: GroupKey | null,
  detailOf?: DetailOf,
): LaneGroup[] {
  const bucketMs = result.resolution === "raw" ? 5 * 60_000 : 3_600_000;
  const byGroup = new Map<GroupKey, ZoneHistorySeries[]>();
  for (const s of result.series) {
    const g = groupOf(s);
    if (!g) continue;
    const list = byGroup.get(g) ?? [];
    list.push(s);
    byGroup.set(g, list);
  }

  const groups: LaneGroup[] = [];
  for (const key of GROUP_ORDER) {
    const series = byGroup.get(key);
    if (!series) continue;

    if (CURVE_GROUPS.has(key)) {
      const measures = series.filter((s) => s.category !== "setpoint");
      // Spec 235 — the zone's own setpoints only: under a parent zone, a mean of
      // every room's setpoint would be a number no thermostat holds.
      const setpoints = series.filter(
        (s) => s.category === "setpoint" && s.zoneId === result.zoneId,
      );
      if (!measures.length) continue; // a setpoint alone has nothing to sit on
      const unit = measures[0].unit;
      const decimals = DECIMALS[key] ?? 0;
      const detail: CurveLane[] = measures.map((s) => ({
        kind: "line",
        id: `${s.equipmentId}:${s.alias}`,
        name: s.equipmentName,
        points: toPoints(s),
        unit,
        decimals,
        ...(key === "lux" && { log: true, stepped: true }),
      }));
      const aggregate: CurveLane = {
        kind: "line",
        id: `agg:${key}`,
        name: null,
        points: aggregateCurves(
          detail.map((d) => d.points),
          CURVE_RULE[key] ?? "mean",
          bucketMs,
        ),
        unit,
        decimals,
        ...(setpoints.length && {
          overlay: aggregateSteps(setpoints.map(toPoints)),
        }),
        ...(key === "lux" && { log: true, stepped: true }),
      };
      const lines = foldDetail(
        measures.map((s, i) => ({ s, lane: detail[i] })),
        detailOf,
        (members) => ({
          ...members[0],
          points: aggregateCurves(
            members.map((m) => m.points),
            CURVE_RULE[key] ?? "mean",
            bucketMs,
          ),
        }),
      );
      groups.push({
        key,
        aggregate,
        detail: lines.length > 1 ? lines : [],
        count: measures.length,
      });
      continue;
    }

    if (key === "shutters") {
      const detail: CurveLane[] = series.map((s) => ({
        kind: "step",
        id: `${s.equipmentId}:${s.alias}`,
        name: s.equipmentName,
        points: toPoints(s),
        unit: "%",
        decimals: 0,
      }));
      const aggregate: CurveLane = {
        kind: "step",
        id: "agg:shutters",
        name: null,
        points: aggregateSteps(detail.map((d) => d.points)),
        unit: "%",
        decimals: 0,
      };
      const lines = foldDetail(
        series.map((s, i) => ({ s, lane: detail[i] })),
        detailOf,
        (members) => ({ ...members[0], points: aggregateSteps(members.map((m) => m.points)) }),
      );
      groups.push({
        key,
        aggregate,
        detail: lines.length > 1 ? lines : [],
        count: series.length,
      });
      continue;
    }

    const bands = bandLanes(series);
    const lines = foldDetail(bands, detailOf, (members) => aggregateBands(key, members));
    groups.push({
      key,
      aggregate: aggregateBands(
        key,
        bands.map((b) => b.lane),
      ),
      detail: lines.length > 1 ? lines : [],
      count: bands.length,
    });
  }

  return highlightFirst(groups, highlight);
}

// ============================================================
// Reading at the cursor
// ============================================================

export type CursorValue =
  | { kind: "number"; value: number }
  | { kind: "state"; state: BandState; on: number; of: number }
  | { kind: "noHistory" }
  | null;

/** A curve's value at `t` (linear between points, stepped for a step lane); a band's state. */
export function valueAtCursor(lane: Lane, t: number): CursorValue {
  if (lane.kind === "band") {
    if (lane.firstKnown === null || t < lane.firstKnown) return { kind: "noHistory" };
    const seg = segmentRead(lane, t);
    if (!seg) return null;
    if (lane.members) {
      const known = lane.members.filter((m) => m.firstKnown !== null && t >= m.firstKnown);
      const on = known.filter((m) => {
        const g = segmentRead(m, t);
        return g !== null && g.level === "full";
      }).length;
      return { kind: "state", state: seg.state, on, of: known.length };
    }
    return { kind: "state", state: seg.state, on: seg.level === "full" ? 1 : 0, of: 1 };
  }
  const pts = lane.points;
  if (!pts.length || t < pts[0][0]) return null;
  if (lane.kind === "step" || lane.stepped) {
    const v = stepValueAt(pts, t);
    return v === null ? null : { kind: "number", value: v };
  }
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return { kind: "number", value: x1 === x0 ? y1 : y0 + ((y1 - y0) * (t - x0)) / (x1 - x0) };
    }
  }
  return { kind: "number", value: pts[pts.length - 1][1] };
}

/**
 * Split a curve where the sensor went quiet: a gap longer than 3× the series'
 * median interval breaks the line instead of drawing straight across.
 */
export function gapSplit(points: Point[]): Point[][] {
  if (points.length < 3) return points.length ? [points] : [];
  const gaps = points
    .slice(1)
    .map((p, i) => p[0] - points[i][0])
    .sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  const out: Point[][] = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    if (points[i][0] - points[i - 1][0] > 3 * median) out.push([]);
    out[out.length - 1].push(points[i]);
  }
  return out;
}

// ============================================================
// Spec 232 — the page
// ============================================================

/** The colour each group paints its marks with (curves, bands). */
export const GROUP_COLOR: Record<GroupKey, string> = {
  temp: "var(--color-room-temp)",
  hum: "var(--color-room-hum)",
  lux: "var(--color-room-lux)",
  co2: "var(--color-primary)",
  power: "var(--color-primary)",
  presence: "var(--color-room-presence)",
  climate: "var(--color-room-comfort-ink)",
  lights: "var(--color-active)",
  openings: "var(--color-primary)",
  shutters: "var(--color-room-shutter)",
};

/** Whether a group has anything to draw in the window. */
function hasData(g: LaneGroup): boolean {
  const a = g.aggregate;
  return a.kind === "band" ? a.firstKnown !== null : a.points.length > 0;
}

/**
 * Groups with data are drawn, in their order; the others (series recorded
 * nowhere in the window, typically just after an update) are only named.
 */
export function splitEmptyGroups(groups: LaneGroup[]): { shown: LaneGroup[]; empty: GroupKey[] } {
  return {
    shown: groups.filter(hasData),
    empty: groups.filter((g) => !hasData(g)).map((g) => g.key),
  };
}

/**
 * A group's live value from the zone aggregate, the one its pill shows. Null
 * when the zone has none for it: the page then reads the history at the cursor.
 */
export function liveValueOf(key: GroupKey, agg: ZoneAggregatedData | undefined): CursorValue {
  if (!agg) return null;
  const num = (v: number | null): CursorValue => (v === null ? null : { kind: "number", value: v });
  switch (key) {
    case "temp":
      return num(agg.temperature);
    case "hum":
      return num(agg.humidity);
    case "lux":
      return num(agg.luminosity);
    case "power":
      return num(agg.powerTotal);
    case "shutters":
      return agg.shuttersTotal > 0 ? num(agg.averageShutterPosition) : null;
    case "presence":
      return agg.motionSensors > 0
        ? { kind: "state", state: agg.motion ? "motion" : "calm", on: agg.motion ? 1 : 0, of: 1 }
        : null;
    case "lights":
      return agg.lightsTotal > 0
        ? {
            kind: "state",
            state: agg.lightsOn > 0 ? "on" : "off",
            on: agg.lightsOn,
            of: agg.lightsTotal,
          }
        : null;
    default:
      return null;
  }
}

/** A shutter position as a word at its ends, compared once rounded as the pill does. */
export function shutterEnd(position: number): "closed" | "open" | null {
  const shown = Math.round(position);
  if (shown === 0) return "closed";
  if (shown === 100) return "open";
  return null;
}

/** A curve's vertical range: its values with 12 % padding each side (1 when flat). */
export function curveRange(values: number[]): [number, number] {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.12 || 1;
  return [lo - pad, hi + pad];
}

/**
 * The lowest and highest points of a curve inside [from, end]; null when flat
 * or empty. A stepped curve also counts the value it holds at `from`, the
 * level it is drawn at from the window start.
 */
export function windowExtremes(
  points: Point[],
  from: number,
  end: number,
  stepped = false,
): { min: Point; max: Point } | null {
  const inside = points.filter((p) => p[0] >= from && p[0] <= end);
  const held = stepped ? stepValueAt(points, from) : null;
  if (held !== null && (!inside.length || inside[0][0] > from)) inside.unshift([from, held]);
  if (inside.length < 2) return null;
  let min = inside[0];
  let max = inside[0];
  for (const p of inside) {
    if (p[1] < min[1]) min = p;
    if (p[1] > max[1]) max = p;
  }
  return min[1] === max[1] ? null : { min, max };
}

// ============================================================
// Spec 232, amended 2026-12-22 — one row per measure
// ============================================================

/** The group of the tapped pill first, the others in their order. */
export function highlightFirst(groups: LaneGroup[], highlight: GroupKey | null): LaneGroup[] {
  if (!highlight) return groups;
  return [...groups].sort((a, b) => Number(b.key === highlight) - Number(a.key === highlight));
}

/**
 * A group's value as the page reads it: the live one while the cursor sits on
 * now (what its pill shows), else the history at the cursor.
 */
export function groupReading(
  g: LaneGroup,
  cursor: number,
  live: boolean,
  agg: ZoneAggregatedData | undefined,
): CursorValue {
  return (live ? liveValueOf(g.key, agg) : null) ?? valueAtCursor(g.aggregate, cursor);
}

/**
 * The time under a pointer at `x` pixels of a plot `width` wide showing
 * [from, to]: never before the window, nor past the data end.
 */
export function timeAtX(x: number, width: number, from: number, to: number, end: number): number {
  const at = from + (Math.min(Math.max(x, 0), width) / width) * (to - from);
  return Math.min(at, end);
}

/**
 * The points a curve is drawn with: an hour of margin on the left (hourly means
 * sit mid-hour), nothing past the data end. A stepped series (written on
 * change) holds its value from the window start to the data end.
 */
export function drawnPoints(lane: CurveLane, from: number, end: number): Point[] {
  const pts = lane.points.filter((p) => p[0] >= from - 3_600_000 && p[0] <= end);
  if (!pts.length || !lane.stepped) return pts;
  const before = stepValueAt(lane.points, from);
  return [
    ...(before !== null ? [[from, before] as Point] : []),
    ...pts.filter((p) => p[0] >= from),
    [end, pts[pts.length - 1][1]],
  ];
}

/**
 * The values a group's detail lanes are scaled on together, those each one is
 * drawn with: side by side, 19° and 23° must not draw the same curve.
 */
export function sharedValues(lanes: Lane[], from: number, end: number): number[] {
  return lanes.flatMap((l) =>
    l.kind === "band" ? [] : drawnPoints(l, from, end).map((p) => p[1]),
  );
}

/**
 * Two or three round values inside [lo, hi], for a curve's gridlines, never
 * closer than `minStep`: what the labels can tell apart.
 */
export function niceTicks(lo: number, hi: number, minStep: number): number[] {
  const raw = Math.max((hi - lo) / 3, minStep);
  if (!(hi > lo)) return [];
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v < hi && out.length < 3; v += step) out.push(v);
  return out;
}

/** Room a label needs on each side of its line, and between it and the curve (px). */
const LABEL_H = 13;
const LABEL_GAP = 2;
const LABEL_STEP = 8;

/**
 * Where to name a stepped line (the setpoint) without covering the curve. All
 * in pixels: slides from the right end to the left, under the line first, then
 * above, and stops at the first place the curve stays out of. Null when there
 * is none: the label is then left out rather than drawn over the curve.
 */
export function freeLabelSpot(
  curve: Point[],
  line: Point[],
  box: { left: number; right: number; top: number; bottom: number },
  labelWidth: number,
): { right: number; baseline: number } | null {
  const curveAt = (x: number): number | null => {
    const v = valueAtCursor(
      { kind: "line", id: "", name: null, points: curve, unit: null, decimals: 0 },
      x,
    );
    return v?.kind === "number" ? v.value : null;
  };
  for (let right = box.right; right - labelWidth >= box.left; right -= LABEL_STEP) {
    const left = right - labelWidth;
    const y = stepValueAt(line, left);
    if (y === null || line.some((p) => p[0] > left && p[0] < right && p[1] !== y)) continue;
    const ys = [
      curveAt(left),
      curveAt(right),
      ...curve.filter((p) => p[0] > left && p[0] < right).map((p) => p[1]),
    ].filter((v): v is number => v !== null);
    const clear = (a: number, b: number) =>
      a >= box.top && b <= box.bottom && !crosses(ys, a - LABEL_GAP, b + LABEL_GAP);
    if (clear(y + LABEL_GAP, y + LABEL_GAP + LABEL_H))
      return { right, baseline: y + LABEL_GAP + LABEL_H - 3 };
    if (clear(y - LABEL_GAP - LABEL_H, y - LABEL_GAP))
      return { right, baseline: y - LABEL_GAP - 2 };
  }
  return null;
}

/** Whether a curve running through these heights enters [a, b]. */
function crosses(ys: number[], a: number, b: number): boolean {
  return ys.length > 0 && Math.min(...ys) < b && Math.max(...ys) > a;
}
