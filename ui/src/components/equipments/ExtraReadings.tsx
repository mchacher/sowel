import "../../i18n/equipment";
import { useTranslation } from "react-i18next";
import type { DataBindingWithValue, EquipmentWithDetails } from "../../types";
import { EMPTY } from "../../lib/format";
import { extraLabel, extraTextValue } from "../../lib/extra-labels";
import { formatValue } from "./useEquipmentState";
import { useShownOffline } from "./useShownOffline";

/**
 * What the maker reports beyond the contract, one reading per line (specs 258,
 * 272). Offline, a dash: nothing here has an age to say that it is old.
 */
export function ExtraReadings({
  equipment,
  readings,
  namespace,
}: {
  equipment: EquipmentWithDetails;
  readings: readonly DataBindingWithValue[];
  /** Where the names are: `homeBattery` or `meter`. */
  namespace: string;
}) {
  const { t } = useTranslation();
  const offline = useShownOffline(equipment);
  return (
    <div className="flex flex-col gap-1">
      {readings.map((b) => (
        <div key={b.id} className="flex items-center justify-between gap-3 text-small">
          <span className="text-text-secondary">{extraLabel(namespace, b.alias, t)}</span>
          <span className={`tabular-nums ${offline ? "text-text-tertiary" : "text-text"}`}>
            {offline
              ? EMPTY
              : typeof b.value === "string"
                ? extraTextValue(namespace, b.alias, b.value, t)
                : formatValue(b.value, b.unit)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The last section of a meter's Energy card and of its sheet (spec 272). */
export function MeterExtraReadings({
  equipment,
  readings,
}: {
  equipment: EquipmentWithDetails;
  readings: readonly DataBindingWithValue[];
}) {
  const { t } = useTranslation();
  if (readings.length === 0) return null;
  return (
    <div data-energy-section>
      <h4 className="text-caption font-medium text-text-tertiary mb-2">
        {t("meter.otherReadings")}
      </h4>
      <ExtraReadings equipment={equipment} readings={readings} namespace="meter" />
    </div>
  );
}
