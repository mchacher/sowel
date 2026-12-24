import { useMemo } from "react";
import { Camera, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CameraCard } from "../components/cameras/CameraCard";
import { PageHeader } from "../components/layout/PageHeader";
import { useWsSubscription } from "../hooks/useWsSubscription";
import { listCameras } from "../lib/cameras";
import { useEquipments } from "../store/useEquipments";
import { useZones } from "../store/useZones";

/**
 * Spec 248: every camera of the house in one place. A shortcut: each camera
 * stays an equipment of its room. AppLayout loads the equipments and zones.
 */
export function CamerasPage() {
  useWsSubscription(["equipments", "zones"]);
  const { t } = useTranslation();
  const equipments = useEquipments((s) => s.equipments);
  const loading = useEquipments((s) => s.loading);
  const error = useEquipments((s) => s.error);
  const tree = useZones((s) => s.tree);
  const cameras = useMemo(() => listCameras(equipments, tree), [equipments, tree]);

  return (
    <div className="p-4 sm:p-6">
      <PageHeader title={t("nav.cameras")} className="mb-6 max-lg:mb-0" />
      {cameras.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3 lg:gap-4">
          {cameras.map(({ camera, room }) => (
            <CameraCard key={camera.id} camera={camera} room={room} />
          ))}
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 size={24} className="animate-spin text-text-tertiary" />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-16 h-16 rounded-full bg-border-light flex items-center justify-center mb-4">
            <Camera size={28} strokeWidth={1.5} className="text-text-tertiary" />
          </div>
          <h2 className="text-lead font-medium text-text mb-1">
            {t(error ? "equipments.error.title" : "cameras.empty.title")}
          </h2>
          <p className="text-small text-text-secondary max-w-[320px]">
            {error ?? t("cameras.empty.message")}
          </p>
        </div>
      )}
    </div>
  );
}
