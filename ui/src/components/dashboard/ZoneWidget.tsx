import { useState, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Loader2,
  Lightbulb,
  LightbulbOff,
  ChevronUp,
  Square,
  ChevronDown,
  Power,
} from "lucide-react";
import type {
  DashboardWidget,
  EquipmentWithDetails,
  ZoneWithChildren,
  WidgetFamily,
} from "../../types";
import { executeZoneOrder, executeEquipmentOrder } from "../../api";
import { findOrderByCategory } from "../equipments/bindingUtils";
import { allSupportStop } from "../../lib/binding-utils";
import { thermostatPowerStateBinding } from "../../lib/thermostat-state";
import { useSliderOverride } from "../../hooks/useSliderOverride";
import { useSetpointCommitDelay } from "../../hooks/useSetpointCommit";
import { isRunning } from "../equipments/equipment-running";
import { SetpointStepper } from "../equipments/SetpointStepper";
import { setpointLevel, zoneSetpointBounds } from "../equipments/setpoint";
import {
  LightBulbIcon,
  ShutterWidgetIcon,
  AwningWidgetIcon,
  WindowIcon,
  ThermometerIcon,
  MultiSensorIcon,
} from "./WidgetIcons";
import { WaterValveIcon } from "../icons/WaterValveIcon";
import { shutterLevel } from "./widget-icons";
import { summarizeZoneSensors } from "./zone-sensors";
import { booleanSensorTone } from "../equipments/sensorUtils";
import { WidgetCard } from "./WidgetCard";
import { formatTemperature } from "../../lib/format";
import { zoneHeaterModes } from "../../lib/heater-contract";
import { HeaterModeMenu } from "../home/HeaterModeMenu";
import { heaterModeKey } from "../equipments/heaterMode";
import { doorState, isDoorOpenForCount } from "../../../../src/shared/door-state";

const WIDGET_FAMILY_TYPES: Record<WidgetFamily, string[]> = {
  lights: ["light_onoff", "light_dimmable", "light_color"],
  shutters: ["shutter"],
  awnings: ["awning"],
  windows: ["window"],
  heating: ["thermostat", "heater"],
  sensors: ["sensor"],
  water: ["water_valve", "water_heater"],
  pool: ["pool_pump", "pool_cover", "pool_heat_pump"],
  displays: ["display"],
  ventilation: ["vmc"],
  power: ["ups", "ev_charger"],
};

interface ZoneWidgetProps {
  widget: DashboardWidget;
  zone: ZoneWithChildren | null;
  /** Path-aware zone label (spec 139), preferred over the bare zone name. */
  zoneLabel?: string;
  equipments: EquipmentWithDetails[];
  /** Opens the zone panel; only the sensors family uses it (#1487). */
  onOpenDetail?: () => void;
}

function getDescendantZoneIds(zone: ZoneWithChildren): string[] {
  const ids = [zone.id];
  for (const child of zone.children) {
    ids.push(...getDescendantZoneIds(child));
  }
  return ids;
}

