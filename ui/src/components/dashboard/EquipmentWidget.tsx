import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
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
  Timer,
  Fan,
  BatteryCharging,
  EvCharger,
} from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { heaterModeKey, heaterModeTint } from "../equipments/heaterMode";
import { isHeaterRunning, resolveHeaterState } from "../../lib/heater-contract";
import { VmcControl } from "../equipments/VmcControl";
import { EvVehicleBadge } from "../equipments/EvChargerControl";
import { evChargerStateOf } from "../equipments/evChargerState";
import {
  electricVehicleStateOf,
  evChargingStateKey,
  evGaugeTone,
  evIsPlugged,
} from "../equipments/electricVehicleState";
import { EvCarGauge } from "../icons/EvCarGauge";
import { LightControl } from "../equipments/LightControl";
import { vmcSpeedOf } from "../equipments/vmcSpeed";
import {
  formatRuntime,
  upsIconState,
  upsSeverityOf,
  upsStatusKey,
  upsStatusOf,
} from "../equipments/upsStatus";
import type { DashboardWidget } from "../../types";
import { useEquipmentState, formatValue } from "../equipments/useEquipmentState";
import { Link } from "react-router-dom";
import { Switch } from "../ui/Switch";
import { equipmentLinkState } from "../../lib/equipment-origin";
import { CameraMonitoringState } from "../cameras/CameraMonitoringState";
import { CameraPicture } from "../cameras/CameraPicture";
import { useCameraSwitch } from "../cameras/useCameraSwitch";
import {
  findDataByCategory,
  findMainOnOffOrder,
  findOrderByCategory,
} from "../equipments/bindingUtils";
import { findTempExtremes, findTempIndoor, findTempOutdoor } from "../equipments/weather-utils";
import { isRainOnlyWeather } from "../equipments/rain-summary";
import { RainTileBody } from "./RainGauge";
import { TempExtremes } from "../TempExtremes";
import { useSliderOverride } from "../../hooks/useSliderOverride";
import { useSetpointCommitDelay } from "../../hooks/useSetpointCommit";
import { SetpointStepper } from "../equipments/SetpointStepper";
import { resolveSetpoint, setpointLevel } from "../equipments/setpoint";
import { SensorValues } from "../equipments/SensorValues";
import { SolarPanelIcon } from "../icons/SolarPanelIcon";
import { solarWidgetState } from "./solarWidget";
import { resolvePowerReading } from "../../lib/power-reading";
import { pickLivePowerBinding } from "../../lib/energy-meter-display";
import { thermostatPowerStateBinding } from "../../lib/thermostat-state";
import { formatRelative } from "../../lib/format-relative";
import {
  HOME_BATTERY_COLOR,
  homeBatteryIconState,
  homeBatteryWords,
  readHomeBattery,
} from "../../lib/home-battery";
import { HomeBatteryIcon } from "../icons/HomeBatteryIcon";
import { HomeBatteryBar } from "../equipments/HomeBatteryBar";
import {
  formatEnergyParts,
  formatPercent,
  formatPowerParts,
  formatTemperature,
  formatWithUnit,
} from "../../lib/format";
import { useStalenessClock } from "../../hooks/useStalenessClock";
import { brightnessPercent, brightnessScale } from "../../lib/brightness";
import {
  applianceIsOn,
  applianceShownState,
  applianceStateLabelKey,
  cycleProgress,
  cycleRemaining,
} from "../../lib/appliance";
import {
  LightBulbIcon,
  ShutterWidgetIcon,
  AwningWidgetIcon,
  ThermometerIcon,
  MultiSensorIcon,
  GateWidgetIcon,
  HeaterWidgetIcon,
  WaterHeaterIcon,
  SlidingGateIcon,
  GarageDoorIcon,
  WindowIcon,
  EnergyMeterIcon,
  PoolCoverIcon,
  WashingMachineWidgetIcon,
  WaterValveWidgetIcon,
} from "./WidgetIcons";
import { WeatherForecastWidget } from "./WeatherForecastWidget";
import { WidgetCard } from "./WidgetCard";
import { TileEquipmentContext } from "../equipments/order-outcome";
import { TimedEquipmentWidget } from "./TimedEquipmentWidget";
import { OfflineTile } from "./OfflineTile";
import { useTileOffline } from "./offline-tile";
import { getMobileClickAction } from "./mobile-click-action";
import {
  CUSTOM_ICON_REGISTRY,
  renderWidgetIconWithState,
  renderWidgetStateIcon,
  shutterLevel,
  type IconStateProps,
} from "./widget-icons";
import { resolveWidgetPresentation } from "./presentation/resolveWidgetPresentation";
import { PresentationWidget } from "./presentation/PresentationWidget";
import { tileOpensPanel } from "./widget-utils";
import { doorWordPill, isDoorLike } from "../equipments/door-pill";
import { useGuardedAction } from "../../hooks/useGuardedAction";
import { gateActionOf, gateStateOf, gateValueLabel } from "./gate-confirm";
import { doorState, isDoorOpenForCount } from "../../../../src/shared/door-state";

interface EquipmentWidgetProps {
  widget: DashboardWidget;
  equipment: EquipmentWithDetails;
  /** Zone qualifier (spec 139), set only when a homonym shares the dashboard. */
  equipmentZone?: string;
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  /** Opens the detail sheet. WidgetGrid passes it on desktop and mobile alike,
   *  in every mode but edit. Consumed by the weather station and, since spec
   *  168, the forecast. */
  onOpenDetail?: () => void;
  /** Dashboard in edit mode — tiles are drag/rename targets then, so the tap-to-toggle is off. */
  editMode?: boolean;
}

/**
 * Spec 188 — every tile names its equipment to the shared `WidgetCard` shell,
 * which draws the status line of the equipment's last order under the title.
 */
export function EquipmentWidget(props: EquipmentWidgetProps) {
  return (
    <TileEquipmentContext.Provider value={props.equipment.id}>
      <EquipmentWidgetBody {...props} />
    </TileEquipmentContext.Provider>
  );
}

