import { Suspense, lazy, useState, useMemo, useCallback, createElement } from "react";
import { useTranslation } from "react-i18next";
import { Link, useInRouterContext } from "react-router-dom";
import {
  Power,
  Loader2,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Square,
  Flame,
  Snowflake,
  Lightbulb,
  LightbulbOff,
  CloudRain,
  Wind,
  Thermometer,
} from "lucide-react";
import type {
  DashboardWidget,
  DataBindingWithValue,
  EquipmentWithDetails,
  ZoneWithChildren,
} from "../../types";
import { executeZoneOrder } from "../../api";
import { equipmentLinkState } from "../../lib/equipment-origin";
import { isMeteringPlug } from "../../lib/metering";
import { importWithReload } from "../../lib/lazy-page";
import { useAnnexOrders } from "../annexes/useAnnexOrders";
import { useEquipmentState } from "../equipments/useEquipmentState";
import { findOrderByCategory } from "../equipments/bindingUtils";
import { PilotWireModes } from "../equipments/HeaterControl";
import { heaterModeKey, heaterModeTint } from "../equipments/heaterMode";
import { isRunning } from "../equipments/equipment-running";
import { isHeaterRunning, resolveHeaterState, zoneHeaterModes } from "../../lib/heater-contract";
import { mediaPlayerOnBinding } from "../../lib/media-player-contract";
import { VmcControl } from "../equipments/VmcControl";
import { EvChargerControl } from "../equipments/EvChargerControl";
import { allSupportStop } from "../../lib/binding-utils";
import { thermostatPowerStateBinding } from "../../lib/thermostat-state";
import { useSliderOverride } from "../../hooks/useSliderOverride";
import { useSetpointCommitDelay } from "../../hooks/useSetpointCommit";
import { SetpointStepper } from "../equipments/SetpointStepper";
import { resolveSetpoint, setpointLevel, zoneSetpointBounds } from "../equipments/setpoint";
import { SensorValues } from "../equipments/SensorValues";
import { EquipmentStatusBadge } from "../equipments/EquipmentStatusBadge";
import { shownStatus } from "../../lib/shown-status";
import { useShownOffline } from "../equipments/useShownOffline";
import { atRest } from "./offline-tile";
import {
  booleanSensorTone,
  formatSensorValue,
  getBatteryColor,
  getBatteryIcon,
  SENSOR_DATA_CATEGORIES,
} from "../equipments/sensorUtils";
import { syntheticBindingFromComputed } from "../equipments/weather-utils";
import {
  LightBulbIcon,
  ShutterWidgetIcon,
  AwningWidgetIcon,
  ThermometerIcon,
  MultiSensorIcon,
  HeaterWidgetIcon,
  GateWidgetIcon,
  SlidingGateIcon,
  GarageDoorIcon,
  WindowIcon,
  PoolCoverIcon,
} from "./WidgetIcons";
import { CUSTOM_ICON_REGISTRY, customIconProps, shutterLevel } from "./widget-icons";
import { summarizeZoneSensors } from "./zone-sensors";
import { BottomSheet } from "./BottomSheet";
import { resolveWidgetPresentation } from "./presentation/resolveWidgetPresentation";
import { btnSecondary } from "../ui/buttons";
import { ThermostatCard } from "../equipments/ThermostatCard";
import { CardModePills } from "./CardModePills";
import {
  EQUIPMENT_ZONE_SEPARATOR,
  equipmentLabelMap,
  flattenZonesWithPath,
  zoneChainMap,
} from "../../lib/zone-path";
import { brightnessPercent, brightnessScale } from "../../lib/brightness";
import { applianceShownState } from "../../lib/appliance";
import { ForecastDetailContent } from "./ForecastDetailContent";
import { RainDetailContent } from "./RainGauge";
import { isRainOnlyWeather } from "../equipments/rain-summary";
import { doorWordPill, isDoorLike } from "../equipments/door-pill";
import { windowsSummary } from "./windows-summary";
import { useGuardedAction } from "../../hooks/useGuardedAction";
import { gateStateOf, gateValueLabel } from "./gate-confirm";
import { doorState, isDoorOpenForCount } from "../../../../src/shared/door-state";
import { formatNumber, formatPercent, formatTemperature } from "../../lib/format";

// Fetched when a sensor opens: its curves stay out of the first load (#1187).
const SensorDataRows = lazy(() =>
  importWithReload(() => import("../equipments/SensorDataPanel")).then((m) => ({
    default: m.SensorDataRows,
  })),
);

// Spec 246 — fetched when a machine opens, with its texts.
const ApplianceDetails = lazy(() =>
  importWithReload(() => import("../equipments/AppliancePanel")).then((m) => ({
    default: m.ApplianceDetails,
  })),
);

// Spec 255: fetched when a metering plug opens.
const ElectricalMeteringPanel = lazy(() =>
  importWithReload(() => import("../equipments/ElectricalMeteringPanel")).then((m) => ({
    default: m.ElectricalMeteringPanel,
  })),
);
const EnergyDataPanel = lazy(() =>
  importWithReload(() => import("../equipments/EnergyDataPanel")).then((m) => ({
    default: m.EnergyDataPanel,
  })),
);

// Fetched when a car opens.
const ElectricVehicleControl = lazy(() =>
  importWithReload(() => import("../equipments/ElectricVehicleControl")).then((m) => ({
    default: m.ElectricVehicleControl,
  })),
);

// Spec 256: fetched when a media player opens.
const MediaPlayerSheet = lazy(() =>
  importWithReload(() => import("../equipments/MediaPlayerSheet")).then((m) => ({
    default: m.MediaPlayerSheet,
  })),
);

// Fetched when a camera opens, like its page.
const CameraPanel = lazy(() =>
  importWithReload(() => import("../equipments/CameraPanel")).then((m) => ({
    default: m.CameraPanel,
  })),
);

/**
 * What a tap in passing must not reach: siren and spot light. Spec 261: the
 * arrows, zoom, saved positions and detection switch stay, as on the page.
 */
const PASSING_TAP_EXCLUDED: ReadonlySet<string> = new Set([
  "trigger_camera_siren",
  "set_camera_light_mode",
]);

/** The camera's page without what a tap in passing must not reach: siren and spot light. */
function CameraDetailContent({
  equipment,
  onExecuteOrder,
}: {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}) {
  const annexOrders = useAnnexOrders(equipment, onExecuteOrder);
  return (
    <>
      <CameraPanel
        bare
        dataBindings={equipment.dataBindings}
        orderBindings={
          equipment.enabled
            ? equipment.orderBindings.filter(
                (o) => o.category !== undefined && !PASSING_TAP_EXCLUDED.has(o.category),
              )
            : []
        }
        equipmentId={equipment.id}
        annexId={equipment.annexId}
        onExecuteOrder={annexOrders.exec}
      />
      {annexOrders.note && (
        <p role="status" className="mt-3 text-caption text-warning-ink">
          {annexOrders.note}
        </p>
      )}
    </>
  );
}

// ============================================================
// Equipment detail sheets
// ============================================================

interface EquipmentDetailProps {
  widget: DashboardWidget;
  equipment: EquipmentWithDetails;
  /** Zone qualifier (spec 139), set only when a homonym shares the dashboard. */
  equipmentZone?: string;
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  onClose: () => void;
}