export function ZoneWidget({ widget, zone, zoneLabel, equipments, onOpenDetail }: ZoneWidgetProps) {
  const { t } = useTranslation();
  const [commandLoading, setCommandLoading] = useState<string | null>(null);

  const family = widget.family!;
  const familyTypes = WIDGET_FAMILY_TYPES[family];

  const zoneIds = useMemo(() => {
    if (!zone) return new Set<string>();
    return new Set(getDescendantZoneIds(zone));
  }, [zone]);

  const filteredEquipments = useMemo(() => {
    return equipments.filter((eq) => zoneIds.has(eq.zoneId) && familyTypes.includes(eq.type));
  }, [equipments, zoneIds, familyTypes]);

  const zoneName = zoneLabel ?? zone?.name ?? t("dashboard.unknownZone");
  const label = widget.label || zoneName;

  const handleZoneCommand = useCallback(
    async (orderKey: string, value?: unknown) => {
      if (!widget.zoneId) return;
      setCommandLoading(orderKey);
      try {
        await executeZoneOrder(widget.zoneId, orderKey, value);
      } catch (err) {
        // The setpoint stepper reverts and says « not applied » on a rejection;
        // the other commands stay silent, the live updates tell the outcome.
        if (orderKey === "allThermostatsSetpoint") throw err;
      } finally {
        setCommandLoading(null);
      }
    },
    [widget.zoneId],
  );

  if (family === "shutters") {
    return (
      <ZoneShutterWidget
        label={label}
        filteredEquipments={filteredEquipments}
        commandLoading={commandLoading}
        onCommand={handleZoneCommand}
      />
    );
  }

  if (family === "awnings") {
    return (
      <ZoneAwningWidget
        label={label}
        filteredEquipments={filteredEquipments}
        commandLoading={commandLoading}
        onCommand={handleZoneCommand}
      />
    );
  }

  if (family === "windows") {
    return (
      <ZoneWindowWidget
        label={label}
        filteredEquipments={filteredEquipments}
        commandLoading={commandLoading}
        onCommand={handleZoneCommand}
      />
    );
  }

  if (family === "lights") {
    return (
      <ZoneLightsWidget
        label={label}
        filteredEquipments={filteredEquipments}
        commandLoading={commandLoading}
        onCommand={handleZoneCommand}
      />
    );
  }

  if (family === "heating") {
    return (
      <ZoneHeatingWidget
        label={label}
        filteredEquipments={filteredEquipments}
        commandLoading={commandLoading}
        onCommand={handleZoneCommand}
      />
    );
  }

  if (family === "sensors") {
    return (
      <ZoneSensorsWidget
        label={label}
        filteredEquipments={filteredEquipments}
        onOpenDetail={onOpenDetail}
      />
    );
  }

  if (family === "water") {
    return <ZoneWaterWidget label={label} filteredEquipments={filteredEquipments} />;
  }

  return null;
}

// ============================================================
// Shared zone widget card shell
// ============================================================

function ZoneWidgetCard({
  label,
  children,
  empty,
  onClick,
}: {
  label: string;
  children: React.ReactNode;
  empty?: boolean;
  onClick?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <WidgetCard
      label={label}
      onClick={onClick}
      className={onClick ? "hover:bg-primary-light/30" : ""}
    >
      {empty ? (
        <span className="text-caption text-text-tertiary text-center">
          {t("dashboard.noEquipments")}
        </span>
      ) : (
        children
      )}
    </WidgetCard>
  );
}

// ============================================================
// Lights zone widget
// ============================================================