function EquipmentWidgetBody({
  widget,
  equipment,
  equipmentZone,
  onExecuteOrder,
  onOpenDetail,
  editMode,
}: EquipmentWidgetProps) {
  const { t } = useTranslation();
  const {
    isLight,
    isShutterFamily,
    isSensor,
    isWeatherForecast,
    isEnergyMeter,
    isThermostat,
    isHeater,
    isGate,
    isAppliance,
    isWaterValve,
    isPoolCover,
    isPoolHeatPump,
  } = useEquipmentState(equipment);
  const offline = useTileOffline(equipment);

  // A hand-picked label replaces the whole thing, zone line included: the user
  // named this card themselves, so we have nothing left to disambiguate.
  const label = widget.label || equipment.name;
  const sublabel = widget.label ? undefined : equipmentZone;
  const execOrder = (alias: string, value: unknown) => onExecuteOrder(equipment.id, alias, value);

  // Spec 174 phase 2 — a tile pinned as `timed` arms the equipment's timed
  // command instead of actuating it. Checked before everything else: it is a
  // property of THIS tile, not of the equipment's type, and the same equipment
  // carries an ordinary tile beside it.
  // Note the guard is the TILE's flag alone: an admin clearing `timedCommand`
  // must not turn a pinned timed tile into one that actuates outright. The tile
  // renders inert and says so instead (the widget handles the missing config).
  if (widget.config?.timed) {
    return (
      <TimedEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        editMode={editMode}
      />
    );
  }

  // #1578: decided once, before the types. The tap is the phone's.
  if (offline)
    return (
      <OfflineTile
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        iconKey={widget.icon}
        onOpenDetail={
          getMobileClickAction(
            widget,
            equipment,
            t,
            onExecuteOrder,
            onOpenDetail,
            undefined,
            offline,
          )?.run
        }
      />
    );

  // Spec 149 — migrated types render their presentation descriptor through the
  // shared shell; a null descriptor falls through to the legacy per-type path.
  const presentation = resolveWidgetPresentation(widget, equipment, t);
  if (presentation)
    return (
      <PresentationWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        presentation={presentation}
        onExecuteOrder={execOrder}
        editMode={editMode}
        onOpenDetail={tileOpensPanel(equipment) ? onOpenDetail : undefined}
      />
    );

  if (isLight)
    return (
      <LightEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
        editMode={editMode}
      />
    );
  // Awnings share the shutter widget shape (icon + position + 3-button row).
  // ShutterEquipmentWidget swaps the icon (AwningWidgetIcon) and the vocabulary
  // (deployed/retracted, extend/retract) when type === "awning".
  if (isShutterFamily)
    return (
      <ShutterEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
      />
    );
  if (isThermostat || isPoolHeatPump)
    return (
      <ThermostatEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
        // #1432: a thermostat opens the panel a phone opens (#1424), with its
        // modes and extras; a pool heat pump's panel adds nothing to its tile.
        onOpenDetail={isThermostat ? onOpenDetail : undefined}
      />
    );
  if (isGate)
    return (
      <GateEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
        editMode={editMode}
      />
    );
  if (isHeater)
    return (
      <HeaterEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        onOpenDetail={onOpenDetail}
        iconKey={widget.icon}
        editMode={editMode}
      />
    );
  if (isEnergyMeter)
    return <EnergyMeterEquipmentWidget label={label} sublabel={sublabel} equipment={equipment} />;
  if (equipment.type === "solar_panel")
    return <SolarPanelEquipmentWidget label={label} sublabel={sublabel} equipment={equipment} />;
  if (equipment.type === "water_heater")
    return (
      <WaterHeaterEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
        editMode={editMode}
      />
    );
  if (equipment.type === "home_battery")
    return (
      <HomeBatteryWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        iconKey={widget.icon}
      />
    );
  if (equipment.type === "ups")
    return (
      <UpsEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        iconKey={widget.icon}
      />
    );
  if (equipment.type === "electric_vehicle")
    return (
      <ElectricVehicleEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        iconKey={widget.icon}
        onOpenDetail={onOpenDetail}
      />
    );
  if (equipment.type === "ev_charger")
    return (
      <EvChargerEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
      />
    );
  if (equipment.type === "vmc")
    return (
      <VmcEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
      />
    );
  if (isWeatherForecast)
    return (
      <WeatherForecastWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onOpenDetail={onOpenDetail}
      />
    );
  if (equipment.type === "weather")
    return (
      <WeatherStationWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onOpenDetail={onOpenDetail}
      />
    );
  if (isAppliance)
    return (
      <ApplianceEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        iconKey={widget.icon}
        onOpenDetail={onOpenDetail}
      />
    );
  if (isWaterValve)
    return (
      <WaterValveEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
        editMode={editMode}
      />
    );
  if (isPoolCover)
    return (
      <PoolCoverEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={execOrder}
        iconKey={widget.icon}
      />
    );
  if (isSensor)
    return (
      <SensorEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        iconKey={widget.icon}
        visibleBindings={widget.config?.visibleBindings}
        // #1486: a sensor opens the panel a phone opens; a button opens none there.
        onOpenDetail={equipment.type === "sensor" ? onOpenDetail : undefined}
      />
    );
  if (equipment.type === "camera")
    return (
      <CameraEquipmentWidget
        label={label}
        sublabel={sublabel}
        equipment={equipment}
        onExecuteOrder={onExecuteOrder}
        editMode={editMode}
      />
    );

  return <GenericEquipmentWidget label={label} sublabel={sublabel} equipment={equipment} />;
}

// ============================================================
// Shared widget card shell lives in WidgetCard.tsx (spec 098).
// ============================================================
// Light equipment widget
// ============================================================

function LightEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
  /** Edit mode disables the tap-to-toggle so the tile can be dragged and renamed. */
  editMode?: boolean;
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
  // Issue #933 — the dimmer's declared range; Zigbee's only when none is declared.
  const brightnessOrder = findOrderByCategory(
    equipment.orderBindings,
    ["set_brightness"],
    ["brightness"],
  );
  const scale = brightnessScale(brightnessOrder);
  const brightnessPct = brightness !== null ? brightnessPercent(brightness, scale) : null;

  const isDimmable = equipment.type === "light_dimmable" || equipment.type === "light_color";

  const toggleBinding = equipment.orderBindings.find(
    (ob) => ob.type === "boolean" || (ob.alias === "state" && ob.type === "enum"),
  );
  const hasToggle = !!toggleBinding;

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

  const handleBrightnessCommit = () =>
    slider.onCommit((v) => onExecuteOrder(brightnessOrder?.alias ?? "brightness", v));

  const canToggle = hasToggle && equipment.enabled;

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={canToggle && !editMode ? () => void handleToggle() : undefined}
    >
      {/* Zone 2: Picto + État horizontal */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(iconKey, <LightBulbIcon on={isOn} />)}
        <div className="flex items-center gap-2 pl-2">
          {isDimmable && brightness !== null ? (
            <>
              <input
                type="range"
                min={scale.min}
                max={scale.max}
                value={brightness}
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
            <span
              className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
                isOn ? "bg-active-bg text-active-ink" : "bg-border-light text-text-tertiary"
              }`}
            >
              {isOn ? t("controls.on") : t("controls.off")}
            </span>
          )}
        </div>
      </div>

      {/* Zone 3: Bouton — toggle */}
      {canToggle && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
              isOn ? "!border-active !text-active-ink !bg-active-bg" : ""
            }`}
            title={isOn ? t("controls.turnOff") : t("controls.turnOn")}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Power size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Switch / media player / pool pump widgets migrated to the presentation
// resolver (spec 149) — see presentation/resolveWidgetPresentation.tsx.
// ============================================================
// Water heater equipment widget (spec 135)
// ============================================================

function WaterHeaterEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
  /** Edit mode disables the tap-to-toggle so the tile can be dragged and renamed. */
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);

  // Main relay first; solar only when it is the sole channel (spec 152), as on
  // the phone. The state is read on the channel the press commands (#1621).
  const mainToggle = findMainOnOffOrder(equipment.orderBindings);
  const solarToggle = findOrderByCategory(equipment.orderBindings, ["solar_toggle"], ["solar"]);
  const toggleBinding = mainToggle ?? solarToggle;
  const usingSolar = !mainToggle && !!solarToggle;
  const stateBinding = usingSolar
    ? findDataByCategory(equipment.dataBindings, ["solar_state"], ["solar_state"])
    : equipment.dataBindings.find((db) => db.alias === "state" || db.category === "on_off_state");
  const isOn = stateBinding
    ? stateBinding.value === true || String(stateBinding.value).toUpperCase() === "ON"
    : false;

  const hasToggle = !!toggleBinding;

  // Optional water temperature (aliased water_temperature so it is kept out of
  // the zone room average) and optional power draw (metering relay).
  const waterTemp = equipment.dataBindings.find((db) => db.alias === "water_temperature");
  const tempValue = typeof waterTemp?.value === "number" ? waterTemp.value : null;
  // #839 — a water heater is not a metering type, so its `stale` flag never
  // ages a power channel out. The reading is judged here instead.
  const powerReading = resolvePowerReading(
    equipment,
    equipment.dataBindings.find((db) => db.category === "power"),
  );
  const powerValue = powerReading.watts;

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

  const canToggle = hasToggle && equipment.enabled;

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={canToggle && !editMode ? () => void handleToggle() : undefined}
    >
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(iconKey, <WaterHeaterIcon on={isOn} />)}
        <div className="flex flex-col items-start gap-1 pl-2">
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
              isOn ? "bg-active-bg text-active-ink" : "bg-border-light text-text-tertiary"
            }`}
          >
            {isOn ? t("controls.on") : t("controls.off")}
          </span>
          {tempValue !== null && (
            <span className="text-small font-semibold text-text tabular-nums">
              {formatTemperature(tempValue, { style: "compact" })}
            </span>
          )}
          {powerValue !== null && (
            <span className="text-caption text-text-secondary tabular-nums">
              {Math.round(powerValue)}
              <span className="text-micro text-text-tertiary font-normal ml-0.5">W</span>
            </span>
          )}
          {powerReading.verdict === "stale" && (
            <>
              <span className="text-caption text-text-tertiary tabular-nums">–</span>
              <span className="text-micro text-text-tertiary leading-tight">
                {t("reading.ago", { age: formatRelative(powerReading.since, t) })}
              </span>
            </>
          )}
        </div>
      </div>

      {canToggle && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
              isOn ? "!border-active !text-active-ink !bg-active-bg" : ""
            }`}
            title={isOn ? t("controls.turnOff") : t("controls.turnOn")}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Power size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// VMC equipment widget (spec 153)
