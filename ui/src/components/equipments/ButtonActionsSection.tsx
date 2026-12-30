import { useEffect, useState, useRef, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Zap, Trash2, Plus, Pencil } from "lucide-react";
import {
  getButtonActionBindings,
  addButtonActionBinding,
  updateButtonActionBinding,
  removeButtonActionBinding,
} from "../../api";
import { useModes } from "../../store/useModes";
import { useEquipments } from "../../store/useEquipments";
import { useRecipes } from "../../store/useRecipes";
import { useZones } from "../../store/useZones";
import type { ButtonActionBinding, ButtonEffectType, ZoneWithChildren } from "../../types";
import { allSupportStop, pickableOrders } from "../../lib/binding-utils";
import { zoneHeaterModes } from "../../lib/heater-contract";
import { heaterModeKey } from "./heaterMode";
import { flattenZonesWithPath } from "../../lib/zone-path";
import { FIELD_LABEL } from "../ui/text-roles";
import { ConfigRow } from "./ConfigRow";
import { btnPrimary, btnSecondary } from "../ui/buttons";

const DEFAULT_BUTTON_ACTIONS = ["single", "double", "hold"];

// `parametric`: a number field; `heaterMode`: a select of the zone's heater modes (spec 218).
const ZONE_ORDER_OPTIONS: {
  key: string;
  group: string;
  parametric: boolean;
  heaterMode?: true;
}[] = [
  { key: "allLightsOn", group: "lights", parametric: false },
  { key: "allLightsOff", group: "lights", parametric: false },
  { key: "allLightsBrightness", group: "lights", parametric: true },
  { key: "allShuttersOpen", group: "shutters", parametric: false },
  { key: "allShuttersStop", group: "shutters", parametric: false },
  { key: "allShuttersClose", group: "shutters", parametric: false },
  // Spec 257 — motorised windows.
  { key: "allWindowsOpen", group: "windows", parametric: false },
  { key: "allWindowsStop", group: "windows", parametric: false },
  { key: "allWindowsClose", group: "windows", parametric: false },
  { key: "allThermostatsPowerOn", group: "heating", parametric: false },
  { key: "allThermostatsPowerOff", group: "heating", parametric: false },
  { key: "allThermostatsSetpoint", group: "heating", parametric: true },
  { key: "allHeatersMode", group: "heating", parametric: true, heaterMode: true },
];

/** Zone id itself plus every descendant, matching the backend's own
 *  zone-order scope (POST /zones/:id/orders/:orderKey acts on the whole
 *  subtree, not just the exact zone — see zoneManager.getDescendantIds). */
function findZoneAndDescendantIds(tree: ZoneWithChildren[], zoneId: string): string[] {
  const find = (nodes: ZoneWithChildren[]): ZoneWithChildren | null => {
    for (const z of nodes) {
      if (z.id === zoneId) return z;
      const found = find(z.children);
      if (found) return found;
    }
    return null;
  };
  const target = find(tree);
  if (!target) return [zoneId];
  const ids = [target.id];
  const walk = (z: ZoneWithChildren) => {
    for (const child of z.children ?? []) {
      ids.push(child.id);
      walk(child);
    }
  };
  walk(target);
  return ids;
}

interface ButtonActionsSectionProps {
  equipmentId: string;
  /** Open on arrival; the equipment page keeps its Configuration rows closed. */
  defaultOpen?: boolean;
}

