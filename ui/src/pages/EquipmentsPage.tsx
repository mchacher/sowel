import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { updateEquipment } from "../api";
import { useEquipments } from "../store/useEquipments";
import { useZones } from "../store/useZones";
import { useAuth } from "../store/useAuth";
import { EquipmentCard } from "../components/equipments/EquipmentCard";
import { EquipmentForm } from "../components/equipments/EquipmentForm";
import { Box, Loader2, Search, X } from "lucide-react";
import type { EquipmentType, EquipmentWithDetails } from "../types";
import { autoCreateBindings } from "../components/equipments/bindingUtils";
import { buildBoundOrderKeysByDevice, buildBoundDataKeysByDevice } from "../lib/binding-utils";
import { flattenZonesWithPath, groupEquipmentsByZone, ZONE_PATH_SEPARATOR } from "../lib/zone-path";
import { useWsSubscription } from "../hooks/useWsSubscription";
import { PageHeader, PageAddButton } from "../components/layout/PageHeader";
import { btnSecondary } from "../components/ui/buttons";

export function EquipmentsPage() {
  useWsSubscription(["equipments"]);
  const { t } = useTranslation();
  const equipments = useEquipments((s) => s.equipments);
  const loading = useEquipments((s) => s.loading);
  const error = useEquipments((s) => s.error);
  const fetchEquipments = useEquipments((s) => s.fetchEquipments);
  const createEquipment = useEquipments((s) => s.createEquipment);
  const executeOrder = useEquipments((s) => s.executeOrder);
  const tree = useZones((s) => s.tree);
  const fetchZones = useZones((s) => s.fetchZones);
  const isAdmin = useAuth((s) => s.user?.role === "admin");

  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    fetchEquipments();
    fetchZones();
  }, [fetchEquipments, fetchZones]);

  const filtered = filter
    ? equipments.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase()))
    : equipments;

  // Group by zone id — not by name, which merges homonym zones (spec 142).
  const zoneOptions = useMemo(() => flattenZonesWithPath(tree), [tree]);
  const byZone = groupEquipmentsByZone(filtered, zoneOptions);

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title={t("equipments.title")}
        actions={
          <>
            {/* Filter */}
            {equipments.length > 0 && (
              <div className="relative flex-1 sm:flex-none">
                <Search
                  size={14}
                  strokeWidth={1.5}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary pointer-events-none"
                />
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t("equipments.filterPlaceholder")}
                  className="w-full sm:w-[180px] pl-8 pr-8 py-1.5 text-small border border-border bg-surface rounded-sm outline-none placeholder:text-text-tertiary focus:border-primary transition-colors duration-150"
                />
                {filter && (
                  <button
                    onClick={() => setFilter("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-text-tertiary hover:text-text-secondary"
                  >
                    <X size={14} strokeWidth={1.5} />
                  </button>
                )}
              </div>
            )}

            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-sm bg-primary-light text-primary">
              <Box size={16} strokeWidth={1.5} />
              <span className="text-small font-medium">
                {filter ? `${filtered.length}/${equipments.length}` : equipments.length}
              </span>
            </div>

            {isAdmin && (
              <PageAddButton
                label={t("equipments.addEquipment")}
                onClick={() => setShowForm(true)}
              />
            )}
          </>
        }
      />

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-text-tertiary" />
        </div>
      ) : error ? (
        <ErrorState error={error} />
      ) : equipments.length === 0 ? (
        <EmptyState onAdd={() => setShowForm(true)} canCreate={isAdmin} />
      ) : (
        <div className="space-y-6">
          {byZone.map(({ zone, equipments: zoneEquipments }) => (
            <div key={zone?.id ?? "orphans"}>
              <ZoneHeading chain={zone?.chain} />
              <div className="space-y-1.5">
                {zoneEquipments.map((eq) => (
                  <EquipmentCard key={eq.id} equipment={eq} onExecuteOrder={executeOrder} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create equipment modal */}
      {showForm && (
        <EquipmentForm
          title={t("equipments.createEquipment")}
          zones={tree}
          excludeTypes={singletonExcludeTypes(equipments)}
          boundOrderKeysByDevice={buildBoundOrderKeysByDevice(equipments)}
          boundDataKeysByDevice={buildBoundDataKeysByDevice(equipments)}
          onSubmit={async (data) => {
            const equipment = await createEquipment({
              name: data.name,
              type: data.type,
              zoneId: data.zoneId,
            });

            // Auto-create bindings for selected devices
            if (data.selectedDeviceIds.length > 0) {
              await autoCreateBindings(
                equipment.id,
                data.selectedDeviceIds,
                data.type,
                data.candidateByDevice,
              );
              // The camera exists by now: a failure here must not keep the form open,
              // a second press would create another one. Its page has the switch.
              if (data.notifyDetections)
                await updateEquipment(equipment.id, { cameraNotify: {} }).catch(() => {});
              await fetchEquipments();
            }
          }}
          onClose={() => setShowForm(false)}
        />
      )}
    </div>
  );
}

/** Singleton equipment types — only one instance allowed. */
const SINGLETON_TYPES: EquipmentType[] = ["main_energy_meter", "energy_production_meter"];

function singletonExcludeTypes(equipments: EquipmentWithDetails[]): Set<EquipmentType> {
  const exclude = new Set<EquipmentType>();
  for (const t of SINGLETON_TYPES) {
    if (equipments.some((eq) => eq.type === t)) exclude.add(t);
  }
  return exclude;
}

/**
 * Group heading spelling out where the zone actually is: ancestors muted, the
 * zone's own name carrying the emphasis. A flat list has no shape to lean on,
 * so two rooms sharing a name are only told apart by the path — and the full
 * path fits here, unlike in the compact pickers of spec 139.
 */
function ZoneHeading({ chain }: { chain?: string[] }) {
  const { t } = useTranslation();
  const ancestors = chain?.slice(0, -1) ?? [];
  const name = chain?.[chain.length - 1] ?? t("dashboard.unknownZone");

  return (
    <h3 className="text-lead font-semibold text-text mb-2">
      {ancestors.length > 0 && (
        <span className="font-normal text-text-tertiary">
          {ancestors.join(ZONE_PATH_SEPARATOR)}
          {ZONE_PATH_SEPARATOR}
        </span>
      )}
      {/* The path may wrap; the zone's own name must not be split across lines
          — it is what the reader is looking for. */}
      <span className="whitespace-nowrap">{name}</span>
    </h3>
  );
}

function EmptyState({ onAdd, canCreate }: { onAdd: () => void; canCreate: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="w-16 h-16 rounded-full bg-primary-light flex items-center justify-center mb-4">
        <Box size={28} strokeWidth={1.5} className="text-primary" />
      </div>
      <h3 className="text-lead font-medium text-text mb-1">{t("equipments.empty.title")}</h3>
      <p className="text-small text-text-secondary max-w-[320px] mb-4">
        {t("equipments.empty.message")}
      </p>
      {canCreate && (
        <button onClick={onAdd} className={btnSecondary}>
          {t("equipments.createEquipment")}
        </button>
      )}
    </div>
  );
}

function ErrorState({ error }: { error: string }) {
  const { t } = useTranslation();
  const fetchEquipments = useEquipments((s) => s.fetchEquipments);

  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="w-16 h-16 rounded-full bg-error/10 flex items-center justify-center mb-4">
        <Box size={28} strokeWidth={1.5} className="text-error" />
      </div>
      <h3 className="text-lead font-medium text-text mb-1">{t("equipments.error.title")}</h3>
      <p className="text-small text-text-secondary max-w-[320px] mb-4">{error}</p>
      <button onClick={() => fetchEquipments()} className={btnSecondary}>
        {t("common.retry")}
      </button>
    </div>
  );
}
