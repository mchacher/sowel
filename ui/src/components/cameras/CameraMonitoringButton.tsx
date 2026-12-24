import { useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";

/** Turns a camera's monitoring on or off, and says which it is. */
export function CameraMonitoringButton({
  on: reported,
  onToggle,
  cameraName,
}: {
  /** As the camera reports it: anything but a boolean is « unknown ». */
  on: unknown;
  onToggle: (on: boolean) => Promise<void>;
  /** Where several cameras are listed: tells their buttons apart. */
  cameraName?: string;
}) {
  const { t } = useTranslation();
  const [sending, setSending] = useState(false);
  // An unknown state cannot tell what to ask for next: the last order does.
  const [asked, setAsked] = useState(false);
  const known = typeof reported === "boolean";
  const on = known ? reported : asked;
  const label = t(
    known
      ? on
        ? "cameras.monitoring.on"
        : "cameras.monitoring.off"
      : "cameras.monitoring.unknown",
  );
  const Icon = known && on ? ShieldCheck : ShieldOff;

  const toggle = async () => {
    setSending(true);
    try {
      await onToggle(!on);
      setAsked(!on);
    } catch {
      // The caller says why the order failed.
    } finally {
      setSending(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={sending}
      aria-label={cameraName ? `${cameraName}, ${label}` : undefined}
      className={`inline-flex items-center gap-1.5 min-h-10 sm:min-h-8 px-3 py-1 rounded-sm text-small font-medium border whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-default ${
        known && on
          ? "bg-success/10 text-success border-success/30"
          : "bg-border-light text-text-secondary border-border"
      }`}
    >
      <Icon size={14} strokeWidth={1.5} />
      {label}
    </button>
  );
}