export function ButtonActionsSection({
  equipmentId,
  defaultOpen = false,
}: ButtonActionsSectionProps) {
  const { t } = useTranslation();
  const modes = useModes((s) => s.modes);
  const fetchModes = useModes((s) => s.fetchModes);
  const equipments = useEquipments((s) => s.equipments);
  const zoneTree = useZones((s) => s.tree);
  // Flatten zone tree for label lookup (path-aware, spec 139)
  const zones = useMemo(() => flattenZonesWithPath(zoneTree), [zoneTree]);
  const instances = useRecipes((s) => s.instances);

  // Derive action values from the equipment's "action" data binding enum values
  const currentEquipment = equipments.find((e) => e.id === equipmentId);
  const actionBinding = currentEquipment?.dataBindings.find(
    (b) => b.alias === "action" || b.category === "action",
  );
  const actionValues = actionBinding?.enumValues ?? DEFAULT_BUTTON_ACTIONS;

  const [bindings, setBindings] = useState<ButtonActionBinding[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    getButtonActionBindings(equipmentId)
      .then((data) => {
        if (mountedRef.current) setBindings(data);
      })
      .catch(() => {
        if (mountedRef.current) setBindings([]);
      });
    fetchModes();
    return () => {
      mountedRef.current = false;
    };
  }, [equipmentId, fetchModes]);

  const refreshBindings = async () => {
    try {
      const data = await getButtonActionBindings(equipmentId);
      setBindings(data);
    } catch {
      /* ignore */
    }
  };

  const handleRemove = async (bindingId: string) => {
    await removeButtonActionBinding(equipmentId, bindingId);
    await refreshBindings();
  };

  const handleAdd = async (data: {
    actionValue: string;
    effectType: ButtonEffectType;
    config: Record<string, unknown>;
  }) => {
    await addButtonActionBinding(equipmentId, data);
    setShowAddForm(false);
    await refreshBindings();
  };

  const handleEdit = async (
    bindingId: string,
    data: { actionValue: string; effectType: ButtonEffectType; config: Record<string, unknown> },
  ) => {
    await updateButtonActionBinding(equipmentId, bindingId, data);
    setEditingId(null);
    await refreshBindings();
  };

  // Group bindings by action value
  const grouped = new Map<string, ButtonActionBinding[]>();
  for (const b of bindings) {
    const list = grouped.get(b.actionValue) ?? [];
    list.push(b);
    grouped.set(b.actionValue, list);
  }

  const getEffectLabel = (binding: ButtonActionBinding): string => {
    switch (binding.effectType) {
      case "mode_activate": {
        const mode = modes.find((m) => m.id === binding.config.modeId);
        return `${t("buttonActions.effectType.mode_activate")} → ${mode?.name ?? String(binding.config.modeId)}`;
      }
      case "mode_toggle": {
        const modeA = modes.find((m) => m.id === binding.config.modeAId);
        const modeB = modes.find((m) => m.id === binding.config.modeBId);
        return `${t("buttonActions.effectType.mode_toggle")} → ${modeA?.name ?? "?"} / ${modeB?.name ?? "?"}`;
      }
      case "equipment_order": {
        const eq = equipments.find((e) => e.id === binding.config.equipmentId);
        const zoneName = eq ? zones.find((z) => z.id === eq.zoneId)?.label : undefined;
        const eqName = eq
          ? zoneName
            ? `${zoneName}, ${eq.name}`
            : eq.name
          : String(binding.config.equipmentId);
        const val = binding.config.value;
        const valueStr = val != null && val !== "" ? ` = ${val}` : "";
        return `${t("buttonActions.effectType.equipment_order")} → ${eqName}, ${String(binding.config.orderAlias)}${valueStr}`;
      }
      case "recipe_toggle": {
        const inst = instances.find((i) => i.id === binding.config.instanceId);
        const label = binding.config.enabled ? t("common.on") : t("common.off");
        return `${t("buttonActions.effectType.recipe_toggle")} → ${inst?.recipeId ?? String(binding.config.instanceId)} ${label}`;
      }
      case "zone_order": {
        const zone = zones.find((z) => z.id === binding.config.zoneId);
        const orderKey = String(binding.config.orderKey);
        const val = binding.config.value;
        const shown = orderKey === "allHeatersMode" ? t(`controls.heater.${String(val)}`) : val;
        const valueStr = val != null && val !== "" ? ` = ${shown}` : "";
        return `${t("buttonActions.effectType.zone_order")} → ${zone?.label ?? "?"}, ${t(`buttonActions.zoneOrder.${orderKey}`)}${valueStr}`;
      }
      default:
        return binding.effectType;
    }
  };

  const getActionLabel = (actionValue: string): string => {
    const key = `buttonActions.action.${actionValue}`;
    const translated = t(key);
    return translated !== key ? translated : actionValue;
  };

  return (
    <ConfigRow
      icon={Zap}
      title={t("buttonActions.title")}
      summary={t("buttonActions.summary", { count: bindings.length })}
      defaultOpen={defaultOpen}
    >
      <div className="flex items-center justify-end mb-3">
        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="flex items-center gap-1 px-2 py-1 text-micro font-medium text-primary border border-primary/30 rounded-sm hover:bg-primary-light transition-colors duration-150"
        >
          <Plus size={11} strokeWidth={1.5} />
          {t("buttonActions.addEffect")}
        </button>
      </div>

      {bindings.length === 0 && !showAddForm && (
        <p className="text-small text-text-tertiary">{t("buttonActions.noEffects")}</p>
      )}

      {[...grouped.entries()].map(([actionValue, actionBindings]) => (
        <div key={actionValue} className="mb-3">
          <div className="text-small font-semibold text-text-secondary mb-1.5">
            {getActionLabel(actionValue)}
          </div>
          <div className="space-y-1.5">
            {actionBindings.map((binding) =>
              editingId === binding.id ? (
                <AddEffectForm
                  key={binding.id}
                  modes={modes}
                  equipments={equipments}
                  zones={zones}
                  zoneTree={zoneTree}
                  instances={instances}
                  actionValues={actionValues}
                  initial={binding}
                  onSubmit={async (data) => handleEdit(binding.id, data)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <div
                  key={binding.id}
                  className="flex items-center gap-2 px-3 py-2 bg-background rounded-sm border border-border-light"
                >
                  <Zap size={12} strokeWidth={1.5} className="text-text-tertiary flex-shrink-0" />
                  <span className="text-caption text-text flex-1 truncate">
                    {getEffectLabel(binding)}
                  </span>
                  <button
                    onClick={() => setEditingId(binding.id)}
                    className="p-1 text-text-tertiary hover:text-primary transition-colors"
                  >
                    <Pencil size={12} strokeWidth={1.5} />
                  </button>
                  <button
                    onClick={() => handleRemove(binding.id)}
                    className="p-1 text-text-tertiary hover:text-error transition-colors"
                  >
                    <Trash2 size={12} strokeWidth={1.5} />
                  </button>
                </div>
              ),
            )}
          </div>
        </div>
      ))}

      {showAddForm && (
        <AddEffectForm
          modes={modes}
          equipments={equipments}
          zones={zones}
          zoneTree={zoneTree}
          instances={instances}
          actionValues={actionValues}
          onSubmit={handleAdd}
          onCancel={() => setShowAddForm(false)}
        />
      )}
    </ConfigRow>
  );
}