// ============================================================

function VmcEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
}) {
  const { t } = useTranslation();
  const speed = vmcSpeedOf(equipment);
  const running = speed === "v1" || speed === "v2";
  const speedLabel =
    speed === "v2"
      ? t("equipments.vmc.v2")
      : speed === "v1"
        ? t("equipments.vmc.v1")
        : t("equipments.vmc.off");

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(
          iconKey,
          <Fan
            size={44}
            strokeWidth={1.2}
            className={running ? "text-primary" : "text-text-tertiary"}
          />,
        )}
        <div className="flex flex-col items-start gap-1 pl-2">
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
              running ? "bg-active-bg text-active-ink" : "bg-border-light text-text-tertiary"
            }`}
          >
            {speedLabel}
          </span>
        </div>
      </div>

      {equipment.enabled && (
        <div className="mt-auto pt-1">
          <VmcControl equipment={equipment} onExecuteOrder={onExecuteOrder} compact />
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Shutter equipment widget
// ============================================================

function ShutterEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const slider = useSliderOverride();

  const isAwning = equipment.type === "awning";
  // Spec 190 — a door draws the garage-door picto and its own state pill.
  // Spec 257 — a window follows the door's rule and words, with its own picto.
  const isWindow = equipment.type === "window";
  const isDoor = isDoorLike(equipment.type);
  const doorPill = doorWordPill(equipment);
  const doorOpen = isDoor && isDoorOpenForCount(doorState(equipment.dataBindings));

  const positionBinding = equipment.dataBindings.find((db) => db.category === "shutter_position");
  const devicePosition =
    positionBinding && typeof positionBinding.value === "number" ? positionBinding.value : null;
  const position = slider.displayValue(devicePosition);

  // Category-first resolver — mirrors the detail variant below (spec 110).
  // Without this, manually re-bound shutters (alias = device key) lose the
  // command buttons.
  const moveBinding = findOrderByCategory(
    equipment.orderBindings,
    ["pool_cover_move", "shutter_move"],
    ["state"],
    [/^shutter\d*_state$/],
  );
  const hasState = !!moveBinding;
  // Some bridges cannot actually stop the shutter mid-travel (e.g. Bubendorff
  // shutters via an "iDiamant with Netatmo" bridge, sowel-plugin-legrand-
  // control — confirmed live: a stop command only makes the motor pause
  // briefly before it continues to its original target). The integration
  // signals this by omitting "STOP" from the move order's enumValues.
  const hasStop =
    !moveBinding?.enumValues || moveBinding.enumValues.some((v) => v.toUpperCase() === "STOP");
  const level = position !== null ? shutterLevel(position) : null;

  // Awning vocabulary swap (mirrors ShutterControl):
  //   OPEN (RF up) = retract  · CLOSE (RF down) = extend (deploy)
  //   pos 0  = retracted    · pos 100 = deployed
  const pillAtHundred = isAwning
    ? t("controls.deployed")
    : isDoor
      ? t("controls.doorOpen")
      : t("controls.opened");
  const pillAtZero = isAwning
    ? t("controls.retracted")
    : isDoor
      ? t("controls.doorClosed")
      : t("controls.closed");
  const openTitle = isAwning ? t("controls.retract") : t("controls.open");
  const closeTitle = isAwning ? t("controls.extend") : t("controls.close");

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

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      {/* Zone 2: Picto + État horizontal */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(
          iconKey,
          isAwning ? (
            <AwningWidgetIcon deployed={position !== null && position > 0} />
          ) : isWindow ? (
            <WindowIcon open={doorOpen} />
          ) : isDoor ? (
            <GarageDoorIcon open={doorOpen} />
          ) : (
            <ShutterWidgetIcon level={level} />
          ),
        )}
        <div className="pl-2">
          {doorPill ? (
            <span className={`text-small font-medium px-2 py-0.5 rounded-sm ${doorPill.className}`}>
              {t(doorPill.key)}
            </span>
          ) : position === null ? (
            <span className="text-lead text-text-tertiary">{"\u2013"}</span>
          ) : position === 100 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {pillAtHundred}
            </span>
          ) : position === 0 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {pillAtZero}
            </span>
          ) : (
            <div className="flex items-baseline gap-0.5">
              <span className="text-lead font-semibold text-text tabular-nums leading-none">
                {position}
              </span>
              <span className="text-caption font-medium text-text-tertiary">%</span>
            </div>
          )}
        </div>
      </div>

      {/* Zone 3: Bouton — up/stop/down */}
      {hasState && equipment.enabled && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={() => handleCommand("OPEN")}
            disabled={executing}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={openTitle}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <ChevronUp size={16} strokeWidth={2} />
            )}
          </button>
          {hasStop && (
            <button
              onClick={() => handleCommand("STOP")}
              disabled={executing}
              className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
              title={t("controls.stop")}
            >
              <Square size={11} strokeWidth={2.5} />
            </button>
          )}
          <button
            onClick={() => handleCommand("CLOSE")}
            disabled={executing}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={closeTitle}
          >
            <ChevronDown size={16} strokeWidth={2} />
          </button>
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Thermostat equipment widget
// ============================================================

function ThermostatEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
  onOpenDetail,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
  /** A click outside the tile's controls opens the equipment's panel (#1432). */
  onOpenDetail?: () => void;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState<string | null>(null);
  // Spec 196, slice 8a: the setpoint stepper sends one order after the last
  // tap and holds the requested value; the thermometer follows what it shows.
  const setpoint = resolveSetpoint(equipment);
  const commitDelay = useSetpointCommitDelay(equipment);
  const [shownSetpoint, setShownSetpoint] = useState<number | null>(null);

  const isPoolHeatPump = equipment.type === "pool_heat_pump";

  const modeBinding = equipment.dataBindings.find((b) => b.alias === "mode");
  const insideTempBinding = equipment.dataBindings.find((b) => b.alias === "temperature");
  const effectiveWaterTemp = equipment.computedData?.find(
    (c) => c.alias === "effective_water_temperature",
  );

  const isOn = isPoolHeatPump
    ? typeof modeBinding?.value === "string" && modeBinding.value.toUpperCase() !== "OFF"
    : thermostatPowerStateBinding(equipment.dataBindings)?.value === true;
  const insideTemp = isPoolHeatPump
    ? typeof effectiveWaterTemp?.value === "number"
      ? effectiveWaterTemp.value
      : null
    : typeof insideTempBinding?.value === "number"
      ? insideTempBinding.value
      : null;
  const displaySetpoint = shownSetpoint ?? setpoint.value;

  const hasPowerOrder = !isPoolHeatPump && equipment.orderBindings.some((o) => o.alias === "power");
  const setpointOrder = setpoint.order;

  const thermometerLevel = setpointLevel(displaySetpoint, setpoint.min, setpoint.max);

  const exec = async (alias: string, value: unknown) => {
    if (executing) return;
    setExecuting(alias);
    try {
      await onExecuteOrder(alias, value);
    } finally {
      setExecuting(null);
    }
  };

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={onOpenDetail}
      className={onOpenDetail ? "cursor-pointer transition-colors hover:bg-primary-light/30" : ""}
    >
      {/* Zone 2: Picto + temp + power */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(iconKey, <ThermometerIcon warm={isOn} level={thermometerLevel} />)}
        <div className="flex flex-col items-start gap-2 pl-2">
          {insideTemp !== null ? (
            <div className="flex items-baseline gap-0.5">
              <span className="text-title font-semibold text-text tabular-nums leading-none">
                {formatTemperature(insideTemp, { style: "compact" })}
              </span>
            </div>
          ) : (
            <span className="text-title text-text-tertiary">{"\u2013"}</span>
          )}
          {hasPowerOrder && equipment.enabled && (
            <button
              onClick={() => exec("power", !isOn)}
              disabled={executing === "power"}
              className={`w-7 h-7 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
                isOn
                  ? "!border-heat/40 !text-heat !bg-heat/5 hover:!bg-heat/10"
                  : "hover:border-primary/40 hover:text-primary hover:bg-primary/5"
              }`}
              title={isOn ? t("controls.turnOff") : t("controls.turnOn")}
            >
              {executing === "power" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Power size={14} strokeWidth={1.5} />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Zone 3: Setpoint controls */}
      {setpointOrder && setpoint.value !== null && (
        <SetpointStepper
          size="md"
          valueStyle="compact"
          className="mt-auto pt-1"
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
    </WidgetCard>
  );
}

// ============================================================
// Gate equipment widget
// ============================================================

const GATE_ICON_MAP: Record<string, typeof GateWidgetIcon> = {
  gate: GateWidgetIcon,
  sliding_gate: SlidingGateIcon,
  garage_door: GarageDoorIcon,
};

function GateEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
  /** Edit mode disables the tap-to-toggle so the tile can be dragged and renamed. */
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState<string | null>(null);
  // Spec 196 — a guarded gate asks first, by dialog or slide, from the card and its buttons.
  const { guardGate, element: confirmElement } = useGuardedAction();

  const gateState = gateStateOf(equipment);
  const isOpen = gateState === "open";

  // Category-first resolver (spec 110). Matches WidgetGrid's mobile-direct
  // path so all three gate code paths agree on the same binding.
  const commandBinding = findOrderByCategory(
    equipment.orderBindings,
    ["gate_trigger"],
    ["command"],
  );
  const hasCommand = !!commandBinding;
  const enumValues = commandBinding?.enumValues ?? [];
  // A disabled gate does not actuate, like a disabled light (spec 196).
  const hasSingleAction = hasCommand && enumValues.length <= 1 && equipment.enabled;
  // Issue #325 — multi-action gates used to expose NO way to act on desktop
  // (the mobile detail sheet had one button per enum action, the card none).
  const hasMultiAction = hasCommand && enumValues.length > 1 && equipment.enabled;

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
    guardGate(equipment, value, () => void send(value), sublabel);
  };

  const IconComp = (iconKey && GATE_ICON_MAP[iconKey]) || GateWidgetIcon;

  return (
    <>
      <WidgetCard
        label={label}
        sublabel={sublabel}
        onClick={hasSingleAction && !editMode ? () => handleCommand(null) : undefined}
      >
        {/* Icon centered */}
        <div className="flex-1 flex items-center justify-center">
          {executing ? (
            <Loader2 size={32} className="animate-spin text-text-tertiary" />
          ) : (
            <IconComp open={isOpen} />
          )}
        </div>

        {/* State text */}
        <div className="flex justify-center mt-auto pt-1">
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
              // Open and closed are neutral (spec 196): the word says it.
              isOpen || gateState === "closed"
                ? "bg-border-light text-text-secondary"
                : "bg-text-tertiary/10 text-text-tertiary"
            }`}
          >
            {t(`controls.gate.${gateState}`)}
          </span>
        </div>

        {/* Spec 196 — the card acts on a click, but a visible button says what it does and
            gives the keyboard a way in. */}
        {hasSingleAction && !editMode && (
          <div className="flex justify-center mt-1 pt-1">
            <button
              onClick={() => handleCommand(null)}
              disabled={executing !== null}
              className="h-8 px-3 flex items-center justify-center rounded-sm text-caption font-medium transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t(`controls.gate.action.${gateActionOf(null, gateState)}`)}
            </button>
          </div>
        )}

        {/* Multi-action buttons — same actions as the mobile GateDetailContent */}
        {hasMultiAction && (
          <div className="flex justify-center flex-wrap gap-2 mt-1 pt-1">
            {enumValues.map((val) => (
              <button
                key={val}
                onClick={() => handleCommand(val)}
                disabled={executing !== null}
                className="h-8 px-2.5 flex items-center justify-center rounded-sm text-micro font-medium transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {gateValueLabel(val, t)}
              </button>
            ))}
          </div>
        )}
      </WidgetCard>
      {confirmElement}
    </>
  );
}

