import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, Router } from "lucide-react";
import { useAnnexes } from "../../store/useAnnexes";

/**
 * Spec 230 (FR9) — the mark of what an annex brought: whose it is, and a link
 * to the box's own interface, where it is changed. The pages that show it hide
 * their edit controls.
 */
export function AnnexMark({ annexId, className = "" }: { annexId: string; className?: string }) {
  const { t } = useTranslation();
  const annex = useAnnexes((s) => s.annexes.find((a) => a.id === annexId));
  const loaded = useAnnexes((s) => s.loaded);
  const refresh = useAnnexes((s) => s.refresh);

  useEffect(() => {
    if (!loaded) void refresh();
  }, [loaded, refresh]);

  const name = annex?.name ?? "";
  const notConnected = annex && annex.status !== "connected";

  return (
    <div className={`flex items-center gap-2 flex-wrap ${className}`}>
      <span
        className="inline-flex items-center gap-1.5 text-caption text-text-secondary bg-border-light px-2 py-0.5 rounded-full"
        title={t("annexes.mark.help")}
      >
        <Router size={12} strokeWidth={1.5} />
        {/* One text run, so the flex gap does not part the name from its comma. */}
        <span>
          {t("annexes.mark.label", { name })}
          {notConnected && (
            <span className="text-warning-ink">
              {t("annexes.mark.status", {
                status: t(`annexes.status.${annex.status}`).toLocaleLowerCase(),
              })}
            </span>
          )}
        </span>
      </span>
      {annex && (
        <a
          href={annex.address}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-caption font-medium text-primary hover:underline"
        >
          <ExternalLink size={12} strokeWidth={1.5} />
          {t("annexes.openBox")}
        </a>
      )}
    </div>
  );
}
