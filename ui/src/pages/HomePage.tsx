import { useEffect, useMemo, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useNavigate } from "react-router-dom";
import { Loader2, Home, ChevronRight, Plus, X, Layers, DoorOpen, History } from "lucide-react";
import { useZones } from "../store/useZones";
import { useEquipments } from "../store/useEquipments";
import { useAuth } from "../store/useAuth";
import { useZoneAggregation } from "../store/useZoneAggregation";
import { useUiState } from "../store/useUiState";
import { useRecipes } from "../store/useRecipes";
import { useModes } from "../store/useModes";
import { Panel } from "../components/home/Panel";
import { executeZoneOrder, getHistoryStatus } from "../api";
import { ZoneEquipmentsView } from "../components/home/ZoneEquipmentsView";
import { ZoneAggregationPills } from "../components/home/ZoneAggregationPills";
import { useZoneHistoryGroups } from "../components/history/useZoneHistoryGroups";
import { ZoneHeroLead } from "../components/home/ZoneHeroLead";
import { ZoneCommands, type ZoneOrder } from "../components/home/ZoneCommands";
import { zoneHeaterModes, type PilotWireMode } from "../lib/heater-contract";
import { ZoneRecipesSection } from "../components/recipes/ZoneRecipesSection";
import { ZoneModesSection } from "../components/home/ZoneModesSection";
import { AnnexRecipesSection } from "../components/annexes/AnnexRecipesSection";
import { useAnnexes } from "../store/useAnnexes";
import { annexInstancesOfZone } from "../lib/annex-automations";
import { ActivityPanel } from "../components/zones/ActivityPanel";
import { EquipmentForm } from "../components/equipments/EquipmentForm";
import { autoCreateBindings } from "../components/equipments/bindingUtils";
import {
  buildBoundOrderKeysByDevice,
  buildBoundDataKeysByDevice,
  allSupportStop,
} from "../lib/binding-utils";
import { useWsSubscription } from "../hooks/useWsSubscription";
import type { EquipmentType, ZoneWithChildren } from "../types";

