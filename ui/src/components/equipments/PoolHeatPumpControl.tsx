import { useTranslation } from "react-i18next";
import type { EquipmentWithDetails } from "../../types";
import { findDataByCategory } from "./bindingUtils";
import { formatTemperature } from "../../lib/format";
import { poolWaterTemperature } from "./pool-water";
import { SetpointStepper } from "./SetpointStepper";
import { resolveSetpoint } from "./setpoint";
import { useSetpointCommitDelay } from "../../hooks/useSetpointCommit";

interface Props {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  compact?: boolean;
  /**
   * Draw the water temperature and the mode beside the setpoint (default). The
   * Maison row draws them itself, as readings that give way first (#1163).
   */
  withReadings?: boolean;
}

/** The water temperature, as the compact rows show it. */
export function PoolHeatPumpWaterTemp({
  equipment,
  compact = true,
}: {
  equipment: EquipmentWithDetails;
  compact?: boolean;
}) {
  const water = poolWaterTemperature(equipment);
  return (
    <div className="flex items-baseline gap-0.5">
      <span className="text-small font-semibold text-text tabular-nums leading-none">
        {formatTemperature(water, { style: compact ? "compact" : "full" })}
      </span>
    </div>
  );
}

/** The pump's reported mode, or nothing when it reports none. */
export function PoolHeatPumpModeBadge({ equipment }: { equipment: EquipmentWithDetails }) {
  const mode = findDataByCategory(equipment.dataBindings, ["appliance_state"], ["mode"])?.value;
  if (typeof mode !== "string" || !mode) return null;
  return (
    <span
      className={`text-micro font-medium px-1.5 py-0.5 rounded-full ${
        mode.toUpperCase() === "OFF"
          ? "bg-border-light text-text-tertiary"
          : "bg-error/10 text-error"
      }`}
    >
      {mode}
    </span>
  );
}

export function PoolHeatPumpControl({
  equipment,
  onExecuteOrder,
  compact,
  withReadings = true,
}: Props) {
  const { t } = useTranslation();
  // The setpoint is read by `resolveSetpoint`, and its stepper sends one order
  // after the last tap (spec 196, slice 8a).
  const setpoint = resolveSetpoint(equipment);
  const commitDelay = useSetpointCommitDelay(equipment);
  const setpointOrder = setpoint.order;

  return (
    <div className={`flex items-center gap-2 ${compact ? "" : "py-1"}`}>
      {withReadings && (
        <>
          <PoolHeatPumpWaterTemp equipment={equipment} compact={!!compact} />
          <PoolHeatPumpModeBadge equipment={equipment} />
        </>
      )}
      {setpointOrder && setpoint.value !== null && equipment.enabled && (
        <SetpointStepper
          size={compact ? "sm" : "md"}
          value={setpoint.value}
          min={setpoint.min}
          max={setpoint.max}
          step={setpoint.step}
          unit="°C"
          label={t("thermostat.target")}
          debounceMs={commitDelay}
          onCommit={(v) => onExecuteOrder(setpointOrder, v)}
        />
      )}
    </div>
  );
}
