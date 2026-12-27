import { createElement } from "react";
import type { EquipmentWithDetails } from "../../types";
import { EquipmentStatusBadge } from "../equipments/EquipmentStatusBadge";
import { SensorValues } from "../equipments/SensorValues";
import { useEquipmentState } from "../equipments/useEquipmentState";
import { OFFLINE_TEXT } from "../equipments/useShownOffline";
import { WidgetCard } from "./WidgetCard";
import { OFFLINE_EXCEPTIONS, atRest } from "./offline-tile";
import { CUSTOM_ICON_REGISTRY, customIconProps } from "./widget-icons";

/** The equipment's icon, muted, or the one the user chose, drawn at rest. */
export function OfflineIcon({
  equipment,
  iconKey,
}: {
  equipment: EquipmentWithDetails;
  iconKey?: string;
}) {
  const { iconElement } = useEquipmentState(atRest(equipment));
  const custom = iconKey ? CUSTOM_ICON_REGISTRY[iconKey] : undefined;
  return (
    <div
      className={`opacity-55 text-text-tertiary ${
        custom ? "" : "[&>svg]:size-24 [&>svg]:stroke-1"
      }`}
    >
      {custom
        ? createElement(
            custom.component,
            customIconProps(custom, { on: false, level: null, position: null }),
          )
        : iconElement}
    </div>
  );
}

/**
 * #1578: the tile of any offline equipment, as on the zone page: its icon and
 * the badge, no last value and no control.
 */
export function OfflineTile({
  label,
  sublabel,
  equipment,
  iconKey,
  onOpenDetail,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  iconKey?: string;
  onOpenDetail?: () => void;
}) {
  const { batteryBindings, batteryAlert } = useEquipmentState(equipment);
  return (
    <WidgetCard
      muted
      label={label}
      sublabel={sublabel}
      onClick={onOpenDetail}
      className={onOpenDetail ? "transition-colors hover:bg-primary-light/30" : ""}
    >
      {/* A timed tile is this card on a phone too, where it is only 160 px high. */}
      <div className="flex-1 min-h-0 flex items-center justify-center overflow-hidden max-sm:[&_svg]:size-16!">
        <OfflineIcon equipment={equipment} iconKey={iconKey} />
      </div>
      <div className="shrink-0 flex items-center justify-center gap-2 pt-1 pb-2">
        <EquipmentStatusBadge
          status="offline"
          reason={equipment.statusReason}
          className={OFFLINE_TEXT}
        />
        {OFFLINE_EXCEPTIONS[equipment.type] === "battery" && (
          <SensorValues
            sensorBindings={[]}
            batteryBindings={batteryBindings}
            batteryAlert={batteryAlert}
          />
        )}
      </div>
    </WidgetCard>
  );
}
