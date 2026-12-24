import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Gauge } from "lucide-react";
import type { DataBindingWithValue, DataCategory } from "../../types";
import {
  getSensorBindings,
  getAllBatteryBindings,
  getBatteryIcon,
  getBatteryColor,
  getSensorCategoryIcon,
  isBooleanSensorCategory,
  booleanSensorTone,
  formatBooleanSensor,
  formatSensorValue,
  isBooleanActive,
} from "./sensorUtils";
import { ElapsedCounter } from "./SensorValues";
import { humanizeAlias } from "../../lib/humanize-alias";
import { Sparkline } from "../history/Sparkline";

/** Categories that produce continuous numeric data suitable for sparklines. */
const SPARKLINE_CATEGORIES = new Set([
  "temperature",
  "temperature_water",
  "temperature_soil",
  "temperature_other",
  "temperature_outdoor",
  "temperature_device",
  "humidity",
  "humidity_soil",
  "humidity_other",
  "humidity_outdoor",
  "luminosity",
  "pressure",
  "power",
  "energy",
  "co2",
  "noise",
  "voltage",
  "current",
]);

interface SensorDataPanelProps {
  bindings: DataBindingWithValue[];
  equipmentId: string;
}

export function SensorDataPanel({ bindings, equipmentId }: SensorDataPanelProps) {
  const { t } = useTranslation();
  return (
    <div className="card p-4 mb-6">
      <h3 className="text-body font-semibold text-text flex items-center gap-2 mb-4">
        <Gauge size={16} strokeWidth={1.5} className="text-text-tertiary" />
        {t("sensors.title")}
      </h3>
      <SensorDataRows bindings={bindings} equipmentId={equipmentId} />
    </div>
  );
}

/** Every reading bound on a sensor, shared by its page and its dashboard panel (#1486). */
export function SensorDataRows({ bindings, equipmentId }: SensorDataPanelProps) {
  const { t } = useTranslation();
  const sensorBindings = getSensorBindings(bindings);
  const batteryBindings = getAllBatteryBindings(bindings);
  // The motion sensitivity is a setting: it has its admin row in Configuration (spec 234).
  const otherBindings = bindings.filter(
    (b) =>
      !sensorBindings.includes(b) &&
      !batteryBindings.includes(b) &&
      b.category !== "motion_sensitivity",
  );

  if (sensorBindings.length + batteryBindings.length + otherBindings.length === 0) {
    return <p className="text-small text-text-tertiary">{t("sensors.noData")}</p>;
  }

  const batteryNames = sourceNames(batteryBindings);

  // Group bindings by category
  const byCategory = new Map<DataCategory, DataBindingWithValue[]>();
  for (const b of sensorBindings) {
    const list = byCategory.get(b.category) ?? [];
    list.push(b);
    byCategory.set(b.category, list);
  }

  return (
    <div className="space-y-3">
      {[...byCategory.entries()].map(([category, categoryBindings]) => (
        <SensorCategoryRow
          key={category}
          category={category}
          bindings={categoryBindings}
          equipmentId={equipmentId}
        />
      ))}
      {batteryBindings.map((b) => {
        const level = typeof b.value === "number" ? b.value : null;
        return <BatteryRow key={b.id} level={level} sourceName={batteryNames.get(b.id)} />;
      })}
      {otherBindings.length > 0 && <OtherData bindings={otherBindings} />}
    </div>
  );
}

