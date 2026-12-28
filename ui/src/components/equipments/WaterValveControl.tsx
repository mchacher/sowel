import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Power, Loader2, Droplets, Battery, AlertTriangle, Play } from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { findDataByCategory, findOrderByCategory } from "./bindingUtils";
import { useShownOffline } from "./useShownOffline";
import { formatPercent } from "../../lib/format";
import { btnSecondarySm } from "../ui/buttons";
import { waterFlowReading } from "../../../../src/shared/water-flow";

interface WaterValveControlProps {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  compact?: boolean;
  /**
   * Compact only: draw the read-only state beside the control (default). The
   * Maison row draws it itself, as a reading that gives way first (#1163).
   */
  withReadings?: boolean;
}

/** Returns true if the device status is a known abnormal state. */
function isAbnormalStatus(status: string): boolean {
  const s = status.toLowerCase();
  if (s.includes("normal")) return false;
  return s.includes("shortage") || s.includes("leak") || s.includes("error") || s.includes("fault");
}

/**
 * The flow while the valve is open, as the compact rows show it — nothing when
 * it is closed, the flow is unbound, or the valve has no state order (the
 * compact control then draws nothing at all).
 */
export function WaterValveFlow({ equipment }: { equipment: EquipmentWithDetails }) {
  const stateBinding = findDataByCategory(equipment.dataBindings, ["on_off_state"], ["state"]);
  const flowBinding = waterFlowReading(equipment.dataBindings);
  const isOn = stateBinding?.value === true || stateBinding?.value === "ON";
  const hasStateOrder = !!findOrderByCategory(equipment.orderBindings, ["toggle_power"], ["state"]);
  const flow = flowBinding && typeof flowBinding.value === "number" ? flowBinding.value : null;
  if (!hasStateOrder || flow === null || !isOn) return null;
  return <FlowReading flow={flow} />;
}

function FlowReading({ flow }: { flow: number }) {
  return (
    <div className="flex items-baseline gap-0.5 text-text-secondary">
      <span className="text-small font-medium tabular-nums">{flow}</span>
      <span className="text-micro text-text-tertiary">m³/h</span>
    </div>
  );
}

