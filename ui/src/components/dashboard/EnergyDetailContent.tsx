import "../../i18n/equipment";
import { useTranslation } from "react-i18next";
import type { EquipmentWithDetails } from "../../types";
import { meterExtras } from "../../lib/metering";
import { ElectricalMeteringPanel } from "../equipments/ElectricalMeteringPanel";
import { EnergyDataPanel } from "../equipments/EnergyDataPanel";
import { MeterExtraReadings } from "../equipments/ExtraReadings";
import { HomeBatteryPanel } from "../equipments/HomeBatteryPanel";

/**
 * What the sheet of a metering plug (spec 255), a meter or a home battery (spec
 * 272) reads, as on its page. One file, so that the first load carries none of it.
 */
export function EnergyDetailContent({ equipment }: { equipment: EquipmentWithDetails }) {
  const { t } = useTranslation();
  if (equipment.type === "home_battery") return <HomeBatteryPanel bare equipment={equipment} />;

  const totals = equipment.computedData ?? [];
  const plug = equipment.type === "switch";
  const extras = plug ? [] : meterExtras(equipment.dataBindings);
  // An `energy` alone is only the last increment: the totals are what shows.
  const empty =
    !plug &&
    extras.length === 0 &&
    !equipment.dataBindings.some((b) => b.category !== "energy" && b.value !== null) &&
    !totals.some((c) => typeof c.value === "number");
  if (empty) return <p className="text-small text-text-secondary">{t("homeBattery.never")}</p>;
  return (
    <div className="flex flex-col gap-4">
      <ElectricalMeteringPanel section equipment={equipment} />
      <EnergyDataPanel
        section
        computedData={totals}
        isProduction={equipment.type === "energy_production_meter"}
      />
      <MeterExtraReadings equipment={equipment} readings={extras} />
    </div>
  );
}