export function HomePage() {
  useWsSubscription(["zones", "equipments", "modes", "recipes", "activity"]);
  const { t } = useTranslation();
  const { zoneId } = useParams();
  const navigate = useNavigate();
  const tree = useZones((s) => s.tree);
  const zonesLoading = useZones((s) => s.loading);
  const fetchZones = useZones((s) => s.fetchZones);
  const equipments = useEquipments((s) => s.equipments);
  const equipmentsLoading = useEquipments((s) => s.loading);
  const fetchEquipments = useEquipments((s) => s.fetchEquipments);
  const executeOrder = useEquipments((s) => s.executeOrder);
  const createEquipment = useEquipments((s) => s.createEquipment);
  const user = useAuth((s) => s.user);
  const isAdmin = user?.role === "admin";
  const aggregationData = useZoneAggregation((s) => s.data);
  const fetchAggregation = useZoneAggregation((s) => s.fetchAggregation);
  const [showEquipmentForm, setShowEquipmentForm] = useState(false);

  // Check if history (InfluxDB) is enabled — used for sparklines
  const [historyEnabled, setHistoryEnabled] = useState(false);
  // Spec 232 — the History button shows when the room has a series of its own.
  const historyGroups = useZoneHistoryGroups(zoneId, historyEnabled);

  useEffect(() => {
    fetchZones();
    fetchEquipments();
    fetchAggregation();
    getHistoryStatus()
      .then((s) => setHistoryEnabled(s.enabled && s.connected))
      .catch(() => setHistoryEnabled(false));
  }, [fetchZones, fetchEquipments, fetchAggregation]);

  // If no zoneId in URL, redirect to first zone
  useEffect(() => {
    if (!zoneId && !zonesLoading && tree.length > 0) {
      const firstZone = getFirstLeafZone(tree);
      if (firstZone) {
        navigate(`/home/${firstZone.id}`, { replace: true });
      }
    }
  }, [zoneId, zonesLoading, tree, navigate]);

  // Find the current zone in tree
  const currentZone = useMemo(() => {
    if (!zoneId) return null;
    return findZoneById(tree, zoneId);
  }, [tree, zoneId]);

  // Filter equipments for this zone
  const zoneEquipments = useMemo(() => {
    if (!zoneId) return [];
    return equipments.filter((eq) => eq.zoneId === zoneId);
  }, [equipments, zoneId]);

  const aggData = zoneId ? aggregationData[zoneId] : undefined;

  // The Comportements lid counts what its body lists: the zone's recipes, plus
  // the modes configured for it where the modes slice is shown (admin only),
  // plus, on an annex's zone, the recipes that run on its box (spec 230).
  const recipeInstances = useRecipes((s) => s.instances);
  const modes = useModes((s) => s.modes);
  const zoneAnnexId = currentZone?.annexId;
  const annexAutomations = useAnnexes((s) =>
    zoneAnnexId ? s.automations[zoneAnnexId] : undefined,
  );
  const annexGraftedZoneId = useAnnexes((s) => s.annexes.find((a) => a.id === zoneAnnexId)?.zoneId);
  const behaviorCount = useMemo(() => {
    if (!zoneId) return undefined;
    const recipes = recipeInstances.filter((inst) => inst.params.zone === zoneId).length;
    const zoneModes = isAdmin
      ? modes.filter((m) => m.impacts.some((imp) => imp.zoneId === zoneId)).length
      : 0;
    const onBox = annexInstancesOfZone(annexAutomations, zoneId, annexGraftedZoneId).length;
    const total = recipes + zoneModes + onBox;
    return total > 0 ? total : undefined;
  }, [recipeInstances, modes, zoneId, isAdmin, annexAutomations, annexGraftedZoneId]);

  // Bulk zone commands (allShuttersOpen/Stop/Close) act on the whole subtree
  // (see collectZoneAndDescendantIds) — the Stop button must be hidden if
  // any shutter in that scope can't really stop mid-travel (e.g. Bubendorff).
  const hasStoppableShutters = useMemo(() => {
    if (!currentZone) return true;
    const scopeIds = new Set(collectZoneAndDescendantIds(currentZone));
    const shutters = equipments.filter((eq) => eq.type === "shutter" && scopeIds.has(eq.zoneId));
    return allSupportStop(shutters);
  }, [currentZone, equipments]);

  // Spec 218 — the heater mode menu covers the same subtree as the zone order.
  const heaterModes = useMemo(() => {
    if (!currentZone) return { modes: [], common: null };
    const scopeIds = new Set(collectZoneAndDescendantIds(currentZone));
    return zoneHeaterModes(
      equipments
        .filter((eq) => eq.type === "heater" && eq.enabled && scopeIds.has(eq.zoneId))
        .map((eq) => ({ data: eq.dataBindings, orders: eq.orderBindings })),
    );
  }, [currentZone, equipments]);
  const [commandLoading, setCommandLoading] = useState<ZoneOrder | null>(null);

  const handleZoneCommand = useCallback(
    async (orderKey: ZoneOrder, value?: PilotWireMode) => {
      if (!zoneId) return;
      setCommandLoading(orderKey);
      try {
        await executeZoneOrder(zoneId, orderKey, value);
      } catch {
        // Silently handle — the user sees the result via live updates
      } finally {
        setCommandLoading(null);
      }
    },
    [zoneId],
  );

  const drawerOpen = useUiState((s) => s.zoneDrawerOpen);
  const closeDrawer = useUiState((s) => s.closeZoneDrawer);

  const loading = zonesLoading || equipmentsLoading;

  // No zone ID and no zones exist
  if (!zoneId && !zonesLoading && tree.length === 0) {
    return <NoZonesState />;
  }

  // Loading
  if (loading && !currentZone) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={24} className="animate-spin text-text-tertiary" />
      </div>
    );
  }

  // Zone not found (may have been deleted)
  if (zoneId && !currentZone && !zonesLoading) {
    return <ZoneNotFound />;
  }

  if (!currentZone) return null;

  return (
    <div className="p-4 sm:p-6">
      {/* Mobile zone drawer (drawer state shared with AppLayout topbar burger via useUiState) */}
      {drawerOpen && (
        <MobileZoneDrawer
          tree={tree}
          currentZoneId={zoneId}
          onSelect={(id) => {
            navigate(`/home/${id}`);
            closeDrawer();
          }}
          onClose={closeDrawer}
        />
      )}

      {/* Zone header — lead from 640 px, h1 from 1024 px: below lg the compact top
          bar already names the zone, and the zone tree opens from its burger (spec
          196, decision pr1-tablette). */}
      <div className="hidden sm:block max-w-[1200px] mb-3">
        <div className="hidden lg:flex items-center gap-3">
          <h1 className="flex-1 min-w-0">{currentZone.name}</h1>
          {historyGroups.size > 0 && (
            <button
              type="button"
              onClick={() => navigate(`/home/${zoneId}/history`)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-sm border border-border bg-surface text-small text-text hover:bg-border-light cursor-pointer"
            >
              <History size={16} strokeWidth={1.5} />
              {t("roomHistory.pageTitle")}
            </button>
          )}
        </div>
        <ZoneHeroLead zone={currentZone} aggData={aggData} />
      </div>

      {/* Strip pills + zone commands — visible on both mobile and desktop */}
      <div className="max-w-[1200px] mb-5">
        {zoneId && aggregationData[zoneId] && (
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <ZoneAggregationPills
                data={aggregationData[zoneId]}
                zoneId={zoneId}
                historyEnabled={historyEnabled}
              />
            </div>
            {/* Below lg the title lives in the top bar: the History button is an icon here. */}
            {historyGroups.size > 0 && (
              <button
                type="button"
                onClick={() => navigate(`/home/${zoneId}/history`)}
                aria-label={t("roomHistory.pageTitle")}
                title={t("roomHistory.pageTitle")}
                className="lg:hidden w-9 h-9 flex-shrink-0 flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:bg-border-light cursor-pointer"
              >
                <History size={18} strokeWidth={1.5} />
              </button>
            )}
          </div>
        )}
        {((aggData && (aggData.lightsTotal > 0 || aggData.shuttersTotal > 0)) ||
          heaterModes.modes.length > 0) && (
          <div className="mt-3">
            <ZoneCommands
              hasLights={(aggData?.lightsTotal ?? 0) > 0}
              hasShutters={(aggData?.shuttersTotal ?? 0) > 0}
              hasStoppableShutters={hasStoppableShutters}
              heaterModes={heaterModes.modes}
              heaterCommonMode={heaterModes.common}
              loading={commandLoading}
              onCommand={handleZoneCommand}
            />
          </div>
        )}
      </div>

      {/* Sections: Equipments (left) + Behaviors (right) — 2-col on desktop, stacked on mobile (spec 100).
          min-w-0 on each column prevents intrinsic content (long recipe descriptions, etc.) from
          overriding the 1.5fr/1fr ratio. */}
      <div className="max-w-[1200px] grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] items-start gap-6">
        {/* Left column — Équipements */}
        <Panel
          title={t("equipments.title")}
          count={zoneEquipments.length > 0 ? zoneEquipments.length : undefined}
          headerRight={
            // Spec 230 — an annex's room takes no equipment of Sowel's.
            isAdmin && !currentZone.annexId ? (
              <button
                type="button"
                onClick={() => setShowEquipmentForm(true)}
                className="w-8 h-8 inline-flex items-center justify-center rounded-sm border border-border bg-surface text-text-secondary hover:text-primary hover:border-primary transition-colors duration-150"
                title={t("equipments.createEquipment")}
                aria-label={t("equipments.createEquipment")}
              >
                <Plus size={16} strokeWidth={1.5} />
              </button>
            ) : undefined
          }
        >
          <ZoneEquipmentsView
            zoneName={currentZone.name}
            equipments={zoneEquipments}
            onExecuteOrder={executeOrder}
            onAdd={isAdmin && !currentZone.annexId ? () => setShowEquipmentForm(true) : undefined}
          />
        </Panel>

        {/* Right column — Comportements + future Activity feed (spec 101 slot) */}
        <div className="space-y-6 min-w-0">
          {zoneId && (
            <Panel title={t("behaviors.title")} count={behaviorCount}>
              {/* Configuring a zone's mode impacts is admin-only (activation is not, see #912);
                  hide the whole management block from standard users. Recipes
                  stay visible read-only, gated per-button inside the section. */}
              {isAdmin && <ZoneModesSection zoneId={zoneId} />}
              <ZoneRecipesSection zoneId={zoneId} zoneName={currentZone.name} />
              {/* Spec 230 (FR12) — what runs on the annex's box, read-only. */}
              {currentZone.annexId && (
                <AnnexRecipesSection zoneId={zoneId} annexId={currentZone.annexId} />
              )}
            </Panel>
          )}
          {zoneId && <ActivityPanel zoneId={zoneId} />}
        </div>
      </div>

      {showEquipmentForm && zoneId && (
        <EquipmentForm
          title={t("equipments.createEquipment")}
          defaultZoneId={zoneId}
          zones={tree}
          excludeTypes={(() => {
            const exclude = new Set<EquipmentType>();
            if (equipments.some((eq) => eq.type === "main_energy_meter"))
              exclude.add("main_energy_meter");
            if (equipments.some((eq) => eq.type === "energy_production_meter"))
              exclude.add("energy_production_meter");
            return exclude;
          })()}
          boundOrderKeysByDevice={buildBoundOrderKeysByDevice(equipments)}
          boundDataKeysByDevice={buildBoundDataKeysByDevice(equipments)}
          onSubmit={async (data) => {
            const equipment = await createEquipment({
              name: data.name,
              type: data.type,
              zoneId: data.zoneId,
            });
            if (data.selectedDeviceIds.length > 0) {
              await autoCreateBindings(
                equipment.id,
                data.selectedDeviceIds,
                data.type,
                data.candidateByDevice,
              );
              await fetchEquipments();
            }
          }}
          onClose={() => setShowEquipmentForm(false)}
        />
      )}
    </div>
  );
}

