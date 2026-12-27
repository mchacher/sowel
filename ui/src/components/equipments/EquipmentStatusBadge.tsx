/**
 * EquipmentStatusBadge (spec 116).
 *
 * Renders nothing when status === "online" — silence is success.
 * Degraded is a small orange pill, with an icon and a word: it asks for attention.
 * Offline is the word alone, in grey: Sowel no longer knows, which is not a fault.
 * Both carry a native HTML tooltip describing the cause.
 */

import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { EquipmentStatus, EquipmentStatusReason } from "../../types";
import { formatRelative } from "../../lib/format-relative";
import type { Translate } from "../../i18n/translate";

type Size = "sm" | "md";

interface Props {
  status: EquipmentStatus;
  reason?: EquipmentStatusReason;
  size?: Size;
  /** Degraded only: hides the text label. Used in tight slots. */
  iconOnly?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<Size, string> = {
  sm: "text-micro font-medium px-2 py-0.5 gap-1",
  md: "text-caption font-medium px-2.5 py-1 gap-1.5",
};

const ICON_SIZE: Record<Size, number> = { sm: 11, md: 13 };

function buildTooltip(
  status: EquipmentStatus,
  reason: EquipmentStatusReason | undefined,
  t: Translate,
): string {
  if (!reason) return t(`equipment.status.${status}`);
  const lines: string[] = [t(`equipment.status.${status}`)];
  if (reason.offlineDevices.length > 0) {
    lines.push("");
    lines.push(
      t("equipment.status.tooltip.offlineDevices", { count: reason.offlineDevices.length }),
    );
    for (const name of reason.offlineDevices) lines.push(`  - ${name}`);
  }
  if (reason.staleBindings.length > 0) {
    lines.push("");
    lines.push(t("equipment.status.tooltip.staleBindings", { count: reason.staleBindings.length }));
    for (const alias of reason.staleBindings) lines.push(`  - ${alias}`);
  }
  if (reason.offlineSince) {
    lines.push("");
    lines.push(t("equipment.status.tooltip.since", { when: formatRelative(reason.offlineSince) }));
  }
  return lines.join("\n");
}

export function EquipmentStatusBadge({
  status,
  reason,
  size = "sm",
  iconOnly = false,
  className = "",
}: Props) {
  const { t } = useTranslation();

  if (status === "online") return null;

  const offline = status === "offline";
  const labelKey = offline ? "equipment.status.offline" : "equipment.status.degraded";
  const tooltip = buildTooltip(status, reason, t);

  return (
    <span
      className={`whitespace-nowrap ${
        offline
          ? "text-caption text-text-secondary"
          : `inline-flex items-center rounded-full bg-warning/10 text-warning-ink ${SIZE_CLASSES[size]}`
      } ${className}`}
      role="status"
      aria-label={`${t(labelKey)}${reason?.offlineSince ? `, ${formatRelative(reason.offlineSince)}` : ""}`}
      title={tooltip}
    >
      {!offline && <AlertTriangle size={ICON_SIZE[size]} strokeWidth={1.75} />}
      {(offline || !iconOnly) && <span>{t(labelKey)}</span>}
    </span>
  );
}
