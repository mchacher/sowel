import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";
import { heaterModeKey } from "../equipments/heaterMode";
import { isHeaterRunning, resolveHeaterState } from "../../lib/heater-contract";
import { useEquipmentState } from "../equipments/useEquipmentState";
import {
  getSensorBindings,
  formatSensorValue,
  formatBooleanSensor,
  isBooleanSensorCategory,
} from "../equipments/sensorUtils";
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
  PoolCoverIcon,
  WaterValveWidgetIcon,
  EnergyMeterIcon,
  WashingMachineWidgetIcon,
} from "./WidgetIcons";
import { resolveWidgetPresentation } from "./presentation/resolveWidgetPresentation";
import { renderWidgetIconWithState, renderWidgetStateIcon, shutterLevel } from "./widget-icons";
import { SolarPanelIcon } from "../icons/SolarPanelIcon";
import { EvCarGauge } from "../icons/EvCarGauge";
import { solarWidgetState } from "./solarWidget";
import { resolvePowerReading } from "../../lib/power-reading";
import { pickLivePowerBinding } from "../../lib/energy-meter-display";
import { formatRelative } from "../../lib/format-relative";
import {
  applianceIsOn,
  applianceShownState,
  applianceStateLabelKey,
  cycleRemaining,
} from "../../lib/appliance";
import {
  EMPTY,
  formatEnergy,
  formatNumber,
  formatPercent,
  formatPower,
  formatTemperature,
  formatWithUnit,
} from "../../lib/format";
import { useStalenessClock } from "../../hooks/useStalenessClock";
import { brightnessPercent, brightnessScale } from "../../lib/brightness";
import { findOrderByCategory } from "../equipments/bindingUtils";
import {
  resolveSetpoint,
  setpointLevel,
  setpointOwnerIsOff,
  setpointStateLine,
} from "../equipments/setpoint";
import {
  parseForecastDays,
  CONDITION_ICONS,
  CONDITION_COLORS,
} from "../equipments/weatherForecastUtils";
import { findTempExtremes, findTempIndoor, findTempOutdoor } from "../equipments/weather-utils";
import { isRainOnlyWeather } from "../equipments/rain-summary";
import { RainLine, RainMobileHeadline } from "./RainGauge";
import { TempExtremes } from "../TempExtremes";
import { Cloud, Fan, BatteryCharging, EvCharger, Loader2, Power } from "lucide-react";
import { evChargerStateOf, evVehicleKey } from "../equipments/evChargerState";
import {
  electricVehicleStateOf,
  evChargingStateKey,
  evGaugeTone,
  evIsPlugged,
} from "../equipments/electricVehicleState";
import { CameraPicture } from "../cameras/CameraPicture";
import type { MobileTapKind } from "./mobile-click-action";
import { TapGlyph } from "./TapGlyph";
import { gateStateOf } from "./gate-confirm";
import { OrderOutcomeLine } from "../equipments/OrderOutcomeLine";
import { EquipmentStatusBadge } from "../equipments/EquipmentStatusBadge";
import { OFFLINE_CARD, OFFLINE_TEXT } from "../equipments/useShownOffline";
import { OfflineIcon } from "./OfflineTile";
import { useTileOffline } from "./offline-tile";
import { isMonitoringOff } from "../../lib/cameras";
import { ForecastConfidenceMark } from "./ForecastConfidenceMark";
import { vmcSpeedOf } from "../equipments/vmcSpeed";
import { doorWordPill } from "../equipments/door-pill";
import { CardModePills } from "./CardModePills";
import {
  formatRuntime,
  isOnBattery,
  upsIconState,
  upsSeverityOf,
  upsStatusKey,
  upsStatusOf,
} from "../equipments/upsStatus";
import {
  HOME_BATTERY_COLOR,
  homeBatteryIconState,
  homeBatteryWords,
  readHomeBattery,
} from "../../lib/home-battery";
import { HomeBatteryIcon } from "../icons/HomeBatteryIcon";

