import { Loader2, ShieldCheck, ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CameraMonitoring } from "./useCameraMonitoring";

/** A camera's monitoring in words, with its shield (spec 248, FR11). */
export function CameraMonitoringState({
  monitoring: { on, known, pending },
}: {
  monitoring: Pick<CameraMonitoring, "on" | "known" | "pending">;
}) {
  const { t } = useTranslation();
  const Icon = pending ? Loader2 : known && on ? ShieldCheck : ShieldOff;
  const label = pending
    ? on
      ? "cameras.monitoring.turningOn"
      : "cameras.monitoring.turningOff"
    : !known
      ? "cameras.monitoring.unknown"
      : on
        ? "cameras.monitoring.on"
        : "cameras.monitoring.off";
  return (
    <span aria-live="polite" className="flex items-center gap-1 min-w-0 text-text-secondary">
      <Icon
        size={14}
        strokeWidth={1.5}
        aria-hidden="true"
        className={`shrink-0 ${pending ? "animate-spin" : ""}`}
      />
      <span className="truncate">{t(label)}</span>
    </span>
  );
}
