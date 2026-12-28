import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Power } from "lucide-react";
import type { EquipmentWithDetails } from "../../../types";
import { WidgetCard } from "../WidgetCard";
import type { WidgetPresentation } from "./types";

// Spec 149 — desktop renderer for a presentation descriptor. Reproduces the
// switch-family layout exactly: WidgetCard shell → centered icon + state pill
// (+ secondary lines) → bottom toggle row. The per-type derivation lives in
// resolveWidgetPresentation; this component owns only the desktop pixels.

interface PresentationWidgetProps {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  presentation: WidgetPresentation;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  /** Dashboard in edit mode — the tile is then a drag/rename target, not a control. */
  editMode?: boolean;
  /** The tile opens its panel instead of switching (spec 255); its button still switches. */
  onOpenDetail?: () => void;
}

export function PresentationWidget({
  label,
  sublabel,
  equipment,
  presentation,
  onExecuteOrder,
  editMode,
  onOpenDetail,
}: PresentationWidgetProps) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);

  const { isActive, state } = presentation;
  const toggle = presentation.controls.find((c) => c.kind === "toggle");

  const handleToggle = async () => {
    if (executing || !toggle) return;
    setExecuting(true);
    try {
      await onExecuteOrder(toggle.alias, toggle.on ? toggle.offValue : toggle.onValue);
    } finally {
      setExecuting(false);
    }
  };

  const canToggle = !!toggle && equipment.enabled;

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={onOpenDetail ?? (canToggle && !editMode ? () => void handleToggle() : undefined)}
      className={onOpenDetail ? "transition-colors hover:bg-primary-light/30" : ""}
    >
      {/* Zone 2: icon + state */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {onOpenDetail ? (
          // The tile's click, for a keyboard and a screen reader.
          <button
            type="button"
            onClick={onOpenDetail}
            aria-label={t("dashboard.openPanel", { name: label })}
            className="rounded-sm cursor-pointer"
          >
            {presentation.icon({ surface: "desktop" })}
          </button>
        ) : (
          presentation.icon({ surface: "desktop" })
        )}
        <div className="flex flex-col items-start gap-1 pl-2">
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
              isActive ? "bg-active-bg text-active-ink" : "bg-border-light text-text-tertiary"
            }`}
          >
            {state.primary}
          </span>
          {state.secondary?.map((line) => (
            <span key={line} className="text-micro text-text-tertiary tabular-nums">
              {line}
            </span>
          ))}
        </div>
      </div>

      {/* Zone 3: toggle button — the whole tile fires it too, unless it opens a panel */}
      {canToggle && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
              toggle.on ? "!border-active !text-active-ink !bg-active-bg" : ""
            }`}
            title={toggle.on ? t("controls.turnOff") : t("controls.turnOn")}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Power size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      )}
    </WidgetCard>
  );
}