interface MobileWidgetCardProps {
  widget: DashboardWidget;
  equipment: EquipmentWithDetails;
  /** Zone qualifier (spec 139), set only when a homonym shares the dashboard. */
  equipmentZone?: string;
  onClick?: () => void;
  /** What `onClick` does, drawn as the corner glyph (spec 196). */
  tapKind?: MobileTapKind;
  editMode?: boolean;
  /** For a tile that opens a panel and keeps its own on/off button (spec 256). */
  onExecuteOrder?: (alias: string, value: unknown) => Promise<void>;
}

export function MobileWidgetCard({
  widget,
  equipment,
  equipmentZone,
  onClick,
  tapKind,
  editMode,
  onExecuteOrder,
}: MobileWidgetCardProps) {
  const { t } = useTranslation();
  const label = widget.label || equipment.name;
  // Two half-width columns on a phone: joining the zone to the title would cut
  // it off exactly where it starts to disambiguate. Own line, quieter.
  const zone = widget.label ? undefined : equipmentZone;
  const live = useMobileState(widget, equipment, t);
  // #1578: offline, one tile for every type, as on a computer.
  const offline = useTileOffline(equipment);
  const { icon, stateLines, footer } = offline
    ? {
        icon: <OfflineIcon equipment={equipment} iconKey={widget.icon} />,
        stateLines: [],
        footer: (
          <EquipmentStatusBadge
            status="offline"
            reason={equipment.statusReason}
            className={OFFLINE_TEXT}
          />
        ),
      }
    : live;
  // Spec 196 — the corner says what a tap does; a tile that does nothing is a
  // plain block that does not press, and edit mode shows no gesture.
  const gesture = !editMode && onClick ? tapKind : undefined;
  // Spec 256: a media player switches from its tile, whose tap opens the panel.
  const switches =
    equipment.type === "media_player" && gesture === "sheet" && equipment.enabled && !offline;
  const toggle = switches
    ? resolveWidgetPresentation(widget, equipment, t)?.controls.find((c) => c.kind === "toggle")
    : undefined;
  const className = `card relative p-2 flex flex-col items-center h-[120px] overflow-hidden w-full text-left ${
    onClick ? "cursor-pointer active:scale-[0.98] transition-transform" : ""
  } ${offline ? OFFLINE_CARD : ""}`;
  const body = (
    <>
      {gesture && <TapGlyph kind={gesture} />}

      {/* Label and zone. Spec 201 — the mode of the recipe driving this
          equipment sits just under them, on the left. */}
      <div className="relative w-full flex flex-col items-center">
        <span
          className={`text-caption font-semibold text-text truncate w-full text-center ${
            editMode ? "pl-5 pr-8" : gesture ? "px-4" : ""
          } ${offline ? OFFLINE_TEXT : ""}`}
        >
          {label}
        </span>
        {zone && (
          <span
            className={`text-micro truncate w-full text-center leading-tight ${
              offline ? `text-text-secondary ${OFFLINE_TEXT}` : "text-text-tertiary"
            }`}
          >
            {zone}
          </span>
        )}
        <CardModePills equipmentId={equipment.id} size="sm" />
      </div>

      {equipment.type === "camera" && !offline ? (
        <div className="flex-1 min-h-0 w-full mt-1">
          <CameraPicture camera={equipment} />
          {/* The shield says « off »: a screen reader needs the other states too. */}
          {!isMonitoringOff(equipment) && (
            <span className="sr-only">{`, ${t(
              equipment.dataBindings.some(
                (b) => b.category === "camera_monitoring" && b.value === true,
              )
                ? "cameras.monitoring.on"
                : "cameras.monitoring.unknown",
            )}`}</span>
          )}
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center min-h-0">
          <div className="scale-50 origin-center">{icon}</div>
        </div>
      )}

      {/* State summary */}
      {stateLines.length > 0 && (
        <span className="text-micro text-text-secondary truncate max-w-full">
          {joinStateLines(stateLines)}
        </span>
      )}

      {/* Spec 188 — what became of the last order, under the state (a gate
          still reads Open / Closed). The icon gives up the room it needs, so
          the 120 px card never grows. */}
      <OrderOutcomeLine equipmentId={equipment.id} size="xs" className="w-full shrink-0" />

      {/* Spec 168 — the forecast tile qualifies tomorrow on the phone too,
          which is the surface this dashboard is mostly read on. */}
      {footer}

      {/* The name is the tile's text (title, zone, state); the gesture the
          corner glyph draws is said after it. */}
      {gesture && <span className="sr-only">{`, ${t(`dashboard.tap.${gesture}`)}`}</span>}
    </>
  );

  // A button cannot hold another: the one of the tile covers it, and the on/off
  // one, its sibling, lies above.
  if (onClick && toggle && onExecuteOrder) {
    return (
      <div className="relative">
        <button type="button" onClick={onClick} className={className}>
          {body}
        </button>
        <TileSwitch
          on={toggle.on}
          onToggle={() =>
            onExecuteOrder(toggle.alias, toggle.on ? toggle.offValue : toggle.onValue)
          }
        />
      </div>
    );
  }

  return onClick ? (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** The on/off button of a phone tile: 44 px, beside the icon. */
function TileSwitch({ on, onToggle }: { on: boolean; onToggle: () => Promise<void> }) {
  const { t } = useTranslation();
  const [executing, setExecuting] = useState(false);
  const toggle = async () => {
    setExecuting(true);
    try {
      await onToggle();
    } catch {
      // The tile keeps the state the player reports.
    } finally {
      setExecuting(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={executing}
      aria-label={t(on ? "controls.turnOff" : "controls.turnOn")}
      className={`absolute right-1.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-sm border cursor-pointer transition-colors active:scale-[0.97] disabled:opacity-40 ${
        on
          ? "border-active text-active-ink bg-active-bg"
          : "border-border bg-surface text-text-secondary"
      }`}
    >
      {executing ? (
        <Loader2 size={16} className="animate-spin" />
      ) : (
        <Power size={16} strokeWidth={1.5} />
      )}
    </button>
  );
}

/**
 * The state lines, one after the other. The empty marker and the separator are
 * the same en dash (#1343), so a missing value is dropped once something else
 * is said: « 12,3 kWh – – 5 min » would read as a typo.
 */
function joinStateLines(lines: string[]): string {
  const said = lines.length > 1 ? lines.filter((l) => l !== EMPTY) : lines;
  return said.join(" – ");
}

function useMobileState(
  widget: DashboardWidget,
  equipment: EquipmentWithDetails,
  t: TFunction,
): { icon: React.ReactNode; stateLines: string[]; footer?: React.ReactNode } {
  // Spec 183 — a sleeping car sends no event; the clock ages its report.
  const now = useStalenessClock();
  const {
    isLight,
    isShutter,
    isAwning,
    isDoor,
    isWindow,
    shutterIsOpen,
    isThermostat,
    isGate,
    isHeater,
    isSensor,
    isWeatherForecast,
    isEnergyMeter,
    isAppliance,
    isWaterValve,
    isPoolCover,
    isPoolHeatPump,
    isOn,
  } = useEquipmentState(equipment);

  // Spec 149 — migrated types read the presentation descriptor; a null
  // descriptor falls through to the legacy per-type branches below.
  const presentation = resolveWidgetPresentation(widget, equipment, t);
  if (presentation) {
    return {
      icon: presentation.icon({ surface: "mobile-card" }),
      stateLines: [presentation.state.primary, ...(presentation.state.secondary ?? [])],
    };
  }

  if (isLight) {
    const brightness = equipment.dataBindings.find(
      (b) => b.alias === "brightness" || b.category === "light_brightness",
    );
    // Issue #933 — the dimmer's declared range; Zigbee's only when none is declared.
    const scale = brightnessScale(
      findOrderByCategory(equipment.orderBindings, ["set_brightness"], ["brightness"]),
    );
    const pct =
      brightness && typeof brightness.value === "number"
        ? brightnessPercent(brightness.value, scale)
        : null;
    const isDimmable = equipment.type === "light_dimmable" || equipment.type === "light_color";
    return {
      icon: renderWidgetStateIcon(widget.icon, <LightBulbIcon on={isOn} />),
      stateLines: [
        isDimmable && pct !== null
          ? formatPercent(pct)
          : isOn
            ? t("controls.on")
            : t("controls.off"),
      ],
    };
  }

  if (isShutter) {
    const pos = equipment.dataBindings.find((b) => b.category === "shutter_position");
    const position = pos && typeof pos.value === "number" ? pos.value : null;
    const level = position !== null ? shutterLevel(position) : null;
    const text =
      position === 100
        ? t("controls.opened")
        : position === 0
          ? t("controls.closed")
          : position !== null
            ? formatPercent(position)
            : null;
    return {
      icon: renderWidgetStateIcon(widget.icon, <ShutterWidgetIcon level={level} />),
      stateLines: text ? [text] : [],
    };
  }

  if (isAwning) {
    const pos = equipment.dataBindings.find((b) => b.category === "shutter_position");
    const position = pos && typeof pos.value === "number" ? pos.value : null;
    const text =
      position === 100
        ? t("controls.deployed")
        : position === 0
          ? t("controls.retracted")
          : position !== null
            ? formatPercent(position)
            : null;
    return {
      icon: renderWidgetStateIcon(
        widget.icon,
        <AwningWidgetIcon deployed={position !== null && position > 0} />,
      ),
      stateLines: text ? [text] : [],
    };
  }

  // Spec 190 — the door's own word first, then its position. Spec 257: a window too.
  if (isDoor || isWindow) {
    const pill = doorWordPill(equipment);
    const pos = equipment.dataBindings.find((b) => b.category === "shutter_position");
    const position = pos && typeof pos.value === "number" ? pos.value : null;
    const text = pill
      ? t(pill.key)
      : position === 100
        ? t("controls.doorOpen")
        : position === 0
          ? t("controls.doorClosed")
          : position !== null
            ? formatPercent(position)
            : null;
    return {
      icon: renderWidgetStateIcon(
        widget.icon,
        isWindow ? <WindowIcon open={shutterIsOpen} /> : <GarageDoorIcon open={shutterIsOpen} />,
      ),
      stateLines: text ? [text] : [],
    };
  }

  if (isThermostat || isPoolHeatPump) {
    const temp = equipment.dataBindings.find((b) => b.alias === "temperature");
    const computedTemp = isPoolHeatPump
      ? equipment.computedData?.find((c) => c.alias === "effective_water_temperature")
      : null;
    const tempVal =
      isPoolHeatPump && typeof computedTemp?.value === "number"
        ? computedTemp.value
        : typeof temp?.value === "number"
          ? temp.value
          : null;
    // Spec 196, slice 8a: the card shows the setpoint too, « 21,0° → 20,0° »,
    // or « 21,0° · arrêt » when the thermostat is off.
    const sp = resolveSetpoint(equipment);
    const level = setpointLevel(sp.value, sp.min, sp.max);
    return {
      icon: renderWidgetStateIcon(widget.icon, <ThermometerIcon warm={isOn} level={level} />),
      // « — → 20,0° » when the setpoint is known before the temperature.
      stateLines:
        tempVal !== null || sp.value !== null
          ? [setpointStateLine(tempVal, sp.value, setpointOwnerIsOff(equipment), t("controls.off"))]
          : [],
    };
  }

  if (isGate) {
    // By category, like GateControl: a gate bound under another alias read « unknown ».
    const gateState = gateStateOf(equipment);
    const isOpen = gateState === "open";
    const iconKey = widget.icon;
    const GateIcon =
      iconKey === "sliding_gate"
        ? SlidingGateIcon
        : iconKey === "garage_door"
          ? GarageDoorIcon
          : GateWidgetIcon;
    return {
      icon: <GateIcon open={isOpen} />,
      stateLines: [t(`controls.gate.${gateState}`)],
    };
  }

  if (isHeater) {
    const state = resolveHeaterState(equipment.dataBindings, equipment.orderBindings);
    return {
      icon: renderWidgetStateIcon(
        widget.icon,
        <HeaterWidgetIcon comfort={isHeaterRunning(state)} />,
      ),
      stateLines: [t(heaterModeKey(state.mode))],
    };
  }

  // Spec 186 — rain gauge: today's rain in the icon slot, 24 h as the state
  // line, set as the footer so it can carry the same raining dot as desktop.
  if (isRainOnlyWeather(equipment)) {
    return {
      icon: <RainMobileHeadline equipment={equipment} />,
      stateLines: [],
      footer: (
        <RainLine equipment={equipment} className="max-w-full text-micro text-text-secondary" />
      ),
    };
  }

  if (equipment.type === "weather") {
    const outdoor = findTempOutdoor(equipment.dataBindings);
    const indoor = findTempIndoor(equipment.dataBindings);
    const outdoorExtremes = findTempExtremes(equipment, "temperature_outdoor");
    const indoorExtremes = findTempExtremes(equipment, "temperature");
    const fmt = (b: typeof outdoor) =>
      formatTemperature(b && typeof b.value === "number" ? b.value : null, { style: "compact" });
    const both = !!outdoor && !!indoor;
    // Icon slot is scaled 50% by MobileWidgetCard, so we size text 2x what
    // we want visible. Both: temps side by side with short "Ext./Int."
    // captions. Single: one temperature with its explicit scope label —
    // never implicit, since reading just "20.5°" leaves the user wondering
    // which one this is.
    const singleColumn = (
      b: typeof outdoor,
      captionKey: string,
      extremes: { min: number; max: number } | null,
    ) => (
      <div className="flex flex-col items-center gap-1 leading-none whitespace-nowrap">
        <span className="text-display text-text-tertiary font-medium">{t(captionKey)}</span>
        <span className="font-semibold text-value text-text tabular-nums leading-none">
          {fmt(b)}
        </span>
        {extremes && <TempExtremes min={extremes.min} max={extremes.max} large />}
      </div>
    );
    return {
      icon: both ? (
        <div className="flex items-end gap-3 leading-none whitespace-nowrap">
          <div className="flex flex-col items-center gap-1">
            <span className="text-display text-text-tertiary font-medium">
              {t("weather.outdoorShort")}
            </span>
            <span className="font-semibold text-value text-text tabular-nums leading-none">
              {fmt(outdoor)}
            </span>
            {outdoorExtremes && (
              <TempExtremes min={outdoorExtremes.min} max={outdoorExtremes.max} large />
            )}
          </div>
          <div className="w-px self-stretch bg-border" />
          <div className="flex flex-col items-center gap-1">
            <span className="text-display text-text-tertiary font-medium">
              {t("weather.indoorShort")}
            </span>
            <span className="font-semibold text-value text-text tabular-nums leading-none">
              {fmt(indoor)}
            </span>
            {indoorExtremes && (
              <TempExtremes min={indoorExtremes.min} max={indoorExtremes.max} large />
            )}
          </div>
        </div>
      ) : outdoor ? (
        singleColumn(outdoor, "weather.outdoorShort", outdoorExtremes)
      ) : indoor ? (
        singleColumn(indoor, "weather.indoorShort", indoorExtremes)
      ) : (
        <div className="flex flex-col items-center gap-1 leading-none whitespace-nowrap">
          <span className="font-semibold text-value text-text tabular-nums">–</span>
        </div>
      ),
      stateLines: [],
    };
  }

  if (isSensor) {
    const sensorIcon = renderWidgetStateIcon(widget.icon, <MultiSensorIcon />);
    const allSensorBindings = getSensorBindings(equipment.dataBindings);
    const visibleBindings = widget.config?.visibleBindings;
    const sensorBindings =
      visibleBindings && visibleBindings.length > 0
        ? visibleBindings
            .map((alias) => allSensorBindings.find((b) => b.alias === alias))
            .filter((b): b is (typeof allSensorBindings)[number] => !!b)
        : allSensorBindings;
    const lines: string[] = [];
    for (const b of sensorBindings.slice(0, 2)) {
      if (b.value !== null && b.value !== undefined) {
        // Category-driven like the desktop SensorValues (#315, #325): a
        // boolean-category value goes through the category-aware formatter
        // whatever its runtime type, so a string "ON"/"OFF" contact renders
        // the same localized label as a real boolean instead of raw text.
        lines.push(
          isBooleanSensorCategory(b.category)
            ? formatBooleanSensor(b.category, b.value, t)
            : formatSensorValue(b.value, b.unit ?? undefined, t),
        );
      }
    }
    return { icon: sensorIcon, stateLines: lines };
  }

  if (isWeatherForecast) {
    const days = parseForecastDays(equipment.dataBindings);
    const tomorrow = days[0];
    if (tomorrow) {
      const ConditionIcon = tomorrow.condition
        ? (CONDITION_ICONS[tomorrow.condition] ?? Cloud)
        : Cloud;
      const conditionColor = tomorrow.condition
        ? (CONDITION_COLORS[tomorrow.condition] ?? "text-text-tertiary")
        : "text-text-tertiary";
      const lines: string[] = [];
      if (tomorrow.tempMax !== null) {
        let tempStr = `${formatNumber(tomorrow.tempMax, { decimals: 0 })}°`;
        if (tomorrow.tempMin !== null)
          tempStr += ` / ${formatNumber(tomorrow.tempMin, { decimals: 0 })}°`;
        lines.push(tempStr);
      }
      if (tomorrow.rainProb !== null && tomorrow.rainProb > 0) {
        lines.push(`💧${formatPercent(tomorrow.rainProb)}`);
      }
      return {
        icon: <ConditionIcon size={96} strokeWidth={1.2} className={conditionColor} />,
        stateLines: lines,
        footer: <ForecastConfidenceMark confidence={tomorrow.confidence} className="mt-0.5" />,
      };
    }
    return {
      icon: <Cloud size={96} strokeWidth={1.2} className="text-text-tertiary" />,
      stateLines: [],
    };
  }

  if (isAppliance) {
    // Spec 213 — on/off from the run state, reported or derived from watts.
    const applianceOn = applianceIsOn(equipment.dataBindings);
    const state = applianceShownState(equipment.dataBindings);
    const stateLabelKey = applianceStateLabelKey(state);
    const remaining = cycleRemaining(equipment.dataBindings);
    const isRunning = state === "running";

    const lines: string[] = [];
    if (!applianceOn || state === "off") {
      lines.push(t("controls.off"));
    } else if (isRunning && remaining) {
      lines.push(remaining);
    } else {
      lines.push(stateLabelKey ? t(stateLabelKey) : state);
    }
    return {
      icon: renderWidgetStateIcon(
        widget.icon,
        <WashingMachineWidgetIcon on={isRunning} idle={applianceOn} size={96} />,
      ),
      stateLines: lines,
    };
  }

  if (equipment.type === "solar_panel") {
    const { producing, lines, outdatedSince } = solarWidgetState(equipment, t);
    return {
      icon: (
        <SolarPanelIcon
          size={96}
          strokeWidth={1.4}
          className={producing ? "text-primary" : "text-text-tertiary opacity-50"}
        />
      ),
      // Say why the tile is blank, or it reads as night rather than as an
      // inverter that stopped reporting (#839).
      stateLines: outdatedSince
        ? [
            ...lines,
            `${t("reading.outdated")}, ${t("reading.ago", { age: formatRelative(outdatedSince, t) })}`,
          ]
        : lines,
    };
  }

  if (equipment.type === "water_heater") {
    const waterTemp = equipment.dataBindings.find((db) => db.alias === "water_temperature");
    const tempValue = typeof waterTemp?.value === "number" ? waterTemp.value : null;
    // Spec 152 — reflect the bound channel: the main on/off (on_off_state) when
    // present, else the dedicated solar channel (solar_state) for a heater on
    // permanent mains. `isOn` (on_off_state only) would read OFF forever there.
    const channelState =
      equipment.dataBindings.find((db) => db.alias === "state" || db.category === "on_off_state") ??
      equipment.dataBindings.find(
        (db) => db.category === "solar_state" || db.alias === "solar_state",
      );
    const heaterOn = channelState
      ? channelState.value === true || String(channelState.value).toUpperCase() === "ON"
      : false;
    return {
      icon: renderWidgetStateIcon(widget.icon, <WaterHeaterIcon on={heaterOn} />),
      stateLines: [
        heaterOn ? t("controls.on") : t("controls.off"),
        ...(tempValue !== null ? [formatTemperature(tempValue, { style: "compact" })] : []),
      ],
    };
  }

  if (isWaterValve) {
    return {
      icon: renderWidgetStateIcon(widget.icon, <WaterValveWidgetIcon open={isOn} />),
      stateLines: [isOn ? t("water.open") : t("water.closed")],
    };
  }

  if (equipment.type === "home_battery") {
    // Spec 258 — two short lines, as for a car: joined in one, « En décharge,
    // 1,1 kW, 81 % » is cut off on a half-width card.
    const battery = readHomeBattery(equipment, now);
    const words = homeBatteryWords(battery, t);
    // The age alone when silent: « mesure ancienne, il y a 16 min » is too long.
    const age = words.outdated
      ? t("reading.ago", { age: formatRelative(battery.reportedAt, t) })
      : null;
    const detail = [age, words.level].filter(Boolean).join(", ");
    const typeIcon = (
      <HomeBatteryIcon
        battery={battery}
        size={96}
        strokeWidth={1.2}
        style={{ color: HOME_BATTERY_COLOR }}
      />
    );
    const icon = renderWidgetIconWithState(widget.icon, typeIcon, homeBatteryIconState(battery));
    return {
      // Spec 260: a picked drawing, set smaller. At its 120 px it would run over
      // the zone and the two lines.
      icon: icon === typeIcon ? icon : <div className="[&>svg]:size-20">{icon}</div>,
      stateLines: [],
      footer: (
        <>
          <span className="text-caption font-semibold text-text tabular-nums truncate max-w-full">
            {[words.state, words.power].filter(Boolean).join(" ")}
          </span>
          {detail && (
            <span className="text-micro text-text-secondary tabular-nums truncate max-w-full">
              {detail}
            </span>
          )}
        </>
      ),
    };
  }

  if (equipment.type === "ups") {
    const { status, raw } = upsStatusOf(equipment);
    const severity = upsSeverityOf(status);
    const tone =
      severity === "ok"
        ? "text-success"
        : severity === "warning"
          ? "text-warning-ink"
          : severity === "error"
            ? "text-error"
            : "text-text-tertiary";
    const charge = equipment.dataBindings.find((b) => b.category === "battery")?.value;
    const runtime = formatRuntime(
      equipment.dataBindings.find((b) => b.category === "battery_runtime")?.value,
    );
    // Second line only while on battery: on mains the autonomy is trivia, and
    // the mobile card has room for one meaningful line, not two.
    const detail = isOnBattery(status)
      ? [charge !== null && charge !== undefined ? formatPercent(Number(charge)) : null, runtime]
          .filter(Boolean)
          .join(" – ")
      : charge !== null && charge !== undefined
        ? formatPercent(Number(charge))
        : "";
    return {
      icon: renderWidgetIconWithState(
        widget.icon,
        <BatteryCharging size={96} strokeWidth={1.2} className={tone} />,
        upsIconState(equipment),
      ),
      stateLines: [
        status ? t(upsStatusKey(status)) : (raw ?? t(upsStatusKey(null))),
        ...(detail ? [detail] : []),
      ],
    };
  }

  if (equipment.type === "electric_vehicle") {
    // Spec 183 — the car is its own battery gauge, next to its charging post
    // while plugged in; two short lines under it (a single joined line was cut
    // off on a half-width card), the age of a stale report at the end of the second.
    const s = electricVehicleStateOf(equipment, now);
    const tone = evGaugeTone(s.batteryLevel, s.chargingState === "charging");
    const detail = [
      s.rangeKm !== null ? formatWithUnit(s.rangeKm, "km") : null,
      s.chargingState ? t(evChargingStateKey(s.chargingState)) : null,
      // Spec 196 — the age of a stale report joins the state line: in the
      // corner it squeezed the car's name, and the corner now says the gesture.
      s.reportStale && s.reportedAt ? formatRelative(s.reportedAt, t) : null,
    ].filter(Boolean);
    return {
      // The icon slot is scaled to 50%: drawn at twice the visible size.
      icon: renderWidgetStateIcon(
        widget.icon,
        <EvCarGauge level={s.batteryLevel} tone={tone} plugged={evIsPlugged(s) === true} />,
      ),
      stateLines: [],
      footer: (
        <>
          <span className="text-caption font-semibold text-text tabular-nums">
            <span className={tone === "low" ? "text-error" : undefined}>
              {formatPercent(s.batteryLevel)}
            </span>
          </span>
          {detail.length > 0 && (
            <span className="text-micro text-text-secondary truncate max-w-full">
              {detail.join(", ")}
            </span>
          )}
        </>
      ),
    };
  }

  if (equipment.type === "ev_charger") {
    // Spec 182 — the vehicle, then the power while energy flows.
    const s = evChargerStateOf(equipment);
    const watts = s.power.watts;
    const charging = s.vehicle === "charging" || (watts !== null && watts > 0);
    const powerLine = watts !== null && watts > 0 ? formatPower(watts) : null;
    return {
      icon: renderWidgetStateIcon(
        widget.icon,
        <EvCharger
          size={96}
          strokeWidth={1.2}
          className={charging ? "text-active" : "text-text-tertiary"}
        />,
      ),
      stateLines: [
        s.vehicle
          ? t(evVehicleKey(s.vehicle))
          : s.on === null
            ? "–"
            : s.on
              ? t("controls.on")
              : t("controls.off"),
        ...(powerLine ? [powerLine] : []),
      ],
    };
  }

  if (equipment.type === "vmc") {
    const speed = vmcSpeedOf(equipment);
    const running = speed === "v1" || speed === "v2";
    const label =
      speed === "v2"
        ? t("equipments.vmc.v2")
        : speed === "v1"
          ? t("equipments.vmc.v1")
          : t("equipments.vmc.off");
    return {
      icon: renderWidgetStateIcon(
        widget.icon,
        <Fan
          size={96}
          strokeWidth={1.2}
          className={running ? "text-primary" : "text-text-tertiary"}
        />,
      ),
      stateLines: [label],
    };
  }

  if (isPoolCover) {
    const pos = equipment.dataBindings.find(
      (b) => b.category === "shutter_position" || b.alias === "position",
    );
    const position = pos && typeof pos.value === "number" ? pos.value : null;
    const text =
      position === 100
        ? t("controls.opened")
        : position === 0
          ? t("controls.closed")
          : position !== null
            ? formatPercent(position)
            : null;
    return {
      icon: renderWidgetStateIcon(widget.icon, <PoolCoverIcon position={position} />),
      stateLines: text ? [text] : [],
    };
  }

  if (equipment.type === "camera") {
    // The picture is the tile; blurred under a shield, it says « off » by itself.
    return { icon: null, stateLines: [] };
  }

  // Energy meter — mirrors the desktop EnergyMeterEquipmentWidget (issue #323):
  // today's consumption from computedData `energy_day`, plus current power when
  // present. Without this branch the card rendered blank.
  //
  // The power lookup used to name `demand_5min`, an alias no plugin has ever
  // produced (spec 175), so this card printed a dash over every real meter. It
  // asks `pickLivePowerBinding` now, the same selection the compact card uses.
  if (isEnergyMeter) {
    const computed = equipment.computedData ?? [];
    const energyDay = computed.find((c) => c.alias === "energy_day");
    const demandReading = resolvePowerReading(
      equipment,
      pickLivePowerBinding(equipment.dataBindings),
    );
    const demandW = demandReading.watts;
    const fmtWh = (wh: unknown): string =>
      formatEnergy(typeof wh === "number" ? wh / 1000 : null, { unit: "auto" });
    const lines = [fmtWh(energyDay?.value)];
    if (demandW !== null) {
      lines.push(formatPower(demandW));
    } else if (demandReading.verdict === "stale") {
      // The cumulative figure above is still valid; only the instantaneous
      // power is unknown, and it says so rather than going missing (#839).
      lines.push(t("reading.ago", { age: formatRelative(demandReading.since, t) }));
    }
    return { icon: <EnergyMeterIcon />, stateLines: lines };
  }

  return { icon: null, stateLines: [] };
}