export function EquipmentDetailSheet({
  widget,
  equipment,
  equipmentZone,
  onExecuteOrder,
  onClose,
}: EquipmentDetailProps) {
  const {
    isLight,
    isShutter,
    isAwning,
    isThermostat,
    isHeater,
    isSensor,
    isGate,
    isPoolHeatPump,
    isAppliance,
    isShutterFamily,
    shutterIsOpen,
    isOn,
    gateIsOpen,
    shutterPosition,
  } = useEquipmentState(equipment);
  // A full-width sheet header has room for the joined form, unlike the cards.
  const label =
    widget.label ||
    (equipmentZone
      ? `${equipment.name}${EQUIPMENT_ZONE_SEPARATOR}${equipmentZone}`
      : equipment.name);
  const execOrder = (alias: string, value: unknown) => onExecuteOrder(equipment.id, alias, value);
  // Spec 196 (pr9-dashboard) — the sheet's way to the equipment page (history, settings).
  const pageLink = <EquipmentPageLink equipmentId={equipment.id} />;
  const offline = useShownOffline(equipment);
  const aside = (
    <>
      {/* #1585: on the panel of every type, offline like its tile, or degraded. */}
      <EquipmentStatusBadge
        status={offline ? "offline" : shownStatus(equipment)}
        reason={equipment.statusReason}
      />
      {/* Spec 201 — the phone card only shows the mode; its sheet changes it. */}
      <CardModePills equipmentId={equipment.id} placement="inline" interactive />
    </>
  );

  // Sheet header icon — the hand-picked drawing only, rendered from the
  // equipment's live state like the tile it was opened from. Reading
  // `previewProps` here froze the sheet on the picker's thumbnail.
  const customEntry = widget.icon ? CUSTOM_ICON_REGISTRY[widget.icon] : undefined;
  const customIcon = customEntry ? (
    <div className="scale-[0.35]">
      {createElement(
        customEntry.component,
        customIconProps(customEntry, {
          // "Is this thing doing something" — each family reads it from the
          // state the hook already resolved. A heater is warm in its comfort modes,
          // whichever its wiring (spec 217).
          on: isHeater
            ? isRunning(equipment)
            : isGate
              ? gateIsOpen
              : isShutterFamily
                ? shutterIsOpen
                : isAppliance
                  ? applianceShownState(equipment.dataBindings) === "running"
                  : equipment.type === "media_player"
                    ? mediaPlayerOnBinding(equipment.dataBindings)?.value === true
                    : isOn,
          position: shutterPosition ?? undefined,
          level: shutterPosition !== null ? shutterLevel(shutterPosition) : undefined,
        }),
      )}
    </div>
  ) : undefined;

  if (isLight && (equipment.type === "light_dimmable" || equipment.type === "light_color")) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <LightDetailContent equipment={equipment} onExecuteOrder={execOrder} />
      </BottomSheet>
    );
  }

  // Spec 168 — the forecast reads, it does not actuate, so the sheet is a list
  // rather than a control surface. Before this the type reached no branch at
  // all and the sheet returned null, which is why the tile was not clickable.
  if (equipment.type === "weather_forecast") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <ForecastDetailContent equipment={equipment} />
      </BottomSheet>
    );
  }

  if (isShutter || isAwning || isDoorLike(equipment.type) || equipment.type === "pool_cover") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <ShutterDetailContent equipment={equipment} onExecuteOrder={execOrder} />
      </BottomSheet>
    );
  }

  // #1424: a thermostat's sheet is its equipment page card, so the mode
  // buttons and extras (spec 177) are one tap away and the two never drift.
  if (isThermostat) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        {/* Like its equipment page: a disabled thermostat offers no control. */}
        {equipment.enabled && <ThermostatCard equipment={equipment} onExecuteOrder={execOrder} />}
      </BottomSheet>
    );
  }

  if (isPoolHeatPump) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <PoolHeatPumpDetailContent equipment={equipment} onExecuteOrder={execOrder} />
      </BottomSheet>
    );
  }

  if (isHeater) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <HeaterDetailContent equipment={equipment} onExecuteOrder={execOrder} />
      </BottomSheet>
    );
  }

  if (isGate) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <GateDetailContent
          equipment={equipment}
          onExecuteOrder={execOrder}
          iconKey={widget.icon}
          zoneName={equipmentZone}
        />
      </BottomSheet>
    );
  }

  if (equipment.type === "weather") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        {isRainOnlyWeather(equipment) ? (
          <RainDetailContent equipment={equipment} />
        ) : (
          <WeatherDetailContent equipment={equipment} />
        )}
      </BottomSheet>
    );
  }

  if (equipment.type === "camera") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        aside={aside}
        // Spec 261: the saved positions would push the switches out of sight.
        tall={equipment.orderBindings.some((o) => o.category === "go_to_camera_preset")}
      >
        <div className="p-4">
          <Suspense fallback={<Loader2 size={16} className="animate-spin text-text-tertiary" />}>
            <CameraDetailContent equipment={equipment} onExecuteOrder={execOrder} />
          </Suspense>
        </div>
      </BottomSheet>
    );
  }

  if (equipment.type === "electric_vehicle") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <div className="p-4">
          <Suspense
            fallback={
              <Loader2 size={18} className="animate-spin mx-auto my-6 text-text-tertiary" />
            }
          >
            <ElectricVehicleControl equipment={equipment} onExecuteOrder={execOrder} />
          </Suspense>
        </div>
      </BottomSheet>
    );
  }

  if (equipment.type === "ev_charger") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <div className="p-4">
          <EvChargerControl equipment={equipment} onExecuteOrder={execOrder} />
        </div>
      </BottomSheet>
    );
  }

  if (equipment.type === "vmc") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <div className="p-4">
          <VmcControl equipment={equipment} onExecuteOrder={execOrder} />
        </div>
      </BottomSheet>
    );
  }

  if (isAppliance) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <div className="p-4">
          <Suspense fallback={<Loader2 size={16} className="animate-spin text-text-tertiary" />}>
            <ApplianceDetails equipment={equipment} />
          </Suspense>
        </div>
      </BottomSheet>
    );
  }

  if (equipment.type === "media_player") {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
        tall
      >
        <Suspense
          fallback={<Loader2 size={18} className="animate-spin mx-auto my-6 text-text-tertiary" />}
        >
          <MediaPlayerSheet equipment={equipment} onExecuteOrder={execOrder} />
        </Suspense>
      </BottomSheet>
    );
  }

  if (isMeteringPlug(equipment)) {
    return (
      <BottomSheet open onClose={onClose} title={label} footer={pageLink} aside={aside}>
        <MeteringPlugDetailContent
          widget={widget}
          equipment={equipment}
          onExecuteOrder={execOrder}
        />
      </BottomSheet>
    );
  }

  if (isSensor) {
    return (
      <BottomSheet
        open
        onClose={onClose}
        title={label}
        footer={pageLink}
        icon={customIcon}
        aside={aside}
      >
        <SensorDetailContent equipment={equipment} />
      </BottomSheet>
    );
  }

  return null;
}

// ============================================================
// Weather station detail (mobile bottom sheet)
// ============================================================

/** i18n key for each weather-specific binding key (mirrors WeatherPanel.KEY_LABELS). */
const WEATHER_KEY_LABELS: Record<string, string> = {
  temperature: "category.temperature",
  humidity: "category.humidity",
  pressure: "category.pressure",
  wind_strength: "weather.windSpeed",
  wind_angle: "weather.windDirection",
  gust_strength: "weather.gustSpeed",
  gust_angle: "weather.gustDirection",
  rain: "weather.rainCurrent",
  sum_rain_1: "weather.rain1h",
  sum_rain_24: "weather.rain24h",
  // Rain since local midnight, reset at 00:00 (e.g. sowel-plugin-rain-gauge).
  rain_today: "weather.rainToday",
  // Sowel-computed cumulative rain (alias differs from the Netatmo native bindings).
  rain_1h: "weather.rain1h",
  rain_24h: "weather.rain24h",
  noise: "category.noise",
  co2: "category.co2",
};

/** Display order for the weather binding list (most useful values first). */
const WEATHER_KEY_ORDER = [
  "temperature",
  "humidity",
  "rain_24h",
  "rain_1h",
  "sum_rain_24",
  "rain_today",
  "sum_rain_1",
  "wind_strength",
  "gust_strength",
  "wind_angle",
  "gust_angle",
  "pressure",
  "co2",
  "noise",
];

/**
 * Weather binding keys explicitly hidden from the mobile bottom sheet.
 * The instantaneous rain rate (mm/h) is noise compared to the 24h cumulative,
 * which is the value people actually act on.
 */
