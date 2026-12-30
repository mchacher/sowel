import "../../i18n/equipment";
import "../../i18n/energy";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { updateEquipment } from "../../api";
import type { EquipmentWithDetails } from "../../types";
import { useStalenessClock } from "../../hooks/useStalenessClock";
import { apiErrorText } from "../../lib/api-error";
import { batteryControlWords, fullChargeWords } from "../../lib/battery-control";
import { useBatteryControl } from "../../store/useBatteryControl";
import { EMPTY, formatPower } from "../../lib/format";
import { extraLabel, extraTextValue } from "../../lib/extra-labels";
import {
  HOME_BATTERY_COLOR,
  homeBatteryExtras,
  homeBatteryWords,
  readHomeBattery,
} from "../../lib/home-battery";
import { HOME_BATTERY_POWER_CATEGORY } from "../../lib/home-battery-contract";
import { btnSecondarySm } from "../ui/buttons";
import { HomeBatteryIcon } from "../icons/HomeBatteryIcon";
import { HomeBatteryBar } from "./HomeBatteryBar";
import { formatValue } from "./useEquipmentState";

/**
 * Home battery detail panel (spec 258). Read-only: the battery regulates
 * itself, or Sowel does and says how (spec 273). It says the direction in a word because this is the page where a
 * wrong sign is spotted, by comparing it with the maker's application: the
 * Configuration card turns it (`HomeBatteryDirection`).
 */
export function HomeBatteryPanel({ equipment }: { equipment: EquipmentWithDetails }) {
  const { t } = useTranslation();
  const battery = readHomeBattery(equipment, useStalenessClock());
  const words = homeBatteryWords(battery, t);
  const extras = homeBatteryExtras(equipment.dataBindings);
  const { control, fetch } = useBatteryControl();
  useEffect(() => {
    void fetch();
  }, [fetch]);
  const run = control?.batteryId === equipment.id ? batteryControlWords(control, t) : null;
  // With a meter beside the battery's own device, say which one is read.
  const meter =
    new Set(equipment.dataBindings.map((b) => b.deviceId)).size > 1 &&
    equipment.dataBindings.find((b) => b.category === HOME_BATTERY_POWER_CATEGORY)?.deviceName;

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
          {battery.contradicted && (
            <div className="text-caption text-text-tertiary">{t("homeBattery.contradicted")}</div>
          )}
          {run && (
            <div className="text-caption text-text-secondary" aria-live="polite">
              {run}
            </div>
          )}
          {run && control && !control.missing && (
            <div className="text-caption text-text-tertiary">
              {fullChargeWords(control, t).join(" ")}
            </div>
          )}
          {meter && (
            <div className="text-caption text-text-tertiary">
              {t("homeBattery.readFrom", { name: meter })}
            </div>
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

      {/* The Costs page is the home's: it knows nothing of an annex's battery. */}
      {!equipment.annexId && (
        <Link
          to="/energy/bilan"
          className="self-start text-small font-medium text-primary hover:underline"
        >
          {t("homeBattery.savings")}
        </Link>
      )}
    </div>
  );
}

/**
 * In the Configuration card: turns the direction, for a meter mounted the other
 * way round or a plugin that reads its maker's sign wrong.
 */
export function HomeBatteryDirection({
  equipment,
  onUpdated,
}: {
  equipment: EquipmentWithDetails;
  onUpdated: () => void;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turned = equipment.invertDirection === true;

  const turn = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateEquipment(equipment.id, { invertDirection: !turned });
      onUpdated();
    } catch (err) {
      setError(apiErrorText(err, t));
    }
    setSaving(false);
  };

  return (
    <div className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-small font-medium text-text-secondary">{t("homeBattery.wrongSign")}</p>
          {turned && <p className="text-caption text-text-tertiary">{t("homeBattery.turned")}</p>}
        </div>
        <button
          type="button"
          className={btnSecondarySm}
          disabled={saving}
          onClick={() => void turn()}
        >
          {t("homeBattery.turn")}
        </button>
      </div>
      {error && <p className="text-caption text-error mt-2">{error}</p>}
    </div>
  );
}
