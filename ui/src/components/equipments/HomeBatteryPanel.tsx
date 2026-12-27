import { useTranslation } from "react-i18next";
import type { EquipmentWithDetails } from "../../types";
import { useStalenessClock } from "../../hooks/useStalenessClock";
import { EMPTY, formatPower } from "../../lib/format";
import { extraLabel, extraTextValue } from "../../lib/extra-labels";
import {
  HOME_BATTERY_COLOR,
  homeBatteryExtras,
  homeBatteryWords,
  readHomeBattery,
} from "../../lib/home-battery";
import { HomeBatteryIcon } from "../icons/HomeBatteryIcon";
import { HomeBatteryBar } from "./HomeBatteryBar";
import { formatValue } from "./useEquipmentState";

/**
 * Home battery detail panel (spec 258). Read-only: the battery regulates
 * itself. It says the direction in a word because this is the page where a
 * wrong sign is spotted, by comparing it with the maker's application.
 */
export function HomeBatteryPanel({ equipment }: { equipment: EquipmentWithDetails }) {
  const { t } = useTranslation();
  const battery = readHomeBattery(equipment, useStalenessClock());
  const words = homeBatteryWords(battery, t);
  const extras = homeBatteryExtras(equipment.dataBindings);

  return (
    <div className="card p-4 mb-6 flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <HomeBatteryIcon
          battery={battery}
          size={40}
          strokeWidth={1.5}
          className="shrink-0"
          style={{ color: HOME_BATTERY_COLOR }}
        />
        <div className="min-w-0 flex-1">
          <div
            className={`text-title font-semibold leading-tight ${battery.fresh ? "text-text" : "text-text-tertiary"}`}
          >
            {words.state}
          </div>
          {words.outdated && (
            <div className="text-caption text-text-tertiary">{words.outdated}</div>
          )}
        </div>
        <span
          className={`text-title font-semibold tabular-nums whitespace-nowrap ${battery.fresh ? "text-text" : "text-text-tertiary"}`}
          data-testid="home-battery-power"
        >
          {battery.fresh && battery.powerW !== null ? formatPower(Math.abs(battery.powerW)) : EMPTY}
        </span>
      </div>

      {battery.level !== null && (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between text-small">
            <span className="text-text-secondary">{t("homeBattery.level")}</span>
            <span className="font-semibold text-text tabular-nums">{words.level}</span>
          </div>
          <HomeBatteryBar level={battery.level} />
        </div>
      )}

      {extras.length > 0 && (
        <div className="flex flex-col gap-1 pt-3 border-t border-border-light">
          {extras.map((b) => (
            <div key={b.id} className="flex items-center justify-between gap-3 text-small">
              <span className="text-text-secondary">{extraLabel("homeBattery", b.alias, t)}</span>
              <span className="tabular-nums text-text">
                {typeof b.value === "string"
                  ? extraTextValue("homeBattery", b.alias, b.value, t)
                  : formatValue(b.value, b.unit)}
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="text-caption text-text-tertiary">{t("homeBattery.signHint")}</p>
    </div>
  );
}