const WEATHER_KEY_HIDDEN = new Set(["rain"]);

/** Computed-data aliases surfaced on weather equipments (in addition to dataBindings). */
const WEATHER_COMPUTED_ALIASES = ["rain_24h", "rain_1h"];

/** Maps a computed alias to the binding key it should pretend to be. */
const COMPUTED_RAIN_TO_KEY: Record<string, string> = {
  rain_24h: "sum_rain_24",
  rain_1h: "sum_rain_1",
};

type WeatherKind = "outdoor" | "indoor" | "wind" | "rain";

/** Classify a device by the categories its bindings expose. */
function detectWeatherKind(bindings: readonly DataBindingWithValue[]): WeatherKind {
  const cats = new Set(bindings.map((b) => b.category));
  if (cats.has("wind")) return "wind";
  if (cats.has("rain")) return "rain";
  if (cats.has("temperature_outdoor") || cats.has("humidity_outdoor")) return "outdoor";
  return "indoor";
}

const KIND_SORT: Record<WeatherKind, number> = { outdoor: 0, indoor: 1, wind: 2, rain: 3 };

function getKindIcon(kind: WeatherKind) {
  switch (kind) {
    case "wind":
      return <Wind size={16} strokeWidth={1.5} />;
    case "rain":
      return <CloudRain size={16} strokeWidth={1.5} />;
    case "outdoor":
    case "indoor":
      return <Thermometer size={16} strokeWidth={1.5} />;
  }
}

