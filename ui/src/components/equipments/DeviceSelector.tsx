import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Radio, Check, ChevronDown, ChevronUp, Search } from "lucide-react";
import type { EquipmentType } from "../../types";
import { getDevices, type DeviceWithData } from "../../api";
import {
  CANDIDATE_BASED_TYPES,
  bindingCandidatesOf,
  computeBindingCandidates,
  usableOrders,
  type BindingCandidate,
} from "../../lib/binding-candidates";
import { freeCandidates } from "../../lib/binding-utils";
import { isCompatibleDevice, looksLikeWaterValve } from "./device-types";
import { isEvChargerDevice, isMeteredChargerDevice } from "../../lib/ev-charger-contract";
import {
  homeBatteryPowerDevice,
  isHomeBatteryDevice,
  meterReadings,
} from "../../lib/home-battery-contract";
import { formatPower, formatRawValue } from "../../lib/format";

// Spec 150 — CANDIDATE_BASED_TYPES now lives in the shared binding-candidates
// module (single source of truth with the backend and bindingUtils). A device
// is compatible iff it exposes ≥1 candidate; a channel picker appears when N>1.

interface DeviceSelectorProps {
  equipmentType: EquipmentType;
  selectedDeviceIds: string[];
  onSelectionChange: (deviceIds: string[]) => void;
  /** Called when the user picks a channel for a multi-channel device.
   * Maps deviceId → candidate.id. Absent = use the first candidate. */
  onCandidateChange?: (candidateByDevice: Record<string, string>) => void;
  /** Device IDs already bound to other equipments — excluded from the list. */
  boundDeviceIds?: Set<string>;
  /** Per-device set of device_order keys already bound on other equipments.
   * Used to hide candidates whose order keys are all consumed. */
  boundOrderKeysByDevice?: Record<string, Set<string>>;
  /** Per-device set of device_data keys already bound on other equipments.
   * Used to hide data-only candidates (PV channels) already taken. */
  boundDataKeysByDevice?: Record<string, Set<string>>;
}

