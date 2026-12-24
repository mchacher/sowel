import { useState } from "react";
import { Camera, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { EquipmentWithDetails } from "../../types";
import { useCameraSnapshot } from "../../hooks/useCameraSnapshot";
import { isMonitoringOff } from "../../lib/cameras";
import { equipmentLinkState } from "../../lib/equipment-origin";
import { useEquipments } from "../../store/useEquipments";
import { useAnnexOrders } from "../annexes/useAnnexOrders";
import { apiErrorText } from "../../lib/api-error";
import { RelativeTime } from "../RelativeTime";
import { Switch } from "../ui/Switch";
import { CameraMonitoringState } from "./CameraMonitoringState";
import { CameraLastPicture } from "./CameraLastPicture";
import { CameraOffNotice } from "./CameraOffNotice";
import { useCameraMonitoring } from "./useCameraMonitoring";

const REFRESH_MS = 30_000;

/** One camera of the Cameras page (spec 248): its picture opens its own page. */
export function CameraCard({
  camera,
  room,
}: {
  camera: EquipmentWithDetails;
  room: string | null;
}) {
  const { t } = useTranslation();
  const executeOrder = useEquipments((s) => s.executeOrder);
  const annexOrders = useAnnexOrders(camera, (alias, value) =>
    executeOrder(camera.id, alias, value),
  );
  const [failure, setFailure] = useState<string | null>(null);

  const monitoring = camera.dataBindings.find((b) => b.category === "camera_monitoring");
  const monitoringOrder = camera.orderBindings.find((o) => o.category === "set_camera_monitoring");
  const hasSnapshot = camera.dataBindings.some((b) => b.category === "camera_snapshot_url");
  const off = isMonitoringOff(camera);
  const { url, takenAt, last, error } = useCameraSnapshot(camera.id, hasSnapshot, REFRESH_MS, !off);

  const setMonitoring = async (on: boolean) => {
    if (!monitoringOrder) return;
    setFailure(null);
    try {
      await annexOrders.exec(monitoringOrder.alias, on);
    } catch (err) {
      setFailure(apiErrorText(err, t));
      throw err;
    }
  };
  const state = useCameraMonitoring(monitoring?.value, setMonitoring);
  // An annex's camera words its own refusals (spec 230).
  const note =
    (camera.annexId ? annexOrders.note : failure) ??
    (state.unconfirmed ? t("cameras.monitoring.unconfirmed") : null);

  return (
    <article className="card overflow-hidden">
      <Link
        to={`/equipments/${camera.id}`}
        state={equipmentLinkState(t("nav.cameras"), "/cameras")}
        aria-label={camera.name}
        className="relative flex aspect-video items-center justify-center bg-black"
      >
        {off ? (
          <CameraOffNotice last={last} />
        ) : url ? (
          <>
            <img src={url} alt="" className="w-full h-full object-cover" />
            <span className="absolute left-2.5 bottom-2.5 rounded-full bg-black/65 px-2 py-0.5 text-micro text-white tabular-nums">
              <RelativeTime iso={takenAt} />
            </span>
          </>
        ) : error ? (
          <span className="flex flex-col items-center gap-2 text-small font-medium text-white">
            <WifiOff size={28} strokeWidth={1.5} className="text-error" />
            {t("cameras.snapshot.error")}
          </span>
        ) : last ? (
          <CameraLastPicture src={last} />
        ) : (
          <Camera size={28} strokeWidth={1.5} className="text-white/40" />
        )}
      </Link>
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <div className="min-w-0">
          <h2 className="text-body font-semibold text-text truncate">{camera.name}</h2>
          {monitoringOrder ? (
            <p className="text-caption">
              <CameraMonitoringState monitoring={state} />
            </p>
          ) : (
            room && <p className="text-caption text-text-secondary truncate">{room}</p>
          )}
        </div>
        {monitoringOrder && (
          <Switch
            checked={state.on}
            onChange={state.toggle}
            label={`${camera.name}, ${t(state.known ? "cameras.monitoring.label" : "cameras.monitoring.unknown")}`}
          />
        )}
      </div>
      {note && (
        <p role="status" className="px-3 pb-2.5 text-caption text-warning-ink">
          {note}
        </p>
      )}
    </article>
  );
}