function WeatherDetailContent({ equipment }: { equipment: EquipmentWithDetails }) {
  const { t } = useTranslation();

  // Group sensor bindings by physical device. Mirrors the layout used in
  // the equipment detail page (WeatherPanel) so a user who knows that view
  // gets the same mental model here, just rendered as compact sections
  // instead of card grid.
  const sensorBindings = equipment.dataBindings.filter(
    (b) =>
      SENSOR_DATA_CATEGORIES.includes(b.category) &&
      b.category !== "battery" &&
      !WEATHER_KEY_HIDDEN.has(b.key),
  );

  interface DeviceGroup {
    deviceName: string;
    bindings: DataBindingWithValue[];
    battery: DataBindingWithValue | null;
  }
  const byDevice = new Map<string, DeviceGroup>();
  for (const b of sensorBindings) {
    let g = byDevice.get(b.deviceId);
    if (!g) {
      g = { deviceName: b.deviceName, bindings: [], battery: null };
      byDevice.set(b.deviceId, g);
    }
    g.bindings.push(b);
  }
  // Attach one battery per device group
  for (const bat of equipment.dataBindings.filter((b) => b.category === "battery")) {
    const g = byDevice.get(bat.deviceId);
    if (g) g.battery = bat;
  }

  // Inject synthetic rain rows from computedData (rain_24h / rain_1h) so the
  // sheet still surfaces cumulative rain even when only the bare instantaneous
  // `rain` binding is attached. Attach to the existing rain device if any,
  // otherwise create a virtual "Pluviomètre" group.
  const rainHost = sensorBindings.find((b) => b.category === "rain");
  const rainDeviceId = rainHost?.deviceId ?? "computed-rain";
  const rainDeviceName = rainHost?.deviceName ?? t("weather.rainCurrent");
  const existingRainKeys = new Set((byDevice.get(rainDeviceId)?.bindings ?? []).map((b) => b.key));
  for (const c of (equipment.computedData ?? []).filter((c) =>
    WEATHER_COMPUTED_ALIASES.includes(c.alias),
  )) {
    const targetKey = COMPUTED_RAIN_TO_KEY[c.alias];
    if (!targetKey || existingRainKeys.has(targetKey)) continue;
    const synthetic = syntheticBindingFromComputed(equipment.id, c, {
      key: targetKey,
      deviceId: rainDeviceId,
      deviceName: rainDeviceName,
    });
    let g = byDevice.get(rainDeviceId);
    if (!g) {
      g = { deviceName: rainDeviceName, bindings: [], battery: null };
      byDevice.set(rainDeviceId, g);
    }
    g.bindings.push(synthetic);
    existingRainKeys.add(targetKey);
  }

  // Order rows within each device by WEATHER_KEY_ORDER.
  const sortBindings = (a: DataBindingWithValue, b: DataBindingWithValue): number => {
    const ia = WEATHER_KEY_ORDER.indexOf(a.key);
    const ib = WEATHER_KEY_ORDER.indexOf(b.key);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.key.localeCompare(b.key);
  };

  // Sort devices: outdoor first (matches compact widget), indoor next,
  // then wind, then rain. Empty groups are dropped silently.
  const devices = [...byDevice.entries()]
    .filter(([, g]) => g.bindings.length > 0)
    .map(([id, g]) => ({
      id,
      deviceName: g.deviceName,
      bindings: [...g.bindings].sort(sortBindings),
      battery: g.battery,
      kind: detectWeatherKind(g.bindings),
    }))
    .sort((a, b) => KIND_SORT[a.kind] - KIND_SORT[b.kind]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-center">
        <div className="w-12 h-12 rounded-md flex items-center justify-center bg-primary-light text-primary">
          <CloudRain size={28} strokeWidth={1.5} />
        </div>
      </div>
      <div className="space-y-3">
        {devices.map((dev) => {
          const batteryLevel =
            dev.battery && typeof dev.battery.value === "number" ? dev.battery.value : null;
          return (
            <div key={dev.id} className="rounded-md border border-border-light overflow-hidden">
              <div className="bg-border-light/40 px-3 py-2 flex items-center gap-2">
                <span className="text-text-tertiary">{getKindIcon(dev.kind)}</span>
                <span className="text-small font-semibold text-text-secondary flex-1 min-w-0 truncate">
                  {dev.deviceName}
                </span>
                {dev.battery && (
                  <span
                    className={`flex items-center gap-1 flex-shrink-0 ${getBatteryColor(batteryLevel)}`}
                  >
                    {getBatteryIcon(batteryLevel, 13, 1.5)}
                    <span className="text-micro tabular-nums">
                      {batteryLevel !== null ? formatPercent(batteryLevel) : "?"}
                    </span>
                  </span>
                )}
              </div>
              <div className="divide-y divide-border-light">
                {dev.bindings.map((b) => (
                  <div key={b.id} className="flex items-baseline justify-between px-3 py-2">
                    <span className="text-small text-text-secondary">
                      {WEATHER_KEY_LABELS[b.key] ? t(WEATHER_KEY_LABELS[b.key]) : b.key}
                    </span>
                    <span className="text-body font-semibold text-text tabular-nums">
                      {formatSensorValue(b.value, undefined, t)}
                      {b.unit && (
                        <span className="text-text-tertiary font-normal text-caption ml-1">
                          {b.unit}
                        </span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================
// Zone detail sheet
// ============================================================

const WIDGET_FAMILY_TYPES: Record<string, string[]> = {
  lights: ["light_onoff", "light_dimmable", "light_color"],
  shutters: ["shutter"],
  awnings: ["awning"],
  windows: ["window"],
  heating: ["thermostat", "heater"],
  sensors: ["sensor"],
  water: ["water_valve", "water_heater"],
  pool: ["pool_pump", "pool_cover", "pool_heat_pump"],
};

function getDescendantZoneIds(zone: ZoneWithChildren): string[] {
  const ids = [zone.id];
  for (const child of zone.children) {
    ids.push(...getDescendantZoneIds(child));
  }
  return ids;
}

interface ZoneDetailProps {
  widget: DashboardWidget;
  zone: ZoneWithChildren | null;
  /** Path-aware zone label (spec 139), preferred over the bare zone name. */
  zoneLabel?: string;
  equipments: EquipmentWithDetails[];
  onClose: () => void;
}

export function ZoneDetailSheet({ widget, zone, zoneLabel, equipments, onClose }: ZoneDetailProps) {
  const { t } = useTranslation();
  const label = widget.label || zoneLabel || (zone ? `${zone.name}` : "");
  const family = widget.family;

  const zoneIds = useMemo(() => {
    if (!zone) return new Set<string>();
    return new Set(getDescendantZoneIds(zone));
  }, [zone]);

  const filteredEquipments = useMemo(() => {
    const types = family ? (WIDGET_FAMILY_TYPES[family] ?? []) : [];
    return equipments.filter((eq) => zoneIds.has(eq.zoneId) && types.includes(eq.type));
  }, [equipments, zoneIds, family]);

  const [commandLoading, setCommandLoading] = useState<string | null>(null);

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

  return (
    <BottomSheet open onClose={onClose} title={label}>
      {family === "lights" && (
        <ZoneLightsDetail
          equipments={filteredEquipments}
          commandLoading={commandLoading}
          onCommand={handleZoneCommand}
        />
      )}
      {family === "shutters" && (
        <ZoneShuttersDetail
          equipments={filteredEquipments}
          commandLoading={commandLoading}
          onCommand={handleZoneCommand}
        />
      )}
      {family === "awnings" && (
        <ZoneAwningsDetail
          equipments={filteredEquipments}
          commandLoading={commandLoading}
          onCommand={handleZoneCommand}
        />
      )}
      {family === "windows" && (
        <ZoneWindowsDetail
          equipments={filteredEquipments}
          commandLoading={commandLoading}
          onCommand={handleZoneCommand}
        />
      )}
      {family === "heating" && (
        <ZoneHeatingDetail
          equipments={filteredEquipments}
          commandLoading={commandLoading}
          onCommand={handleZoneCommand}
        />
      )}
      {family === "sensors" && <ZoneSensorsDetail zone={zone} equipments={filteredEquipments} />}
      {filteredEquipments.length === 0 && (
        <p className="text-small text-text-tertiary text-center py-4">
          {t("dashboard.noEquipments")}
        </p>
      )}
    </BottomSheet>
  );
}

// ============================================================
// Zone lights detail (mobile)
// ============================================================

function ZoneLightsDetail({
  equipments,
  commandLoading,
  onCommand,
}: {
  equipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();
  const slider = useSliderOverride();

  const { onCount, allDimmable, avgBrightness } = useMemo(() => {
    let on = 0;
    let dimmableCount = 0;
    const brightnessValues: number[] = [];
    for (const eq of equipments) {
      const stateBinding = eq.dataBindings.find((b) => b.category === "on_off_state");
      if (stateBinding) {
        const val = stateBinding.value;
        if (val === true || val === "ON" || val === 1) on++;
      }
      if (eq.type === "light_dimmable" || eq.type === "light_color") {
        dimmableCount++;
        const bb = eq.dataBindings.find((b) => b.category === "light_brightness");
        if (bb && typeof bb.value === "number") brightnessValues.push(bb.value);
      }
    }
    const avg =
      brightnessValues.length > 0
        ? Math.round(brightnessValues.reduce((a, b) => a + b, 0) / brightnessValues.length)
        : null;
    return {
      onCount: on,
      allDimmable: equipments.length > 0 && dimmableCount === equipments.length,
      avgBrightness: avg,
    };
  }, [equipments]);

  const anyOn = onCount > 0;
  const displayBrightness = slider.displayValue(avgBrightness);
  const brightnessPct =
    displayBrightness !== null ? Math.round((displayBrightness / 254) * 100) : null;

  const handleBrightnessCommit = () =>
    slider.onCommit((v) => {
      onCommand("allLightsBrightness", v);
      return Promise.resolve();
    });

  if (equipments.length === 0) return null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-center">
        <LightBulbIcon on={anyOn} />
      </div>

      <div className="text-center text-small text-text-secondary">
        {onCount}/{equipments.length} {t("dashboard.family.lights").toLowerCase()}
      </div>

      {allDimmable && displayBrightness !== null && (
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={254}
            value={displayBrightness}
            onPointerDown={slider.onStart}
            onChange={(e) => slider.onChange(Number(e.target.value))}
            onMouseUp={handleBrightnessCommit}
            onTouchEnd={handleBrightnessCommit}
            className="flex-1 h-12 slider-active"
          />
          <span className="text-title font-semibold text-text tabular-nums min-w-[40px] text-right">
            {formatPercent(brightnessPct)}
          </span>
        </div>
      )}

      <div className="flex gap-3">
        <button
          onClick={() => onCommand("allLightsOn")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center gap-2 rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
        >
          {commandLoading === "allLightsOn" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <Lightbulb size={18} strokeWidth={1.5} />
          )}
          {t("zones.commands.allLightsOn")}
        </button>
        <button
          onClick={() => onCommand("allLightsOff")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center gap-2 rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
        >
          {commandLoading === "allLightsOff" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <LightbulbOff size={18} strokeWidth={1.5} />
          )}
          {t("zones.commands.allLightsOff")}
        </button>
      </div>
    </div>
  );
}

// ============================================================
// Zone shutters detail (mobile)
// ============================================================

function ZoneShuttersDetail({
  equipments,
  commandLoading,
  onCommand,
}: {
  equipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();

  const avgPosition = useMemo(() => {
    const positions: number[] = [];
    for (const eq of equipments) {
      const binding = eq.dataBindings.find((b) => b.category === "shutter_position");
      if (binding && typeof binding.value === "number") positions.push(binding.value);
    }
    if (positions.length === 0) return null;
    return Math.round(positions.reduce((a, b) => a + b, 0) / positions.length);
  }, [equipments]);

  const level = avgPosition !== null ? shutterLevel(avgPosition) : null;
  const hasStop = useMemo(() => allSupportStop(equipments), [equipments]);

  if (equipments.length === 0) return null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-center">
        <ShutterWidgetIcon level={level} />
      </div>

      <div className="text-center text-body font-medium text-text">
        {avgPosition === null
          ? "\u2013"
          : avgPosition === 100
            ? t("controls.opened")
            : avgPosition === 0
              ? t("controls.closed")
              : formatPercent(avgPosition)}
      </div>

      <div className="flex gap-3">
        <button
          onClick={() => onCommand("allShuttersOpen")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
          title={t("zones.commands.allShuttersOpen")}
        >
          {commandLoading === "allShuttersOpen" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <ChevronUp size={20} strokeWidth={2} />
          )}
        </button>
        {hasStop && (
          <button
            onClick={() => onCommand("allShuttersStop")}
            disabled={commandLoading !== null}
            className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
            title={t("zones.commands.allShuttersStop")}
          >
            {commandLoading === "allShuttersStop" ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Square size={14} strokeWidth={2.5} />
            )}
          </button>
        )}
        <button
          onClick={() => onCommand("allShuttersClose")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
          title={t("zones.commands.allShuttersClose")}
        >
          {commandLoading === "allShuttersClose" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <ChevronDown size={20} strokeWidth={2} />
          )}
        </button>
      </div>
    </div>
  );
}

// ============================================================
// Zone awnings detail (mobile)
// ============================================================

function ZoneAwningsDetail({
  equipments,
  commandLoading,
  onCommand,
}: {
  equipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();

  const { deployedCount, total } = useMemo(() => {
    let deployed = 0;
    for (const eq of equipments) {
      const b = eq.dataBindings.find((d) => d.category === "shutter_position");
      if (b && typeof b.value === "number" && b.value > 0) deployed += 1;
    }
    return { deployedCount: deployed, total: equipments.length };
  }, [equipments]);
  const hasStop = useMemo(() => allSupportStop(equipments), [equipments]);

  if (total === 0) return null;

  const stateText =
    deployedCount === total
      ? t("controls.deployed")
      : deployedCount === 0
        ? t("controls.retracted")
        : `${deployedCount}/${total}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-center">
        <AwningWidgetIcon deployed={deployedCount > 0} />
      </div>

      <div className="text-center text-body font-medium text-text">{stateText}</div>

      <div className="flex gap-3">
        <button
          onClick={() => onCommand("allAwningsRetract")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
          title={t("zones.commands.allAwningsRetract")}
        >
          {commandLoading === "allAwningsRetract" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <ChevronUp size={20} strokeWidth={2} />
          )}
        </button>
        {hasStop && (
          <button
            onClick={() => onCommand("allAwningsStop")}
            disabled={commandLoading !== null}
            className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
            title={t("zones.commands.allAwningsStop")}
          >
            {commandLoading === "allAwningsStop" ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Square size={14} strokeWidth={2.5} />
            )}
          </button>
        )}
        <button
          onClick={() => onCommand("allAwningsExtend")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
          title={t("zones.commands.allAwningsExtend")}
        >
          {commandLoading === "allAwningsExtend" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <ChevronDown size={20} strokeWidth={2} />
          )}
        </button>
      </div>
    </div>
  );
}

// ============================================================
// Spec 257 — zone windows detail (mobile)
// ============================================================

function ZoneWindowsDetail({
  equipments,
  commandLoading,
  onCommand,
}: {
  equipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void;
}) {
  const { t } = useTranslation();

  const {
    open: openCount,
    total,
    labelKey,
  } = useMemo(() => windowsSummary(equipments), [equipments]);
  const hasStop = useMemo(() => allSupportStop(equipments), [equipments]);

  if (total === 0) return null;

  const stateText = labelKey ? t(labelKey) : `${openCount}/${total}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-center">
        <WindowIcon open={openCount > 0} />
      </div>

      <div className="text-center text-body font-medium text-text">{stateText}</div>

      <div className="flex gap-3">
        <button
          onClick={() => onCommand("allWindowsOpen")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
          title={t("zones.commands.allWindowsOpen")}
        >
          {commandLoading === "allWindowsOpen" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <ChevronUp size={20} strokeWidth={2} />
          )}
        </button>
        {hasStop && (
          <button
            onClick={() => onCommand("allWindowsStop")}
            disabled={commandLoading !== null}
            className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
            title={t("zones.commands.allWindowsStop")}
          >
            {commandLoading === "allWindowsStop" ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Square size={14} strokeWidth={2.5} />
            )}
          </button>
        )}
        <button
          onClick={() => onCommand("allWindowsClose")}
          disabled={commandLoading !== null}
          className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
          title={t("zones.commands.allWindowsClose")}
        >
          {commandLoading === "allWindowsClose" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <ChevronDown size={20} strokeWidth={2} />
          )}
        </button>
      </div>
    </div>
  );
}

// ============================================================
// Zone heating detail (mobile)
// ============================================================

function ZoneHeatingDetail({
  equipments,
  commandLoading,
  onCommand,
}: {
  equipments: EquipmentWithDetails[];
  commandLoading: string | null;
  onCommand: (orderKey: string, value?: unknown) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  // Spec 196, slice 8a: bounds from the zone's thermostats, one order after
  // the last tap, flushed if the sheet closes first.
  const bounds = zoneSetpointBounds(equipments);
  const commitDelay = useSetpointCommitDelay(equipments);
  const [shownSetpoint, setShownSetpoint] = useState<number | null>(null);

  const { avgTemp, avgSetpoint, anyOn } = useMemo(() => {
    const temps: number[] = [];
    const setpoints: number[] = [];
    let on = false;
    for (const eq of equipments) {
      const tempBinding = eq.dataBindings.find((b) => b.alias === "temperature");
      if (tempBinding && typeof tempBinding.value === "number") temps.push(tempBinding.value);
      const spBinding = eq.dataBindings.find((b) => b.alias === "setpoint");
      if (spBinding && typeof spBinding.value === "number") setpoints.push(spBinding.value);
      if (eq.type === "heater") continue;
      const power = thermostatPowerStateBinding(eq.dataBindings);
      if (power?.value === true) on = true;
    }
    const avg = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    return { avgTemp: avg(temps), avgSetpoint: avg(setpoints), anyOn: on };
  }, [equipments]);

  // Spec 217 — a heater is warm in its comfort modes. Kept apart from `anyOn`,
  // which drives the thermostats' on/off button.
  const warm = anyOn || equipments.some((eq) => eq.type === "heater" && isRunning(eq));

  // Spec 218 — every heater of the zone in one mode; on/off for thermostats only.
  const hasThermostats = equipments.some((eq) => eq.type === "thermostat");
  const heaters = useMemo(
    () =>
      zoneHeaterModes(
        equipments
          .filter((eq) => eq.type === "heater" && eq.enabled)
          .map((eq) => ({ data: eq.dataBindings, orders: eq.orderBindings })),
      ),
    [equipments],
  );

  const displaySetpoint = shownSetpoint ?? avgSetpoint;
  const thermometerLevel = setpointLevel(displaySetpoint, bounds.min, bounds.max);

  if (equipments.length === 0) return null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-center gap-6">
        <ThermometerIcon warm={warm} level={thermometerLevel} />
        <div className="flex flex-col items-center">
          {avgTemp !== null ? (
            <span className="text-value font-semibold text-text tabular-nums leading-none">
              {formatTemperature(avgTemp)}
            </span>
          ) : (
            <span className="text-value text-text-tertiary">{"\u2013"}</span>
          )}
        </div>
      </div>

      {avgSetpoint !== null && (
        <SetpointStepper
          size="lg"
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

      {heaters.modes.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-caption text-text-tertiary">{t("zones.commands.allHeaters")}</span>
          <div className="grid grid-cols-2 gap-2">
            {heaters.modes.map((mode) => {
              const active = heaters.common === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  disabled={commandLoading !== null}
                  onClick={() => void onCommand("allHeatersMode", mode)}
                  className={`min-h-11 px-3 py-2 flex items-center justify-center rounded-sm text-small font-medium border transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    active
                      ? `${heaterModeTint({ wiring: "pilot", mode, modes: [] })} border-current`
                      : "border-border bg-surface text-text-secondary hover:border-primary/40"
                  }`}
                >
                  {t(heaterModeKey(mode))}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {hasThermostats && (
        <button
          onClick={() => onCommand(anyOn ? "allThermostatsPowerOff" : "allThermostatsPowerOn")}
          disabled={commandLoading !== null}
          className={`h-12 flex items-center justify-center gap-2 rounded-sm text-body font-medium transition-all cursor-pointer ${
            anyOn
              ? "bg-heat/10 text-heat border border-heat/30 hover:bg-heat/20"
              : "bg-primary/10 text-primary border border-primary/30 hover:bg-primary/20"
          }`}
        >
          {commandLoading === "allThermostatsPowerOn" ||
          commandLoading === "allThermostatsPowerOff" ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <Power size={18} strokeWidth={1.5} />
          )}
          {anyOn ? t("controls.turnOff") : t("controls.turnOn")}
        </button>
      )}
    </div>
  );
}

// ============================================================
// Zone sensors detail: averages, then one row per sensor (#1487)
// ============================================================

function ZoneSensorsDetail({
  zone,
  equipments,
}: {
  zone: ZoneWithChildren | null;
  equipments: EquipmentWithDetails[];
}) {
  const { t } = useTranslation();
  const { avgTemp, avgHumidity, motion } = useMemo(
    () => summarizeZoneSensors(equipments),
    [equipments],
  );
  // The widget spans the sub-zones, where sensors often share a name (spec 139).
  const labels = useMemo(
    () => equipmentLabelMap(equipments, zoneChainMap(flattenZonesWithPath(zone ? [zone] : []))),
    [equipments, zone],
  );

  if (equipments.length === 0) return null;

  return (
    <div className="flex flex-col gap-6">
      {/* A lone sensor's row already says it all. */}
      {equipments.length > 1 && (
        <div className="flex flex-col items-center gap-2">
          <MultiSensorIcon />
          {avgTemp !== null && (
            <div className="flex items-baseline gap-1">
              <span className="text-display font-semibold text-text tabular-nums leading-none">
                {formatNumber(avgTemp, { decimals: 1 })}
              </span>
              <span className="text-body font-medium text-text-tertiary">°C</span>
            </div>
          )}
          {avgHumidity !== null && (
            <div className="flex items-baseline gap-1">
              <span className="text-title font-semibold text-text tabular-nums leading-none">
                {Math.round(avgHumidity)}
              </span>
              <span className="text-body font-medium text-text-tertiary">%</span>
            </div>
          )}
          {motion !== null && (
            <span className={`text-body font-medium ${booleanSensorTone("motion", motion).text}`}>
              {t(motion ? "aggregation.motion" : "aggregation.calm")}
            </span>
          )}
        </div>
      )}
      <ul className="flex flex-col divide-y divide-border-light">
        {equipments.map((eq) => (
          <li key={eq.id}>
            <ZoneSensorRow equipment={eq} label={labels.get(eq.id) ?? eq.name} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ZoneSensorRow({ equipment, label }: { equipment: EquipmentWithDetails; label: string }) {
  const { t } = useTranslation();
  const { sensorBindings, batteryBindings, batteryAlert } = useEquipmentState(equipment);
  const offline = shownStatus(equipment) === "offline";
  return (
    <Link
      to={`/equipments/${equipment.id}`}
      state={equipmentLinkState(t("nav.dashboard"), "/dashboard")}
      className="flex items-center gap-3 min-h-[44px] py-2 hover:bg-primary-light/30"
    >
      <span className="flex-1 min-w-0 text-small font-medium text-text break-words">{label}</span>
      <span className="flex items-center justify-end gap-2 max-w-[60%]">
        {/* Offline, the badge replaces the last readings, as on the zone page
            (spec 116); a low battery stays, being the likely cause (#1492). */}
        <SensorValues
          sensorBindings={offline ? [] : sensorBindings}
          batteryBindings={batteryBindings}
          batteryAlert={batteryAlert}
          layout="wrap"
        />
        {offline && <EquipmentStatusBadge status="offline" reason={equipment.statusReason} />}
      </span>
      <ChevronRight size={16} strokeWidth={1.5} className="flex-shrink-0 text-text-tertiary" />
    </Link>
  );
}

// ============================================================
// Light detail content (dimmable)
// ============================================================

function LightDetailContent({
  equipment,
  onExecuteOrder,
}: {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const slider = useSliderOverride();

  const stateBinding = equipment.dataBindings.find(
    (db) => db.alias === "state" || db.category === "on_off_state",
  );
  const isOn = stateBinding
    ? stateBinding.value === true || String(stateBinding.value).toUpperCase() === "ON"
    : false;

  const brightnessBinding = equipment.dataBindings.find(
    (db) => db.alias === "brightness" || db.category === "light_brightness",
  );
  const deviceBrightness =
    brightnessBinding && typeof brightnessBinding.value === "number"
      ? brightnessBinding.value
      : null;
  const brightness = slider.displayValue(deviceBrightness);

  // Category-first resolver — see spec 110.
  const toggleBinding =
    findOrderByCategory(equipment.orderBindings, ["toggle_power"], ["state"]) ??
    equipment.orderBindings.find(
      (ob) => ob.type === "boolean" || (ob.alias === "state" && ob.type === "enum"),
    );
  const brightnessOrderBinding = findOrderByCategory(
    equipment.orderBindings,
    ["set_brightness"],
    ["brightness"],
  );
  // Issue #933 — the dimmer's declared range; Zigbee's only when none is declared.
  const scale = brightnessScale(brightnessOrderBinding);
  const brightnessPct = brightness !== null ? brightnessPercent(brightness, scale) : null;

  const handleToggle = async () => {
    if (executing || !toggleBinding) return;
    setExecuting(true);
    try {
      const alias = toggleBinding.alias;
      const onVal = toggleBinding.enumValues?.find((v) => /^on$/i.test(v)) ?? "ON";
      const offVal = toggleBinding.enumValues?.find((v) => /^off$/i.test(v)) ?? "OFF";
      const value =
        toggleBinding.type === "boolean" && alias !== "state" ? !isOn : isOn ? offVal : onVal;
      await onExecuteOrder(alias, value);
    } finally {
      setExecuting(false);
    }
  };

  const handleBrightnessCommit = () => {
    if (!brightnessOrderBinding) return;
    slider.onCommit((v) => onExecuteOrder(brightnessOrderBinding.alias, v));
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Icon centered */}
      <div className="flex justify-center">
        <LightBulbIcon on={isOn} />
      </div>

      {/* Brightness slider — full width horizontal */}
      {brightness !== null && (
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={scale.min}
            max={scale.max}
            value={brightness}
            onPointerDown={slider.onStart}
            onChange={(e) => slider.onChange(Number(e.target.value))}
            onMouseUp={handleBrightnessCommit}
            onTouchEnd={handleBrightnessCommit}
            className="flex-1 h-12 slider-active"
          />
          <span className="text-title font-semibold text-text tabular-nums min-w-[40px] text-right">
            {formatPercent(brightnessPct)}
          </span>
        </div>
      )}

      {/* Toggle buttons */}
      {toggleBinding && equipment.enabled && (
        <div className="flex gap-3">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`flex-1 h-12 flex items-center justify-center gap-2 rounded-sm transition-all text-body font-medium cursor-pointer ${
              isOn
                ? "bg-active-bg text-active-ink border border-active"
                : "bg-border-light text-text-secondary border border-border hover:bg-border"
            }`}
          >
            {executing ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Power size={18} strokeWidth={1.5} />
            )}
            {isOn ? t("controls.on") : t("controls.off")}
          </button>
        </div>
      )}
    </div>
  );
}

// ============================================================
// Shutter detail content
// ============================================================

function ShutterDetailContent({
  equipment,
  onExecuteOrder,
}: {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const slider = useSliderOverride();

  const isAwning = equipment.type === "awning";
  // Spec 190 — a door: garage-door picto, its word pill, the door wording.
  // Spec 257 — a window too, with its own picto.
  const isWindow = equipment.type === "window";
  const isDoor = isDoorLike(equipment.type);
  const doorPill = doorWordPill(equipment);
  const doorOpen = isDoor && isDoorOpenForCount(doorState(equipment.dataBindings));

  const positionBinding = equipment.dataBindings.find((db) => db.category === "shutter_position");
  const devicePosition =
    positionBinding && typeof positionBinding.value === "number" ? positionBinding.value : null;
  const position = slider.displayValue(devicePosition);
  const level = position !== null ? shutterLevel(position) : null;

  // Awning vocabulary — mirrors ShutterControl + ShutterEquipmentWidget.
  const labelHundred = isAwning
    ? t("controls.deployed")
    : isDoor
      ? t("controls.doorOpen")
      : t("controls.opened");
  const labelZero = isAwning
    ? t("controls.retracted")
    : isDoor
      ? t("controls.doorClosed")
      : t("controls.closed");

  // Resolve the move + position-set bindings by category first, falling back
  // to the conventional alias (`state`, `position`) and finally to any
  // shutter-flavoured key. Matches EquipmentWidget's resolver so manually-
  // rebound shutters (alias defaulting to the device key) keep working here.
  const moveBinding =
    equipment.orderBindings.find(
      (ob) => ob.category === "pool_cover_move" || ob.category === "shutter_move",
    ) ??
    equipment.orderBindings.find((ob) => ob.alias === "state" || /shutter\d*_state/.test(ob.alias));
  const positionOrderBinding =
    equipment.orderBindings.find((ob) => ob.category === "set_shutter_position") ??
    equipment.orderBindings.find(
      (ob) => ob.alias === "position" || /shutter\d*_position/.test(ob.alias),
    );
  const hasState = !!moveBinding;
  const hasPosition = !!positionOrderBinding;
  // Some bridges cannot actually stop the shutter mid-travel (e.g. Bubendorff
  // shutters via an "iDiamant with Netatmo" bridge, sowel-plugin-legrand-
  // control — confirmed live: a stop command only makes the motor pause
  // briefly before it continues to its original target). The integration
  // signals this by omitting "STOP" from the move order's enumValues.
  const hasStop =
    !moveBinding?.enumValues || moveBinding.enumValues.some((v) => v.toUpperCase() === "STOP");

  const handleCommand = async (command: "OPEN" | "STOP" | "CLOSE") => {
    if (executing || !moveBinding) return;
    setExecuting(true);
    try {
      const enumMatch = moveBinding.enumValues?.find((v) => v.toUpperCase() === command);
      await onExecuteOrder(moveBinding.alias, enumMatch ?? command);
    } finally {
      setExecuting(false);
    }
  };

  const handlePositionCommit = () => {
    if (!positionOrderBinding) return;
    slider.onCommit((v) => onExecuteOrder(positionOrderBinding.alias, v));
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Icon centered — pool covers + awnings get their own picto */}
      <div className="flex justify-center">
        {equipment.type === "pool_cover" ? (
          <PoolCoverIcon position={position} />
        ) : isAwning ? (
          <AwningWidgetIcon deployed={position !== null && position > 0} />
        ) : isWindow ? (
          <WindowIcon open={doorOpen} />
        ) : isDoor ? (
          <GarageDoorIcon open={doorOpen} />
        ) : (
          <ShutterWidgetIcon level={level} />
        )}
      </div>

      {doorPill && (
        <div className="flex justify-center">
          <span className={`text-lead font-semibold px-3 py-1 rounded-full ${doorPill.className}`}>
            {t(doorPill.key)}
          </span>
        </div>
      )}

      {/* Position slider — full width horizontal */}
      {position !== null && hasPosition && (
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={100}
            value={position}
            onPointerDown={slider.onStart}
            onChange={(e) => slider.onChange(Number(e.target.value))}
            onMouseUp={handlePositionCommit}
            onTouchEnd={handlePositionCommit}
            className="flex-1 h-12"
          />
          <span className="text-title font-semibold text-text tabular-nums min-w-[40px] text-right">
            {position === 100 ? labelHundred : position === 0 ? labelZero : formatPercent(position)}
          </span>
        </div>
      )}

      {/* Action buttons — full width. Pool covers slide horizontally so we
       * use ←/→ arrows; window shutters stay with up/down. */}
      {hasState &&
        equipment.enabled &&
        (() => {
          const isHorizontal = equipment.type === "pool_cover";
          const OpenIcon = isHorizontal ? ChevronLeft : ChevronUp;
          const CloseIcon = isHorizontal ? ChevronRight : ChevronDown;
          return (
            <div className="flex gap-3">
              <button
                onClick={() => handleCommand("OPEN")}
                disabled={executing}
                className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
              >
                <OpenIcon size={20} strokeWidth={2} />
              </button>
              {hasStop && (
                <button
                  onClick={() => handleCommand("STOP")}
                  disabled={executing}
                  className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
                >
                  <Square size={14} strokeWidth={2.5} />
                </button>
              )}
              <button
                onClick={() => handleCommand("CLOSE")}
                disabled={executing}
                className="flex-1 h-12 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light transition-colors cursor-pointer active:scale-[0.97]"
              >
                <CloseIcon size={20} strokeWidth={2} />
              </button>
            </div>
          );
        })()}
    </div>
  );
}

// ============================================================
// Pool heat pump detail content
// ============================================================

// A thermostat's sheet renders ThermostatCard (#1424); the pool heat pump keeps
// this one until its own page card (PoolHeatPumpControl) is brought here too.
function PoolHeatPumpDetailContent({
  equipment,
  onExecuteOrder,
}: {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  // Spec 196, slice 8a: one order after the last tap, flushed if the sheet
  // closes first; the thermometer follows the value the stepper shows.
  const setpoint = resolveSetpoint(equipment);
  const commitDelay = useSetpointCommitDelay(equipment);
  const [shownSetpoint, setShownSetpoint] = useState<number | null>(null);

  // No power order: the pump's "on" state is derived from `mode`. The water
  // temperature shown is the computed `effective_water_temperature`, gated by
  // filtration and mode so only a representative value appears.
  const modeBinding = equipment.dataBindings.find((b) => b.alias === "mode");
  const effectiveWaterTemp = equipment.computedData?.find(
    (c) => c.alias === "effective_water_temperature",
  );
  const isOn = typeof modeBinding?.value === "string" && modeBinding.value.toUpperCase() !== "OFF";
  const waterTemp = typeof effectiveWaterTemp?.value === "number" ? effectiveWaterTemp.value : null;
  const displaySetpoint = shownSetpoint ?? setpoint.value;
  const setpointOrder = setpoint.order;
  const thermometerLevel = setpointLevel(displaySetpoint, setpoint.min, setpoint.max);

  return (
    <div className="flex flex-col gap-6">
      {/* Thermometer + water temp */}
      <div className="flex items-center justify-center gap-6">
        <ThermometerIcon warm={isOn} level={thermometerLevel} />
        <div className="flex flex-col items-center">
          {waterTemp !== null ? (
            <span className="text-value font-semibold text-text tabular-nums leading-none">
              {formatTemperature(waterTemp)}
            </span>
          ) : (
            <span className="text-value text-text-tertiary">{"\u2013"}</span>
          )}
        </div>
      </div>

      {/* Setpoint controls — large */}
      {setpointOrder && setpoint.value !== null && (
        <SetpointStepper
          size="lg"
          value={setpoint.value}
          min={setpoint.min}
          max={setpoint.max}
          step={setpoint.step}
          unit="°C"
          label={t("thermostat.target")}
          debounceMs={commitDelay}
          onCommit={(v) => onExecuteOrder(setpointOrder, v)}
          onShownChange={setShownSetpoint}
        />
      )}
    </div>
  );
}

// ============================================================
// Heater detail content
// ============================================================

function HeaterDetailContent({
  equipment,
  onExecuteOrder,
}: {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);

  const state = resolveHeaterState(equipment.dataBindings, equipment.orderBindings);
  const isComfort = isHeaterRunning(state);

  // Category-first resolver (spec 110). We keep the type-must-be-toggleable filter so the button is hidden (not just
  // disabled) when the binding is a non-togglable type.
  const toggleBindingRaw = findOrderByCategory(
    equipment.orderBindings,
    ["toggle_power"],
    ["state"],
  );
  const toggleBinding =
    toggleBindingRaw && (toggleBindingRaw.type === "enum" || toggleBindingRaw.type === "boolean")
      ? toggleBindingRaw
      : undefined;

  // Relay ON = eco, OFF = comfort.
  const setRelayMode = async (target: "comfort" | "eco") => {
    if (executing || !toggleBinding) return;
    setExecuting(true);
    try {
      const onVal = toggleBinding.enumValues?.find((v) => /^on$/i.test(v)) ?? "ON";
      const offVal = toggleBinding.enumValues?.find((v) => /^off$/i.test(v)) ?? "OFF";
      await onExecuteOrder(toggleBinding.alias, target === "eco" ? onVal : offVal);
    } finally {
      setExecuting(false);
    }
  };
  const handleToggle = () => setRelayMode(state.mode === "comfort" ? "eco" : "comfort");

  return (
    <div className="flex flex-col gap-6">
      {/* Icon centered */}
      <div className="flex justify-center">
        <HeaterWidgetIcon comfort={isComfort} />
      </div>

      {/* Mode display */}
      <div className="flex justify-center">
        <span className={`text-body font-medium px-4 py-2 rounded-full ${heaterModeTint(state)}`}>
          {t(heaterModeKey(state.mode))}
        </span>
      </div>

      <PilotWireModes equipment={equipment} onExecuteOrder={onExecuteOrder} />

      {/* Toggle button */}
      {/* #1331 — a relay Sowel has no reading of offers both modes. */}
      {state.wiring === "relay" && state.mode === null && toggleBinding && equipment.enabled && (
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => void setRelayMode("comfort")}
            disabled={executing}
            className="h-12 flex items-center justify-center gap-2 rounded-sm text-body font-medium transition-all cursor-pointer border bg-heat/10 text-heat border-heat/30 hover:bg-heat/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Flame size={18} strokeWidth={1.5} /> {t("controls.heater.comfort")}
          </button>
          <button
            onClick={() => void setRelayMode("eco")}
            disabled={executing}
            className="h-12 flex items-center justify-center gap-2 rounded-sm text-body font-medium transition-all cursor-pointer border bg-primary/10 text-primary border-primary/30 hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Snowflake size={18} strokeWidth={1.5} /> {t("controls.heater.eco")}
          </button>
        </div>
      )}
      {state.wiring === "relay" && state.mode !== null && toggleBinding && equipment.enabled && (
        <button
          onClick={handleToggle}
          disabled={executing}
          className={`h-12 flex items-center justify-center gap-2 rounded-sm text-body font-medium transition-all cursor-pointer border ${
            isComfort
              ? "bg-primary/10 text-primary border-primary/30 hover:bg-primary/20"
              : "bg-heat/10 text-heat border-heat/30 hover:bg-heat/20"
          }`}
        >
          {executing ? (
            <Loader2 size={18} className="animate-spin" />
          ) : isComfort ? (
            <Snowflake size={18} strokeWidth={1.5} />
          ) : (
            <Flame size={18} strokeWidth={1.5} />
          )}
          {isComfort ? t("controls.heater.switchEco") : t("controls.heater.switchComfort")}
        </button>
      )}
    </div>
  );
}

// ============================================================
// Metering plug detail content (spec 255)
// ============================================================

function MeteringPlugDetailContent({
  widget,
  equipment,
  onExecuteOrder,
}: {
  widget: DashboardWidget;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const annexOrders = useAnnexOrders(equipment, onExecuteOrder);
  const offline = useShownOffline(equipment);
  // The tile's own descriptor, so the two cannot disagree (spec 149).
  const presentation = resolveWidgetPresentation(widget, equipment, t);
  if (!presentation) return null;
  const toggle = presentation.controls.find((c) => c.kind === "toggle");
  // #1578: offline, the state is only the last one known, so it is not shown.
  const shown = offline ? resolveWidgetPresentation(widget, atRest(equipment), t) : presentation;

  const handleToggle = async () => {
    if (executing || !toggle) return;
    setExecuting(true);
    try {
      await annexOrders.exec(toggle.alias, toggle.on ? toggle.offValue : toggle.onValue);
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-2">
        <div className="h-16 flex items-center justify-center">
          <div className="scale-[0.6]">{shown?.icon({ surface: "detail" })}</div>
        </div>
        {!offline && (
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
              presentation.isActive
                ? "bg-active-bg text-active-ink"
                : "bg-border-light text-text-tertiary"
            }`}
          >
            {presentation.state.primary}
          </span>
        )}
      </div>

      {toggle && equipment.enabled && (
        <button
          type="button"
          onClick={() => void handleToggle()}
          disabled={executing}
          className={`${btnSecondary} w-full h-12`}
        >
          {executing ? (
            <Loader2 size={18} className="animate-spin" />
          ) : (
            <Power size={18} strokeWidth={1.5} />
          )}
          {toggle.on ? t("controls.turnOff") : t("controls.turnOn")}
        </button>
      )}

      {annexOrders.note && (
        <p role="status" className="text-caption text-warning-ink">
          {annexOrders.note}
        </p>
      )}

      {/* The power first: the sheet stops at 60 % of the screen. */}
      <Suspense
        fallback={<Loader2 size={18} className="animate-spin mx-auto my-6 text-text-tertiary" />}
      >
        <ElectricalMeteringPanel section equipment={equipment} />
        {equipment.computedData && (
          <EnergyDataPanel section computedData={equipment.computedData} />
        )}
      </Suspense>
    </div>
  );
}

// ============================================================
// Gate detail content (multi-action gates)
// ============================================================

const GATE_ICON_MAP: Record<string, typeof GateWidgetIcon> = {
  gate: GateWidgetIcon,
  sliding_gate: SlidingGateIcon,
  garage_door: GarageDoorIcon,
};

function GateDetailContent({
  equipment,
  onExecuteOrder,
  iconKey,
  zoneName,
}: {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
  zoneName?: string;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState<string | null>(null);
  // Spec 196 — these buttons actuate on one tap too: a guarded gate asks first.
  const { guardGate, element: confirmElement } = useGuardedAction();

  const gateState = gateStateOf(equipment);
  const isOpen = gateState === "open";

  // Category-first resolver (spec 110). Aligns with WidgetGrid and
  // GateEquipmentWidget so all three gate code paths agree.
  const commandBinding = findOrderByCategory(
    equipment.orderBindings,
    ["gate_trigger"],
    ["command"],
  );
  const enumValues = commandBinding?.enumValues ?? [];

  const send = async (value: string | null) => {
    if (!commandBinding) return;
    setExecuting(value ?? "command");
    try {
      await onExecuteOrder(commandBinding.alias, value);
    } finally {
      setExecuting(null);
    }
  };
  const handleCommand = (value: string | null) => {
    if (executing || !commandBinding) return;
    guardGate(equipment, value, () => void send(value), zoneName);
  };

  const IconComp = (iconKey && GATE_ICON_MAP[iconKey]) || GateWidgetIcon;

  return (
    <div className="flex flex-col gap-6">
      {/* Icon centered */}
      <div className="flex justify-center">
        <IconComp open={isOpen} />
      </div>

      {/* State */}
      <div className="flex justify-center">
        <span
          className={`text-body font-medium px-4 py-2 rounded-full ${
            // Open and closed are neutral (spec 196): the word says it.
            isOpen || gateState === "closed"
              ? "bg-border-light text-text-secondary"
              : "bg-text-tertiary/10 text-text-tertiary"
          }`}
        >
          {t(`controls.gate.${gateState}`)}
        </span>
      </div>

      {/* Command buttons */}
      {commandBinding && equipment.enabled && (
        <div className="flex flex-col gap-2">
          {enumValues.length > 1 ? (
            enumValues.map((val) => (
              <button
                key={val}
                onClick={() => handleCommand(val)}
                disabled={executing !== null}
                className="h-12 flex items-center justify-center gap-2 rounded-sm text-body font-medium transition-all cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40"
              >
                {executing === val ? <Loader2 size={18} className="animate-spin" /> : null}
                {gateValueLabel(val, t)}
              </button>
            ))
          ) : (
            <button
              onClick={() => handleCommand(null)}
              disabled={executing !== null}
              className="h-12 flex items-center justify-center gap-2 rounded-sm text-body font-medium transition-all cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40"
            >
              {executing ? <Loader2 size={18} className="animate-spin" /> : null}
              {t("controls.gate.command")}
            </button>
          )}
        </div>
      )}
      {confirmElement}
    </div>
  );
}

// ============================================================
// Sensor detail content
// ============================================================

function SensorDetailContent({ equipment }: { equipment: EquipmentWithDetails }) {
  const { batteryBindings, batteryAlert } = useEquipmentState(equipment);

  return (
    <div className="flex flex-col gap-4">
      {/* The alert also covers a device whose battery level is not bound (spec 143). */}
      {batteryAlert && (
        <SensorValues
          sensorBindings={[]}
          batteryBindings={batteryBindings}
          batteryAlert={batteryAlert}
        />
      )}
      {/* All of it: `visibleBindings` only chooses what the tile shows (#1486). */}
      <Suspense
        fallback={<Loader2 size={18} className="animate-spin mx-auto my-6 text-text-tertiary" />}
      >
        <SensorDataRows bindings={equipment.dataBindings} equipmentId={equipment.id} />
      </Suspense>
    </div>
  );
}

/** « Voir la fiche › » at the foot of an equipment sheet (spec 196, pr9-dashboard). */
function EquipmentPageLink({ equipmentId }: { equipmentId: string }) {
  const { t } = useTranslation();
  if (!useInRouterContext()) return null;
  return (
    <Link
      to={`/equipments/${equipmentId}`}
      state={equipmentLinkState(t("nav.dashboard"), "/dashboard")}
      className="flex items-center justify-center min-h-[44px] text-small font-medium text-primary hover:text-primary-hover"
    >
      {t("equipments.openPage")} ›
    </Link>
  );
}