// ============================================================
// Heater equipment widget (relay: ON = eco, OFF = comfort; pilot wire: spec 217)
// ============================================================

function HeaterEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  onOpenDetail,
  iconKey,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  /** A pilot-wire tile opens its sheet: six modes have no opposite to toggle to. */
  onOpenDetail?: () => void;
  iconKey?: string;
  /** Edit mode disables the tap-to-toggle so the tile can be dragged and renamed. */
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);

  const state = resolveHeaterState(equipment.dataBindings, equipment.orderBindings);
  const isComfort = isHeaterRunning(state);
  const isPilot = state.wiring === "pilot";

  const toggleBinding = equipment.orderBindings.find(
    (ob) => ob.alias === "state" && (ob.type === "enum" || ob.type === "boolean"),
  );
  const hasToggle = !!toggleBinding;

  const handleToggle = async () => {
    if (executing || !toggleBinding) return;
    setExecuting(true);
    try {
      const onVal = toggleBinding.enumValues?.find((v) => /^on$/i.test(v)) ?? "ON";
      const offVal = toggleBinding.enumValues?.find((v) => /^off$/i.test(v)) ?? "OFF";
      // Comfort goes to eco; eco and an unknown relay go to comfort (#1331).
      const value = state.mode === "comfort" ? onVal : offVal;
      await onExecuteOrder("state", value);
    } finally {
      setExecuting(false);
    }
  };

  const canToggle = !isPilot && hasToggle && equipment.enabled;

  const onTap = isPilot ? onOpenDetail : canToggle ? () => void handleToggle() : undefined;

  return (
    <WidgetCard label={label} sublabel={sublabel} onClick={editMode ? undefined : onTap}>
      {/* Zone 2: Picto + État horizontal */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(iconKey, <HeaterWidgetIcon comfort={isComfort} />)}
        <div className="pl-2">
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${heaterModeTint(state)}`}
          >
            {t(heaterModeKey(state.mode))}
          </span>
        </div>
      </div>

      {/* Zone 3: Bouton — toggle */}
      {canToggle && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
              isComfort
                ? "hover:border-primary/40 hover:text-primary hover:bg-primary/5"
                : "hover:border-heat/40 hover:text-heat hover:bg-heat/5"
            }`}
            title={isComfort ? t("controls.heater.switchEco") : t("controls.heater.switchComfort")}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : isComfort ? (
              <Snowflake size={16} strokeWidth={1.5} />
            ) : (
              <Flame size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Sensor equipment widget (read-only — no buttons)
// ============================================================

function SensorEquipmentWidget({
  label,
  sublabel,
  equipment,
  iconKey,
  visibleBindings,
  onOpenDetail,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  iconKey?: string;
  visibleBindings?: string[];
  onOpenDetail?: () => void;
}) {
  const { sensorBindings, batteryBindings, batteryAlert } = useEquipmentState(equipment);

  const sensorIcon = renderWidgetStateIcon(iconKey, <MultiSensorIcon />);

  // Filter and order bindings according to visibleBindings config
  const filteredBindings =
    visibleBindings && visibleBindings.length > 0
      ? visibleBindings
          .map((alias) => sensorBindings.find((b) => b.alias === alias))
          .filter((b): b is (typeof sensorBindings)[number] => !!b)
      : sensorBindings;

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={onOpenDetail}
      className={onOpenDetail ? "cursor-pointer transition-colors hover:bg-primary-light/30" : ""}
    >
      {/* Zone 2: Picto + État — centered vertically (no bottom controls).
       *
       * The readings, unlike the one short word the other tiles put in this
       * track, need a real width, and `overflow-y-auto` was quietly taking it
       * away: an item that scrolls has an automatic minimum size of zero, so
       * the track collapsed to its `1fr` share. Measured on a 224 px card:
       * 39 px of empty spacer, 120 px of picto, 39 px left for a column that
       * needed 51 — "16.8°C" was cut, and the horizontal axis (`visible`
       * beside a scrollable one, so `auto`) grew a scrollbar to say so.
       *
       * `min-w-fit` gives the column its minimum back, and the picto may now
       * scale down to 72 px. The empty spacer therefore yields first, the
       * drawing slides left and shrinks next, and the readings are the last
       * thing on the tile to lose any ground. */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center flex-1 min-h-0">
        <div />
        <div className="min-w-[72px] [&>svg]:max-w-full [&>svg]:h-auto">{sensorIcon}</div>
        <div className="flex flex-col items-start pl-2 min-w-fit max-h-full overflow-y-auto overflow-x-hidden">
          <SensorValues
            sensorBindings={filteredBindings}
            batteryBindings={batteryBindings}
            batteryAlert={batteryAlert}
            layout="column"
          />
        </div>
      </div>
    </WidgetCard>
  );
}

// ============================================================
// Weather station widget (read-only — Netatmo + similar multi-module stations)
// ============================================================

function WeatherStationWidget({
  label,
  sublabel,
  equipment,
  onOpenDetail,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onOpenDetail?: () => void;
}) {
  const { t } = useTranslation();

  const outdoor = findTempOutdoor(equipment.dataBindings);
  const indoor = findTempIndoor(equipment.dataBindings);
  const outdoorExtremes = findTempExtremes(equipment, "temperature_outdoor");
  const indoorExtremes = findTempExtremes(equipment, "temperature");

  const fmt = (b: typeof outdoor) =>
    formatTemperature(b && typeof b.value === "number" ? b.value : null, { style: "compact" });

  const clickClass = onOpenDetail
    ? "cursor-pointer transition-colors hover:bg-primary-light/30"
    : "";

  // Spec 186 — a rain gauge has no temperature: show its rain, not `— °C`.
  if (isRainOnlyWeather(equipment)) {
    return (
      <WidgetCard label={label} sublabel={sublabel} onClick={onOpenDetail} className={clickClass}>
        <RainTileBody equipment={equipment} />
      </WidgetCard>
    );
  }

  // Both bound → side by side with explicit labels.
  // Only one bound → keep the explicit label (outdoor or indoor) so the user
  // still knows which one they're reading — no implicit single.
  const both = !!outdoor && !!indoor;

  return (
    <WidgetCard label={label} sublabel={sublabel} onClick={onOpenDetail} className={clickClass}>
      {/* Spec 196, slice 1c — sized by the tile, not the viewport: a 3-column
          tablet grid (~220 px of content) and a 4-column one beside the
          sidebar at 1 024 px (~145 px) cropped both readings on the left. The
          figures scale with the tile (cqw) and each day's min/max stack below
          240 px, where they would be wider than the reading. */}
      <div className="@container flex items-stretch justify-center flex-1 min-h-0">
        {both ? (
          <div className="flex items-stretch gap-2 @min-[240px]:gap-6">
            <WeatherTempColumn
              label={t("weather.outdoor")}
              value={fmt(outdoor)}
              extremes={outdoorExtremes}
            />
            <div className="w-px bg-border self-stretch" />
            <WeatherTempColumn
              label={t("weather.indoor")}
              value={fmt(indoor)}
              extremes={indoorExtremes}
            />
          </div>
        ) : outdoor ? (
          <WeatherTempColumn
            label={t("weather.outdoor")}
            value={fmt(outdoor)}
            extremes={outdoorExtremes}
          />
        ) : indoor ? (
          <WeatherTempColumn
            label={t("weather.indoor")}
            value={fmt(indoor)}
            extremes={indoorExtremes}
          />
        ) : (
          <WeatherTempColumn label={null} value="–" />
        )}
      </div>
    </WidgetCard>
  );
}

function WeatherTempColumn({
  label,
  value,
  extremes,
}: {
  label: string | null;
  value: string;
  extremes?: { min: number; max: number } | null;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1">
      {label && <span className="text-caption text-text-tertiary font-medium">{label}</span>}
      <div className="flex items-baseline leading-none">
        {/* eslint-disable-next-line sowel/type-scale -- fluid size, follows the tile width (container query); no step of the scale can do that */}
        <span className="font-semibold text-[clamp(22px,14cqw,36px)] text-text tabular-nums leading-none">
          {value}
        </span>
      </div>
      {extremes && (
        <TempExtremes
          min={extremes.min}
          max={extremes.max}
          className="@max-[239px]:flex-col @max-[239px]:gap-1"
        />
      )}
    </div>
  );
}

// ============================================================
// Energy meter widget (read-only — displays computed energy data)
// ============================================================

function EnergyMeterEquipmentWidget({
  label,
  sublabel,
  equipment,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
}) {
  const { t } = useTranslation();

  // Get energy values from computedData (energy_day, energy_hour, energy_month)
  const computed = equipment.computedData ?? [];
  const energyDay = computed.find((c) => c.alias === "energy_day");
  const energyHour = computed.find((c) => c.alias === "energy_hour");
  const energyMonth = computed.find((c) => c.alias === "energy_month");

  // Current power, from the `power` binding. This named `demand_5min` until
  // spec 175 established that no plugin has ever produced that alias, which is
  // why the figure was missing on every real meter.
  const demandReading = resolvePowerReading(
    equipment,
    pickLivePowerBinding(equipment.dataBindings),
  );
  const demandW = demandReading.watts;

  const isProduction = equipment.type === "energy_production_meter";
  const primaryColor = isProduction ? "text-success" : "text-text";

  const whParts = (wh: unknown) =>
    formatEnergyParts(typeof wh === "number" ? wh / 1000 : null, { unit: "auto" });
  const formatWh = (wh: unknown): string => whParts(wh).value;
  const unitWh = (wh: unknown): string => (typeof wh === "number" ? whParts(wh).unit : "");

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      {/* Zone 2: Icon + primary value (today) */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        <EnergyMeterIcon />
        <div className="flex flex-col items-start gap-1.5 pl-2">
          {/* Today's consumption — primary value (green for production meters) */}
          <div className="flex items-baseline gap-0.5">
            <span className={`text-title font-semibold ${primaryColor} tabular-nums leading-none`}>
              {formatWh(energyDay?.value)}
            </span>
            <span className="text-micro font-medium text-text-tertiary">
              {unitWh(energyDay?.value)}
            </span>
          </div>
          <span className="text-micro text-text-tertiary">{t("energy.today")}</span>
        </div>
      </div>

      {/* Zone 3: Secondary values */}
      <div className="flex justify-center gap-4 mt-auto pt-1">
        {demandW !== null && (
          <div className="flex flex-col items-center">
            <span className="text-small font-semibold text-text tabular-nums leading-none">
              {formatPowerParts(demandW).value}
            </span>
            <span className="text-micro text-text-tertiary">{formatPowerParts(demandW).unit}</span>
          </div>
        )}
        {/* The age takes the unit's place, so the row keeps its height (#839). */}
        {demandReading.verdict === "stale" && (
          <div className="flex flex-col items-center">
            <span className="text-small font-medium text-text-tertiary tabular-nums leading-none">
              –
            </span>
            <span className="text-micro text-text-tertiary">
              {formatRelative(demandReading.since, t)}
            </span>
          </div>
        )}
        {energyHour?.value != null && (
          <div className="flex flex-col items-center">
            <span className="text-small font-semibold text-text tabular-nums leading-none">
              {formatWh(energyHour.value)}
            </span>
            <span className="text-micro text-text-tertiary">{t("energy.hour")}</span>
          </div>
        )}
        {energyMonth?.value != null && (
          <div className="flex flex-col items-center">
            <span className="text-small font-semibold text-text tabular-nums leading-none">
              {formatWh(energyMonth.value)}
            </span>
            <span className="text-micro text-text-tertiary">{unitWh(energyMonth.value)}</span>
          </div>
        )}
      </div>
    </WidgetCard>
  );
}

// ============================================================
// Solar panel widget (spec 125) — one PV panel = one inverter channel
// ============================================================

function SolarPanelEquipmentWidget({
  label,
  sublabel,
  equipment,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
}) {
  const { t } = useTranslation();

  // Centered layout matching the mobile card: PV logo on top, then power ·
  // current · voltage right under it (no click-through). "Veille" when the panel
  // is not producing (night/offline) rather than a fake live 0.
  const { producing, lines, outdatedSince } = solarWidgetState(equipment, t);

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      <div className="flex-1 flex flex-col items-center justify-center gap-4">
        <SolarPanelIcon
          strokeWidth={1.5}
          className={`${producing ? "text-primary" : "text-text-tertiary opacity-50"} w-[84px] h-[84px] sm:w-[104px] sm:h-[104px]`}
        />
        <div className="flex flex-col items-center">
          <span
            className={`text-lead font-semibold tabular-nums ${producing ? "text-text" : "text-text-tertiary"}`}
          >
            {lines.join(" – ")}
          </span>
          {/* Without this the blank tile reads as night, not as an inverter
              that stopped reporting (#839). */}
          {outdatedSince && (
            <span className="text-micro text-text-tertiary mt-1">
              {t("reading.outdated")}, {t("reading.ago", { age: formatRelative(outdatedSince, t) })}
            </span>
          )}
        </div>
      </div>
    </WidgetCard>
  );
}

