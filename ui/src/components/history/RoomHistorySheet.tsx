import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { getZoneHistory } from "../../api/history";
import type { ZoneHistoryResult } from "../../types";
import { SegmentedControl } from "../ui/SegmentedControl";
import { buildRoomLanes, type GroupKey } from "./room-lanes";
import { RoomHistoryPlot } from "./RoomHistoryPlot";
import { currentLocale, formatClockTime } from "../../lib/format";

/**
 * Spec 231 — the room history sheet a zone pill opens. A centred sheet from
 * 640 px, a bottom sheet below. It fetches on open and on each period or
 * window change; it does not update live (reopening refreshes it).
 */
type Period = "24h" | "7d";
const DAY = 86_400_000;
const PERIOD_MS: Record<Period, number> = { "24h": DAY, "7d": 7 * DAY };
/** The raw retention: no window may start before it. */
const RETENTION_MS = 7 * DAY;
const RETENTION_MARGIN_MS = 10 * 60_000;

interface RoomHistorySheetProps {
  zoneId: string;
  zoneName: string;
  highlight: GroupKey;
  onClose: () => void;
}

export function RoomHistorySheet({ zoneId, zoneName, highlight, onClose }: RoomHistorySheetProps) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>("24h");
  /** How many periods back from now. */
  const [offset, setOffset] = useState(0);
  // Re-read on every period or window change: a sheet left open must not ask
  // for a window that has slipped past the retention since it opened.
  const [now, setNow] = useState(() => Date.now());
  const [data, setData] = useState<ZoneHistoryResult | null>(null);
  const [error, setError] = useState(false);
  const [hidden, setHidden] = useState<Set<GroupKey>>(new Set());
  const [open, setOpen] = useState<Set<GroupKey>>(new Set());
  const [cursor, setCursor] = useState<number | null>(null);
  const [phone, setPhone] = useState(() => window.matchMedia("(max-width: 639px)").matches);

  const span = PERIOD_MS[period];
  const to = now - offset * span;
  /** The oldest instant asked for, kept inside the retention with a margin for
   * the request time and a client clock a little behind the server's. */
  const floor = now - RETENTION_MS + RETENTION_MARGIN_MS;
  const from = Math.max(to - span, floor);
  const canGoBack = from > floor;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  const groups = useMemo(() => (data ? buildRoomLanes(data, highlight) : []), [data, highlight]);
  const shown = groups.filter((g) => !hidden.has(g.key));

  const toggle = useCallback(
    (set: React.Dispatch<React.SetStateAction<Set<GroupKey>>>) => (key: GroupKey) =>
      set((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );

  const when = (ms: number) => {
    const d = new Date(ms);
    const today = new Date(now);
    const yesterday = new Date(now - DAY);
    const time = formatClockTime(ms);
    if (d.toDateString() === today.toDateString()) return t("roomHistory.today", { time });
    if (d.toDateString() === yesterday.toDateString()) return t("roomHistory.yesterday", { time });
    return `${d.toLocaleDateString(currentLocale(), { weekday: "short", day: "numeric", month: "short" })} ${time}`;
  };

  const body = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("roomHistory.title", { zone: zoneName })}
      className={
        phone
          ? "absolute bottom-0 left-0 right-0 bg-surface rounded-t-lg shadow-lg max-h-[90vh] flex flex-col animate-slide-up"
          : "relative bg-surface rounded-lg shadow-lg w-full max-w-[960px] max-h-[90vh] flex flex-col"
      }
    >
      <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-5 pt-4 pb-2 flex-wrap">
        <h2 className="text-title font-semibold text-text">{zoneName}</h2>
        <span className="hidden sm:inline text-small text-text-secondary">
          {cursor !== null ? when(cursor) : `${when(from)} → ${when(to).toLowerCase()}`}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label={t("roomHistory.previous")}
          disabled={!canGoBack}
          onClick={() => {
            setNow(Date.now());
            setOffset((o) => o + 1);
          }}
          className="w-8 h-8 flex items-center justify-center border border-border rounded-sm text-text-secondary disabled:opacity-40 cursor-pointer disabled:cursor-default"
        >
          <ChevronLeft size={16} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          aria-label={t("roomHistory.next")}
          disabled={offset === 0}
          onClick={() => {
            setNow(Date.now());
            setOffset((o) => Math.max(0, o - 1));
          }}
          className="w-8 h-8 flex items-center justify-center border border-border rounded-sm text-text-secondary disabled:opacity-40 cursor-pointer disabled:cursor-default"
        >
          <ChevronRight size={16} strokeWidth={1.5} />
        </button>
        <SegmentedControl<Period>
          label={t("roomHistory.period")}
          options={[
            { value: "24h", label: t("roomHistory.period24h") },
            { value: "7d", label: t("roomHistory.period7d") },
          ]}
          value={period}
          onChange={(p) => {
            setNow(Date.now());
            setPeriod(p);
            setOffset(0);
          }}
        />
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={onClose}
          className="w-8 h-8 flex items-center justify-center border border-border rounded-sm text-text-secondary cursor-pointer hover:bg-border-light"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 sm:px-5 pb-4">
        {data && data.offline.length > 0 && (
          <p className="text-caption text-warning-ink mb-1">
            {t("zones.aggregate.offline", { names: data.offline.join(", ") })}
          </p>
        )}
        {groups.length > 0 && (
          <div className="flex flex-wrap gap-1.5 my-2">
            {groups.map((g) => (
              <button
                key={g.key}
                type="button"
                aria-pressed={!hidden.has(g.key)}
                onClick={() => toggle(setHidden)(g.key)}
                className={`px-3 py-0.5 rounded-full border border-border text-small cursor-pointer ${
                  hidden.has(g.key) ? "text-text-tertiary bg-background" : "text-text bg-surface"
                }`}
              >
                {t(`roomHistory.group.${g.key}`)}
              </button>
            ))}
          </div>
        )}
        <p className="sm:hidden text-caption text-text-secondary min-h-5">
          {cursor !== null ? when(cursor) : `${when(from)} → ${when(to).toLowerCase()}`}
        </p>
        {error && <p className="text-small text-error py-6">{t("roomHistory.loadError")}</p>}
        {!data && !error && (
          <p className="text-small text-text-tertiary py-6">{t("common.loading")}</p>
        )}
        {data && groups.length === 0 && (
          <p className="text-small text-text-tertiary py-6">{t("roomHistory.empty")}</p>
        )}
        {data && shown.length > 0 && (
          <RoomHistoryPlot
            groups={shown}
            open={open}
            onToggleDetail={toggle(setOpen)}
            from={from}
            to={to}
            nights={data.nights}
            tickMs={period === "7d" ? DAY : phone ? 6 * 3_600_000 : 3 * 3_600_000}
            dayTicks={period === "7d"}
            cursor={cursor}
            onCursor={setCursor}
          />
        )}
      </div>
    </div>
  );

  return createPortal(
    <div className={`fixed inset-0 z-50 ${phone ? "" : "flex items-center justify-center p-6"}`}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      {body}
    </div>,
    document.body,
  );
}
