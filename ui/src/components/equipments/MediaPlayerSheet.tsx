import { useTranslation } from "react-i18next";
import type { EquipmentWithDetails } from "../../types";
import { useAnnexOrders } from "../annexes/useAnnexOrders";
import { MediaPlayerControls } from "./MediaPlayerControls";

interface MediaPlayerSheetProps {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}

/** The controls of a media player in the panel of its tile (spec 256). */
export function MediaPlayerSheet({ equipment, onExecuteOrder }: MediaPlayerSheetProps) {
  const { t } = useTranslation();
  const annexOrders = useAnnexOrders(equipment, onExecuteOrder);
  if (!equipment.enabled) {
    return <p className="text-small text-text-secondary">{t("common.disabled")}</p>;
  }
  return (
    <div className="flex flex-col gap-3 mx-auto w-full max-w-md">
      <MediaPlayerControls equipment={equipment} onExecuteOrder={annexOrders.exec} />
      {annexOrders.note && (
        <p role="status" className="text-caption text-warning-ink">
          {annexOrders.note}
        </p>
      )}
    </div>
  );
}