export function WaterValveControl({
  equipment,
  onExecuteOrder,
  compact,
  withReadings = true,
}: WaterValveControlProps) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const [watering, setWatering] = useState(false);
  const [duration, setDuration] = useState(10);

  // Category-first resolvers — alias falls back for legacy / manually-bound
  // valves (spec 110).
  const stateBinding = findDataByCategory(equipment.dataBindings, ["on_off_state"], ["state"]);
  const flowBinding = waterFlowReading(equipment.dataBindings);
  const batteryBinding = findDataByCategory(equipment.dataBindings, ["battery"], ["battery"]);
  const statusBinding = equipment.dataBindings.find((b) => b.alias === "status");

  const isOn = stateBinding?.value === true || stateBinding?.value === "ON";
  // #1585: as LightControl. Offline, the last state is not current: grey, the
  // button names its action, and the last flow is not shown.
  const offline = useShownOffline(equipment);
  const shownOpen = isOn && !offline;
  const actionLabel = t(isOn ? "controls.close" : "controls.open");

  const flow = flowBinding && typeof flowBinding.value === "number" ? flowBinding.value : null;
  const battery =
    batteryBinding && typeof batteryBinding.value === "number" ? batteryBinding.value : null;
  const statusRaw =
    statusBinding && typeof statusBinding.value === "string" ? statusBinding.value : null;
  const statusAbnormal = statusRaw !== null && isAbnormalStatus(statusRaw);
  const statusLabel = statusRaw
    ? t(`water.status.${statusRaw}`, { defaultValue: statusRaw.replace(/_/g, " ") })
    : null;

  const stateOrderBinding = findOrderByCategory(
    equipment.orderBindings,
    ["toggle_power"],
    ["state"],
  );
  const hasStateOrder = !!stateOrderBinding;
  // Timed watering uses z2m's universal "on with timed off" pattern
  // ({"state":"ON","on_time":600}) — published atomically through the
  // composite payload support added in plugin v1.2.0. No separate `duration`
  // alias binding is required: any z2m switch with on_time firmware support
  // (incl. SONOFF SWV) accepts it.
  // Spec 267 — no other plugin takes an object: Tasmota sends « [OBJECT OBJECT] »
  // and the valve stays shut. z2m names an on/off `state`, or `state_<channel>`:
  // the auto-watering recipe tells them apart by this same key.
  const hasTimedWatering = !!stateOrderBinding && /^state(_|$)/.test(stateOrderBinding.key);

  /**
   * Compute the right ON/OFF payload for the state order.
   *
   * The SONOFF SWV state is exposed by z2m as `binary` (mapped to our `boolean`
   * DataType), but z2m actually expects string payloads "ON" / "OFF" / "TOGGLE"
   * — sending raw `true`/`false` is rejected. We always send the string form
   * for the state alias, mirroring LightControl which has the same convention.
   */
  const stateValue = (turnOn: boolean): unknown => {
    if (!stateOrderBinding) return turnOn ? "ON" : "OFF";
    const onVal = stateOrderBinding.enumValues?.find((v) => /^on$/i.test(v)) ?? "ON";
    const offVal = stateOrderBinding.enumValues?.find((v) => /^off$/i.test(v)) ?? "OFF";
    return turnOn ? onVal : offVal;
  };

  const handleToggle = async (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    if (executing || !stateOrderBinding) return;
    setExecuting(true);
    try {
      await onExecuteOrder(stateOrderBinding.alias, stateValue(!isOn));
    } finally {
      setExecuting(false);
    }
  };

  const handleWaterNow = async () => {
    if (watering || !stateOrderBinding) return;
    setWatering(true);
    try {
      // Composite payload: state + on_time published in a single MQTT
      // message. The z2m plugin (v1.2.0+) detects an object value and
      // publishes it directly instead of wrapping under `payloadKey`.
      // Keyed by the bound device order (`state`, or `state_l1` on a
      // multi-channel relay): the core accepts a timed composite only on the
      // order's own key, since z2m publishes the object as is (issue #1310).
      await onExecuteOrder(stateOrderBinding.alias, {
        [stateOrderBinding.key]: stateValue(true),
        on_time: duration * 60,
      });
    } finally {
      setWatering(false);
    }
  };

  // ============================================================
  // Compact mode — used in equipment list
  // ============================================================
  if (compact) {
    if (!hasStateOrder) return null;
    return (
      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        {withReadings && flow !== null && shownOpen && <FlowReading flow={flow} />}
        <button
          onClick={handleToggle}
          disabled={executing || !equipment.enabled}
          className={`
            p-2 rounded-sm transition-colors duration-150 cursor-pointer
            ${
              shownOpen
                ? "bg-active text-on-active hover:bg-active/80"
                : "bg-border-light text-text-tertiary hover:bg-border hover:text-text-secondary"
            }
            disabled:opacity-50 disabled:cursor-not-allowed
          `}
          title={actionLabel}
        >
          {executing ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Power size={16} strokeWidth={1.5} />
          )}
        </button>
      </div>
    );
  }

  // ============================================================
  // Full mode — used in equipment detail page
  // ============================================================
  return (
    <div className="space-y-3">
      {/* Toggle row — compact horizontal pill (matches LightControl) */}
      {hasStateOrder && (
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`
              flex items-center gap-2 px-4 py-2 rounded-sm text-small font-medium
              transition-colors duration-150
              ${
                shownOpen
                  ? "bg-active text-on-active hover:bg-active/80"
                  : "bg-border-light text-text-secondary hover:bg-border hover:text-text"
              }
              disabled:opacity-50
            `}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Power size={16} strokeWidth={1.5} />
            )}
            {offline ? actionLabel : isOn ? t("water.open") : t("water.closed")}
          </button>

          {/* Live flow inline when open */}
          {flow !== null && shownOpen && (
            <div className="flex items-center gap-1.5 text-text-secondary">
              <Droplets size={14} strokeWidth={1.5} />
              <span className="text-body font-semibold tabular-nums">{flow}</span>
              <span className="text-caption text-text-tertiary">m³/h</span>
            </div>
          )}
        </div>
      )}

      {/* Inline indicators row — battery + status, only colored when alert */}
      {(battery !== null || statusLabel !== null) && (
        <div className="flex items-center gap-2 flex-wrap">
          {battery !== null && (
            <Indicator
              icon={<Battery size={13} strokeWidth={1.5} />}
              label={t("water.battery")}
              value={formatPercent(battery)}
              alert={battery < 20}
            />
          )}
          {statusLabel !== null && (
            <Indicator
              icon={<AlertTriangle size={13} strokeWidth={1.5} />}
              label={t("water.status")}
              value={statusLabel}
              alert={statusAbnormal}
            />
          )}
        </div>
      )}

      {/* Timed watering — single row, all grouped on the left */}
      {hasTimedWatering && (
        <div className="flex items-center gap-2 flex-wrap pt-1">
          <span className="text-caption text-text-tertiary">{t("water.duration")}</span>
          <input
            type="number"
            min={1}
            max={120}
            value={duration}
            onChange={(e) => setDuration(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
            className="w-14 px-2 py-1 text-small tabular-nums border border-border rounded-sm outline-none focus:border-primary"
          />
          <span className="text-caption text-text-tertiary mr-1">{t("water.minutes")}</span>
          <button
            onClick={handleWaterNow}
            disabled={watering || !equipment.enabled}
            className={btnSecondarySm}
          >
            {watering ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Play size={13} strokeWidth={2} />
            )}
            {t("water.waterNow", { minutes: duration })}
          </button>
        </div>
      )}
    </div>
  );
}

// Small inline indicator pill — only shows a status colour when in alert state
function Indicator({
  icon,
  label,
  value,
  alert,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  alert?: boolean;
}) {
  return (
    <div
      className={`
        inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border text-caption
        ${alert ? "border-error/30 bg-error/5 text-error" : "border-border bg-surface text-text-secondary"}
      `}
      title={label}
    >
      {icon}
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}
