import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Power, Monitor, Loader2 } from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { mediaPlayerOnBinding } from "../../lib/media-player-contract";
import { findOrderByCategory } from "./bindingUtils";
import { choiceOff, choiceOn } from "../ui/buttons";

interface MediaPlayerPanelProps {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}

export function MediaPlayerPanel({ equipment, onExecuteOrder }: MediaPlayerPanelProps) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState<string | null>(null);

  const powerBinding = mediaPlayerOnBinding(equipment.dataBindings);
  const sourceBinding = equipment.dataBindings.find((b) => b.alias === "input_source");
  const pictureModeBinding = equipment.dataBindings.find((b) => b.alias === "picture_mode");

  const isOn = powerBinding?.value === true;
  const currentSource = typeof sourceBinding?.value === "string" ? sourceBinding.value : "–";
  const pictureMode =
    typeof pictureModeBinding?.value === "string" ? pictureModeBinding.value : null;

  // Category first (#932): a TV bound while toggle_power was aliased `state`
  // keeps that alias, and must still get its power button.
  const powerOrder = findOrderByCategory(equipment.orderBindings, ["toggle_power"], ["power"]);
  const hasPowerOrder = !!powerOrder;
  const hasSourceOrder = equipment.orderBindings.some((o) => o.alias === "input_source");

  const exec = async (alias: string, value: unknown) => {
    if (executing) return;
    setExecuting(alias);
    try {
      await onExecuteOrder(alias, value);
    } finally {
      setExecuting(null);
    }
  };

  return (
    <div className="card p-4 mb-6">
      <h3 className="text-body font-semibold text-text mb-4">
        <Monitor size={16} strokeWidth={1.5} className="inline mr-2 text-text-tertiary" />
        {t("equipments.controls")}
      </h3>

      <div className="space-y-4">
        {/* Power + Source */}
        <div className="flex items-center gap-4">
          {hasPowerOrder && (
            <button
              onClick={() => powerOrder && exec(powerOrder.alias, !isOn)}
              disabled={executing !== null}
              className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all cursor-pointer border ${
                isOn
                  ? "border-primary/40 text-primary bg-primary/5 hover:bg-primary/10"
                  : "border-border text-text-tertiary hover:border-primary/30 hover:text-primary"
              } disabled:opacity-40`}
            >
              {executing === powerOrder?.alias ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <Power size={18} strokeWidth={1.5} />
              )}
            </button>
          )}

          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span
                className={`text-title font-semibold ${isOn ? "text-text" : "text-text-tertiary"}`}
              >
                {isOn ? currentSource : t("controls.off")}
              </span>
              {isOn && pictureMode && (
                <span className="text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary">
                  {pictureMode}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Source selector */}
        {isOn && hasSourceOrder && (
          <div className="flex items-center gap-3">
            <span className="text-caption text-text-secondary w-16">Source</span>
            <div className="flex gap-1.5 flex-wrap">
              {["TV", "HDMI1", "HDMI2", "HDMI3", "HDMI4"].map((src) => (
                <button
                  key={src}
                  type="button"
                  aria-pressed={currentSource === src}
                  onClick={() => exec("input_source", src)}
                  disabled={executing !== null}
                  className={`px-2.5 py-1 text-micro font-medium rounded-sm transition-colors cursor-pointer ${
                    currentSource === src ? choiceOn : choiceOff
                  } disabled:opacity-40`}
                >
                  {src}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