// ============================================================
// Electric vehicle widget (spec 183)
// ============================================================

/**
 * The car as its battery gauge, beside its charging post while plugged in, as
 * on the mobile card; then range, state and report age. The click opens the
 * same detail sheet as on mobile, where the charge limit and orders live.
 */
function ElectricVehicleEquipmentWidget({
  label,
  sublabel,
  equipment,
  iconKey,
  onOpenDetail,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  iconKey?: string;
  onOpenDetail?: () => void;
}) {
  const { t } = useTranslation();
  const now = useStalenessClock();
  const s = electricVehicleStateOf(equipment, now);
  const tone = evGaugeTone(s.batteryLevel, s.chargingState === "charging");
  const clickClass = onOpenDetail
    ? "cursor-pointer transition-colors hover:bg-primary-light/30"
    : "";
  return (
    <WidgetCard label={label} sublabel={sublabel} onClick={onOpenDetail} className={clickClass}>
      <div className="flex-1 flex flex-col items-center justify-center gap-1.5 px-2 min-h-0">
        {renderWidgetStateIcon(
          iconKey,
          <EvCarGauge
            level={s.batteryLevel}
            tone={tone}
            plugged={evIsPlugged(s) === true}
            width={150}
          />,
        )}
        <span
          className={`text-title font-semibold tabular-nums ${
            s.batteryLevel === null
              ? "text-text-tertiary"
              : tone === "low"
                ? "text-error"
                : "text-text"
          }`}
        >
          {s.batteryLevel !== null ? Math.round(s.batteryLevel) : "–"}
          {s.batteryLevel !== null && (
            <span className="text-caption text-text-tertiary font-normal ml-0.5">%</span>
          )}
        </span>
        <span className="text-caption text-text-secondary">
          {[
            s.rangeKm !== null ? formatWithUnit(s.rangeKm, "km") : null,
            s.chargingState ? t(evChargingStateKey(s.chargingState)) : null,
          ]
            .filter(Boolean)
            .join(", ")}
        </span>
        {s.reportStale && s.reportedAt && (
          <span className="text-micro text-text-tertiary">
            {t("reading.ago", { age: formatRelative(s.reportedAt, t) })}
          </span>
        )}
      </div>
    </WidgetCard>
  );
}