export function DeviceSelector({
  equipmentType,
  selectedDeviceIds,
  onSelectionChange,
  onCandidateChange,
  boundDeviceIds,
  boundOrderKeysByDevice,
  boundDataKeysByDevice,
}: DeviceSelectorProps) {
  const { t } = useTranslation();
  const [allDevices, setAllDevices] = useState<DeviceWithData[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedDevice, setExpandedDevice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState("");
  /** deviceId → chosen candidate.id (only for devices with N>1 candidates). */
  const [candidateByDevice, setCandidateByDevice] = useState<Record<string, string>>({});

  useEffect(() => {
    setLoading(true);
    getDevices()
      .then((all) => {
        setAllDevices(all);
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
      });
  }, []);

  // Exclude devices already bound to other equipments, and an annex's devices
  // (spec 230: the box binds them, never Sowel).
  const ownDevices = allDevices.filter((d) => !d.annexId);
  const availableDevices = boundDeviceIds
    ? ownDevices.filter((d) => !boundDeviceIds.has(d.id))
    : ownDevices;

  const isCandidateBased = CANDIDATE_BASED_TYPES.has(equipmentType);

  /** Per-device candidate list for the current equipment type (candidate-based
   * types only). Candidates whose order keys are ALL already bound on this
   * device (consumed by another equipment) are filtered out. */
  const candidatesByDevice = useMemo(() => {
    if (!isCandidateBased) return new Map<string, BindingCandidate[]>();
    const map = new Map<string, BindingCandidate[]>();
    for (const d of availableDevices) {
      // Spec 263: the plan's own channels, commands included, or a relay in
      // measures only would silently get the first channel's readings.
      const all = computeBindingCandidates(equipmentType, d.data, d.orders ?? []);
      map.set(
        d.id,
        // Spec 258: a meter in use stays in the list of a battery's form, which
        // says who uses it: hidden, the user would look for it in vain.
        equipmentType === "home_battery"
          ? all
          : freeCandidates(all, boundOrderKeysByDevice?.[d.id], boundDataKeysByDevice?.[d.id]),
      );
    }
    return map;
  }, [
    availableDevices,
    equipmentType,
    isCandidateBased,
    boundOrderKeysByDevice,
    boundDataKeysByDevice,
  ]);

  let compatible: DeviceWithData[] = availableDevices.filter((d) =>
    isCandidateBased
      ? (candidatesByDevice.get(d.id)?.length ?? 0) > 0 &&
        bindingCandidatesOf(equipmentType, d).length > 0
      : isCompatibleDevice(equipmentType, d),
  );
  // Exclude smart water valves from light/switch creation flows so they don't
  // pollute the list (they report `on_off_state` like any relay).
  if (equipmentType === "light_onoff" || equipmentType === "switch") {
    compatible = compatible.filter((device) => !looksLikeWaterValve(device));
  }
  // Spec 193 — the real chargers, then the energy meters.
  if (equipmentType === "ev_charger") {
    const own = compatible.filter((d) => isEvChargerDevice(d.data, usableOrders(d)));
    compatible = [...own, ...compatible.filter((d) => !own.includes(d))];
  }

  // Spec 258: a power of a meter that no other equipment reads.
  const isFreePower = (d: DeviceWithData, key: string) => {
    const power = d.data.find((x) => x.key === key);
    const bound = boundDataKeysByDevice?.[d.id];
    return !power || !bound || !meterReadings(d.data, power).some((x) => bound.has(x.key));
  };
  const isMeterInUse = (d: DeviceWithData) =>
    equipmentType === "home_battery" &&
    homeBatteryPowerDevice([d]) !== null &&
    !isHomeBatteryDevice(d.data) &&
    !(candidatesByDevice.get(d.id) ?? []).some((c) => isFreePower(d, c.id));

  // Spec 258: what knows the battery, then the free meters, then those in use.
  if (equipmentType === "home_battery") {
    const rank = (d: DeviceWithData) =>
      isHomeBatteryDevice(d.data) || !homeBatteryPowerDevice([d]) ? 0 : isMeterInUse(d) ? 2 : 1;
    compatible = [...compatible].sort((a, b) => rank(a) - rank(b));
  }

  const baseDevices = showAll ? availableDevices : compatible;
  const filterLower = filter.toLowerCase();
  const devices = filterLower
    ? baseDevices.filter((d) => d.name.toLowerCase().includes(filterLower))
    : baseDevices;

  const emitCandidates = (next: Record<string, string>) => {
    setCandidateByDevice(next);
    onCandidateChange?.(next);
  };

  // A solar panel is exactly one inverter channel → one device, one channel.
  // Selecting another inverter replaces the selection rather than adding to it.
  const singleDevice = equipmentType === "solar_panel";

  const toggleDevice = (deviceId: string) => {
    if (selectedDeviceIds.includes(deviceId)) {
      onSelectionChange(selectedDeviceIds.filter((id) => id !== deviceId));
      if (candidateByDevice[deviceId]) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { [deviceId]: _, ...rest } = candidateByDevice;
        emitCandidates(rest);
      }
      return;
    }
    const cs = candidatesByDevice.get(deviceId);
    if (singleDevice) {
      // Replace selection; pre-pick the first free channel (the picker still
      // lets the user switch when the inverter has more than one free channel).
      onSelectionChange([deviceId]);
      emitCandidates(cs && cs.length >= 1 ? { [deviceId]: cs[0].id } : {});
      return;
    }
    onSelectionChange([...selectedDeviceIds, deviceId]);
    // Auto-pick the only candidate if there's just one — callers don't need
    // to know about candidates when there's no choice to make.
    if (cs && cs.length === 1 && !candidateByDevice[deviceId]) {
      emitCandidates({ ...candidateByDevice, [deviceId]: cs[0].id });
    } else if (cs && cs.length > 1 && equipmentType === "home_battery") {
      // Spec 258: the form asks about one power at once: the first free one.
      const device = availableDevices.find((d) => d.id === deviceId);
      const free = device && cs.find((c) => isFreePower(device, c.id));
      emitCandidates({ ...candidateByDevice, [deviceId]: (free ?? cs[0]).id });
    }
  };

  const pickCandidate = (deviceId: string, candidateId: string) => {
    emitCandidates({ ...candidateByDevice, [deviceId]: candidateId });
  };

  if (loading) {
    return <p className="text-small text-text-tertiary py-4">{t("deviceSelector.loading")}</p>;
  }

  if (allDevices.length === 0) {
    return <p className="text-small text-text-tertiary py-4">{t("deviceSelector.noDevices")}</p>;
  }

  return (
    <div>
      {/* Show all toggle when filter is active and hides some devices */}
      {compatible.length < availableDevices.length && (
        <div className="flex items-center justify-between mb-2">
          <span className="text-caption text-text-tertiary">
            {t("deviceSelector.compatible", {
              count: compatible.length,
              total: availableDevices.length,
            })}
          </span>
          <button
            type="button"
            onClick={() => setShowAll(!showAll)}
            className="text-caption text-primary hover:underline"
          >
            {showAll ? t("deviceSelector.showCompatible") : t("deviceSelector.showAll")}
          </button>
        </div>
      )}

      {/* Filter by name */}
      <div className="relative mb-2">
        <Search
          size={14}
          strokeWidth={1.5}
          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary"
        />
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("devices.filterPlaceholder")}
          className="w-full pl-8 pr-3 py-1.5 text-caption border border-border bg-surface rounded-sm outline-none placeholder:text-text-tertiary focus:border-primary transition-colors duration-150"
        />
      </div>

      {devices.length === 0 ? (
        <p className="text-small text-text-tertiary py-4">{t("deviceSelector.noCompatible")}</p>
      ) : (
        <div className="space-y-1 max-h-[300px] overflow-y-auto">
          {devices.map((device) => {
            const isSelected = selectedDeviceIds.includes(device.id);
            const isExpanded = expandedDevice === device.id;
            const inUse = isMeterInUse(device);
            const isCompatible = compatible.includes(device) && !inUse;

            return (
              <div key={device.id}>
                <div
                  className={`
                    flex items-center gap-3 px-3 py-2.5 rounded-sm cursor-pointer
                    transition-colors duration-150
                    ${isSelected ? "bg-primary-light border border-primary/30" : "bg-border-light/50 hover:bg-border-light border border-transparent"}
                  `}
                  onClick={() => toggleDevice(device.id)}
                >
                  <div
                    className={`
                      flex-shrink-0 w-5 h-5 rounded-sm border flex items-center justify-center
                      ${isSelected ? "bg-primary-fill border-primary-fill text-white" : "border-border bg-surface"}
                    `}
                  >
                    {isSelected && <Check size={12} strokeWidth={2} />}
                  </div>
                  <Radio size={16} strokeWidth={1.5} className="text-text-tertiary flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <span
                      className={`text-small font-medium ${isCompatible ? "text-text" : "text-text-secondary"}`}
                    >
                      {device.name}
                    </span>
                    {equipmentType === "ev_charger" &&
                      isMeteredChargerDevice(device.data, usableOrders(device)) && (
                        <span className="text-micro font-medium text-text-secondary bg-border-light rounded-full px-2 py-0.5 ml-2">
                          {t("deviceSelector.meteredOnly")}
                        </span>
                      )}
                    {inUse && (
                      <span className="text-micro font-medium text-text-secondary bg-border-light rounded-full px-2 py-0.5 ml-2 whitespace-nowrap">
                        {t("homeBattery.devices.inUse")}
                      </span>
                    )}
                    {device.manufacturer && (
                      <span className="text-micro text-text-tertiary ml-2">
                        {device.manufacturer} {device.model ?? ""}
                      </span>
                    )}
                  </div>
                  <div
                    className={`
                      w-2 h-2 rounded-full flex-shrink-0
                      ${device.status === "online" ? "bg-success" : device.status === "offline" ? "bg-error" : "bg-text-tertiary"}
                    `}
                  />
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedDevice(isExpanded ? null : device.id);
                    }}
                    className="p-1 text-text-tertiary hover:text-text-secondary"
                  >
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                </div>

                {/* Candidate picker — only when selected and the device
                 * exposes multiple functional channels for this type. */}
                {isSelected &&
                  (() => {
                    const cs = candidatesByDevice.get(device.id) ?? [];
                    if (cs.length <= 1) return null;
                    const picked = candidateByDevice[device.id];
                    return (
                      <div className="ml-11 mt-1 mb-2 space-y-1">
                        <div className="text-small font-medium text-text-secondary mb-1">
                          {t("deviceSelector.pickChannel")}
                        </div>
                        {cs.map((c) => {
                          const isPicked = picked === c.id;
                          // Solar panel: friendly "Canal N" label + the channel's
                          // live power, so the user can tell which physical panel
                          // is which. Other types keep the raw label + key list.
                          const chMatch =
                            equipmentType === "solar_panel" ? /^ch(\d+)$/.exec(c.id) : null;
                          const chPower = chMatch
                            ? device.data.find((x) => x.key === `ch${chMatch[1]}_power`)?.value
                            : null;
                          return (
                            <label
                              key={c.id}
                              className={`flex items-center gap-2 px-2 py-1.5 rounded-sm cursor-pointer text-caption ${
                                isPicked
                                  ? "bg-primary/10 text-text"
                                  : "hover:bg-border-light/40 text-text-secondary"
                              }`}
                            >
                              <input
                                type="radio"
                                name={`candidate-${device.id}`}
                                checked={isPicked}
                                onChange={() => pickCandidate(device.id, c.id)}
                              />
                              {chMatch ? (
                                <>
                                  <span className="font-medium">
                                    {t("deviceSelector.channel", { n: chMatch[1] })}
                                  </span>
                                  {typeof chPower === "number" && (
                                    <span className="text-text-tertiary text-micro tabular-nums">
                                      {formatPower(chPower)}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <>
                                  <span>{c.label}</span>
                                  {c.dataKeys.length + c.orderKeys.length > 0 && (
                                    <span className="text-text-tertiary text-micro">
                                      ({[...new Set([...c.dataKeys, ...c.orderKeys])].join(", ")})
                                    </span>
                                  )}
                                </>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    );
                  })()}

                {/* Device data details */}
                {isExpanded && (
                  <div className="ml-11 mt-1 mb-2 text-micro text-text-tertiary space-y-0.5">
                    {device.data.map((d) => (
                      <div key={d.id} className="flex items-center gap-2">
                        <span className="font-mono">{d.key}</span>
                        <span className="text-text-tertiary">({d.category})</span>
                        <span className="text-text-secondary">{formatRawValue(d.value)}</span>
                        {d.unit && <span>{d.unit}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
