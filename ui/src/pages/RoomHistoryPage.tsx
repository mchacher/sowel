import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { subZoneDetail } from "../components/history/sub-zone-detail";
import { getZoneHistory } from "../api/history";
import { useZones } from "../store/useZones";
import { useZoneAggregation } from "../store/useZoneAggregation";
import { useWsSubscription } from "../hooks/useWsSubscription";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { RoomHistoryPlot } from "../components/history/RoomHistoryPlot";
import { RoomHistoryTiles } from "../components/history/RoomHistoryTiles";
import {
  GROUP_ORDER,
  buildRoomLanes,
  highlightFirst,
  splitEmptyGroups,
  type GroupKey,
} from "../components/history/room-lanes";
import { currentLocale, formatClockTime } from "../lib/format";
import type { ZoneHistoryResult, ZoneWithChildren } from "../types";

/**
 * Spec 232 — the room history page (`/home/:zoneId/history?group=…`): a
 * readout of tiles at the cursor, then every lane of the room on one time
 * axis. On a phone the tiles and the lanes are one: each lane carries its value
 * at the cursor (amended 2026-12-22). Fetched on open and on each period or window change; not live.
 */
type Period = "24h" | "7d";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const PERIOD_MS: Record<Period, number> = { "24h": DAY, "7d": 7 * DAY };
/** The raw retention: no window may start before it. */
const RETENTION_MS = 7 * DAY;
const RETENTION_MARGIN_MS = 10 * 60_000;

function findZone(tree: ZoneWithChildren[], id: string): ZoneWithChildren | null {
  for (const z of tree) {
    if (z.id === id) return z;
    const c = findZone(z.children, id);
    if (c) return c;
  }
  return null;
}

const isGroupKey = (v: string | null): v is GroupKey =>
  v !== null && (GROUP_ORDER as readonly string[]).includes(v);

/**
 * Spec 235 — keyed by the zone: a sub-zone's link (or Back) changes the zone
 * with the page mounted, and the window, cursor and open details of the
 * previous zone must not carry over (a stale 7-day window answers 400).
 */
export function RoomHistoryPage() {
  const { zoneId = "" } = useParams();
  return <RoomHistoryView key={zoneId} />;
}

