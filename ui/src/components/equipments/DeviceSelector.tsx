import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Radio, Check, ChevronDown, ChevronUp, Search } from "lucide-react";
import type { EquipmentType } from "../../types";
import { getDevices, type DeviceWithData } from "../../api";
import {
  CANDIDATE_BASED_TYPES,
  computeBindingCandidates,
  type BindingCandidate,
} from "../../lib/binding-candidates";
import { freeCandidates } from "../../lib/binding-utils";
import { EQUIPMENT_TYPE_CATEGORIES } from "./equipment-type-meta";
import { isEvChargerDevice, isMeteredChargerDevice } from "../../lib/ev-charger-contract";
import { isElectricVehicleDevice } from "../../lib/electric-vehicle-contract";
import { isThermostatDevice } from "../../lib/thermostat-contract";
import { formatPower } from "../../lib/format";

/** Maps EquipmentType to required data keys for filtering (when category alone is too broad). */
const EQUIPMENT_TYPE_DATA_KEYS: Partial<Record<EquipmentType, string[]>> = {
  // thermostat: no entry — compatibility is the contract identity (spec 177),
  // a `setpoint` data category or a `set_setpoint` order category, never the
  // raw Panasonic key `targetTemperature` this used to require.
  weather_forecast: ["j1_condition"],
  media_player: ["volume", "input_source"],
  appliance: ["state", "remaining_time"],
  water_valve: ["flow", "irrigation_capacity", "irrigation_duration", "irrigation_interval"],
  // Pool equipments are key-driven because vendor data categories are noisy
  // (Tasmota emits category="generic" for relays and "position" for shutters).
  // Match on common relay / shutter keys so multi-channel devices appear.
  pool_pump: ["power1", "power2", "power3", "power4", "POWER", "state"],
  pool_cover: [
    "shutter_position",
    "shutter1_position",
    "shutter2_position",
    "shutter_state",
    "shutter1_state",
    "shutter2_state",
  ],
};

/** Data keys that strongly indicate a smart water valve (used to exclude from light/switch lists). */
const WATER_VALVE_MARKERS = new Set([
  "flow",
  "irrigation_capacity",
  "irrigation_duration",
  "irrigation_interval",
]);

function looksLikeWaterValve(device: DeviceWithData): boolean {
  return device.data.some((d) => WATER_VALVE_MARKERS.has(d.key));
}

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
      const all = computeBindingCandidates(equipmentType, d.data, d.orders ?? []);
      map.set(
        d.id,
        freeCandidates(all, boundOrderKeysByDevice?.[d.id], boundDataKeysByDevice?.[d.id]),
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

  const categories = EQUIPMENT_TYPE_CATEGORIES[equipmentType];
  const requiredKeys = EQUIPMENT_TYPE_DATA_KEYS[equipmentType];
  let compatible: DeviceWithData[] = isCandidateBased
    ? availableDevices.filter((d) => (candidatesByDevice.get(d.id)?.length ?? 0) > 0)
    : equipmentType === "thermostat"
      ? availableDevices.filter((d) => isThermostatDevice(d.data, d.orders ?? []))
      : // Spec 182 — a charger is identified by its contract categories; spec 193
        // — then the energy meters, for a charger that reports nothing itself.
        equipmentType === "ev_charger"
        ? [
            ...availableDevices.filter((d) => isEvChargerDevice(d.data, d.orders ?? [])),
            ...availableDevices.filter((d) => isMeteredChargerDevice(d.data, d.orders ?? [])),
          ]
        : // Spec 183 — a car is identified by its traction-battery level.
          equipmentType === "electric_vehicle"
          ? availableDevices.filter((d) => isElectricVehicleDevice(d.data, d.orders ?? []))
          : requiredKeys
            ? availableDevices.filter((device) =>
                device.data.some((d) => requiredKeys.includes(d.key)),
              )
            : categories && categories.length > 0
              ? availableDevices.filter((device) =>
                  device.data.some((d) => categories.includes(d.category)),
                )
              : availableDevices;

  // Spec 150 — gate is candidate-based: blind single-button gates (Somfy RTS
  // gate_trigger), LoRa R1..R4 relays, Zigbee on/off relays (SONOFF MINI-ZBD)
  // and contact-only sensors all yield candidates, so the former gate-specific
  // filter here is gone.

  // Exclude smart water valves from light/switch creation flows so they don't
  // pollute the list (their `state` is misclassified as `light_state`).
  if (equipmentType === "light_onoff" || equipmentType === "switch") {
    compatible = compatible.filter((device) => !looksLikeWaterValve(device));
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
            const isCompatible = compatible.includes(device);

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
                      isMeteredChargerDevice(device.data, device.orders ?? []) && (
                        <span className="text-micro font-medium text-text-secondary bg-border-light rounded-full px-2 py-0.5 ml-2">
                          {t("deviceSelector.meteredOnly")}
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
                        <span className="text-text-secondary">
                          {d.value !== null && d.value !== undefined ? String(d.value) : "–"}
                        </span>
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
