import "../../i18n/equipment";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { WashingMachine } from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { formatEnergy, formatPercent, formatWithUnit } from "../../lib/format";
import { extraLabel } from "../../lib/extra-labels";
import {
  applianceDoor,
  applianceExtras,
  applianceIsOn,
  applianceState,
  applianceStateLabelKey,
  cycleEnergyKwh,
  cyclePhase,
  cycleProgress,
  cycleRemaining,
  cycleWaterLitres,
} from "../../lib/appliance";
import { formatSensorValue } from "./sensorUtils";

interface AppliancePanelProps {
  equipment: EquipmentWithDetails;
}

/** The machine's card on its equipment page. */
export function AppliancePanel({ equipment }: AppliancePanelProps) {
  const { t } = useTranslation();
  return (
    <div className="card p-4 mb-6">
      <h3 className="text-body font-semibold text-text mb-4">
        <WashingMachine size={16} strokeWidth={1.5} className="inline mr-2 text-text-tertiary" />
        {t("equipments.status")}
      </h3>
      <ApplianceDetails equipment={equipment} />
    </div>
  );
}

function stateTone(state: string): string {
  switch (state) {
    case "running":
      return "bg-active-bg text-active-ink";
    case "paused":
    case "interrupted":
      return "bg-warning/10 text-warning-ink";
    case "failure":
      return "bg-error/10 text-error";
    default:
      return "bg-border-light text-text-secondary";
  }
}

/** Everything the machine reports, shared by its page and the panel its tile opens (spec 246). */
export function ApplianceDetails({ equipment }: AppliancePanelProps) {
  const { t } = useTranslation();
  const bindings = equipment.dataBindings;

  // Spec 213 — on/off from the run state when there is one (reported, or
  // derived from a metering plug's watts), else from the power reading.
  const reported = applianceState(bindings);
  const state = applianceIsOn(bindings) ? (reported ?? "off") : "off";
  const stateLabelKey = applianceStateLabelKey(state);
  const isOff = state === "off";
  const inCycle = state === "running" || state === "paused";

  const phase = isOff ? null : cyclePhase(bindings);
  const progress = cycleProgress(bindings);
  const remaining = inCycle ? cycleRemaining(bindings) : null;
  const door = applianceDoor(bindings);
  const cycleEnergy = cycleEnergyKwh(bindings);
  const water = cycleWaterLitres(bindings);
  // The last increment says nothing next to the cycle's own total.
  const energyWh = bindings.find((b) => b.alias === "energy")?.value;
  const showEnergy = !isOff && cycleEnergy === null && typeof energyWh === "number" && energyWh > 0;

  const rows: { key: string; label: string; value: ReactNode }[] = [];
  const add = (key: string, label: string, value: ReactNode) => rows.push({ key, label, value });
  if (remaining) add("remaining", t("category.cycle_remaining_time"), remaining);
  if (door) add("door", t("appliance.door"), t(`appliance.door.${door}`, { defaultValue: door }));
  if (cycleEnergy !== null)
    add("cycleEnergy", t("category.cycle_energy"), formatEnergy(cycleEnergy));
  if (water !== null) add("cycleWater", t("category.cycle_water"), formatWithUnit(water, "L"));
  if (showEnergy) add("energy", t("category.energy"), formatEnergy(energyWh / 1000));

  const extras = applianceExtras(bindings);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className={`text-small font-semibold px-3 py-1 rounded-full ${stateTone(state)}`}>
          {stateLabelKey ? t(stateLabelKey) : state}
        </span>
        {phase && (
          <span className="text-small text-text-secondary">
            {t(`appliance.phase.${phase}`, { defaultValue: phase })}
          </span>
        )}
      </div>

      {inCycle && progress !== null && (
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-caption text-text-secondary">{t("common.progress")}</span>
            <span className="text-small tabular-nums font-semibold text-text">
              {formatPercent(progress)}
            </span>
          </div>
          <div className="h-2 bg-border-light rounded-full overflow-hidden">
            <div
              className="h-full bg-active rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, progress)}%` }}
            />
          </div>
        </div>
      )}

      {rows.length > 0 && <Rows rows={rows} />}

      {extras.length > 0 && (
        <div>
          <h4 className="text-caption text-text-tertiary">{t("appliance.otherData")}</h4>
          <Rows
            rows={extras.map((b) => ({
              key: b.id,
              label: extraLabel("appliance", b.alias, t),
              value: formatSensorValue(b.value, b.unit, t),
            }))}
          />
        </div>
      )}
    </div>
  );
}

function Rows({ rows }: { rows: { key: string; label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-border-light">
      {rows.map((r) => (
        <div key={r.key} className="flex items-baseline justify-between gap-3 py-2 text-small">
          <dt className="text-text-secondary">{r.label}</dt>
          <dd className="font-medium text-text tabular-nums break-words min-w-0">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
