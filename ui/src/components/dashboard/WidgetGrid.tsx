import { useCallback, useState, useRef, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, X, Palette, SlidersHorizontal } from "lucide-react";
import type { DashboardWidget, EquipmentWithDetails, ZoneWithChildren } from "../../types";
import { EquipmentWidget } from "./EquipmentWidget";
import { isRunning } from "../equipments/equipment-running";
import { countsAsLit, findOrderByCategory } from "../equipments/bindingUtils";
import { ZoneWidget } from "./ZoneWidget";
import { IconPicker } from "./IconPicker";
import { BindingsPicker } from "./BindingsPicker";
import { MobileWidgetCard } from "./MobileWidgetCard";
import { useTileOffline } from "./offline-tile";
import { TapGlyph } from "./TapGlyph";
import { TimedEquipmentWidget } from "./TimedEquipmentWidget";
import { TileEquipmentContext } from "../equipments/order-outcome";
import { RecipeTile } from "./RecipeTile";
import {
  LightBulbIcon,
  ShutterWidgetIcon,
  AwningWidgetIcon,
  WindowIcon,
  ThermometerIcon,
} from "./WidgetIcons";
import { shutterLevel } from "./widget-icons";
import { SENSOR_ALERT_LABELS, summarizeZoneSensors } from "./zone-sensors";
import { ZoneSensorsIcon } from "./ZoneSensorsIcon";
import { EquipmentDetailSheet, ZoneDetailSheet } from "./WidgetDetailSheet";
import { getMobileClickAction } from "./mobile-click-action";
import { useDashboard } from "../../store/useDashboard";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useGuardedAction } from "../../hooks/useGuardedAction";
import { getSensorBindings } from "../equipments/sensorUtils";
import { EQUIPMENT_ZONE_SEPARATOR } from "../../lib/zone-path";
import { thermostatPowerStateBinding } from "../../lib/thermostat-state";
import { formatPercent, formatTemperature } from "../../lib/format";
import { windowsSummary } from "./windows-summary";

interface WidgetGridProps {
  widgets: DashboardWidget[];
  equipmentMap: Map<string, EquipmentWithDetails>;
  zoneMap: Map<string, ZoneWithChildren>;
  /** zoneId → path-aware label (spec 139), used wherever a widget shows a zone name. */
  zoneLabels: Map<string, string>;
  /** equipmentId → zone qualifier (spec 139) for the homonyms on this dashboard. */
  equipmentZones: Map<string, string>;
  equipments: EquipmentWithDetails[];
  editMode: boolean;
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  onReorder: (order: string[]) => void;
  onDelete: (id: string) => void;
}