// ============================================================
// EV charger widget (spec 182)
// ============================================================

/**
 * EV charger tile (spec 182). No tap-to-toggle on the tile: starting a charge
 * is deliberate, so start/stop is the explicit toggle inside the tile.
 */
function EvChargerEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
}) {
  const s = evChargerStateOf(equipment);
  // An offline charger offers no toggle: the order would only fail.
  const usable = equipment.enabled && equipment.status !== "offline";
  const watts = s.power.watts;
  const charging = s.vehicle === "charging" || (watts !== null && watts > 0);
  return (
    <WidgetCard label={label} sublabel={sublabel}>
      <div className="flex-1 flex flex-col items-center justify-center gap-2">
        {renderWidgetStateIcon(
          iconKey,
          <EvCharger
            strokeWidth={1.5}
            className={`${charging ? "text-active" : "text-text-tertiary"} w-[52px] h-[52px]`}
          />,
        )}
        <EvVehicleBadge vehicle={s.vehicle} />
        {watts !== null && watts > 0 && (
          <span className="text-lead font-semibold text-text tabular-nums">
            {formatPowerParts(watts).value}
            <span className="text-micro text-text-tertiary font-normal ml-0.5">
              {formatPowerParts(watts).unit}
            </span>
          </span>
        )}
        {s.sessionEnergyKwh !== null && s.sessionEnergyKwh > 0 && (
          <span className="text-caption text-text-secondary tabular-nums">
            {formatEnergyParts(s.sessionEnergyKwh).value}
            <span className="text-micro text-text-tertiary font-normal ml-0.5">kWh</span>
          </span>
        )}
        {s.canToggle && usable && (
          <LightControl
            equipment={equipment}
            onExecuteOrder={onExecuteOrder}
            compact
            divider={false}
          />
        )}
      </div>
    </WidgetCard>
  );
}

// ============================================================
// Picked drawing on a battery tile (spec 260): the home battery and the UPS
// ============================================================

/** With a picked drawing, the body may not outgrow the card: the drawing gives way. */
function batteryTileBody(iconKey: string | undefined): string {
  return iconKey && CUSTOM_ICON_REGISTRY[iconKey]
    ? "flex-1 min-h-0 flex flex-col items-center justify-center gap-2"
    : "flex-1 flex flex-col items-center justify-center gap-3";
}

