import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { EquipmentWithDetails } from "../../types";
import { LightControl } from "./LightControl";
import { SolarControl } from "./SolarControl";
import { findMainOnOffOrder } from "./bindingUtils";
import { SensorValues } from "./SensorValues";
import { EquipmentStatusBadge } from "./EquipmentStatusBadge";
import { ShutterControl } from "./ShutterControl";
import { ThermostatCard } from "./ThermostatCard";
import { GateControl } from "./GateControl";
import { WaterValveControl } from "./WaterValveControl";
import { VmcControl } from "./VmcControl";
import { useEquipmentState } from "./useEquipmentState";
import { TYPE_LABELS } from "./equipment-type-meta";
import { familyOf, tileClasses } from "../../lib/equipment-family";
import { shownStatus } from "../../lib/shown-status";
import { equipmentLinkState } from "../../lib/equipment-origin";
import { useAnnexOrders } from "../annexes/useAnnexOrders";
import { OFFLINE_CARD, OFFLINE_TEXT } from "./useShownOffline";
import type { Translate } from "../../i18n/translate";

interface EquipmentCardProps {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
}

/**
 * Spec 122 — surface the display's current brightness inline in the
 * card subtitle so the zone view shows at-a-glance whether the panel
 * is asleep (`Off`) or lit (`<pct> %`).  Returns null when the data
 * binding is missing or the value is not numeric.
 */
function displayBrightnessSummary(equipment: EquipmentWithDetails, t: Translate): string | null {
  const binding = equipment.dataBindings.find((b) => b.category === "display_brightness");
  if (!binding) return null;
  const v = binding.value;
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  if (v <= 0) return t("displays.card.off");
  return t("displays.card.brightness", { pct: Math.round(v) });
}

export function EquipmentCard({ equipment, onExecuteOrder: execute }: EquipmentCardProps) {
  const { t } = useTranslation();
  // Spec 230 — an annex's equipment says why its order failed, or that its annex is unreachable.
  const annexOrders = useAnnexOrders(equipment, (alias, value) =>
    execute(equipment.id, alias, value),
  );
  const onExecuteOrder = (_equipmentId: string, alias: string, value: unknown) =>
    annexOrders.exec(alias, value);
  const {
    isLight,
    isSwitch,
    isShutterFamily,
    isSensor,
    isThermostat,
    isGate,
    iconElement,
    iconColor,
    sensorBindings,
    batteryBindings,
    batteryAlert,
  } = useEquipmentState(equipment);

  // Spec 116 — offline, nothing on the card reads as live, as on the zone page.
  const status = shownStatus(equipment);
  const offline = status === "offline" || annexOrders.down;

  return (
    <div
      className={`
        card flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 px-4 py-3
        ${offline ? OFFLINE_CARD : ""}
      `}
    >
      {/* Icon */}
      <div
        className={`
          flex-shrink-0 w-9 h-9 rounded-sm flex items-center justify-center
          ${offline ? `opacity-55 ${tileClasses(familyOf(equipment), false)}` : iconColor}
        `}
      >
        {iconElement}
      </div>

      {/* Info */}
      <Link
        to={`/equipments/${equipment.id}`}
        state={equipmentLinkState(t("nav.equipments"), "/equipments")}
        className="flex-1 min-w-0 hover:opacity-80"
      >
        <div className={`text-body font-medium text-text truncate ${offline ? OFFLINE_TEXT : ""}`}>
          {equipment.name}
        </div>
        <div
          className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption ${
            offline ? "text-text-secondary" : "text-text-tertiary"
          }`}
        >
          <span>
            <span className={offline ? OFFLINE_TEXT : ""}>
              {t(TYPE_LABELS[equipment.type])}
              {equipment.dataBindings.length === 0 && `, ${t("equipments.noBindings")}`}
              {!equipment.enabled && `, ${t("common.disabled")}`}
              {equipment.type === "display" &&
                equipment.enabled &&
                displayBrightnessSummary(equipment, t) &&
                `, ${displayBrightnessSummary(equipment, t)}`}
            </span>
            {annexOrders.note && <span className="text-warning-ink">, {annexOrders.note}</span>}
          </span>
          {/* With the type, so it wraps below it on a narrow card (#1499). */}
          <EquipmentStatusBadge
            status={status}
            reason={equipment.statusReason}
            iconOnly={status === "degraded"}
            className={offline ? OFFLINE_TEXT : ""}
          />
        </div>
      </Link>

      {/* Sensor / Button values */}
      {/* On phones the values take a second line, aligned under the name
          (36 px icon + 12 px gap = pl-12). Offline, the badge stands for the
          last readings, as on the zone page; a low battery stays (#1499). */}
      {isSensor && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 basis-full sm:basis-auto pl-12 sm:pl-0 empty:hidden">
          <SensorValues
            sensorBindings={offline ? [] : sensorBindings}
            batteryBindings={batteryBindings}
            batteryAlert={batteryAlert}
            layout="wrap"
          />
        </div>
      )}

      {/* Light / switch / water heater quick control (smart plug = ON/OFF relay,
          same surface). Spec 152: a dedicated solar toggle renders alongside
          (or instead of, on permanent mains) the main on/off. */}
      {(isLight || isSwitch || equipment.type === "water_heater") && equipment.enabled && (
        <div className="flex items-center gap-2">
          {!!findMainOnOffOrder(equipment.orderBindings) && (
            <LightControl
              equipment={equipment}
              onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
              compact
            />
          )}
          <SolarControl
            equipment={equipment}
            onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
            compact
          />
        </div>
      )}

      {/* Shutter / Awning quick control (shared control surface, awning relabels) */}
      {isShutterFamily && equipment.enabled && (
        <ShutterControl
          equipment={equipment}
          onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
          compact
        />
      )}

      {/* Thermostat quick control */}
      {isThermostat && equipment.enabled && (
        <ThermostatCard
          equipment={equipment}
          onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
          compact
        />
      )}

      {/* Gate quick control */}
      {isGate && equipment.enabled && (
        <GateControl
          equipment={equipment}
          onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
          compact
        />
      )}

      {/* Water valve quick control */}
      {equipment.type === "water_valve" && equipment.enabled && (
        <WaterValveControl
          equipment={equipment}
          onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
          compact
        />
      )}

      {/* VMC speed control (spec 153) */}
      {equipment.type === "vmc" && equipment.enabled && (
        <VmcControl
          equipment={equipment}
          onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
          compact
        />
      )}
    </div>
  );
}
