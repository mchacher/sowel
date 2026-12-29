import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { useWebSocket, type UpdateFailure } from "../../store/useWebSocket";
import { useAuth } from "../../store/useAuth";
import { getHealth } from "../../api";
import { isSwapDone, type Baseline } from "../../lib/update-swap";
import { btnSecondary } from "../ui/buttons";

/**
 * Full-screen overlay shown during a self-update.
 *
 * Visible when `updateInProgress` is true in the WebSocket store, or, with its
 * own words, `restoreInProgress` (#1703). The actual
 * overlay logic lives in a sub-component so its state is fresh on each open
 * (no need for manual resets).
 *
 * A failed update takes the same slot rather than just dropping the overlay:
 * the spinner vanishing on its own reads exactly like a successful update that
 * forgot to reload, and the reason (a registry timeout, a compose refusal) is
 * the one thing the admin cannot guess.
 */
export function UpdateOverlay() {
  const updateInProgress = useWebSocket((s) => s.updateInProgress);
  const restoreInProgress = useWebSocket((s) => s.restoreInProgress);
  const updateFailure = useWebSocket((s) => s.updateFailure);
  const isAdmin = useAuth((s) => s.user?.role === "admin");
  if (restoreInProgress) return <ActiveOverlay restore />;
  if (updateFailure) return <FailedOverlay failure={updateFailure} showReason={isAdmin} />;
  if (!updateInProgress) return null;
  return <ActiveOverlay />;
}

/**
 * Every role gets the in-progress overlay, so every role has to be told how it
 * ended. Only an admin gets the reason: the server redacts that string for
 * everyone else, and a full-screen "[redacted]" is worse than the outcome
 * alone for someone who cannot act on it anyway.
 */
function FailedOverlay({ failure, showReason }: { failure: UpdateFailure; showReason: boolean }) {
  const { t } = useTranslation();
  const setUpdateFailure = useWebSocket((s) => s.setUpdateFailure);
  const isRestart = failure.operation === "restart";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/95 backdrop-blur-sm">
      <div className="text-center max-w-md px-6">
        <AlertTriangle size={56} className="mx-auto mb-6 text-error" strokeWidth={1.5} />
        <h2 className="text-title font-semibold text-text mb-3">
          {t(isRestart ? "update.restartFailedTitle" : "update.failedTitle")}
        </h2>
        {showReason && (
          <p className="text-small font-mono text-text-secondary leading-relaxed break-words text-left bg-background rounded-md p-3">
            {failure.message}
          </p>
        )}
        <p className="mt-3 text-small text-text-secondary leading-relaxed">
          {t(isRestart ? "update.restartFailedHint" : "update.failedHint")}
        </p>
        <button onClick={() => setUpdateFailure(null)} className={`${btnSecondary} mt-6 mx-auto`}>
          {t("common.close")}
        </button>
      </div>
    </div>
  );
}

function ActiveOverlay({ restore = false }: { restore?: boolean }) {
  const { t } = useTranslation();
  const wsStatus = useWebSocket((s) => s.status);
  const [showFallback, setShowFallback] = useState(false);
  // The store already knows the running version for an update (the pill
  // offered it), so it is set before the first request goes out.
  const baselineRef = useRef<Baseline>({
    mountedAt: 0, // set by the first effect, which runs before the WebSocket one
    boot: null,
    version: useWebSocket.getState().updateAvailable?.current ?? null,
  });

  // Record the baseline, then poll until another process answers.
  useEffect(() => {
    let cancelled = false;
    baselineRef.current.mountedAt = Date.now();
    const check = async () => {
      const sentAt = Date.now();
      try {
        const health = await getHealth();
        if (cancelled) return;
        if (isSwapDone(baselineRef.current, health, sentAt, Date.now())) window.location.reload();
      } catch {
        // Sowel is restarting — keep polling
      }
    };

    void check();
    const intervalId = setInterval(check, 3000);

    // Show fallback "Reload manually" after 3 min — async via setTimeout, not in body
    const fallbackTimer = setTimeout(
      () => {
        if (!cancelled) setShowFallback(true);
      },
      3 * 60 * 1000,
    );

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      clearTimeout(fallbackTimer);
    };
  }, []);

  // Belt + suspenders: check again as soon as the WebSocket reconnects
  useEffect(() => {
    if (wsStatus !== "connected") return;
    let cancelled = false;
    const sentAt = Date.now();
    getHealth()
      .then((health) => {
        if (cancelled) return;
        if (isSwapDone(baselineRef.current, health, sentAt, Date.now())) window.location.reload();
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [wsStatus]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/95 backdrop-blur-sm">
      <div className="text-center max-w-md px-6">
        <Loader2 size={56} className="animate-spin mx-auto mb-6 text-primary" strokeWidth={1.5} />
        <h2 className="text-title font-semibold text-text mb-3">
          {t(restore ? "backup.overlayTitle" : "update.overlayTitle")}
        </h2>
        <p className="text-body text-text-secondary leading-relaxed">
          {t(restore ? "backup.overlayMessage" : "update.overlayMessage")}
        </p>
        {/* A long restore leaves nothing to reload: Sowel answers once it is done. */}
        {showFallback && restore && (
          <p className="mt-3 text-small text-text-secondary leading-relaxed">
            {t("backup.overlayLong")}
          </p>
        )}
        {showFallback && !restore && (
          <button
            onClick={() => window.location.reload()}
            className={`${btnSecondary} mt-6 mx-auto`}
          >
            <RefreshCw size={14} />
            {t("update.overlayReload")}
          </button>
        )}
      </div>
    </div>
  );
}
