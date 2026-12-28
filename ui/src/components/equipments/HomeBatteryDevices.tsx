import "../../i18n/equipment";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { computeBindingCandidates } from "../../lib/binding-candidates";
import { formatPower } from "../../lib/format";
import {
  HOME_BATTERY_POWER_CATEGORY,
  homeBatteryActivity,
  homeBatteryPowerDevice,
  homeBatteryWatts,
  isHomeBatteryDevice,
  meterReadings,
} from "../../lib/home-battery-contract";
import { useDevices } from "../../store/useDevices";
import { useEquipments } from "../../store/useEquipments";
import { SegmentedControl } from "../ui/SegmentedControl";

/** What is known of the battery's power once the devices are chosen. */
export interface HomeBatteryChoice {
  invertDirection: boolean;
}

/**
 * Spec 258: what measures the battery. Its own device, or a meter on its cable,
 * whose sign depends on how it was mounted: the user says what the battery does
 * now. `onChoice` gets null while the battery cannot be made. Around the device
 * list (`children`) when there is one.
 */
export function HomeBatteryDevices({
  deviceIds,
  candidateByDevice,
  equipmentId,
  onChoice,
  children,
}: {
  deviceIds: string[];
  candidateByDevice: Record<string, string>;
  /** The battery whose devices are changed. */
  equipmentId?: string;
  onChoice: (choice: HomeBatteryChoice | null) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const devices = useDevices((s) => s.devices);
  const deviceData = useDevices((s) => s.deviceData);
  const equipments = useEquipments((s) => s.equipments);
  const [answer, setAnswer] = useState<{ meterId: string; inverted: boolean | null } | null>(null);

  const chosen = deviceIds.map((id) => ({
    id,
    name: devices[id]?.name ?? "",
    data: deviceData[id] ?? [],
  }));
  const source = homeBatteryPowerDevice(chosen);

  // A meter: which of its powers, who else reads it, and what it says now.
  const channels =
    source && !isHomeBatteryDevice(source.data)
      ? computeBindingCandidates("home_battery", source.data, [])
      : [];
  const channel = channels.find((c) => c.id === candidateByDevice[source!.id]) ?? channels[0];
  const meter = channel && source?.data.find((d) => d.key === channel.id);
  const readings = meter ? meterReadings(source!.data, meter).map((d) => d.id) : [];
  const other =
    meter &&
    equipments.find(
      (e) =>
        e.id !== equipmentId &&
        e.type !== "home_battery" &&
        e.dataBindings.some((b) => readings.includes(b.deviceDataId)),
    );
  // The power this battery already reads: its direction was settled, and holds
  // until the user says otherwise.
  const power = meter ?? source?.data.find((d) => d.category === HOME_BATTERY_POWER_CATEGORY);
  const current = equipments.find((e) => e.id === equipmentId);
  const settled =
    power !== undefined && current?.dataBindings.some((b) => b.deviceDataId === power.id)
      ? current.invertDirection === true
      : null;
  const watts = homeBatteryWatts(meter?.value);
  const atRest = watts === null || homeBatteryActivity(watts) === "idle";
  const answered =
    meter && answer?.meterId === meter.id
      ? answer
      : meter && settled !== null
        ? { inverted: settled }
        : null;

  const ready = source !== null && !other && (!meter || atRest || answered !== null);
  const invertDirection = answered?.inverted ?? settled ?? false;
  useEffect(() => {
    onChoice(ready ? { invertDirection } : null);
  }, [ready, invertDirection, onChoice]);

  return (
    <>
      {children && (
        <div>
          <p className="text-small text-text">{t("homeBattery.devices.title")}</p>
          <p className="text-caption text-text-tertiary">{t("homeBattery.devices.which")}</p>
          <p className="text-caption text-text-tertiary">{t("homeBattery.devices.both")}</p>
        </div>
      )}
      {children}
      {deviceIds.length > 0 && !source && (
        <p role="status" className="text-small text-warning-ink">
          {t("homeBattery.devices.noPower")}
        </p>
      )}
      {source && deviceIds.length > 1 && (
        <p className="text-small text-text-secondary">
          {t("homeBattery.readFrom", { name: source.name })}
        </p>
      )}
      {other && (
        <p role="status" className="text-small text-warning-ink">
          {t("homeBattery.devices.used", { name: other.name })}
        </p>
      )}
      {meter && !other && (
        <div className="space-y-2">
          {atRest ? (
            <p className="text-small text-text-secondary">
              {t(watts === null ? "homeBattery.devices.never" : "homeBattery.devices.atRest")}
            </p>
          ) : (
            <>
              <p className="text-small text-text">
                {t("homeBattery.devices.question", { power: formatPower(watts) })}
              </p>
              <SegmentedControl
                fill
                label={t("homeBattery.devices.doing")}
                // The meter may change sign while the form is open: what was said
                // of it still holds, the battery now does the opposite.
                value={
                  !answered
                    ? ""
                    : answered.inverted === null
                      ? "unknown"
                      : watts > 0 !== answered.inverted
                        ? "charging"
                        : "discharging"
                }
                onChange={(said) =>
                  setAnswer({
                    meterId: meter.id,
                    inverted: said === "unknown" ? null : (said === "charging") !== watts > 0,
                  })
                }
                options={[
                  { value: "charging", label: t("homeBattery.devices.charging") },
                  { value: "discharging", label: t("homeBattery.devices.discharging") },
                  { value: "unknown", label: t("homeBattery.devices.unknown") },
                ]}
              />
              {answered?.inverted === null && (
                <p className="text-caption text-text-secondary">{t("homeBattery.devices.later")}</p>
              )}
            </>
          )}
          <p className="text-caption text-text-tertiary">{t("homeBattery.devices.signed")}</p>
        </div>
      )}
    </>
  );
}
