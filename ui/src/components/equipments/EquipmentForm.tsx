import { useState, useEffect, useMemo, Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { EquipmentType, ZoneWithChildren } from "../../types";
import { DeviceSelector } from "./DeviceSelector";
import { importWithReload } from "../../lib/lazy-page";
import { getDevices, type DeviceWithData } from "../../api";
import { typesOfferedOnEdit } from "../../../../src/shared/equipment-type-change";
import { flattenZonesWithPath, withoutAnnexZones } from "../../lib/zone-path";
import { FIELD_LABEL } from "../ui/text-roles";
import { apiErrorText } from "../../lib/api-error";
import { btnPrimary, btnSecondary } from "../ui/buttons";
import type { HomeBatteryChoice } from "./HomeBatteryDevices";

const EQUIPMENT_TYPE_KEYS: { value: EquipmentType; labelKey: string }[] = [
  { value: "light_onoff", labelKey: "equipments.type.light_onoff" },
  { value: "light_dimmable", labelKey: "equipments.type.light_dimmable" },
  { value: "light_color", labelKey: "equipments.type.light_color" },
  { value: "shutter", labelKey: "equipments.type.shutter" },
  { value: "awning", labelKey: "equipments.type.awning" },
  { value: "door", labelKey: "equipments.type.door" },
  { value: "window", labelKey: "equipments.type.window" },
  { value: "switch", labelKey: "equipments.type.switch" },
  { value: "sensor", labelKey: "equipments.type.sensor" },
  { value: "button", labelKey: "equipments.type.button" },
  { value: "thermostat", labelKey: "equipments.type.thermostat" },
  { value: "weather", labelKey: "equipments.type.weather" },
  { value: "weather_forecast", labelKey: "equipments.type.weather_forecast" },
  { value: "gate", labelKey: "equipments.type.gate" },
  { value: "heater", labelKey: "equipments.type.heater" },
  { value: "water_heater", labelKey: "equipments.type.water_heater" },
  { value: "energy_meter", labelKey: "equipments.type.energy_meter" },
  { value: "main_energy_meter", labelKey: "equipments.type.main_energy_meter" },
  { value: "energy_production_meter", labelKey: "equipments.type.energy_production_meter" },
  { value: "home_battery", labelKey: "equipments.type.home_battery" },
  { value: "solar_panel", labelKey: "equipments.type.solar_panel" },
  { value: "media_player", labelKey: "equipments.type.media_player" },
  { value: "washing_machine", labelKey: "equipments.type.washing_machine" },
  { value: "appliance", labelKey: "equipments.type.appliance" },
  { value: "water_valve", labelKey: "equipments.type.water_valve" },
  { value: "pool_pump", labelKey: "equipments.type.pool_pump" },
  { value: "pool_cover", labelKey: "equipments.type.pool_cover" },
  { value: "pool_heat_pump", labelKey: "equipments.type.pool_heat_pump" },
  { value: "display", labelKey: "equipments.type.display" },
  { value: "camera", labelKey: "equipments.type.camera" },
  { value: "vmc", labelKey: "equipments.type.vmc" },
  { value: "ups", labelKey: "equipments.type.ups" },
  { value: "ev_charger", labelKey: "equipments.type.ev_charger" },
  { value: "electric_vehicle", labelKey: "equipments.type.electric_vehicle" },
];

// Each brings texts of its own: fetched only for the types that show it.
const HomeBatteryDevices = lazy(() =>
  importWithReload(() => import("./HomeBatteryDevices")).then((m) => ({
    default: m.HomeBatteryDevices,
  })),
);
const NotifySwitch = lazy(() =>
  importWithReload(() => import("../cameras/CameraNotify")).then((m) => ({
    default: m.NotifySwitch,
  })),
);

export interface EquipmentFormData {
  name: string;
  type: EquipmentType;
  zoneId: string;
  selectedDeviceIds: string[];
  /** For candidate-based types: deviceId → chosen candidate.id. */
  candidateByDevice?: Record<string, string>;
  /** Spec 251: a new camera whose detections notify. */
  notifyDetections?: boolean;
  /** Spec 258: a battery whose meter reads the other way round. */
  invertDirection?: boolean;
}

interface EquipmentFormProps {
  title: string;
  initial?: {
    name: string;
    type: EquipmentType;
    zoneId: string;
  };
  defaultZoneId?: string;
  zones: ZoneWithChildren[];
  onSubmit: (data: EquipmentFormData) => Promise<void>;
  onClose: () => void;
  boundDeviceIds?: Set<string>;
  /** Per-device set of device_order keys already bound on other equipments. */
  boundOrderKeysByDevice?: Record<string, Set<string>>;
  /** Per-device set of device_data keys already bound on other equipments. */
  boundDataKeysByDevice?: Record<string, Set<string>>;
  /** Equipment types to exclude from the type selector (e.g. singleton types already created). */
  excludeTypes?: Set<EquipmentType>;
}

export function EquipmentForm({
  title,
  initial,
  defaultZoneId,
  zones,
  onSubmit,
  onClose,
  boundDeviceIds,
  boundOrderKeysByDevice,
  boundDataKeysByDevice,
  excludeTypes,
}: EquipmentFormProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"info" | "devices">("info");
  const [name, setName] = useState(initial?.name ?? "");
  const [type, setType] = useState<EquipmentType>(initial?.type ?? "light_onoff");
  const [zoneId, setZoneId] = useState(initial?.zoneId ?? defaultZoneId ?? "");
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([]);
  const [candidateByDevice, setCandidateByDevice] = useState<Record<string, string>>({});
  const [notifyDetections, setNotifyDetections] = useState(false);
  const [battery, setBattery] = useState<HomeBatteryChoice | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allDevices, setAllDevices] = useState<DeviceWithData[]>([]);

  useEffect(() => {
    if (type === "pool_heat_pump" || type === "camera") {
      getDevices()
        .then(setAllDevices)
        .catch(() => setAllDevices([]));
    }
  }, [type]);

  // For pool_heat_pump, both bindings are required:
  //  - a device exposing pool_water_temperature (the PAC itself)
  //  - a device exposing on_off_state — the relay driving the filtration pump,
  //    bound read-only as `filtration_state` so the computed water temp is
  //    only trusted while water is actually flowing through the PAC sensor.
  const poolHeatPumpValidation = useMemo(() => {
    if (type !== "pool_heat_pump") return { ok: true, hasPac: true, hasRelay: true };
    const selected = allDevices.filter((d) => selectedDeviceIds.includes(d.id));
    const hasPac = selected.some((d) =>
      d.data.some((x) => x.category === "pool_water_temperature"),
    );
    // eslint-disable-next-line no-restricted-syntax -- what a device has, no point is picked
    const hasRelay = selected.some((d) => d.data.some((x) => x.category === "on_off_state"));
    return { ok: hasPac && hasRelay, hasPac, hasRelay };
  }, [type, allDevices, selectedDeviceIds]);

  // Spec 251: asked for a new camera only, when what it is made of can detect.
  const canDetect =
    !initial &&
    type === "camera" &&
    allDevices.some(
      (d) =>
        selectedDeviceIds.includes(d.id) && d.data.some((x) => x.category === "camera_detection"),
    );

  // Spec 230 — an annex's zones take no equipment of Sowel's.
  const flatZones = useMemo(() => flattenZonesWithPath(withoutAnnexZones(zones)), [zones]);
  const availableTypes = excludeTypes
    ? EQUIPMENT_TYPE_KEYS.filter((et) => !excludeTypes.has(et.value))
    : EQUIPMENT_TYPE_KEYS;
  // Spec 190 — on edit, only a shutter / awning / door may change type, and only
  // within those three: their bindings stay valid. Anything else stays locked.
  const offeredOnEdit = initial ? typesOfferedOnEdit(initial.type) : null;
  const sortedTypes = [...availableTypes]
    .filter((et) => offeredOnEdit === null || offeredOnEdit.includes(et.value))
    .sort((a, b) => t(a.labelKey).localeCompare(t(b.labelKey)));

  const handleCreate = async () => {
    if (!name.trim() || !zoneId || saving) return;

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        name: name.trim(),
        type,
        zoneId,
        selectedDeviceIds,
        candidateByDevice,
        ...(canDetect && notifyDetections && { notifyDetections: true }),
        ...(type === "home_battery" && battery?.invertDirection && { invertDirection: true }),
      });
      onClose();
    } catch (err) {
      setError(apiErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
    }
  };

  const deviceSelector = (
    <DeviceSelector
      equipmentType={type}
      selectedDeviceIds={selectedDeviceIds}
      onSelectionChange={setSelectedDeviceIds}
      onCandidateChange={setCandidateByDevice}
      boundDeviceIds={boundDeviceIds}
      boundOrderKeysByDevice={boundOrderKeysByDevice}
      boundDataKeysByDevice={boundDataKeysByDevice}
    />
  );

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-surface rounded-lg w-full max-w-[520px] mx-4 max-h-[90vh] flex flex-col shadow-lg">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border-light flex-shrink-0">
          <h2 className="text-lead font-semibold text-text">{title}</h2>
          <button
            onClick={onClose}
            className="text-text-tertiary hover:text-text-secondary transition-colors"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Form */}
        <div className="flex flex-col flex-1 overflow-hidden">
          <div className="p-6 space-y-4 overflow-y-auto flex-1">
            {step === "info" && (
              <>
                {/* Type */}
                <div>
                  <label className={FIELD_LABEL}>{t("equipments.form.type")}</label>
                  <select
                    value={type}
                    onChange={(e) => {
                      setType(e.target.value as EquipmentType);
                      setSelectedDeviceIds([]);
                      // The channels of a type mean nothing for another.
                      setCandidateByDevice({});
                    }}
                    className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm outline-none focus:border-primary transition-colors duration-150"
                    disabled={offeredOnEdit !== null && offeredOnEdit.length < 2}
                  >
                    {sortedTypes.map((et) => (
                      <option key={et.value} value={et.value}>
                        {t(et.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Name */}
                <div>
                  <label className={FIELD_LABEL}>{t("equipments.form.name")}</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={t("equipments.form.namePlaceholder")}
                    className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm outline-none placeholder:text-text-tertiary focus:border-primary transition-colors duration-150"
                    autoFocus
                    maxLength={100}
                  />
                </div>

                {/* Zone */}
                <div>
                  <label className={FIELD_LABEL}>{t("equipments.form.zone")}</label>
                  <select
                    value={zoneId}
                    onChange={(e) => setZoneId(e.target.value)}
                    className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm outline-none focus:border-primary transition-colors duration-150"
                  >
                    <option value="">{t("equipments.form.selectZone")}</option>
                    {flatZones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {step === "devices" && type === "home_battery" && (
              <Suspense fallback={null}>
                <HomeBatteryDevices
                  deviceIds={selectedDeviceIds}
                  candidateByDevice={candidateByDevice}
                  onChoice={setBattery}
                >
                  {deviceSelector}
                </HomeBatteryDevices>
              </Suspense>
            )}

            {step === "devices" && type !== "home_battery" && (
              <>
                <p className="text-small text-text-secondary">
                  {t("equipments.form.deviceInstruction")}
                </p>
                {deviceSelector}
                {canDetect && (
                  <div className="border-t border-border-light pt-4">
                    <Suspense fallback={null}>
                      <NotifySwitch on={notifyDetections} onChange={setNotifyDetections} />
                    </Suspense>
                  </div>
                )}
                {type === "pool_heat_pump" && !poolHeatPumpValidation.ok && (
                  <p className="text-caption text-warning-ink">
                    {!poolHeatPumpValidation.hasPac
                      ? "Sélectionnez la PAC (Polytropic)."
                      : "Sélectionnez aussi la pompe de filtration (Sonoff/relais ON-OFF)."}
                  </p>
                )}
              </>
            )}

            {/* Error */}
            {error && <p className="text-small text-error">{error}</p>}
          </div>

          {/* Actions */}
          <div className="flex justify-between gap-3 px-6 py-4 border-t border-border-light flex-shrink-0">
            {step === "devices" ? (
              <>
                <button type="button" onClick={() => setStep("info")} className={btnSecondary}>
                  {t("common.back")}
                </button>
                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={
                    !name.trim() ||
                    !zoneId ||
                    saving ||
                    !poolHeatPumpValidation.ok ||
                    (type === "home_battery" && battery === null)
                  }
                  className={btnPrimary}
                >
                  {saving ? t("common.creating") : initial ? t("common.save") : t("common.create")}
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={onClose} className={btnSecondary}>
                  {t("common.cancel")}
                </button>
                {initial ? (
                  <button
                    type="button"
                    onClick={handleCreate}
                    disabled={!name.trim() || !zoneId || saving}
                    className={btnPrimary}
                  >
                    {saving ? t("common.saving") : t("common.save")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStep("devices")}
                    disabled={!name.trim() || !zoneId}
                    className={btnPrimary}
                  >
                    {t("equipments.form.nextDevices")}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
