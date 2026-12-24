import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Pause, Play, Search } from "lucide-react";
import type { ServiceInstanceView, ServiceLogEntry } from "../../types";
import { getServiceLog, getServiceLogFile } from "../../api";
import { serviceErrorText } from "../../lib/service-text";
import { addLogEntries, entryDate, inLogView, type LogView } from "../../lib/service-log";
import { formatDay, formatNumber, formatTime } from "../../lib/format";
import { localDateStr } from "../../lib/local-date";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Refusal } from "../shared-access/ui";
import { btnSecondary } from "../ui/buttons";

const FOLLOW_MS = 2_000;
/** Past that since the last read (a computer that slept), lines may be missing. */
const GAP_MS = 15_000;
/** Closer than that to its end, the log keeps scrolling with what comes. */
const AT_END_PX = 24;

interface Loaded {
  entries: ServiceLogEntry[];
  routine: number;
}

/**
 * Spec 238 (FR12): what the service did, live. The lines that only repeat what
 * Sowel shows elsewhere wait under « All »; the file has the log as written.
 */
export function ServiceLogs({ instance }: { instance: ServiceInstanceView }) {
  const { t } = useTranslation();
  const [log, setLog] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [view, setView] = useState<LogView>("events");
  const [search, setSearch] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const { id, state } = instance;

  // Where to read on from. Empty: from the start of what is kept.
  const last = useRef<string | undefined>(undefined);
  const readAt = useRef(0);
  const read = useCallback(
    async (isCurrent: () => boolean) => {
      if (Date.now() - readAt.current > GAP_MS) last.current = undefined;
      const since = last.current;
      try {
        const more = await getServiceLog(id, since);
        if (!isCurrent()) return;
        last.current = more.next;
        readAt.current = Date.now();
        setLog((shown) =>
          since && shown
            ? more.entries.length === 0
              ? shown
              : {
                  entries: addLogEntries(shown.entries, more.entries),
                  routine: shown.routine + more.routine,
                }
            : more,
        );
        setError(null);
      } catch (err) {
        if (!isCurrent()) return;
        last.current = undefined;
        setError(serviceErrorText(err, t));
      }
    },
    [id, t],
  );

  // Whole again when its state changes, a service that stops says why at the
  // end, and after a pause, that may have lasted.
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const next = async () => {
      // A tab left aside reads nothing, then everything again.
      if (document.hidden) last.current = undefined;
      else await read(() => current);
      if (current && following) timer = setTimeout(() => void next(), FOLLOW_MS);
    };
    if (following) {
      last.current = undefined;
      void next();
    }
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [following, read, state]);

  const shown = useMemo(
    () => (log?.entries ?? []).filter((entry) => inLogView(entry, view, search)),
    [log, view, search],
  );
  const alerts = useMemo(
    () => (log?.entries ?? []).filter((entry) => inLogView(entry, "alerts", "")).length,
    [log],
  );

  const atEnd = useRef(true);
  useEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown]);

  const download = async () => {
    try {
      const url = URL.createObjectURL(
        new Blob([await getServiceLogFile(id)], { type: "text/plain" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${instance.containerName}.log`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(serviceErrorText(err, t));
    }
  };

  const show = (next: LogView) => {
    atEnd.current = true;
    setView(next);
  };
  const today = localDateStr();
  const FollowIcon = following ? Pause : Play;
  const followLabel = t(following ? "services.logs.pause" : "services.logs.follow");

  return (
    <>
      <div className="flex items-center gap-2 mb-2">
        <h2 className="flex-1 text-body font-semibold text-text">{t("services.logs.title")}</h2>
        <span className="inline-flex items-center gap-1.5 text-caption text-text-secondary">
          <span
            className={`w-1.5 h-1.5 rounded-full ${following ? "bg-success" : "bg-text-tertiary"}`}
          />
          {t(following ? "services.logs.live" : "services.logs.paused")}
        </span>
        <button
          type="button"
          className={btnSecondary}
          aria-label={followLabel}
          title={followLabel}
          disabled={!log && !error}
          onClick={() => setFollowing(!following)}
        >
          <FollowIcon size={14} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          className={btnSecondary}
          aria-label={t("services.logs.download")}
          title={t("services.logs.download")}
          onClick={() => void download()}
        >
          <Download size={14} strokeWidth={1.5} />
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <SegmentedControl
          label={t("services.logs.view")}
          value={view}
          onChange={show}
          options={[
            { value: "events", label: t("services.logs.events") },
            {
              value: "alerts",
              label: alerts
                ? t("services.logs.alertsCount", { shown: alerts })
                : t("services.logs.alerts"),
            },
            { value: "all", label: t("services.logs.all") },
          ]}
        />
        <label className="relative w-full sm:w-48">
          <Search
            size={14}
            strokeWidth={1.5}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("services.logs.filter")}
            aria-label={t("services.logs.filter")}
            className="w-full pl-8 pr-2 py-1.5 text-small bg-background border border-border rounded-sm text-text placeholder:text-text-tertiary focus:outline-none focus:border-primary"
          />
        </label>
      </div>
      {error && <Refusal>{error}</Refusal>}
      <div
        ref={box}
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label={t("services.logs.title")}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          atEnd.current = scrollHeight - scrollTop - clientHeight < AT_END_PX;
        }}
        className="max-h-96 overflow-y-auto bg-background rounded-sm py-1"
      >
        {shown.length === 0 && !(error && !log) && (
          <p className="px-3 py-2 text-small text-text-tertiary">
            {log ? t(emptyKey(view, search, log)) : t("common.loading")}
          </p>
        )}
        {shown.map((entry, i) => {
          const day = localDateStr(entryDate(entry));
          const first = i === 0 || localDateStr(entryDate(shown[i - 1])) !== day;
          return (
            <div key={`${entry.time} ${entry.text}`}>
              {first && (
                <p className="px-3 pt-1.5 pb-0.5 text-micro font-semibold text-text-tertiary">
                  {day === today ? t("period.today") : formatDay(day)}
                </p>
              )}
              <LogLine entry={entry} />
            </div>
          );
        })}
      </div>
      {log && view === "events" && log.routine > 0 && (
        <p className="mt-1.5 text-caption text-text-tertiary">
          {t("services.logs.hidden", {
            count: log.routine,
            shown: formatNumber(log.routine, { decimals: 0 }),
          })}
        </p>
      )}
    </>
  );
}

function emptyKey(view: LogView, search: string, log: Loaded): string {
  if (log.entries.length === 0) return "services.logs.empty";
  if (search.trim()) return "services.logs.noMatch";
  return view === "alerts" ? "services.logs.noAlert" : "services.logs.noEvent";
}

/** Two lines at most, until it is pressed: then the whole message. */
function LogLine({ entry }: { entry: ServiceLogEntry }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { level, subject, text, detail } = entry;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => {
        // Selecting a message to copy it must not close it.
        if (!window.getSelection()?.toString()) setOpen(!open);
      }}
      className="w-full flex gap-3 px-3 py-1.5 text-left text-small border-b border-border-light hover:bg-border-light/50 cursor-pointer select-text"
    >
      <time className="shrink-0 font-mono text-caption leading-5 text-text-tertiary">
        {formatTime(entryDate(entry).toISOString())}
      </time>
      <span
        className={`min-w-0 [overflow-wrap:anywhere] text-text-secondary ${
          open ? "whitespace-pre-wrap" : "line-clamp-2"
        }`}
      >
        {level !== "info" && (
          <span
            className={`mr-2 text-micro font-semibold ${
              level === "error" ? "text-error" : "text-warning-ink"
            }`}
          >
            {t(`services.logs.level.${level}`)}
          </span>
        )}
        {subject && <span className="mr-1.5 font-semibold text-text">{subject}</span>}
        {open && detail ? <span className="font-mono text-caption">{detail}</span> : text}
      </span>
    </button>
  );
}
