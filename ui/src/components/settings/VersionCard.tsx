import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, ArrowUpCircle, ExternalLink, RefreshCw } from "lucide-react";
import { useWebSocket } from "../../store/useWebSocket";
import { getSystemVersion, checkSystemVersion, triggerSystemUpdate } from "../../api";
import type { SystemVersionInfo } from "../../api";

// ============================================================
// Version Badge (the version, a check, the update)
// ============================================================

/** How long "Up to date" stays under the header row after a check (#1344). */
const UP_TO_DATE_VISIBLE_MS = 5000;

function VersionBadge() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<SystemVersionInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  // #1344 — what the last manual check found, under the header row: "Up to date"
  // for ~5 s when nothing newer exists, or the server's text when it was refused.
  const [checkNotice, setCheckNotice] = useState<
    { kind: "upToDate" } | { kind: "error"; text: string } | null
  >(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  const setUpdateInProgress = useWebSocket((s) => s.setUpdateInProgress);

  useEffect(() => {
    let cancelled = false;
    getSystemVersion()
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Spec 220 — the badge is now the whole page: say it is loading, or why it
  // could not, instead of leaving an empty card.
  if (!info) {
    return loadError ? (
      <p className="text-small text-error">{t("version.card.loadFailed", { error: loadError })}</p>
    ) : (
      <Loader2
        size={16}
        className="animate-spin text-text-tertiary"
        aria-label={t("common.loading")}
      />
    );
  }

  const handleCheckNow = async () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = null;
    setCheckNotice(null);
    setChecking(true);
    try {
      const updated = await checkSystemVersion();
      // The page was left while the check ran: no timer to leave behind.
      if (!mounted.current) return;
      setInfo(updated);
      if (!updated.updateAvailable) {
        setCheckNotice({ kind: "upToDate" });
        noticeTimer.current = setTimeout(() => {
          noticeTimer.current = null;
          setCheckNotice(null);
        }, UP_TO_DATE_VISIBLE_MS);
      }
    } catch (err) {
      setCheckNotice({
        kind: "error",
        text: err instanceof Error ? err.message : t("common.error"),
      });
    } finally {
      setChecking(false);
    }
  };

  const handleConfirmUpdate = async () => {
    if (!info.updateAvailable) return;
    setError("");
    setUpdating(true);
    try {
      await triggerSystemUpdate();
      // Trigger the global overlay — UpdateOverlay component takes over from here
      setUpdateInProgress(true);
      setConfirmOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
      setUpdating(false);
    }
  };

  const canSelfUpdate = info.dockerAvailable && info.composeManaged;
  const updateDisabledReason = !info.dockerAvailable
    ? t("update.dockerUnavailable")
    : !info.composeManaged
      ? t("update.notComposeManaged")
      : "";

  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-small font-mono text-primary px-2.5 py-1 bg-primary-light rounded-sm">
          v{info.current}
        </span>

        {/* Check now button (admin only — VersionBadge is already admin gated) */}
        <button
          onClick={handleCheckNow}
          disabled={checking}
          className="p-1 text-text-tertiary hover:text-text-secondary rounded-sm hover:bg-border-light transition-colors cursor-pointer disabled:opacity-50"
          title={t("update.checkNow")}
        >
          {checking ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
        </button>

        {info.updateAvailable && info.latest && (
          <>
            {canSelfUpdate ? (
              <button
                onClick={() => setConfirmOpen(true)}
                disabled={updating}
                className="flex items-center gap-1.5 px-2.5 py-1 text-micro font-medium text-error hover:bg-error/10 rounded-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {updating ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <ArrowUpCircle size={12} />
                )}
                v{info.latest}
              </button>
            ) : (
              <a
                href={info.releaseUrl ?? "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 px-2.5 py-1 text-micro font-medium text-error hover:bg-error/10 rounded-sm transition-colors"
                title={updateDisabledReason}
              >
                <ArrowUpCircle size={12} />v{info.latest}
                <ExternalLink size={10} />
              </a>
            )}
          </>
        )}
      </div>

      {/* Always mounted, so screen readers announce the text when it appears. */}
      <div role="status">
        {checkNotice && (
          <p
            className={`mt-2 text-caption ${checkNotice.kind === "error" ? "text-error" : "text-text-secondary"}`}
          >
            {checkNotice.kind === "error" ? checkNotice.text : t("version.card.upToDate")}
          </p>
        )}
      </div>

      {/* Confirm update modal */}
      {confirmOpen && info.latest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !updating && setConfirmOpen(false)}
        >
          <div
            className="bg-surface rounded-lg p-6 max-w-md w-full shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lead font-semibold text-text mb-2">
              {t("update.confirmTitle", { version: info.latest })}
            </h3>
            <p className="text-small text-text-secondary mb-2">
              {t("update.confirmMessage", {
                current: info.current,
                latest: info.latest,
              })}
            </p>
            <p className="text-caption text-text-tertiary mb-4">{t("update.confirmAutoBackup")}</p>
            {error && (
              <div className="mb-4 p-3 bg-error/10 border border-error/30 rounded-sm">
                <p className="text-small text-error">{error}</p>
              </div>
            )}
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setConfirmOpen(false)}
                disabled={updating}
                className="px-4 py-2 text-small font-medium text-text-secondary border border-border rounded-sm hover:bg-border-light transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-default"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleConfirmUpdate}
                disabled={updating}
                className="flex items-center gap-1.5 px-4 py-2 text-small font-medium bg-error text-on-status rounded-sm hover:bg-error/80 transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-default"
              >
                {updating ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ArrowUpCircle size={14} />
                )}
                {t("update.confirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Administration > Version (spec 220). The badge left the Settings header: only
 * an administrator ever saw it or could act on it.
 */
export function VersionCard() {
  const { t } = useTranslation();
  return (
    <section className="card p-5">
      <h2 className="text-body font-semibold text-text mb-1">{t("version.card.title")}</h2>
      <p className="text-small text-text-secondary mb-4">{t("version.card.hint")}</p>
      <VersionBadge />
    </section>
  );
}