function ZoneLightsWidget({
  label,
  filteredEquipments,
  commandLoading,
  onCommand,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();
  const slider = useSliderOverride();

  const { onCount, allDimmable, avgBrightness } = useMemo(() => {
    let on = 0;
    let dimmableCount = 0;
    const brightnessValues: number[] = [];

    for (const eq of filteredEquipments) {
      const stateBinding = eq.dataBindings.find((b) => b.category === "light_state");
      if (stateBinding) {
        const val = stateBinding.value;
        if (val === true || val === "ON" || val === 1) on++;
      }
      if (eq.type === "light_dimmable" || eq.type === "light_color") {
        dimmableCount++;
        const brightnessBinding = eq.dataBindings.find((b) => b.category === "light_brightness");
        if (brightnessBinding && typeof brightnessBinding.value === "number") {
          brightnessValues.push(brightnessBinding.value);
        }
      }
    }

    const avg =
      brightnessValues.length > 0
        ? Math.round(brightnessValues.reduce((a, b) => a + b, 0) / brightnessValues.length)
        : null;

    return {
      onCount: on,
      allDimmable: filteredEquipments.length > 0 && dimmableCount === filteredEquipments.length,
      avgBrightness: avg,
    };
  }, [filteredEquipments]);

  const anyOn = onCount > 0;
  const displayBrightness = slider.displayValue(avgBrightness);
  const brightnessPct =
    displayBrightness !== null ? Math.round((displayBrightness / 254) * 100) : null;

  const handleBrightnessCommit = () =>
    slider.onCommit((v) => {
      onCommand("allLightsBrightness", v);
      return Promise.resolve();
    });

  return (
    <ZoneWidgetCard label={label} empty={filteredEquipments.length === 0}>
      {/* Zone 2: Picto + État horizontal */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <LightBulbIcon on={anyOn} />
        <div className="flex items-center gap-2 pl-2">
          {allDimmable && displayBrightness !== null ? (
            <>
              <input
                type="range"
                min={0}
                max={254}
                value={displayBrightness}
                onPointerDown={slider.onStart}
                onChange={(e) => slider.onChange(Number(e.target.value))}
                onMouseUp={handleBrightnessCommit}
                onTouchEnd={handleBrightnessCommit}
                className="h-[60px] slider-active slider-slim slider-vertical"
                style={{ writingMode: "vertical-lr", direction: "rtl" }}
              />
              <div className="flex items-baseline gap-0.5">
                <span className="text-lead font-semibold text-text tabular-nums leading-none">
                  {brightnessPct}
                </span>
                <span className="text-caption font-medium text-text-tertiary">%</span>
              </div>
            </>
          ) : (
            <span className="text-small font-medium text-text-secondary">
              {onCount}/{filteredEquipments.length}
            </span>
          )}
        </div>
      </div>

      {/* Zone 3: Bouton */}
      <div className="flex justify-center gap-3 mt-auto pt-1">
        <button
          onClick={() => onCommand("allLightsOn")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allLightsOn")}
        >
          {commandLoading === "allLightsOn" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Lightbulb size={16} strokeWidth={1.5} />
          )}
        </button>
        <button
          onClick={() => onCommand("allLightsOff")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allLightsOff")}
        >
          {commandLoading === "allLightsOff" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <LightbulbOff size={16} strokeWidth={1.5} />
          )}
        </button>
      </div>
    </ZoneWidgetCard>
  );
}

// ============================================================
// Shutter zone widget
// ============================================================

function ZoneShutterWidget({
  label,
  filteredEquipments,
  commandLoading,
  onCommand,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();

  const avgPosition = useMemo(() => {
    const positions: number[] = [];
    for (const eq of filteredEquipments) {
      const binding = eq.dataBindings.find((b) => b.category === "shutter_position");
      if (binding && typeof binding.value === "number") {
        positions.push(binding.value);
      }
    }
    if (positions.length === 0) return null;
    return Math.round(positions.reduce((a, b) => a + b, 0) / positions.length);
  }, [filteredEquipments]);

  const level = avgPosition !== null ? shutterLevel(avgPosition) : null;
  // Hide the bulk Stop button if any shutter in this zone/subtree can't
  // really stop mid-travel (e.g. Bubendorff) — see allSupportStop().
  const hasStop = useMemo(() => allSupportStop(filteredEquipments), [filteredEquipments]);

  return (
    <ZoneWidgetCard label={label} empty={filteredEquipments.length === 0}>
      {/* Zone 2: Picto + État horizontal */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <ShutterWidgetIcon level={level} />
        <div className="pl-2">
          {avgPosition === null ? (
            <span className="text-lead text-text-tertiary">{"\u2013"}</span>
          ) : avgPosition === 100 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.opened")}
            </span>
          ) : avgPosition === 0 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.closed")}
            </span>
          ) : (
            <div className="flex items-baseline gap-0.5">
              <span className="text-lead font-semibold text-text tabular-nums leading-none">
                {avgPosition}
              </span>
              <span className="text-caption font-medium text-text-tertiary">%</span>
            </div>
          )}
        </div>
      </div>

      {/* Zone 3: Bouton */}
      <div className="flex justify-center gap-3 mt-auto pt-1">
        <button
          onClick={() => onCommand("allShuttersOpen")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allShuttersOpen")}
        >
          {commandLoading === "allShuttersOpen" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ChevronUp size={16} strokeWidth={2} />
          )}
        </button>
        {hasStop && (
          <button
            onClick={() => onCommand("allShuttersStop")}
            disabled={commandLoading !== null}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={t("zones.commands.allShuttersStop")}
          >
            {commandLoading === "allShuttersStop" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Square size={11} strokeWidth={2.5} />
            )}
          </button>
        )}
        <button
          onClick={() => onCommand("allShuttersClose")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allShuttersClose")}
        >
          {commandLoading === "allShuttersClose" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ChevronDown size={16} strokeWidth={2} />
          )}
        </button>
      </div>
    </ZoneWidgetCard>
  );
}

// ============================================================
// Awning zone widget — canopy icon + deployed/total count
// ============================================================

function ZoneAwningWidget({
  label,
  filteredEquipments,
  commandLoading,
  onCommand,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();

  const { deployedCount, total } = useMemo(() => {
    let deployed = 0;
    for (const eq of filteredEquipments) {
      const binding = eq.dataBindings.find((b) => b.category === "shutter_position");
      if (binding && typeof binding.value === "number" && binding.value > 0) {
        deployed += 1;
      }
    }
    return { deployedCount: deployed, total: filteredEquipments.length };
  }, [filteredEquipments]);
  const hasStop = useMemo(() => allSupportStop(filteredEquipments), [filteredEquipments]);

  return (
    <ZoneWidgetCard label={label} empty={filteredEquipments.length === 0}>
      {/* Picto + count */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <AwningWidgetIcon deployed={deployedCount > 0} />
        <div className="pl-2">
          {total === 0 ? (
            <span className="text-lead text-text-tertiary">{"–"}</span>
          ) : deployedCount === total ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.deployed")}
            </span>
          ) : deployedCount === 0 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.retracted")}
            </span>
          ) : (
            <div className="flex items-baseline gap-0.5">
              <span className="text-lead font-semibold text-text tabular-nums leading-none">
                {deployedCount}
              </span>
              <span className="text-caption font-medium text-text-tertiary">/{total}</span>
            </div>
          )}
        </div>
      </div>

      {/* Command buttons — retract (up), stop, extend (down) — mapping mirrors shutter UI */}
      <div className="flex justify-center gap-3 mt-auto pt-1">
        <button
          onClick={() => onCommand("allAwningsRetract")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allAwningsRetract")}
        >
          {commandLoading === "allAwningsRetract" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ChevronUp size={16} strokeWidth={2} />
          )}
        </button>
        {hasStop && (
          <button
            onClick={() => onCommand("allAwningsStop")}
            disabled={commandLoading !== null}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={t("zones.commands.allAwningsStop")}
          >
            {commandLoading === "allAwningsStop" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Square size={11} strokeWidth={2.5} />
            )}
          </button>
        )}
        <button
          onClick={() => onCommand("allAwningsExtend")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allAwningsExtend")}
        >
          {commandLoading === "allAwningsExtend" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ChevronDown size={16} strokeWidth={2} />
          )}
        </button>
      </div>
    </ZoneWidgetCard>
  );
}