/** What the device reports beyond its readings (voltage, signal...), folded. */
function OtherData({ bindings }: { bindings: DataBindingWithValue[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="min-h-[44px] text-caption text-text-tertiary hover:text-text-secondary flex items-center gap-1 cursor-pointer"
      >
        <Chevron size={12} strokeWidth={1.5} />
        {t("sensors.otherData", { n: bindings.length })}
      </button>
      {open && (
        <dl className="divide-y divide-border-light">
          {bindings.map((b) => (
            <div key={b.id} className="flex items-baseline justify-between gap-3 py-2 text-small">
              <dt className="text-text-secondary">
                {t(`sensors.other.${b.alias}`, { defaultValue: humanizeAlias(b.alias) })}
              </dt>
              <dd className="font-medium text-text tabular-nums break-words min-w-0">
                {formatSensorValue(b.value, b.unit, t)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/**
 * What tells several sources of one kind apart, by binding id; empty for a lone
 * one (#1493). The device's name, or the alias when they all share that name;
 * both when only some do. Names may repeat across devices, aliases may not.
 */
function sourceNames(bindings: DataBindingWithValue[]): Map<string, string> {
  if (bindings.length < 2) return new Map();
  const uses = new Map<string, number>();
  for (const b of bindings) uses.set(b.deviceName, (uses.get(b.deviceName) ?? 0) + 1);
  return new Map(
    bindings.map((b) => {
      const alias = humanizeAlias(b.alias);
      if (uses.size === 1) return [b.id, alias];
      return [b.id, uses.get(b.deviceName) === 1 ? b.deviceName : `${b.deviceName}, ${alias}`];
    }),
  );
}

function SensorCategoryRow({
  category,
  bindings,
  equipmentId,
}: {
  category: DataCategory;
  bindings: DataBindingWithValue[];
  equipmentId: string;
}) {
  const { t } = useTranslation();
  const label = t(`category.${category}`);
  const names = sourceNames(bindings);
  const value = (b: DataBindingWithValue) =>
    isBooleanSensorCategory(category) ? (
      <BooleanSensorValue binding={b} />
    ) : (
      <NumericSensorValue binding={b} equipmentId={equipmentId} />
    );

  return (
    <div className="flex items-center gap-3 px-3 py-3 rounded-md bg-border-light/50">
      {/* Category icon */}
      <div
        className={`
          flex-shrink-0 w-10 h-10 rounded-sm flex items-center justify-center
          ${getRowIconColor(category, bindings)}
        `}
      >
        {getSensorCategoryIcon(category, bindings[0]?.value)}
      </div>

      {names.size === 0 ? (
        <>
          <div className="flex-1 min-w-0 text-small font-medium text-text-secondary">{label}</div>
          <div className="flex-shrink-0">{value(bindings[0])}</div>
        </>
      ) : (
        <div className="flex-1 min-w-0">
          <div className="text-small font-medium text-text-secondary">{label}</div>
          {/* A line per source. The name wraps; short of room for it, the value
              goes below, a curve being wide on a phone. */}
          <ul className="mt-1 space-y-1.5">
            {bindings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="flex-1 min-w-20 text-caption text-text-tertiary wrap-anywhere">
                  {names.get(b.id)}
                </span>
                <div className="flex-shrink-0 ml-auto">{value(b)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function BooleanSensorValue({ binding }: { binding: DataBindingWithValue }) {
  const { t } = useTranslation();
  const { category, value } = binding;
  const active = isBooleanActive(category, value);
  const text = formatBooleanSensor(category, value, t);
  const tone = booleanSensorTone(category, active);

  return (
    <div className="flex items-center gap-2">
      {category === "motion" && active && <Elapsed binding={binding} />}
      <span
        className={`
          text-body font-semibold tabular-nums
          ${tone.text}
        `}
      >
        {text}
      </span>
      <div
        className={`
          w-2.5 h-2.5 rounded-full
          ${tone.dot}
        `}
      />
    </div>
  );
}

function Elapsed({ binding }: { binding: DataBindingWithValue }) {
  return (
    <span className="text-caption text-text-tertiary">
      <ElapsedCounter origin={binding.lastChanged ?? binding.lastUpdated} />
    </span>
  );
}

function NumericSensorValue({
  binding: b,
  equipmentId,
}: {
  binding: DataBindingWithValue;
  equipmentId: string;
}) {
  const { t } = useTranslation();
  const isAction = b.category === "action" && b.value != null;
  return (
    <div className="flex items-center gap-2">
      {isAction && <Elapsed binding={b} />}
      <div className="text-right">
        <span className="text-title font-semibold text-text tabular-nums leading-none">
          {isAction
            ? t(`buttonActions.action.${String(b.value)}`, { defaultValue: String(b.value) })
            : formatSensorValue(b.value, undefined, t)}
        </span>
        {b.unit && <span className="text-small text-text-tertiary ml-1">{b.unit}</span>}
      </div>
      {SPARKLINE_CATEGORIES.has(b.category) && (
        <Sparkline equipmentId={equipmentId} alias={b.alias} width={80} height={28} />
      )}
    </div>
  );
}

function BatteryRow({ level, sourceName }: { level: number | null; sourceName?: string }) {
  const { t } = useTranslation();
  const color = getBatteryColor(level);
  return (
    <div className="flex items-center gap-3 px-3 py-3 rounded-md bg-border-light/50">
      <div
        className={`flex-shrink-0 w-10 h-10 rounded-sm flex items-center justify-center bg-border-light ${color}`}
      >
        {getBatteryIcon(level, 18, 1.5)}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-small font-medium text-text-secondary">{t("sensors.battery")}</div>
        {sourceName && (
          <div className="text-micro text-text-tertiary wrap-anywhere">{sourceName}</div>
        )}
      </div>
      <div className="flex items-baseline gap-1 flex-shrink-0">
        <span className={`text-title font-semibold tabular-nums leading-none ${color}`}>
          {level !== null ? level : "\u2013"}
        </span>
        <span className="text-small text-text-tertiary">%</span>
      </div>
    </div>
  );
}

function getRowIconColor(category: DataCategory, bindings: DataBindingWithValue[]): string {
  if (isBooleanSensorCategory(category)) {
    const active = bindings.some((b) => isBooleanActive(category, b.value));
    return booleanSensorTone(category, active).pill;
  }
  return "bg-primary/10 text-primary";
}