function NoZonesState() {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="w-16 h-16 rounded-full bg-border-light flex items-center justify-center mb-4">
        <Home size={28} strokeWidth={1.5} className="text-text-tertiary" />
      </div>
      <h3 className="text-lead font-medium text-text mb-1">{t("home.welcome")}</h3>
      <p className="text-small text-text-secondary max-w-[320px]">{t("home.noZones")}</p>
    </div>
  );
}

function ZoneNotFound() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="w-16 h-16 rounded-full bg-error/10 flex items-center justify-center mb-4">
        <Home size={28} strokeWidth={1.5} className="text-error" />
      </div>
      <h3 className="text-lead font-medium text-text mb-1">{t("home.zoneNotFound")}</h3>
      <p className="text-small text-text-secondary max-w-[320px] mb-4">{t("home.zoneDeleted")}</p>
      <button
        onClick={() => navigate("/home")}
        className="px-4 py-2 bg-primary-fill text-white text-small font-medium rounded-sm hover:bg-primary-fill-hover transition-colors duration-150"
      >
        {t("home.backToHome")}
      </button>
    </div>
  );
}

function MobileZoneDrawer({
  tree,
  currentZoneId,
  onSelect,
  onClose,
}: {
  tree: ZoneWithChildren[];
  currentZoneId: string | undefined;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/30" onClick={onClose} />
      {/* Drawer panel */}
      <div className="fixed inset-y-0 left-0 w-[280px] bg-surface border-r border-border shadow-lg animate-slide-left overflow-y-auto">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Home size={18} strokeWidth={1.5} className="text-primary" />
            <span className="text-lead font-semibold text-text">{t("nav.maison")}</span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-sm text-text-tertiary hover:text-text-secondary hover:bg-border-light transition-colors"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <nav className="py-2">
          {tree.map((zone) => (
            <ZoneTreeItem
              key={zone.id}
              zone={zone}
              currentZoneId={currentZoneId}
              onSelect={onSelect}
              depth={0}
            />
          ))}
        </nav>
      </div>
    </div>
  );
}