// ============================================================
// Spec 257 — zone windows: count open by the door's rule, open / stop / close all
// ============================================================

function ZoneWindowWidget({
  label,
  filteredEquipments,
  commandLoading,
  onCommand,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();

  const openCount = useMemo(
    () => filteredEquipments.filter((eq) => isDoorOpenForCount(doorState(eq.dataBindings))).length,
    [filteredEquipments],
  );
  const total = filteredEquipments.length;
  const hasStop = useMemo(() => allSupportStop(filteredEquipments), [filteredEquipments]);

  return (
    <ZoneWidgetCard label={label} empty={total === 0}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <WindowIcon open={openCount > 0} />
        <div className="pl-2">
          {openCount === 0 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.windowsAllClosed")}
            </span>
          ) : (
            <div className="flex items-baseline gap-0.5">
              <span className="text-lead font-semibold text-text tabular-nums leading-none">
                {openCount}
              </span>
              <span className="text-caption font-medium text-text-tertiary">/{total}</span>
            </div>
          )}
        </div>
      </div>

      <div className="flex justify-center gap-3 mt-auto pt-1">
        <button
          onClick={() => onCommand("allWindowsOpen")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allWindowsOpen")}
        >
          {commandLoading === "allWindowsOpen" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ChevronUp size={16} strokeWidth={2} />
          )}
        </button>
        {hasStop && (
          <button
            onClick={() => onCommand("allWindowsStop")}
            disabled={commandLoading !== null}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={t("zones.commands.allWindowsStop")}
          >
            {commandLoading === "allWindowsStop" ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Square size={11} strokeWidth={2.5} />
            )}
          </button>
        )}
        <button
          onClick={() => onCommand("allWindowsClose")}
          disabled={commandLoading !== null}
          className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("zones.commands.allWindowsClose")}
        >
          {commandLoading === "allWindowsClose" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ChevronDown size={16} strokeWidth={2} />
          )}
        </button>
      </div>
    </ZoneWidgetCard>
  );
}