export function WidgetGrid({
  widgets,
  equipmentMap,
  zoneMap,
  zoneLabels,
  equipmentZones,
  equipments,
  editMode,
  onExecuteOrder,
  onReorder,
  onDelete,
}: WidgetGridProps) {
  const isMobile = useIsMobile();
  const [detailWidgetId, setDetailWidgetId] = useState<string | null>(null);
  // Spec 146 / 196 — a guarded gate asks before its tile actuates it.
  const gateGuard = useGuardedAction();
  const confirmGate = (equipmentId: string | undefined) => {
    const equipment = equipmentId ? equipmentMap.get(equipmentId) : undefined;
    if (!equipment) return;
    const command = findOrderByCategory(equipment.orderBindings, ["gate_trigger"], ["command"]);
    if (!command) return;
    gateGuard.guardGate(
      equipment,
      null,
      () => void onExecuteOrder(equipment.id, command.alias, null),
      equipmentZones.get(equipment.id),
    );
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIndex = widgets.findIndex((w) => w.id === active.id);
      const newIndex = widgets.findIndex((w) => w.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;
      const newOrder = [...widgets];
      const [moved] = newOrder.splice(oldIndex, 1);
      newOrder.splice(newIndex, 0, moved);
      onReorder(newOrder.map((w) => w.id));
    },
    [widgets, onReorder],
  );

  const ids = widgets.map((w) => w.id);

  // Find the widget being shown in bottom sheet (auto-clears if widget was deleted)
  const detailWidget = detailWidgetId
    ? (widgets.find((w) => w.id === detailWidgetId) ?? null)
    : null;

  if (!editMode) {
    return (
      <>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
          {widgets.map((widget) => (
            <WidgetRenderer
              key={widget.id}
              widget={widget}
              equipmentMap={equipmentMap}
              zoneMap={zoneMap}
              zoneLabels={zoneLabels}
              equipmentZones={equipmentZones}
              equipments={equipments}
              onExecuteOrder={onExecuteOrder}
              isMobile={isMobile}
              onOpenDetail={() => setDetailWidgetId(widget.id)}
              onConfirmAction={() => confirmGate(widget.equipmentId)}
            />
          ))}
        </div>

        {/* Mobile bottom sheet */}
        {detailWidget && detailWidget.type === "equipment" && detailWidget.equipmentId && (
          <EquipmentDetailSheet
            widget={detailWidget}
            equipment={equipmentMap.get(detailWidget.equipmentId)!}
            equipmentZone={equipmentZones.get(detailWidget.equipmentId)}
            onExecuteOrder={onExecuteOrder}
            onClose={() => setDetailWidgetId(null)}
          />
        )}
        {detailWidget && detailWidget.type === "zone" && detailWidget.zoneId && (
          <ZoneDetailSheet
            widget={detailWidget}
            zone={zoneMap.get(detailWidget.zoneId) ?? null}
            zoneLabel={zoneLabels.get(detailWidget.zoneId)}
            equipments={equipments}
            onClose={() => setDetailWidgetId(null)}
          />
        )}

        {/* Spec 146 / 196 — the slide or the dialog before a guarded gate actuates. */}
        {gateGuard.element}
      </>
    );
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
          {widgets.map((widget) => (
            <SortableWidget
              key={widget.id}
              widget={widget}
              equipmentMap={equipmentMap}
              zoneMap={zoneMap}
              zoneLabels={zoneLabels}
              equipmentZones={equipmentZones}
              equipments={equipments}
              onExecuteOrder={onExecuteOrder}
              onDelete={onDelete}
              isMobile={isMobile}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

/** The card's two title lines as one string, for the rename field. */
function equipmentLabel(
  equipment: EquipmentWithDetails | undefined,
  zone: string | undefined,
): string | undefined {
  if (!equipment) return undefined;
  return zone ? `${equipment.name}${EQUIPMENT_ZONE_SEPARATOR}${zone}` : equipment.name;
}

function getEquipmentType(
  widget: DashboardWidget,
  equipmentMap: Map<string, EquipmentWithDetails>,
): string | undefined {
  if (widget.type === "equipment" && widget.equipmentId) {
    return equipmentMap.get(widget.equipmentId)?.type;
  }
  if (widget.type === "zone" && widget.family) {
    return widget.family;
  }
  return undefined;
}

/** Wrapper for the edit-mode popovers (icon + bindings pickers). On mobile the
 *  card carries the `animate-jiggle` transform, and a transformed ancestor
 *  becomes the containing block + stacking context for its `fixed` descendants
 *  — which trapped the full-screen overlay behind sibling cards and shrank its
 *  backdrop to the card (#538). Portal the mobile overlay to <body> so it
 *  escapes; the desktop popover stays anchored under its trigger button. */
export function PickerOverlay({
  mobile,
  onDismiss,
  children,
}: {
  mobile: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const overlay = (
    <div
      className={
        mobile
          ? "fixed inset-0 z-50 flex items-start justify-center pt-24"
          : "absolute top-7 left-0 right-0 z-20"
      }
    >
      {mobile && <div className="fixed inset-0 bg-black/20" onClick={onDismiss} />}
      {children}
    </div>
  );
  return mobile ? createPortal(overlay, document.body) : overlay;
}

function SortableWidget({
  widget,
  equipmentMap,
  zoneMap,
  zoneLabels,
  equipmentZones,
  equipments,
  onExecuteOrder,
  onDelete,
  isMobile,
}: {
  widget: DashboardWidget;
  equipmentMap: Map<string, EquipmentWithDetails>;
  zoneMap: Map<string, ZoneWithChildren>;
  zoneLabels: Map<string, string>;
  equipmentZones: Map<string, string>;
  equipments: EquipmentWithDetails[];
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  onDelete: (id: string) => void;
  isMobile: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: widget.id,
  });
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showBindingsPicker, setShowBindingsPicker] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const renameRef = useRef<HTMLInputElement>(null);
  const { updateWidget } = useDashboard();

  useEffect(() => {
    if (renaming && renameRef.current) {
      renameRef.current.focus();
      renameRef.current.select();
    }
  }, [renaming]);

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    ...(isDragging && isMobile
      ? { zIndex: 50, scale: "1.05", boxShadow: "0 8px 24px rgba(0,0,0,0.15)" }
      : {}),
  };

  const eqType = getEquipmentType(widget, equipmentMap);
  const isSensorWidget =
    eqType === "sensor" || eqType === "sensors" || eqType === "weather" || eqType === "button";
  const sensorEquipment =
    isSensorWidget && widget.type === "equipment" && widget.equipmentId
      ? equipmentMap.get(widget.equipmentId)
      : undefined;
  const sensorBindings = sensorEquipment ? getSensorBindings(sensorEquipment.dataBindings) : [];

  // The rename field opens on everything the card is showing, zone line
  // included: a manual label replaces both, so dropping the zone here would
  // silently throw away the only thing separating this widget from its twin.
  const currentLabel =
    widget.label ||
    (widget.type === "equipment" && widget.equipmentId
      ? equipmentLabel(equipmentMap.get(widget.equipmentId), equipmentZones.get(widget.equipmentId))
      : undefined) ||
    (widget.type === "zone" && widget.zoneId ? zoneLabels.get(widget.zoneId) : undefined) ||
    "";

  const handleRenameStart = () => {
    setRenameValue(currentLabel);
    setRenaming(true);
  };

  const handleRenameCommit = () => {
    setRenaming(false);
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== currentLabel) {
      updateWidget(widget.id, { label: trimmed });
    }
  };

  // Icon size for mobile vs desktop overlay buttons
  const iconSize = isMobile ? 12 : 14;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`relative ${isMobile && !isDragging ? "animate-jiggle" : ""}`}
      {...(isMobile ? { ...attributes, ...listeners } : {})}
    >
      {/* Drag handle — on desktop: listeners here; on mobile: whole card is draggable */}
      <div
        {...(isMobile ? {} : { ...attributes, ...listeners })}
        className="absolute top-1 left-1 z-20 p-1 cursor-grab active:cursor-grabbing text-text-tertiary hover:text-text-secondary"
      >
        <GripVertical size={iconSize} strokeWidth={1.5} />
      </div>
      {/* Bindings config button (sensor widgets only) */}
      {isSensorWidget && sensorBindings.length > 0 && (
        <button
          onClick={() => setShowBindingsPicker(!showBindingsPicker)}
          className="absolute top-1 right-13 z-20 p-1 text-text-tertiary hover:text-primary transition-colors cursor-pointer"
        >
          <SlidersHorizontal size={iconSize} strokeWidth={1.5} />
        </button>
      )}
      {/* Icon picker button */}
      <button
        onClick={() => setShowIconPicker(!showIconPicker)}
        className="absolute top-1 right-7 z-20 p-1 text-text-tertiary hover:text-primary transition-colors cursor-pointer"
      >
        <Palette size={iconSize} strokeWidth={1.5} />
      </button>
      {/* Delete button */}
      <button
        onClick={() => onDelete(widget.id)}
        className="absolute top-1 right-1 z-20 p-1 text-text-tertiary hover:text-error transition-colors cursor-pointer"
      >
        <X size={iconSize} strokeWidth={1.5} />
      </button>
      {/* Rename overlay on title area */}
      {renaming ? (
        <div
          className={`absolute ${isMobile ? "top-[2px] left-6 right-6" : "top-[10px] left-3 right-3"} z-10`}
        >
          <input
            ref={renameRef}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={handleRenameCommit}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRenameCommit();
              if (e.key === "Escape") setRenaming(false);
            }}
            className={`w-full font-semibold text-text text-center bg-surface border border-primary/40 rounded-sm px-1 py-0 outline-none focus:ring-1 focus:ring-primary/30 ${
              isMobile ? "text-micro" : "text-lead"
            }`}
          />
        </div>
      ) : (
        <button
          onClick={handleRenameStart}
          className={`absolute ${isMobile ? "top-[2px] left-6 right-6 h-[18px]" : "top-[10px] left-7 right-7 h-[24px]"} z-10 cursor-text rounded-sm hover:bg-primary/5 transition-colors`}
        />
      )}
      {/* Bindings picker popover */}
      {showBindingsPicker && sensorBindings.length > 0 && (
        <PickerOverlay mobile={isMobile} onDismiss={() => setShowBindingsPicker(false)}>
          <BindingsPicker
            bindings={sensorBindings}
            visibleAliases={widget.config?.visibleBindings}
            onUpdate={(aliases) => {
              updateWidget(widget.id, {
                config: aliases.length > 0 ? { ...widget.config, visibleBindings: aliases } : null,
              });
            }}
            onClose={() => setShowBindingsPicker(false)}
            mobile={isMobile}
          />
        </PickerOverlay>
      )}
      {/* Icon picker popover */}
      {showIconPicker && (
        <PickerOverlay mobile={isMobile} onDismiss={() => setShowIconPicker(false)}>
          <IconPicker
            currentIcon={widget.icon}
            equipmentType={eqType}
            onSelect={(iconName) => {
              updateWidget(widget.id, { icon: iconName });
            }}
            onClose={() => setShowIconPicker(false)}
            mobile={isMobile}
          />
        </PickerOverlay>
      )}
      <WidgetRenderer
        widget={widget}
        equipmentMap={equipmentMap}
        zoneMap={zoneMap}
        zoneLabels={zoneLabels}
        equipmentZones={equipmentZones}
        equipments={equipments}
        onExecuteOrder={onExecuteOrder}
        isMobile={isMobile}
        editMode={true}
      />
    </div>
  );
}