function RoomHistoryView() {
  useWsSubscription(["zones"]);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { zoneId = "" } = useParams();
  const [params] = useSearchParams();
  const groupParam = params.get("group");
  const highlight = isGroupKey(groupParam) ? groupParam : null;

  const tree = useZones((s) => s.tree);
  const zonesLoading = useZones((s) => s.loading);
  const fetchZones = useZones((s) => s.fetchZones);
  const zoneData = useZoneAggregation((s) => s.data[zoneId]);
  const fetchAggregation = useZoneAggregation((s) => s.fetchAggregation);
  const zone = useMemo(() => findZone(tree, zoneId), [tree, zoneId]);

  useEffect(() => {
    if (!tree.length) fetchZones();
    fetchAggregation();
  }, [tree.length, fetchZones, fetchAggregation]);

  const [period, setPeriod] = useState<Period>("24h");
  /** How many periods back from now. */
  const [offset, setOffset] = useState(0);
  // Re-read on every period or window change: a page left open must not ask
  // for a window that has slipped past the retention since it opened.
  const [now, setNow] = useState(() => Date.now());
  const [data, setData] = useState<ZoneHistoryResult | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<Set<GroupKey>>(new Set());
  /** Null: the cursor sits on the data end (now on the current window). */
  const [cursor, setCursor] = useState<number | null>(null);
  const [phone, setPhone] = useState(() => window.matchMedia("(max-width: 639px)").matches);

  const span = PERIOD_MS[period];
  const to = now - offset * span;
  const floor = now - RETENTION_MS + RETENTION_MARGIN_MS;
  const from = Math.max(to - span, floor);
  const end = Math.min(to, now);
  const canGoBack = from > floor;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (!zoneId) return;
    let alive = true;
    setData(null);
    setError(false);
    getZoneHistory(zoneId, { from: new Date(from).toISOString(), to: new Date(to).toISOString() })
      .then((r) => alive && setData(r))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [zoneId, from, to]);

  // Spec 235 — under a parent zone, one detail line per direct sub-zone.
  const detailOf = useMemo(() => subZoneDetail(zoneId, tree), [zoneId, tree]);
  const all = useMemo(
    () => (data ? buildRoomLanes(data, highlight, detailOf) : []),
    [data, highlight, detailOf],
  );
  const { shown, empty } = useMemo(() => splitEmptyGroups(all), [all]);

  const toggleDetail = useCallback(
    (key: GroupKey) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );

  const changeWindow = (fn: () => void) => {
    setNow(Date.now());
    setCursor(null);
    fn();
  };

  // The link is labelled with the room: it goes to the room, wherever the page came from.
  const back = () => navigate(`/home/${zoneId}`);

  const when = (ms: number) => {
    const d = new Date(ms);
    const time = formatClockTime(ms);
    if (d.toDateString() === new Date(now).toDateString()) return t("roomHistory.today", { time });
    if (d.toDateString() === new Date(now - DAY).toDateString())
      return t("roomHistory.yesterday", { time });
    return `${d.toLocaleDateString(currentLocale(), { weekday: "short", day: "numeric", month: "short" })} ${time}`;
  };

  if (!zone) {
    if (zonesLoading || !tree.length) {
      return (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-text-tertiary" />
        </div>
      );
    }
    return <div className="p-6 text-small text-text-secondary">{t("home.zoneNotFound")}</div>;
  }

  const cursorAt = cursor ?? end;
  // On now: the cursor never moved, or was parked back on the data end.
  const live = offset === 0 && (cursor === null || cursor >= end);
  const windowText = `${when(from)} → ${when(to)}`;

  const arrow = phone
    ? "w-10 h-10 flex-shrink-0 flex items-center justify-center text-text-secondary disabled:opacity-40 cursor-pointer disabled:cursor-default"
    : "w-8 h-8 flex items-center justify-center border border-border rounded-sm text-text-secondary disabled:opacity-40 cursor-pointer disabled:cursor-default";
  const previous = (
    <button
      type="button"
      aria-label={t("roomHistory.previous")}
      disabled={!canGoBack}
      onClick={() => changeWindow(() => setOffset((o) => o + 1))}
      className={arrow}
    >
      <ChevronLeft size={16} strokeWidth={1.5} />
    </button>
  );
  const next = (
    <button
      type="button"
      aria-label={t("roomHistory.next")}
      disabled={offset === 0}
      onClick={() => changeWindow(() => setOffset((o) => Math.max(0, o - 1)))}
      className={arrow}
    >
      <ChevronRight size={16} strokeWidth={1.5} />
    </button>
  );
  const periods = (
    <SegmentedControl<Period>
      label={t("roomHistory.period")}
      options={[
        { value: "24h", label: t("roomHistory.period24h") },
        { value: "7d", label: t("roomHistory.period7d") },
      ]}
      value={period}
      onChange={(p) =>
        changeWindow(() => {
          setPeriod(p);
          setOffset(0);
        })
      }
    />
  );

  return (
    <div className="p-4 sm:p-6 max-w-[1200px] flex flex-col gap-3.5">
      {phone ? (
        // The top bar already names the zone; the arrows sit around the window they move.
        <div className="-mt-2 -mb-2">
          <div className="flex items-center">
            <button
              type="button"
              onClick={back}
              aria-label={t("roomHistory.backTo", { zone: zone.name })}
              className="w-10 h-10 -ml-3 flex items-center justify-center text-text-secondary cursor-pointer flex-shrink-0"
            >
              <ChevronLeft size={20} strokeWidth={1.5} />
            </button>
            <h1 className="flex-1 min-w-0 truncate">{t("roomHistory.pageTitle")}</h1>
            {periods}
          </div>
          <div className="flex items-center -mx-3">
            {previous}
            <span className="flex-1 min-w-0 text-center text-caption text-text-secondary tabular-nums">
              {windowText}
            </span>
            {next}
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-end gap-3 flex-wrap">
            <div className="min-w-0">
              <button
                type="button"
                onClick={back}
                className="inline-flex items-center gap-1 text-small text-primary cursor-pointer hover:underline"
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
                {zone.name}
              </button>
              <h1 className="mt-0.5">{t("roomHistory.pageTitle")}</h1>
            </div>
            <span className="flex-1" />
            <span className="text-small text-text-secondary">{windowText}</span>
            <div className="flex items-center gap-2">
              {previous}
              {next}
              {periods}
            </div>
          </div>
          <div className="flex items-center gap-2.5 min-h-6">
            <span className="px-2.5 py-0.5 rounded-full bg-primary-fill text-on-primary text-caption font-medium tabular-nums">
              {when(cursorAt)}
            </span>
            <span className="text-caption text-text-tertiary truncate">
              {t("roomHistory.cursorHint")}
            </span>
          </div>
        </>
      )}

      {error && <p className="text-small text-error py-6">{t("roomHistory.loadError")}</p>}
      {!data && !error && (
        <p className="text-small text-text-tertiary py-6">{t("common.loading")}</p>
      )}
      {data && shown.length === 0 && (
        <p className="text-small text-text-tertiary py-6">{t("roomHistory.empty")}</p>
      )}
      {data && shown.length > 0 && (
        <>
          {!phone && (
            <RoomHistoryTiles
              groups={shown}
              highlight={highlight}
              cursor={cursorAt}
              live={live}
              zoneData={zoneData}
              from={from}
              end={end}
            />
          )}
          <div className={phone ? "card px-3 pb-2" : "card px-4 pt-3.5 pb-1"}>
            <RoomHistoryPlot
              groups={phone ? highlightFirst(shown, highlight) : shown}
              phone={phone}
              live={live}
              zoneData={zoneData}
              open={open}
              onToggleDetail={toggleDetail}
              from={from}
              to={to}
              end={end}
              nights={data.nights}
              tickMs={period === "7d" ? DAY : phone ? 6 * HOUR : 3 * HOUR}
              dayTicks={period === "7d"}
              cursor={cursorAt}
              onCursor={setCursor}
            />
          </div>
        </>
      )}
      {data && empty.length > 0 && (
        <p className="text-caption text-text-tertiary">
          {t("roomHistory.notYet", {
            groups: empty.map((k) => t(`roomHistory.group.${k}`)).join(", "),
          })}
        </p>
      )}
      {data && data.offline.length > 0 && (
        <p className="text-caption text-warning-ink">
          {t("zones.aggregate.offline", { names: data.offline.join(", ") })}
        </p>
      )}
    </div>
  );
}
