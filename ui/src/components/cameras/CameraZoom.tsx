import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import { overlayButton } from "./CameraMoveArrows";

interface CameraZoomProps {
  /** The digital zoom level; null when the camera zooms by itself (it knows its level). */
  level: number | null;
  canOut: boolean;
  canIn: boolean;
  busy: boolean;
  onZoom: (step: 1 | -1) => void;
}

/** Spec 261 — `−`, the level when zoomed in, `+`, in the picture's bottom-right corner. */
export function CameraZoom({ level, canOut, canIn, busy, onZoom }: CameraZoomProps) {
  const { t } = useTranslation();
  return (
    <div className="absolute bottom-1 right-1 flex items-center gap-1">
      <button
        type="button"
        disabled={busy || !canOut}
        onClick={() => onZoom(-1)}
        aria-label={t("cameras.zoom.out")}
        title={t("cameras.zoom.out")}
        className={overlayButton}
      >
        <Minus size={18} strokeWidth={2} />
      </button>
      {level !== null && level > 1 && (
        <span
          data-testid="camera-zoom-level"
          className="px-1.5 py-0.5 rounded-sm bg-black/40 text-caption font-medium text-white tabular-nums"
        >
          ×{level}
        </span>
      )}
      <button
        type="button"
        disabled={busy || !canIn}
        onClick={() => onZoom(1)}
        aria-label={t("cameras.zoom.in")}
        title={t("cameras.zoom.in")}
        className={overlayButton}
      >
        <Plus size={18} strokeWidth={2} />
      </button>
    </div>
  );
}