function WidgetRenderer({
  widget,
  equipmentMap,
  zoneMap,
  zoneLabels,
  equipmentZones,
  equipments,
  onExecuteOrder,
  isMobile,
  onOpenDetail,
  onConfirmAction,
  editMode,
}: {
  widget: DashboardWidget;
  equipmentMap: Map<string, EquipmentWithDetails>;
  zoneMap: Map<string, ZoneWithChildren>;
  zoneLabels: Map<string, string>;
  equipmentZones: Map<string, string>;
  equipments: EquipmentWithDetails[];
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  isMobile?: boolean;
  onOpenDetail?: () => void;
  onConfirmAction?: () => void;
  editMode?: boolean;
}) {
  // Spec 169 — a recipe tile serves itself from the recipes store: its content
  // comes from the instance state, not from the equipment/zone maps threaded
  // through this renderer.
  if (widget.type === "recipe") {
    return <RecipeTile widget={widget} isMobile={isMobile} editMode={editMode} />;
  }

  if (widget.type === "equipment" && widget.equipmentId) {
    const equipment = equipmentMap.get(widget.equipmentId);
    if (!equipment) return null;
    const equipmentZone = equipmentZones.get(widget.equipmentId);

    // Spec 174 phase 2 — a timed tile renders the same on both widths. The
    // mobile card would otherwise fall through to the ordinary click action and
    // actuate WITHOUT a deadline, which is worse than not offering the tile:
    // the gate would open and stay open.
    if (widget.config?.timed) {
      // Spec 188 — the context lets its WidgetCard draw the order outcome line.
      return (
        <TileEquipmentContext.Provider value={equipment.id}>
          <TimedEquipmentWidget
            label={widget.label || equipment.name}
            sublabel={widget.label ? undefined : equipmentZone}
            equipment={equipment}
            editMode={editMode}
          />
        </TileEquipmentContext.Provider>
      );
    }

    // On mobile: ALL equipment widgets use compact MobileWidgetCard
    if (isMobile) {
      return (
        <MobileEquipmentTile
          widget={widget}
          equipment={equipment}
          equipmentZone={equipmentZone}
          onExecuteOrder={onExecuteOrder}
          onOpenDetail={onOpenDetail}
          onConfirmAction={onConfirmAction}
          editMode={editMode}
        />
      );
    }

    return (
      <EquipmentWidget
        widget={widget}
        equipment={equipment}
        equipmentZone={equipmentZone}
        onExecuteOrder={onExecuteOrder}
        onOpenDetail={editMode ? undefined : onOpenDetail}
        editMode={editMode}
      />
    );
  }
  if (widget.type === "zone" && widget.zoneId) {
    // On mobile: zone widgets open detail sheet
    if (isMobile) {
      const zone = zoneMap.get(widget.zoneId) ?? null;
      return (
        <MobileZoneCard
          widget={widget}
          zone={zone}
          zoneLabel={zoneLabels.get(widget.zoneId)}
          equipments={equipments}
          onClick={editMode ? undefined : onOpenDetail}
          editMode={editMode}
        />
      );
    }

    const zone = zoneMap.get(widget.zoneId) ?? null;
    return (
      <ZoneWidget
        widget={widget}
        zone={zone}
        zoneLabel={zoneLabels.get(widget.zoneId)}
        equipments={equipments}
        onOpenDetail={editMode ? undefined : onOpenDetail}
      />
    );
  }
  return null;
}