function ZoneTreeItem({
  zone,
  currentZoneId,
  onSelect,
  depth,
}: {
  zone: ZoneWithChildren;
  currentZoneId: string | undefined;
  onSelect: (id: string) => void;
  depth: number;
}) {
  const isActive = zone.id === currentZoneId;
  const hasChildren = zone.children.length > 0;
  const [expanded, setExpanded] = useState(true);
  const Icon = hasChildren ? Layers : DoorOpen;

  return (
    <div>
      <button
        onClick={() => {
          if (hasChildren) {
            setExpanded(!expanded);
          }
          onSelect(zone.id);
        }}
        className={`w-full flex items-center gap-2 px-4 py-2.5 text-left transition-colors ${
          isActive ? "bg-primary/8 text-primary font-medium" : "text-text hover:bg-border-light"
        }`}
        style={{ paddingLeft: `${16 + depth * 16}px` }}
      >
        {hasChildren && (
          <ChevronRight
            size={14}
            strokeWidth={2}
            className={`text-text-tertiary transition-transform duration-200 flex-shrink-0 ${expanded ? "rotate-90" : ""}`}
          />
        )}
        {!hasChildren && <span className="w-[14px] flex-shrink-0" />}
        <Icon
          size={16}
          strokeWidth={1.5}
          className={isActive ? "text-primary" : "text-text-tertiary"}
        />
        <span className="text-body truncate">{zone.name}</span>
      </button>
      {hasChildren && expanded && (
        <div>
          {zone.children.map((child) => (
            <ZoneTreeItem
              key={child.id}
              zone={child}
              currentZoneId={currentZoneId}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function findZoneById(zones: ZoneWithChildren[], id: string): ZoneWithChildren | null {
  for (const zone of zones) {
    if (zone.id === id) return zone;
    const found = findZoneById(zone.children, id);
    if (found) return found;
  }
  return null;
}

/** Zone ids reachable from `zone` itself plus every descendant, matching
 *  the backend's own `zoneManager.getDescendantIds` scope used by
 *  POST /zones/:id/orders/:orderKey — the bulk zone commands act on the
 *  whole subtree, not just the exact zone. */
function collectZoneAndDescendantIds(zone: ZoneWithChildren): string[] {
  const ids = [zone.id];
  const walk = (z: ZoneWithChildren) => {
    for (const child of z.children ?? []) {
      ids.push(child.id);
      walk(child);
    }
  };
  walk(zone);
  return ids;
}

function getFirstLeafZone(zones: ZoneWithChildren[]): ZoneWithChildren | null {
  if (zones.length === 0) return null;
  return zones[0];
}