/** The picked drawing, 80 px high or what the lines under it leave, else the type's own icon. */
function BatteryTileIcon({
  iconKey,
  state,
  children,
}: {
  iconKey?: string;
  state: IconStateProps;
  children: ReactElement;
}) {
  if (!iconKey || !CUSTOM_ICON_REGISTRY[iconKey]) return children;
  return (
    <div className="w-20 h-20 min-h-0 flex [&>svg]:w-full [&>svg]:h-full">
      {renderWidgetIconWithState(iconKey, children, state)}
    </div>
  );
}

// ============================================================
// Home battery widget (spec 258)
// ============================================================

/**
 * What it does, how fast, and how full it is.
 * Read-only. A silent battery shows its age instead of an old power.
 */
function HomeBatteryWidget({
  label,
  sublabel,
  equipment,
  iconKey,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  iconKey?: string;
}) {
  const { t } = useTranslation();
  const battery = readHomeBattery(equipment, useStalenessClock());
  const words = homeBatteryWords(battery, t);
  return (
    <WidgetCard label={label} sublabel={sublabel}>
      <div className={batteryTileBody(iconKey)}>
        <BatteryTileIcon iconKey={iconKey} state={homeBatteryIconState(battery)}>
          <HomeBatteryIcon
            battery={battery}
            strokeWidth={1.5}
            className="w-[52px] h-[52px]"
            style={{ color: HOME_BATTERY_COLOR }}
          />
        </BatteryTileIcon>
        <div className="flex flex-col items-center">
          <span
            className={`text-lead font-semibold tabular-nums ${battery.fresh ? "text-text" : "text-text-tertiary"}`}
          >
            {[words.state, words.power].filter(Boolean).join(" ")}
          </span>
          {words.outdated && (
            <span className="text-micro text-text-tertiary mt-1">{words.outdated}</span>
          )}
        </div>
        {battery.level !== null && (
          <div className="w-[132px] flex flex-col gap-1">
            <HomeBatteryBar level={battery.level} />
            <div className="flex justify-between text-small text-text-secondary">
              <span>{t("homeBattery.level")}</span>
              <span className="tabular-nums text-text">{words.level}</span>
            </div>
          </div>
        )}
      </div>
    </WidgetCard>
  );
}

// ============================================================
// UPS widget (spec 156)
// ============================================================

/**
 * Read-only by design — the type has no order surface. The layout answers, in
 * order: what is powering the load, how full the battery is, how long it would
 * last, and how hard the unit is working. Rows the plugin does not report are
 * simply absent.
 */