function MobileEquipmentTile({
  widget,
  equipment,
  equipmentZone,
  onExecuteOrder,
  onOpenDetail,
  onConfirmAction,
  editMode,
}: {
  widget: DashboardWidget;
  equipment: EquipmentWithDetails;
  equipmentZone?: string;
  onExecuteOrder: (equipmentId: string, alias: string, value: unknown) => Promise<void>;
  onOpenDetail?: () => void;
  onConfirmAction?: () => void;
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const offline = useTileOffline(equipment);
  const click = editMode
    ? undefined
    : getMobileClickAction(
        widget,
        equipment,
        t,
        onExecuteOrder,
        onOpenDetail,
        onConfirmAction,
        offline,
      );
  return (
    <MobileWidgetCard
      widget={widget}
      equipment={equipment}
      equipmentZone={equipmentZone}
      onClick={click?.run}
      tapKind={click?.kind}
      editMode={editMode}
      onExecuteOrder={(alias, value) => onExecuteOrder(equipment.id, alias, value)}
    />
  );
}

// Family types for zone widget filtering
const ZONE_FAMILY_TYPES: Record<string, string[]> = {
  lights: ["light_onoff", "light_dimmable", "light_color"],
  shutters: ["shutter"],
  awnings: ["awning"],
  windows: ["window"],
  heating: ["thermostat", "heater"],
  sensors: ["sensor"],
  water: ["water_valve"],
  pool: ["pool_pump", "pool_cover", "pool_heat_pump"],
};

function getDescendantZoneIds(zone: ZoneWithChildren): string[] {
  const ids = [zone.id];
  for (const child of zone.children) {
    ids.push(...getDescendantZoneIds(child));
  }
  return ids;
}

// Compact zone card for mobile (exported for its test)
export function MobileZoneCard({
  widget,
  zone,
  zoneLabel,
  equipments,
  onClick,
  editMode,
}: {
  widget: DashboardWidget;
  zone: ZoneWithChildren | null;
  zoneLabel?: string;
  equipments: EquipmentWithDetails[];
  onClick?: () => void;
  editMode?: boolean;
}) {
  const { t } = useTranslation();
  const label = widget.label || zoneLabel || zone?.name || t("dashboard.unknownZone");
  const family = widget.family;

  // Filter equipments for this zone + family
  const zoneIds = zone ? new Set(getDescendantZoneIds(zone)) : new Set<string>();
  const familyTypes = family ? (ZONE_FAMILY_TYPES[family] ?? []) : [];
  const filtered = equipments.filter(
    (eq) => zoneIds.has(eq.zoneId) && familyTypes.includes(eq.type),
  );

  // Compute icon with live state
  const { icon, stateText } = ((): { icon: ReactNode; stateText: ReactNode } => {
    if (family === "lights") {
      let onCount = 0;
      for (const eq of filtered) {
        if (countsAsLit(eq)) onCount++;
      }
      const anyOn = onCount > 0;
      return {
        icon: <LightBulbIcon on={anyOn} />,
        stateText: filtered.length > 0 ? `${onCount}/${filtered.length}` : null,
      };
    }
    if (family === "shutters") {
      const positions: number[] = [];
      for (const eq of filtered) {
        const b = eq.dataBindings.find((d) => d.category === "shutter_position");
        if (b && typeof b.value === "number") positions.push(b.value);
      }
      const avg =
        positions.length > 0
          ? Math.round(positions.reduce((a, b) => a + b, 0) / positions.length)
          : null;
      const level = avg !== null ? shutterLevel(avg) : null;
      const text =
        avg === 100
          ? t("controls.opened")
          : avg === 0
            ? t("controls.closed")
            : avg !== null
              ? formatPercent(avg)
              : null;
      return { icon: <ShutterWidgetIcon level={level} />, stateText: text };
    }
    if (family === "awnings") {
      let deployed = 0;
      for (const eq of filtered) {
        const b = eq.dataBindings.find((d) => d.category === "shutter_position");
        if (b && typeof b.value === "number" && b.value > 0) deployed += 1;
      }
      const text = filtered.length > 0 ? `${deployed}/${filtered.length}` : null;
      return {
        icon: <AwningWidgetIcon deployed={deployed > 0} />,
        stateText: text,
      };
    }
    // Spec 257 — windows open by the door's rule.
    if (family === "windows") {
      const { open, total, labelKey } = windowsSummary(filtered);
      return {
        icon: <WindowIcon open={open > 0} />,
        stateText: total === 0 ? null : labelKey ? t(labelKey) : `${open}/${total}`,
      };
    }
    if (family === "heating") {
      const temps: number[] = [];
      let anyOn = false;
      for (const eq of filtered) {
        const temp = eq.dataBindings.find((b) => b.alias === "temperature");
        if (temp && typeof temp.value === "number") temps.push(temp.value);
        // Spec 217 — a heater is warm in its comfort modes.
        if (eq.type === "heater") {
          if (isRunning(eq)) anyOn = true;
          continue;
        }
        const power = thermostatPowerStateBinding(eq.dataBindings);
        if (power?.value === true) anyOn = true;
      }
      const avg = temps.length > 0 ? temps.reduce((a, b) => a + b, 0) / temps.length : null;
      return {
        icon: <ThermometerIcon warm={anyOn} />,
        stateText: avg !== null ? formatTemperature(avg, { style: "compact" }) : null,
      };
    }
    if (family === "sensors") {
      const { alerts, avgTemp, avgHumidity, motion } = summarizeZoneSensors(filtered);
      const parts = [
        avgTemp !== null && formatTemperature(avgTemp, { style: "compact" }),
        avgHumidity !== null && formatPercent(avgHumidity),
        motion !== null && t(motion ? "aggregation.motion" : "aggregation.calm"),
      ].filter(Boolean);
      const readings = parts.join(" – ");
      const stateText =
        alerts.length === 0 ? (
          readings || null
        ) : (
          <>
            <span className="font-semibold text-error">
              {alerts.map((alert) => t(SENSOR_ALERT_LABELS[alert])).join(", ")}
            </span>
            {readings && ` – ${readings}`}
          </>
        );
      return { icon: <ZoneSensorsIcon alerts={alerts} />, stateText };
    }
    return { icon: null, stateText: null };
  })();

  // Spec 196 — a zone tile opens its sheet, and says so in the corner like
  // the equipment cards.
  const opens = !!onClick && !editMode;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`card relative p-2 flex flex-col items-center h-[120px] overflow-hidden w-full text-left ${
        opens ? "cursor-pointer active:scale-[0.98]" : ""
      } transition-transform`}
    >
      {opens && <TapGlyph kind="sheet" />}
      {/* Label */}
      <span
        className={`text-caption font-semibold text-text truncate w-full text-center ${
          editMode ? "pl-5 pr-8" : opens ? "px-4" : ""
        }`}
      >
        {label}
      </span>

      {/* Icon */}
      <div className="flex-1 flex items-center justify-center min-h-0">
        <div className="scale-50 origin-center">{icon}</div>
      </div>

      {/* State */}
      {stateText && (
        <span className="text-micro text-text-secondary truncate max-w-full">{stateText}</span>
      )}
      {/* Named by its text (title, state), the gesture said after it. */}
      {opens && <span className="sr-only">{`, ${t("dashboard.tap.sheet")}`}</span>}
    </button>
  );
}

// The mobile tap-action derivation lives in mobile-click-action.ts (spec 149).
