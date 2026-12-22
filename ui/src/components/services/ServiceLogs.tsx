import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Pause, Play } from "lucide-react";
import type { ServiceInstanceView } from "../../types";
import { getServiceLogs } from "../../api";
import { serviceErrorText } from "../../lib/service-text";
import { btnSecondary, Refusal } from "../shared-access/ui";

const FOLLOW_MS = 2_000;
/** Closer than that to its end, the log keeps scrolling with what comes. */
const AT_END_PX = 24;

/** Spec 238 (FR12) — the last lines, followed on demand, and the whole as a file. */
export function ServiceLogs({ instance }: { instance: ServiceInstanceView }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const { id, state } = instance;

  const read = useCallback(async () => {
    try {
      setText(await getServiceLogs(id));
      setError(null);
    } catch (err) {
      setError(serviceErrorText(err, t));
    }
  }, [id, t]);

  // Again when its state changes: a service that stops says why at the end.
  useEffect(() => {
    void read();
  }, [read, state]);

  useEffect(() => {
    if (!following) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const next = () => {
      timer = setTimeout(() => void read().then(() => !stopped && next()), FOLLOW_MS);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [following, read]);

  const atEnd = useRef(true);
  useEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);

  const download = async () => {
    try {
      const url = URL.createObjectURL(
        new Blob([await getServiceLogs(id, true)], { type: "text/plain" }),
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

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 className="text-body font-semibold text-text">{t("services.logs.title")}</h2>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={following}
            className={`${btnSecondary} inline-flex items-center gap-1.5`}
            onClick={() => setFollowing(!following)}
          >
            {following ? (
              <Pause size={14} strokeWidth={1.5} />
            ) : (
              <Play size={14} strokeWidth={1.5} />
            )}
            {t(following ? "services.logs.pause" : "services.logs.follow")}
          </button>
          <button
            type="button"
            className={`${btnSecondary} inline-flex items-center gap-1.5`}
            onClick={() => void download()}
          >
            <Download size={14} strokeWidth={1.5} />
            {t("services.logs.download")}
          </button>
        </div>
      </div>
      {error ? (
        <Refusal>{error}</Refusal>
      ) : (
        <pre
          ref={box}
          tabIndex={0}
          aria-label={t("services.logs.title")}
          onScroll={(e) => {
            const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
            atEnd.current = scrollHeight - scrollTop - clientHeight < AT_END_PX;
          }}
          className="p-3 max-h-80 overflow-auto bg-background rounded-md font-mono text-micro text-text-secondary"
        >
          {text === null ? t("common.loading") : text || t("services.logs.empty")}
        </pre>
      )}
    </>
  );
}
