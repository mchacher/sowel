import "../../i18n/updates";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Check, Loader2, TriangleAlert } from "lucide-react";
import { useUpdateCheck } from "../../store/useUpdateCheck";
import { RelativeTime } from "../RelativeTime";
import { btnText } from "../ui/buttons";

/**
 * Spec 249: opening the page looks for updates, and so does coming back to its
 * tab. This line says when that was last done, and does it again on demand.
 */
export function UpdateCheckLine({
  pending,
  onChecked,
}: {
  /** How many updates the page shows. */
  pending: number;
  /** The published versions were read: the page reads its own data again. */
  onChecked: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const { checking, checkedAt, failed, check } = useUpdateCheck();
  const reload = useRef(onChecked);
  useEffect(() => {
    reload.current = onChecked;
  });

  const look = async (auto: boolean) => {
    if (await check(auto)) await reload.current();
  };
  useEffect(() => {
    const open = async () => {
      if (await check(true)) await reload.current();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void open();
    };
    void open();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [check]);

  const busy = checking || (!checkedAt && !failed);
  const Icon = busy ? Loader2 : failed ? TriangleAlert : Check;
  return (
    <div
      className={`flex items-center gap-1.5 min-h-10 sm:min-h-8 mb-2 sm:mb-4 text-caption tabular-nums ${
        failed && !busy ? "text-warning-ink" : "text-text-tertiary"
      }`}
    >
      <Icon
        size={14}
        strokeWidth={1.5}
        aria-hidden="true"
        className={`shrink-0 ${busy ? "animate-spin" : ""}`}
      />
      <span className="min-w-0">
        {busy ? (
          t("updates.check.busy")
        ) : failed ? (
          <>
            {t("updates.check.failed")}
            {checkedAt && (
              <>
                {" "}
                {t("updates.check.last")} <RelativeTime iso={checkedAt} />
              </>
            )}
          </>
        ) : (
          <>
            {t(pending > 0 ? "updates.check.found" : "updates.check.none")}{" "}
            <RelativeTime iso={checkedAt} />
          </>
        )}
      </span>
      {!busy && (
        <button
          type="button"
          onClick={() => void look(false)}
          className={`${btnText} shrink-0 ml-auto sm:ml-2`}
        >
          {t(failed ? "common.retry" : "plugins.refreshRegistry")}
        </button>
      )}
    </div>
  );
}