function AddEffectForm({
  modes,
  equipments,
  zones,
  zoneTree,
  instances,
  actionValues,
  initial,
  onSubmit,
  onCancel,
}: {
  modes: { id: string; name: string; active: boolean }[];
  equipments: {
    id: string;
    name: string;
    type: string;
    zoneId: string;
    enabled: boolean;
    dataBindings: { alias: string; category?: string; value?: unknown }[];
    orderBindings: {
      alias: string;
      type?: string;
      category?: string;
      enumValues?: string[];
      min?: number;
      max?: number;
    }[];
  }[];
  zones: { id: string; label: string }[];
  zoneTree: ZoneWithChildren[];
  instances: { id: string; recipeId: string }[];
  actionValues: string[];
  initial?: ButtonActionBinding;
  onSubmit: (data: {
    actionValue: string;
    effectType: ButtonEffectType;
    config: Record<string, unknown>;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [actionValue, setActionValue] = useState(
    initial?.actionValue ?? actionValues[0] ?? "single",
  );
  const [effectType, setEffectType] = useState<ButtonEffectType>(
    initial?.effectType ?? "mode_activate",
  );
  const [saving, setSaving] = useState(false);

  const getActionLabel = (val: string): string => {
    const key = `buttonActions.action.${val}`;
    const translated = t(key);
    return translated !== key ? translated : val;
  };

  // mode_activate
  const [modeId, setModeId] = useState(
    initial?.effectType === "mode_activate" ? String(initial.config.modeId ?? "") : "",
  );
  // mode_toggle
  const [modeAId, setModeAId] = useState(
    initial?.effectType === "mode_toggle" ? String(initial.config.modeAId ?? "") : "",
  );
  const [modeBId, setModeBId] = useState(
    initial?.effectType === "mode_toggle" ? String(initial.config.modeBId ?? "") : "",
  );
  // equipment_order
  const initialEqZoneId = (() => {
    if (initial?.effectType === "equipment_order") {
      const eq = equipments.find((e) => e.id === initial.config.equipmentId);
      return eq?.zoneId ?? "";
    }
    return "";
  })();
  const [eqZoneId, setEqZoneId] = useState(initialEqZoneId);
  const [targetEquipmentId, setTargetEquipmentId] = useState(
    initial?.effectType === "equipment_order" ? String(initial.config.equipmentId ?? "") : "",
  );
  const [orderAlias, setOrderAlias] = useState(
    initial?.effectType === "equipment_order" ? String(initial.config.orderAlias ?? "") : "",
  );
  const [orderValue, setOrderValue] = useState(
    initial?.effectType === "equipment_order" ? JSON.stringify(initial.config.value ?? "") : "",
  );
  // zone_order
  const [zoZoneId, setZoZoneId] = useState(
    initial?.effectType === "zone_order" ? String(initial.config.zoneId ?? "") : "",
  );
  const [zoOrderKey, setZoOrderKey] = useState(
    initial?.effectType === "zone_order" ? String(initial.config.orderKey ?? "") : "",
  );
  const [zoValue, setZoValue] = useState(
    initial?.effectType === "zone_order" && initial.config.value != null
      ? String(initial.config.value)
      : "",
  );
  // Spec 218 — the modes the selected zone's heaters can take.
  const zoneHeaterModeList = useMemo(() => {
    if (!zoZoneId) return [];
    const scopeIds = new Set(findZoneAndDescendantIds(zoneTree, zoZoneId));
    return zoneHeaterModes(
      equipments
        .filter((eq) => eq.type === "heater" && eq.enabled && scopeIds.has(eq.zoneId))
        .map((eq) => ({ data: eq.dataBindings, orders: eq.orderBindings })),
    ).modes;
  }, [zoZoneId, zoneTree, equipments]);
  // Hide allShuttersStop/allAwningsStop from the picker if the selected
  // zone (+ its subtree, matching the backend's own zone-order scope)
  // contains a shutter/awning that can't really stop mid-travel (e.g.
  // Bubendorff) — assigning that action to a physical button would just
  // fail at press time for that one equipment. See allSupportStop().
  const visibleZoneOrderOptions = useMemo(() => {
    if (!zoZoneId) return ZONE_ORDER_OPTIONS;
    const scopeIds = new Set(findZoneAndDescendantIds(zoneTree, zoZoneId));
    const inScope = equipments.filter((eq) => scopeIds.has(eq.zoneId));
    const shutterStopOk = allSupportStop(inScope.filter((eq) => eq.type === "shutter"));
    const awningStopOk = allSupportStop(inScope.filter((eq) => eq.type === "awning"));
    const windowStopOk = allSupportStop(inScope.filter((eq) => eq.type === "window"));
    return ZONE_ORDER_OPTIONS.filter((opt) => {
      if (opt.key === "allShuttersStop") return shutterStopOk;
      if (opt.key === "allAwningsStop") return awningStopOk;
      if (opt.key === "allWindowsStop") return windowStopOk;
      if (opt.heaterMode) return zoneHeaterModeList.length > 0;
      return true;
    });
  }, [zoZoneId, zoneTree, equipments, zoneHeaterModeList]);
  // recipe_toggle
  const [instanceId, setInstanceId] = useState(
    initial?.effectType === "recipe_toggle" ? String(initial.config.instanceId ?? "") : "",
  );
  const [enabled, setEnabled] = useState(
    initial?.effectType === "recipe_toggle" ? (initial.config.enabled as boolean) !== false : true,
  );

  const canSubmit = () => {
    switch (effectType) {
      case "mode_activate":
        return !!modeId;
      case "mode_toggle":
        return !!modeAId && !!modeBId;
      case "equipment_order":
        return !!targetEquipmentId && !!orderAlias;
      case "recipe_toggle":
        return !!instanceId;
      case "zone_order": {
        if (!zoZoneId || !zoOrderKey) return false;
        const opt = ZONE_ORDER_OPTIONS.find((o) => o.key === zoOrderKey);
        if (opt?.parametric && zoValue === "") return false;
        return true;
      }
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit()) return;
    setSaving(true);
    try {
      let config: Record<string, unknown> = {};
      switch (effectType) {
        case "mode_activate":
          config = { modeId };
          break;
        case "mode_toggle":
          config = { modeAId, modeBId };
          break;
        case "equipment_order": {
          // Only send value when user explicitly chose one (multi-enum or numeric)
          // null → backend auto-resolves from single enum or order default
          let parsedValue: unknown = null;
          if (orderValue !== "") {
            try {
              parsedValue = JSON.parse(orderValue);
            } catch {
              parsedValue = orderValue;
            }
          }
          config = { equipmentId: targetEquipmentId, orderAlias, value: parsedValue || null };
          break;
        }
        case "recipe_toggle":
          config = { instanceId, enabled };
          break;
        case "zone_order": {
          const opt = ZONE_ORDER_OPTIONS.find((o) => o.key === zoOrderKey);
          config = { zoneId: zoZoneId, orderKey: zoOrderKey };
          if (opt?.parametric && zoValue !== "") {
            config.value = opt.heaterMode ? zoValue : Number(zoValue);
          }
          break;
        }
      }
      await onSubmit({ actionValue, effectType, config });
    } finally {
      setSaving(false);
    }
  };

  const selectedEquipment = equipments.find((e) => e.id === targetEquipmentId);
  const selectableOrders = selectedEquipment ? pickableOrders(selectedEquipment) : [];
  const selectedOrder = selectableOrders.find((o) => o.alias === orderAlias);
  const enumVals = selectedOrder?.enumValues ?? [];

  const seg = (active: boolean, pos: "first" | "mid" | "last") => {
    const r = pos === "first" ? "rounded-l-sm" : pos === "last" ? "rounded-r-sm" : "";
    return `inline-flex items-center justify-center px-3 py-1.5 text-caption font-medium transition-all cursor-pointer border border-border-light ${r} ${
      pos !== "first" ? "border-l-0" : ""
    } ${
      active
        ? "bg-primary/10 text-primary border-primary/30 z-10 relative"
        : "text-text-tertiary hover:text-text-secondary hover:bg-border-light/40"
    }`;
  };

  return (
    <div className="bg-background rounded-md p-3 space-y-3 mt-3">
      {/* Action value */}
      <div>
        <label className={FIELD_LABEL}>{t("buttonActions.actionType")}</label>
        {actionValues.length <= 4 ? (
          <div className="inline-flex flex-wrap gap-y-1">
            {actionValues.map((action, i) => (
              <button
                key={action}
                onClick={() => setActionValue(action)}
                className={seg(
                  actionValue === action,
                  i === 0 ? "first" : i === actionValues.length - 1 ? "last" : "mid",
                )}
              >
                {getActionLabel(action)}
              </button>
            ))}
          </div>
        ) : (
          <select
            value={actionValue}
            onChange={(e) => setActionValue(e.target.value)}
            className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
          >
            {actionValues.map((action) => (
              <option key={action} value={action}>
                {getActionLabel(action)}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Effect type selector */}
      <div>
        <label className={FIELD_LABEL}>{t("buttonActions.effectTypeLabel")}</label>
        <select
          value={effectType}
          onChange={(e) => setEffectType(e.target.value as ButtonEffectType)}
          className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
        >
          <option value="mode_activate">{t("buttonActions.effectType.mode_activate")}</option>
          <option value="mode_toggle">{t("buttonActions.effectType.mode_toggle")}</option>
          <option value="equipment_order">{t("buttonActions.effectType.equipment_order")}</option>
          <option value="zone_order">{t("buttonActions.effectType.zone_order")}</option>
          <option value="recipe_toggle">{t("buttonActions.effectType.recipe_toggle")}</option>
        </select>
      </div>

      {/* Config per effect type */}
      {effectType === "mode_activate" && (
        <div>
          <label className={FIELD_LABEL}>{t("modes.title")}</label>
          <select
            value={modeId}
            onChange={(e) => setModeId(e.target.value)}
            className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
          >
            <option value="">{t("common.select")}</option>
            {modes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {effectType === "mode_toggle" && (
        <div className="space-y-2">
          <div>
            <label className={FIELD_LABEL}>Mode A</label>
            <select
              value={modeAId}
              onChange={(e) => setModeAId(e.target.value)}
              className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
            >
              <option value="">{t("common.select")}</option>
              {modes.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={FIELD_LABEL}>Mode B</label>
            <select
              value={modeBId}
              onChange={(e) => setModeBId(e.target.value)}
              className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
            >
              <option value="">{t("common.select")}</option>
              {modes
                .filter((m) => m.id !== modeAId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
      )}

      {effectType === "equipment_order" && (
        <div className="space-y-2">
          <div>
            <label className={FIELD_LABEL}>{t("buttonActions.zone")}</label>
            <select
              value={eqZoneId}
              onChange={(e) => {
                setEqZoneId(e.target.value);
                setTargetEquipmentId("");
                setOrderAlias("");
                setOrderValue("");
              }}
              className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
            >
              <option value="">{t("common.select")}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
          </div>
          {eqZoneId && (
            <div>
              <label className={FIELD_LABEL}>{t("equipments.title")}</label>
              <select
                value={targetEquipmentId}
                onChange={(e) => {
                  const eqId = e.target.value;
                  setTargetEquipmentId(eqId);
                  const eq = equipments.find((x) => x.id === eqId);
                  const orders = eq ? pickableOrders(eq) : [];
                  if (orders.length === 1) {
                    setOrderAlias(orders[0].alias);
                    setOrderValue("");
                  } else {
                    setOrderAlias("");
                    setOrderValue("");
                  }
                }}
                className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
              >
                <option value="">{t("common.select")}</option>
                {equipments
                  .filter((eq) => eq.zoneId === eqZoneId && pickableOrders(eq).length > 0)
                  .map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {selectedEquipment && (
            <>
              {/* Command: hidden if single order (auto-selected), select if 2+ */}
              {selectableOrders.length > 1 && (
                <div>
                  <label className={FIELD_LABEL}>{t("modes.form.orderAlias")}</label>
                  <select
                    value={orderAlias}
                    onChange={(e) => {
                      const alias = e.target.value;
                      setOrderAlias(alias);
                      // Pre-select value if single enum
                      setOrderValue("");
                    }}
                    className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
                  >
                    <option value="">{t("common.select")}</option>
                    {selectableOrders.map((o) => (
                      <option key={o.alias} value={o.alias}>
                        {o.alias}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {/* Value: select for 2+ enums, number input for numeric, hidden for single enum (auto-resolved) */}
              {enumVals.length > 1 ? (
                <div>
                  <label className={FIELD_LABEL}>{t("modes.form.actionValuePlaceholder")}</label>
                  <select
                    value={orderValue}
                    onChange={(e) => setOrderValue(e.target.value)}
                    className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
                  >
                    <option value="">{t("common.select")}</option>
                    {enumVals.map((v) => (
                      <option key={v} value={JSON.stringify(v)}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              ) : selectedOrder?.type === "number" ? (
                <div>
                  <label className={FIELD_LABEL}>
                    {t("modes.form.actionValuePlaceholder")}
                    {selectedOrder.min != null && selectedOrder.max != null && (
                      <span className="ml-1 font-normal">
                        ({selectedOrder.min}–{selectedOrder.max})
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    value={orderValue}
                    onChange={(e) => setOrderValue(e.target.value)}
                    min={selectedOrder.min}
                    max={selectedOrder.max}
                    className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
                  />
                </div>
              ) : null}
            </>
          )}
        </div>
      )}

      {effectType === "recipe_toggle" && (
        <div className="space-y-2">
          <div>
            <label className={FIELD_LABEL}>{t("recipes.title")}</label>
            <select
              value={instanceId}
              onChange={(e) => setInstanceId(e.target.value)}
              className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
            >
              <option value="">{t("common.select")}</option>
              {instances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.recipeId}
                </option>
              ))}
            </select>
          </div>
          {instanceId && (
            <div className="inline-flex">
              <button onClick={() => setEnabled(true)} className={seg(enabled, "first")}>
                {t("common.on")}
              </button>
              <button onClick={() => setEnabled(false)} className={seg(!enabled, "last")}>
                {t("common.off")}
              </button>
            </div>
          )}
        </div>
      )}

      {effectType === "zone_order" && (
        <div className="space-y-2">
          <div>
            <label className={FIELD_LABEL}>{t("buttonActions.zone")}</label>
            <select
              value={zoZoneId}
              onChange={(e) => {
                setZoZoneId(e.target.value);
                // A heater mode from the previous zone may not exist in this one.
                if (ZONE_ORDER_OPTIONS.find((o) => o.key === zoOrderKey)?.heaterMode)
                  setZoValue("");
              }}
              className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
            >
              <option value="">{t("common.select")}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
          </div>
          {zoZoneId && (
            <div>
              <label className={FIELD_LABEL}>{t("buttonActions.zoneOrderLabel")}</label>
              <select
                value={zoOrderKey}
                onChange={(e) => {
                  setZoOrderKey(e.target.value);
                  setZoValue("");
                }}
                className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
              >
                <option value="">{t("common.select")}</option>
                {visibleZoneOrderOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {t(`buttonActions.zoneOrder.${opt.key}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {zoOrderKey && ZONE_ORDER_OPTIONS.find((o) => o.key === zoOrderKey)?.heaterMode && (
            <div>
              <label className={FIELD_LABEL}>{t("controls.heater.mode")}</label>
              <select
                value={zoValue}
                onChange={(e) => setZoValue(e.target.value)}
                className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
              >
                <option value="">{t("common.select")}</option>
                {zoneHeaterModeList.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(heaterModeKey(mode))}
                  </option>
                ))}
              </select>
            </div>
          )}
          {zoOrderKey &&
            !ZONE_ORDER_OPTIONS.find((o) => o.key === zoOrderKey)?.heaterMode &&
            ZONE_ORDER_OPTIONS.find((o) => o.key === zoOrderKey)?.parametric && (
              <div>
                <label className={FIELD_LABEL}>{t("modes.form.actionValuePlaceholder")}</label>
                <input
                  type="number"
                  value={zoValue}
                  onChange={(e) => setZoValue(e.target.value)}
                  className="w-full px-3 py-1.5 text-small border border-border bg-surface rounded-sm text-text"
                />
              </div>
            )}
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-2">
        <button onClick={handleSubmit} disabled={!canSubmit() || saving} className={btnPrimary}>
          {saving ? t("common.saving") : initial ? t("common.save") : t("common.add")}
        </button>
        <button onClick={onCancel} className={btnSecondary}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
