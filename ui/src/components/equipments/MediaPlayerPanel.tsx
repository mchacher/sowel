import { useTranslation } from "react-i18next";
import { Monitor } from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { MediaPlayerControls } from "./MediaPlayerControls";

interface MediaPlayerPanelProps {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}

/** The controls of a media player on its equipment page. */
export function MediaPlayerPanel({ equipment, onExecuteOrder }: MediaPlayerPanelProps) {
  const { t } = useTranslation();
  return (
    <div className="card p-4 mb-6">
      <h3 className="text-body font-semibold text-text mb-4">
        <Monitor size={16} strokeWidth={1.5} className="inline mr-2 text-text-tertiary" />
        {t("equipments.controls")}
      </h3>
      <div className="max-w-md">
        <MediaPlayerControls equipment={equipment} onExecuteOrder={onExecuteOrder} />
      </div>
    </div>
  );
}
