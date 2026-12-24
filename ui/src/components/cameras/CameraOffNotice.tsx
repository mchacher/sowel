import { ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CameraLastPicture } from "./CameraLastPicture";

/**
 * In place of the picture while a camera's monitoring is off (spec 248): a
 * choice of the household, so no fault colour and no retry. `last` is its last
 * view, shown blurred; without one the ground is grey. `compact` keeps the icon alone, for a tile or a row that says the state.
 */
export function CameraOffNotice({
  compact = false,
  last = null,
}: {
  compact?: boolean;
  last?: string | null;
}) {
  const { t } = useTranslation();
  if (last) {
    const off = t("cameras.monitoring.off");
    return (
      <div className="relative w-full h-full">
        <CameraLastPicture src={last} compact={compact} />
        <div className="absolute inset-0 bg-black/45 text-white flex flex-col items-center justify-center gap-1.5">
          <ShieldOff
            size={compact ? 16 : 28}
            strokeWidth={1.5}
            {...(compact ? { role: "img", "aria-label": off } : { "aria-hidden": true })}
          />
          {!compact && <p className="text-small font-medium">{off}</p>}
        </div>
      </div>
    );
  }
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