// ============================================================
// Heating zone widget — thermometer icon + avg temperature
// ============================================================

function ZoneHeatingWidget({
  label,
  filteredEquipments,
  commandLoading,
  onCommand,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  // Spec 196, slice 8a: bounds from the zone's thermostats, one order after
  // the last tap; the thermometer follows the value the stepper shows.
  const bounds = zoneSetpointBounds(filteredEquipments);
  const commitDelay = useSetpointCommitDelay(filteredEquipments);
  const [shownSetpoint, setShownSetpoint] = useState<number | null>(null);

  const { avgTemp, avgSetpoint, anyOn } = useMemo(() => {
    const temps: number[] = [];
    const setpoints: number[] = [];
    let on = false;

    for (const eq of filteredEquipments) {
      const tempBinding = eq.dataBindings.find((b) => b.alias === "temperature");
      if (tempBinding && typeof tempBinding.value === "number") {
        temps.push(tempBinding.value);
      }
      const spBinding = eq.dataBindings.find((b) => b.alias === "setpoint");
      if (spBinding && typeof spBinding.value === "number") {
        setpoints.push(spBinding.value);
      }
      if (eq.type === "heater") continue;
      const power = thermostatPowerStateBinding(eq.dataBindings);
      if (power?.value === true) on = true;
      if (!power) {
        // A submetered thermostat without a state binding (spec 176): read the
        // state's VALUE, its existence would paint the zone warm forever.
        const state = eq.dataBindings.find(
          (b) => b.alias === "state" || b.category === "light_state",
        );
        if (state?.value === true || state?.value === "ON") on = true;
      }
    }

    const avg = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

    return { avgTemp: avg(temps), avgSetpoint: avg(setpoints), anyOn: on };
  }, [filteredEquipments]);

  // Spec 217 — a heater is warm in its comfort modes. Kept apart from `anyOn`,
  // which drives the thermostats' on/off button.
  const warm = anyOn || filteredEquipments.some((eq) => eq.type === "heater" && isRunning(eq));

  // Spec 218 — the heaters' mode menu, and the on/off button for thermostats only.
  const hasThermostats = filteredEquipments.some((eq) => eq.type === "thermostat");
  const heaters = useMemo(
    () =>
      zoneHeaterModes(
        filteredEquipments
          .filter((eq) => eq.type === "heater" && eq.enabled)
          .map((eq) => ({ data: eq.dataBindings, orders: eq.orderBindings })),
      ),
    [filteredEquipments],
  );

  const displaySetpoint = shownSetpoint ?? avgSetpoint;

  const thermometerLevel = setpointLevel(displaySetpoint, bounds.min, bounds.max);

  return (
    <ZoneWidgetCard label={label} empty={filteredEquipments.length === 0}>
      {/* Zone 2: Picto + temp + power */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <ThermometerIcon warm={warm} level={thermometerLevel} />
        <div className="flex flex-col items-start gap-2 pl-2">
          {avgTemp !== null ? (
            <div className="flex items-baseline gap-0.5">
              <span className="text-title font-semibold text-text tabular-nums leading-none">
                {formatTemperature(avgTemp, { style: "compact" })}
              </span>
            </div>
          ) : (
            <span className="text-title text-text-tertiary">{"\u2013"}</span>
          )}
          {heaters.modes.length > 0 && (
            <span className="text-caption text-text-secondary leading-none">
              {heaters.common
                ? t(heaterModeKey(heaters.common))
                : heaters.mixed
                  ? t("zones.commands.heatersMixed")
                  : t(heaterModeKey(null))}
            </span>
          )}
          <div className="flex items-center gap-1">
            {hasThermostats && (
              <button
                onClick={() =>
                  onCommand(anyOn ? "allThermostatsPowerOff" : "allThermostatsPowerOn")
                }
                disabled={commandLoading !== null}
                className={`w-7 h-7 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
                  anyOn
                    ? "!border-heat/40 !text-heat !bg-heat/5 hover:!bg-heat/10"
                    : "hover:border-primary/40 hover:text-primary hover:bg-primary/5"
                }`}
                title={anyOn ? t("controls.turnOff") : t("controls.turnOn")}
              >
                {commandLoading === "allThermostatsPowerOn" ||
                commandLoading === "allThermostatsPowerOff" ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Power size={14} strokeWidth={1.5} />
                )}
              </button>
            )}
            <HeaterModeMenu
              variant="tile"
              modes={heaters.modes}
              common={heaters.common}
              loading={commandLoading === "allHeatersMode"}
              disabled={commandLoading !== null}
              onSelect={(mode) => void onCommand("allHeatersMode", mode)}
            />
          </div>
        </div>
      </div>

      {/* Zone 3: Setpoint controls */}
      {avgSetpoint !== null && (
        <SetpointStepper
          size="md"
          valueStyle="compact"
          className="mt-auto pt-1"
          value={avgSetpoint}
          min={bounds.min}
          max={bounds.max}
          unit="°C"
          label={t("thermostat.target")}
          debounceMs={commitDelay}
          holdUntilReached
          onCommit={async (v) => {
            await onCommand("allThermostatsSetpoint", v);
          }}
          onShownChange={setShownSetpoint}
        />
      )}
    </ZoneWidgetCard>
  );
}

// ============================================================
// Sensors zone widget — gauge icon + primary values
// ============================================================

function ZoneSensorsWidget({
  label,
  filteredEquipments,
  onOpenDetail,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
  onOpenDetail?: () => void;
}) {
  const { t } = useTranslation();
  const { avgTemp, avgHumidity, motion } = useMemo(
    () => summarizeZoneSensors(filteredEquipments),
    [filteredEquipments],
  );

  const empty = filteredEquipments.length === 0;
  const open = empty ? undefined : onOpenDetail;
  // A zone title is no link, so the readings are the button a keyboard reaches.
  const Content = open ? "button" : "div";

  return (
    <ZoneWidgetCard label={label} empty={empty} onClick={open}>
      {/* Zone 2: Picto + État horizontal */}
      <Content
        {...(open && { type: "button", onClick: open })}
        className={`grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto w-full text-left ${
          open ? "cursor-pointer" : ""
        }`}
      >
        {open && <span className="sr-only">{`${label}, `}</span>}
        <div />
        {/* The drawing yields before the readings, as on a sensor's own tile. */}
        <div className="min-w-[72px] [&>svg]:max-w-full [&>svg]:h-auto">
          <MultiSensorIcon />
        </div>
        <div className="flex flex-col items-start gap-1 pl-2 min-w-fit">
          {avgTemp !== null && (
            <span className="text-title font-semibold text-text tabular-nums leading-none">
              {formatTemperature(avgTemp, { style: "compact" })}
            </span>
          )}
          {avgHumidity !== null && (
            <div className="flex items-baseline gap-0.5">
              <span className="text-body font-semibold text-text tabular-nums leading-none">
                {Math.round(avgHumidity)}
              </span>
              <span className="text-caption font-medium text-text-tertiary">%</span>
            </div>
          )}
          {motion !== null && (
            <span
              className={`text-caption font-medium ${booleanSensorTone("motion", motion).text}`}
            >
              {t(motion ? "aggregation.motion" : "aggregation.calm")}
            </span>
          )}
          {avgTemp === null && avgHumidity === null && motion === null && (
            <span className="text-title text-text-tertiary">{"\u2013"}</span>
          )}
        </div>
        {open && <span className="sr-only">{`, ${t("dashboard.tap.sheet")}`}</span>}
      </Content>
    </ZoneWidgetCard>
  );
}

// ============================================================
// Water zone widget — water valve icon + open count + close all
// ============================================================

function ZoneWaterWidget({
  label,
  filteredEquipments,
}: {
  label: string;
  filteredEquipments: EquipmentWithDetails[];
}) {
  const { t } = useTranslation();
  const [closingAll, setClosingAll] = useState(false);

  const { openCount, totalCount, totalFlow } = useMemo(() => {
    let open = 0;
    let flow = 0;
    let hasFlow = false;
    for (const eq of filteredEquipments) {
      const stateBinding = eq.dataBindings.find((b) => b.alias === "state");
      const isOpen = stateBinding?.value === true || stateBinding?.value === "ON";
      if (isOpen) {
        open++;
        const flowBinding = eq.dataBindings.find((b) => b.alias === "flow");
        if (flowBinding && typeof flowBinding.value === "number") {
          flow += flowBinding.value;
          hasFlow = true;
        }
      }
    }
    return {
      openCount: open,
      totalCount: filteredEquipments.length,
      totalFlow: hasFlow ? Math.round(flow * 100) / 100 : null,
    };
  }, [filteredEquipments]);

  const anyOpen = openCount > 0;

  const handleCloseAll = useCallback(async () => {
    setClosingAll(true);
    try {
      await Promise.all(
        filteredEquipments.map(async (eq) => {
          const stateBinding = eq.dataBindings.find((b) => b.alias === "state");
          const isOpen = stateBinding?.value === true || stateBinding?.value === "ON";
          if (!isOpen) return;
          // Category-first resolver so close-all works on manually-bound
          // valves whose alias defaults to the device key (spec 110).
          const order = findOrderByCategory(
            eq.orderBindings,
            ["valve_toggle", "light_toggle"],
            ["state"],
          );
          if (!order) return;
          try {
            const offVal = order.enumValues?.find((v) => /^off$/i.test(v)) ?? false;
            await executeEquipmentOrder(eq.id, order.alias, offVal);
          } catch {
            // Silent — UI updates via WebSocket
          }
        }),
      );
    } finally {
      setClosingAll(false);
    }
  }, [filteredEquipments]);

  return (
    <ZoneWidgetCard label={label} empty={filteredEquipments.length === 0}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <WaterValveIcon
          size={48}
          strokeWidth={1.5}
          className={anyOpen ? "text-active" : "text-text-tertiary"}
        />
        <div className="flex flex-col items-start gap-0.5 pl-2">
          <span className="text-lead font-semibold text-text tabular-nums leading-none">
            {openCount}/{totalCount}
          </span>
          {totalFlow !== null && (
            <div className="flex items-baseline gap-0.5">
              <span className="text-caption font-medium text-text-secondary tabular-nums">
                {totalFlow}
              </span>
              <span className="text-micro font-medium text-text-tertiary">m³/h</span>
            </div>
          )}
        </div>
      </div>

      <div className="flex justify-center gap-3 mt-auto pt-1">
        <button
          onClick={handleCloseAll}
          disabled={closingAll || !anyOpen}
          className="px-3 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary text-caption font-medium hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
          title={t("water.closeAll")}
        >
          {closingAll ? <Loader2 size={14} className="animate-spin" /> : t("water.closeAll")}
        </button>
      </div>
    </ZoneWidgetCard>
  );
}
