import { Camera } from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { useCameraSnapshot } from "../../hooks/useCameraSnapshot";
import { isMonitoringOff } from "../../lib/cameras";
import { CameraLastPicture } from "./CameraLastPicture";
import { CameraOffNotice } from "./CameraOffNotice";

/** A dashboard tile stays open for hours: gentler than the Cameras page. */
const REFRESH_MS = 60_000;

/** A camera's view filling a dashboard tile: its picture, or its last one blurred when off. */
export function CameraPicture({ camera }: { camera: EquipmentWithDetails }) {
  const hasSnapshot = camera.dataBindings.some((b) => b.category === "camera_snapshot_url");
  const off = isMonitoringOff(camera);
  const { url, last, error } = useCameraSnapshot(camera.id, hasSnapshot, REFRESH_MS, !off, 480);
  return (
    <span className="flex w-full h-full items-center justify-center overflow-hidden rounded-sm bg-black">
      {off ? (
        <CameraOffNotice compact last={last} />
      ) : url ? (
        <img src={url} alt="" className="w-full h-full object-cover" />
      ) : last && !error ? (
        <CameraLastPicture src={last} compact />
      ) : (
        <Camera size={28} strokeWidth={1.5} className="text-white/40" />
      )}
    </span>
  );
}
