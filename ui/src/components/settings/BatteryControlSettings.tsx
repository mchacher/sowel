import "../../i18n/energy";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BatteryMedium } from "lucide-react";
import { updateSettings } from "../../api";
import { apiErrorText } from "../../lib/api-error";
import { batteryControlWords, fullChargeWords } from "../../lib/battery-control";
import { formatPower } from "../../lib/format";
import { useBatteryControl } from "../../store/useBatteryControl";
import { InfoTooltip } from "../InfoTooltip";
import { Switch } from "../ui/Switch";

const PREFIX = "energy.batteryControl.";
const INPUT =
  "w-full px-2 py-1 border border-border rounded-sm text-small text-text bg-background tabular-nums";

/**
 * Administration > Solar installation: Sowel runs the home battery (spec 273).
 * Shown only with a battery whose plugin takes orders: elsewhere there is
 * nothing to decide.
 */
export function BatteryControlSettings() {
  const { t } = useTranslation();
  const { control, fetch } = useBatteryControl();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Counted to put back in the fields the values the server kept. */
  const [refusals, setRefusals] = useState(0);
  /** Turned off just now: the battery waits for its maker's app. */
  const [released, setReleased] = useState(false);

  useEffect(() => {
    void fetch();
  }, [fetch]);

  if (!control || control.missing === "battery" || control.missing === "order") return null;
  const { enabled, missing, accepts, settings, cells, offPeakHours } = control;

  const save = async (key: string, value: string) => {
    setSaving(true);
    setError(null);
    try {
      await updateSettings({ [PREFIX + key]: value });
      if (key === "enabled") setReleased(value === "false");
    } catch (err) {
      setError(apiErrorText(err, t));
      setRefusals((n) => n + 1);
    }
    await fetch();
    setSaving(false);
  };

  const number = (
    key: "maxDischargeW" | "maxChargeW" | "minLevel" | "minCellVoltage",
    min: number,
    max: number,
    step = 1,
  ) => {
    const value = settings[key] ?? max;
    return (
      <div>
        <div className="flex items-center gap-1 mb-1">
          <label className="text-micro text-text-tertiary" htmlFor={`bat-${key}`}>
            {t(`batteryControl.${key}`)}
          </label>
          <InfoTooltip text={t(`batteryControl.${key}Help`)} label={t(`batteryControl.${key}`)} />
        </div>
        <input
          key={`${value} ${refusals}`}
          id={`bat-${key}`}
          type="number"
          inputMode={step < 1 ? "decimal" : "numeric"}
          step={step}
          min={min}
          max={max}
          disabled={saving}
          defaultValue={value}
          onBlur={(e) => {
            // Left untouched, even above a ceiling the battery has lowered since.
            if (e.target.value === String(value)) return;
            const typed = Number(e.target.value);
            if (e.target.value.trim() === "" || !Number.isFinite(typed)) {
              e.target.value = String(value);
              return;
            }
            const perUnit = Math.round(1 / step);
            const kept = Math.round(Math.min(max, Math.max(min, typed)) * perUnit) / perUnit;
            e.target.value = String(kept);
            if (kept !== value) void save(key, String(kept));
          }}
          className={INPUT}
        />
        {(key === "maxDischargeW" || key === "maxChargeW") && (
          <p className="text-micro text-text-tertiary mt-1">
            {t("batteryControl.accepts", { power: formatPower(max) })}
          </p>
        )}
      </div>
    );
  };
  const words = batteryControlWords(control, t);

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-1">
        <BatteryMedium size={18} strokeWidth={1.5} className="text-text-secondary" />
        <h2 className="text-lead font-semibold text-text">{t("batteryControl.title")}</h2>
        {(enabled || !missing) && (
          <span className="ml-auto">
            <Switch
              checked={enabled}
              disabled={saving}
              label={t("batteryControl.enable")}
              onChange={(on) => void save("enabled", String(on))}
            />
          </span>
        )}
      </div>
      <p className="text-caption text-text-tertiary mb-4">{t("batteryControl.hint")}</p>

      {missing ? (
        <p className="text-small text-text-secondary">{t(`batteryControl.missing.${missing}`)}</p>
      ) : (
        <>
          <p className="text-small text-text-secondary mb-4" aria-live="polite">
            {enabled
              ? (words ?? t("batteryControl.starting"))
              : t(released ? "batteryControl.released" : "batteryControl.before")}
          </p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 max-w-md">
            {accepts && accepts.dischargeW > 0 && number("maxDischargeW", 50, accepts.dischargeW)}
            {accepts && accepts.chargeW > 0 && number("maxChargeW", 50, accepts.chargeW)}
            {number("minLevel", 0, 90)}
            {cells && number("minCellVoltage", 2.9, 3.3, 0.01)}
            {offPeakHours && (
              <div>
                <div className="flex items-center gap-1 mb-1">
                  <label className="text-micro text-text-tertiary" htmlFor="bat-discharge">
                    {t("batteryControl.discharge")}
                  </label>
                  <InfoTooltip
                    text={t("batteryControl.dischargeHelp")}
                    label={t("batteryControl.discharge")}
                  />
                </div>
                <select
                  id="bat-discharge"
                  value={settings.discharge}
                  disabled={saving}
                  onChange={(e) => void save("discharge", e.target.value)}
                  className={INPUT}
                >
                  <option value="always">{t("batteryControl.always")}</option>
                  <option value="peak">{t("batteryControl.peak")}</option>
                </select>
              </div>
            )}
            {accepts && accepts.chargeW > 0 && (
              <div>
                <div className="flex items-center gap-1 mb-1">
                  <label className="text-micro text-text-tertiary" htmlFor="bat-full">
                    {t("batteryControl.fullChargeDays")}
                  </label>
                  <InfoTooltip
                    text={t("batteryControl.fullChargeDaysHelp")}
                    label={t("batteryControl.fullChargeDays")}
                  />
                </div>
                <select
                  id="bat-full"
                  value={settings.fullChargeDays ?? "never"}
                  disabled={saving}
                  onChange={(e) => void save("fullChargeDays", e.target.value)}
                  className={INPUT}
                >
                  {[7, 14, 30].map((days) => (
                    <option key={days} value={days}>
                      {t("batteryControl.everyDays", { days })}
                    </option>
                  ))}
                  <option value="never">{t("batteryControl.never")}</option>
                </select>
              </div>
            )}
          </div>
          {accepts && accepts.chargeW > 0 && (
            <p className="text-caption text-text-tertiary mt-3">
              {fullChargeWords(control, t).join(" ")}
            </p>
          )}
        </>
      )}
      {error && <p className="text-caption text-error mt-3">{error}</p>}
    </div>
  );
}
