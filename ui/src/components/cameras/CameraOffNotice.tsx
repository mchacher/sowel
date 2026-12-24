import { ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * In place of the picture when a camera's monitoring is off and it serves none
 * (spec 248): a choice of the household, so no fault colour and no retry.
 * `compact` keeps the icon alone, for a tile or a row that says the state.
 */
export function CameraOffNotice({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const title = `${t("cameras.off.title")}, ${t("cameras.monitoring.off")}`;
  return (
    // The grey is translucent and every camera frame is black: an opaque layer under it.
    <div className="w-full h-full bg-surface">
      <div className="w-full h-full bg-border-light flex flex-col items-center justify-center gap-1 px-4 text-center">
        {compact ? (
          <ShieldOff
            size={16}
            strokeWidth={1.5}
            className="text-text-tertiary shrink-0"
            role="img"
            aria-label={title}
          />
        ) : (
          <>
            <ShieldOff size={28} strokeWidth={1.5} className="text-text-tertiary mb-1" />
            <p className="text-small font-medium text-text">{t("cameras.off.title")}</p>
            <p className="text-caption text-text-secondary">{t("cameras.off.reason")}</p>
          </>
        )}
      </div>
    </div>
  );
}