function UpsEquipmentWidget({
  label,
  sublabel,
  equipment,
  iconKey,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  iconKey?: string;
}) {
  const { t } = useTranslation();
  const { status, raw } = upsStatusOf(equipment);
  const severity = upsSeverityOf(status);

  const charge = equipment.dataBindings.find((b) => b.category === "battery")?.value;
  const runtime = formatRuntime(
    equipment.dataBindings.find((b) => b.category === "battery_runtime")?.value,
  );
  const load = equipment.dataBindings.find((b) => b.category === "ups_load")?.value;

  const tone =
    severity === "ok"
      ? "text-success"
      : severity === "warning"
        ? "text-warning-ink"
        : severity === "error"
          ? "text-error"
          : "text-text-tertiary";

  const rows: { key: string; label: string; value: string }[] = [];
  if (charge !== null && charge !== undefined) {
    rows.push({
      key: "battery",
      label: t("equipments.ups.battery"),
      value: formatPercent(Number(charge)),
    });
  }
  if (runtime) {
    rows.push({ key: "runtime", label: t("equipments.ups.runtime"), value: runtime });
  }
  if (load !== null && load !== undefined) {
    rows.push({ key: "load", label: t("equipments.ups.load"), value: formatPercent(Number(load)) });
  }

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      <div className={batteryTileBody(iconKey)}>
        <BatteryTileIcon iconKey={iconKey} state={upsIconState(equipment)}>
          <BatteryCharging strokeWidth={1.5} className={`${tone} w-[52px] h-[52px]`} />
        </BatteryTileIcon>
        <span className={`text-lead font-semibold ${tone}`}>
          {status ? t(upsStatusKey(status)) : (raw ?? t(upsStatusKey(null)))}
        </span>
        {rows.length > 0 && (
          <div className="flex flex-col gap-0.5 text-small text-text-secondary">
            {rows.map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-4">
                <span>{row.label}</span>
                <span className="tabular-nums text-text">{row.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </WidgetCard>
  );
}

// ============================================================
// Appliance widget (washing machine, etc.)
// ============================================================

function ApplianceEquipmentWidget({
  label,
  sublabel,
  equipment,
  iconKey,
  onOpenDetail,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  iconKey?: string;
  /** Spec 246 — opens the machine's panel, unset in edit mode. */
  onOpenDetail?: () => void;
}) {
  const { t } = useTranslation();

  // Spec 213 — on/off from the run state, reported or derived from watts.
  const isOn = applianceIsOn(equipment.dataBindings);
  const state = applianceShownState(equipment.dataBindings);
  const stateLabelKey = applianceStateLabelKey(state);
  const remaining = cycleRemaining(equipment.dataBindings);
  const progress = cycleProgress(equipment.dataBindings) ?? 0;

  const isRunning = state === "running";

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={onOpenDetail}
      className={onOpenDetail ? "cursor-pointer transition-colors hover:bg-primary-light/30" : ""}
    >
      {/* Icon + state */}
      <div className="flex flex-col items-center justify-center flex-1 min-h-0 gap-1">
        {renderWidgetStateIcon(iconKey, <WashingMachineWidgetIcon on={isRunning} idle={isOn} />)}

        {!isOn || state === "off" ? (
          <span className="text-caption text-text-tertiary">{t("controls.off")}</span>
        ) : isRunning ? (
          <div className="flex flex-col items-center gap-0.5">
            <span className="text-caption font-medium text-active-ink">{t("common.running")}</span>
            {remaining && (
              <span className="flex items-center gap-1 text-small tabular-nums text-text">
                <Timer size={12} />
                {remaining}
              </span>
            )}
            {progress > 0 && (
              <div className="w-16 h-1.5 bg-border-light rounded-full overflow-hidden mt-0.5">
                <div className="h-full bg-active rounded-full" style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        ) : (
          <span className="text-caption text-text-secondary">
            {stateLabelKey ? t(stateLabelKey) : state}
          </span>
        )}
      </div>
    </WidgetCard>
  );
}

// ============================================================
// Water valve equipment widget — pipe icon + ON/OFF toggle
// ============================================================

function WaterValveEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
  /** Edit mode disables the tap-to-toggle so the tile can be dragged and renamed. */
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);

  const stateBinding = equipment.dataBindings.find(
    (db) => db.alias === "state" || db.category === "on_off_state",
  );
  const isOpen = stateBinding
    ? stateBinding.value === true || String(stateBinding.value).toUpperCase() === "ON"
    : false;

  // #1621: a valve's boolean settings (auto-close on shortage) are orders too.
  const toggleBinding = findMainOnOffOrder(equipment.orderBindings);
  const hasToggle = !!toggleBinding;

  const handleToggle = async () => {
    if (executing || !toggleBinding) return;
    setExecuting(true);
    try {
      const onVal = toggleBinding.enumValues?.find((v) => /^on$/i.test(v)) ?? "ON";
      const offVal = toggleBinding.enumValues?.find((v) => /^off$/i.test(v)) ?? "OFF";
      const value = toggleBinding.type === "boolean" ? !isOpen : isOpen ? offVal : onVal;
      await onExecuteOrder(toggleBinding.alias, value);
    } finally {
      setExecuting(false);
    }
  };

  const canToggle = hasToggle && equipment.enabled;

  return (
    <WidgetCard
      label={label}
      sublabel={sublabel}
      onClick={canToggle && !editMode ? () => void handleToggle() : undefined}
    >
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {renderWidgetStateIcon(iconKey, <WaterValveWidgetIcon open={isOpen} />)}
        <div className="flex items-center gap-2 pl-2">
          <span
            className={`text-caption font-medium px-2.5 py-0.5 rounded-full ${
              isOpen ? "bg-active-bg text-active-ink" : "bg-border-light text-text-tertiary"
            }`}
          >
            {isOpen ? t("water.open") : t("water.closed")}
          </span>
        </div>
      </div>

      {canToggle && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={handleToggle}
            disabled={executing}
            className={`w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${
              isOpen ? "!border-active !text-active-ink !bg-active-bg" : ""
            }`}
            title={isOpen ? t("controls.turnOff") : t("controls.turnOn")}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Power size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Pool cover equipment widget — Open/Stop/Close + position
// ============================================================

function PoolCoverEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  iconKey,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  iconKey?: string;
}) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const slider = useSliderOverride();

  // Lookup by binding category (not by alias) so we work regardless of
  // whether the binding alias was rewritten to "state"/"position" or kept
  // the raw plugin key (e.g. shutter_state on legacy Tasmota).
  const positionBinding = equipment.dataBindings.find(
    (db) =>
      db.category === "shutter_position" ||
      db.category === ("position" as never) ||
      db.alias === "position",
  );
  const devicePosition =
    positionBinding && typeof positionBinding.value === "number" ? positionBinding.value : null;
  const position = slider.displayValue(devicePosition);

  // Find the move-style order binding by, in order:
  //   1. binding category (pool_cover_move override, or shutter_move legacy)
  //   2. binding alias (state / shutter_state / shutter1_state / …)
  //   3. enum values that look like OPEN/CLOSE/STOP
  // This covers freshly auto-bound pool covers as well as bindings created
  // before the category-aware aliasing landed.
  const moveBinding =
    equipment.orderBindings.find(
      (ob) => ob.category === "pool_cover_move" || ob.category === "shutter_move",
    ) ??
    equipment.orderBindings.find(
      (ob) => ob.alias === "state" || /shutter\d*_state/.test(ob.alias),
    ) ??
    equipment.orderBindings.find((ob) => {
      if (ob.type !== "enum" || !ob.enumValues) return false;
      const upper = ob.enumValues.map((v) => (typeof v === "string" ? v.toUpperCase() : ""));
      return upper.includes("OPEN") && upper.includes("CLOSE");
    });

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

  const hasState = !!moveBinding;
  // Some bridges cannot actually stop the cover/shutter mid-travel (e.g.
  // Bubendorff shutters via an "iDiamant with Netatmo" bridge,
  // sowel-plugin-legrand-control — confirmed live: a stop command only
  // makes the motor pause briefly before it continues to its original
  // target). The integration signals this by omitting "STOP" from the
  // move order's enumValues.
  const hasStop =
    !moveBinding?.enumValues || moveBinding.enumValues.some((v) => v.toUpperCase() === "STOP");

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center h-[104px] my-auto">
        <div />
        {/* Nudge up only here — the icon is intrinsically centered in its
         * viewBox and the dashboard slot reads it slightly low. Mobile
         * containers center it correctly without this offset. */}
        <div className="-mt-3">
          {renderWidgetStateIcon(iconKey, <PoolCoverIcon position={position} />)}
        </div>
        <div className="pl-2">
          {position === null ? (
            <span className="text-lead text-text-tertiary">{"\u2013"}</span>
          ) : position === 100 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.opened")}
            </span>
          ) : position === 0 ? (
            <span className="text-small font-medium text-text-secondary px-2 py-0.5 rounded-sm bg-border-light">
              {t("controls.closed")}
            </span>
          ) : (
            <div className="flex items-baseline gap-0.5">
              <span className="text-lead font-semibold text-text tabular-nums leading-none">
                {position}
              </span>
              <span className="text-caption font-medium text-text-tertiary">%</span>
            </div>
          )}
        </div>
      </div>

      {hasState && equipment.enabled && (
        <div className="flex justify-center gap-3 mt-auto pt-1">
          <button
            onClick={() => handleCommand("OPEN")}
            disabled={executing}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={t("controls.open")}
          >
            {executing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <ChevronLeft size={16} strokeWidth={2} />
            )}
          </button>
          {hasStop && (
            <button
              onClick={() => handleCommand("STOP")}
              disabled={executing}
              className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-text-tertiary hover:text-text hover:bg-border-light active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
              title={t("controls.stop")}
            >
              <Square size={11} strokeWidth={2.5} />
            </button>
          )}
          <button
            onClick={() => handleCommand("CLOSE")}
            disabled={executing}
            className="w-10 h-10 flex items-center justify-center rounded-sm transition-all duration-150 cursor-pointer border border-border bg-surface text-text-secondary hover:border-primary/40 hover:text-primary hover:bg-primary/5 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed"
            title={t("controls.close")}
          >
            <ChevronRight size={16} strokeWidth={2} />
          </button>
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Camera widget (spec 133)
// ============================================================

function CameraEquipmentWidget({
  label,
  sublabel,
  equipment,
  onExecuteOrder,
  editMode,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const { state, canSwitch, note } = useCameraSwitch(equipment, onExecuteOrder);

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      {editMode ? (
        <div className="flex-1 min-h-0">
          <CameraPicture camera={equipment} />
        </div>
      ) : (
        <Link
          to={`/equipments/${equipment.id}`}
          state={equipmentLinkState(t("nav.dashboard"), "/dashboard")}
          aria-label={label}
          className="flex-1 min-h-0"
        >
          <CameraPicture camera={equipment} />
        </Link>
      )}
      {(canSwitch || state.known) && (
        <div className="flex items-center justify-between gap-2 mt-2 min-h-6 text-caption">
          {note ? (
            <span role="status" title={note} className="line-clamp-2 text-warning-ink">
              {note}
            </span>
          ) : (
            <CameraMonitoringState monitoring={state} />
          )}
          {canSwitch && (
            <Switch
              checked={state.on}
              onChange={state.toggle}
              disabled={!equipment.enabled || editMode}
              label={`${label}, ${t("cameras.monitoring.label")}`}
            />
          )}
        </div>
      )}
    </WidgetCard>
  );
}

// ============================================================
// Generic fallback widget
// ============================================================

function GenericEquipmentWidget({
  label,
  sublabel,
  equipment,
}: {
  label: string;
  sublabel?: string;
  equipment: EquipmentWithDetails;
}) {
  const { t } = useTranslation();
  const { stateBinding, isOn } = useEquipmentState(equipment);
  const primaryBinding = equipment.dataBindings[0] ?? null;

  return (
    <WidgetCard label={label} sublabel={sublabel}>
      {equipment.dataBindings.length === 0 ? (
        <span className="text-caption text-text-tertiary text-center">{t("dashboard.noData")}</span>
      ) : (
        <div className="flex flex-col items-center py-2 gap-1">
          {primaryBinding && (
            <span className="text-body text-text-secondary tabular-nums">
              {formatValue(primaryBinding.value, primaryBinding.unit)}
            </span>
          )}
          {stateBinding && (
            <span
              className={`text-micro font-medium px-2 py-0.5 rounded-full ${isOn ? "bg-success/10 text-success" : "bg-border-light text-text-tertiary"}`}
            >
              {isOn ? t("common.on") : t("common.off")}
            </span>
          )}
        </div>
      )}
    </WidgetCard>
  );
}
