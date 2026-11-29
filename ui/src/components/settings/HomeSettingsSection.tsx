import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { useTimezone } from "../../store/useTimezone";
import { RestartToast } from "../system/RestartToast";
import { getSettings, updateSettings } from "../../api";
import { FIELD_LABEL } from "../ui/text-roles";

// ============================================================
// Home Settings (location + sunlight offsets)
// ============================================================

export function HomeSettingsSection() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [homeName, setHomeName] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [sunriseOffset, setSunriseOffset] = useState("30");
  const [sunsetOffset, setSunsetOffset] = useState("45");
  const [showRestartToast, setShowRestartToast] = useState(false);
  const [initial, setInitial] = useState({
    homeName: "",
    latitude: "",
    longitude: "",
    sunriseOffset: "30",
    sunsetOffset: "45",
  });
  const tz = useTimezone((s) => s.tz);
  const tzSource = useTimezone((s) => s.source);
  const tzLoaded = useTimezone((s) => s.loaded);

  useEffect(() => {
    getSettings()
      .then((all) => {
        const name = all["home.name"] ?? "";
        // Normalize decimal separator: storage uses `.`, but legacy rows
        // may have `,` from older saves. UI inputs are dot-only.
        const lat = (all["home.latitude"] ?? "").replace(",", ".");
        const lon = (all["home.longitude"] ?? "").replace(",", ".");
        const sr = all["home.sunriseOffset"] ?? "30";
        const ss = all["home.sunsetOffset"] ?? "45";
        setHomeName(name);
        setLatitude(lat);
        setLongitude(lon);
        setSunriseOffset(sr);
        setSunsetOffset(ss);
        setInitial({
          homeName: name,
          latitude: lat,
          longitude: lon,
          sunriseOffset: sr,
          sunsetOffset: ss,
        });
      })
      .finally(() => setLoading(false));
  }, []);

  const dirty =
    homeName !== initial.homeName ||
    latitude !== initial.latitude ||
    longitude !== initial.longitude ||
    sunriseOffset !== initial.sunriseOffset ||
    sunsetOffset !== initial.sunsetOffset;

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateSettings({
        "home.name": homeName,
        "home.latitude": latitude,
        "home.longitude": longitude,
        "home.sunriseOffset": sunriseOffset,
        "home.sunsetOffset": sunsetOffset,
      });
      const locationChanged = latitude !== initial.latitude || longitude !== initial.longitude;
      setInitial({ homeName, latitude, longitude, sunriseOffset, sunsetOffset });
      if (locationChanged) {
        setShowRestartToast(true);
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="card p-5">
        <h2 className="text-body font-semibold text-text mb-4">{t("settings.home")}</h2>
        <Loader2 size={16} className="animate-spin text-text-tertiary" />
      </section>
    );
  }

  return (
    <section className="card p-5">
      <h2 className="text-body font-semibold text-text mb-1">{t("settings.home")}</h2>
      <p className="text-caption text-text-tertiary mb-4">{t("settings.homeDescription")}</p>
      <div className="space-y-3">
        <div>
          <label className={FIELD_LABEL}>{t("settings.homeName")}</label>
          <input
            type="text"
            value={homeName}
            onChange={(e) => setHomeName(e.target.value)}
            placeholder={t("settings.homeNamePlaceholder")}
            className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text placeholder:text-text-tertiary focus:outline-none focus:border-primary"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={FIELD_LABEL}>{t("settings.latitude")}</label>
            <input
              type="text"
              inputMode="decimal"
              value={latitude}
              onChange={(e) => setLatitude(e.target.value.replace(",", "."))}
              placeholder="48.8566"
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text placeholder:text-text-tertiary focus:outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className={FIELD_LABEL}>{t("settings.longitude")}</label>
            <input
              type="text"
              inputMode="decimal"
              value={longitude}
              onChange={(e) => setLongitude(e.target.value.replace(",", "."))}
              placeholder="2.3522"
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text placeholder:text-text-tertiary focus:outline-none focus:border-primary"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={FIELD_LABEL}>{t("settings.sunriseOffset")}</label>
            <input
              type="number"
              value={sunriseOffset}
              onChange={(e) => setSunriseOffset(e.target.value)}
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
            <p className="text-caption text-text-tertiary mt-1">
              {t("settings.sunriseOffsetHelp")}
            </p>
          </div>
          <div>
            <label className={FIELD_LABEL}>{t("settings.sunsetOffset")}</label>
            <input
              type="number"
              value={sunsetOffset}
              onChange={(e) => setSunsetOffset(e.target.value)}
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
            <p className="text-caption text-text-tertiary mt-1">{t("settings.sunsetOffsetHelp")}</p>
          </div>
        </div>
        {tzLoaded && (
          <div className="pt-3 border-t border-border-light">
            <label className={FIELD_LABEL}>{t("settings.timezone")}</label>
            <div className="flex items-center gap-2">
              <span className="text-small font-mono text-text px-2 py-1 bg-background rounded-sm border border-border">
                {tz}
              </span>
              <span
                className={`text-micro ${
                  tzSource === "fallback" ? "text-warning-ink" : "text-text-tertiary"
                }`}
              >
                {tzSource === "auto" && t("settings.timezoneSourceAuto")}
                {tzSource === "env" && t("settings.timezoneSourceEnv")}
                {tzSource === "fallback" && t("settings.timezoneSourceFallback")}
              </span>
            </div>
          </div>
        )}
        {dirty && (
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 text-small font-medium bg-primary-fill text-white rounded-sm hover:bg-primary-fill-hover transition-colors disabled:opacity-50"
          >
            {saving ? t("common.saving") : t("common.save")}
          </button>
        )}
      </div>
      {showRestartToast && <RestartToast onClose={() => setShowRestartToast(false)} />}
    </section>
  );
}
