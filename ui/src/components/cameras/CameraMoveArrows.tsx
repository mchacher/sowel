import "../../i18n/equipment";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import type { CameraDirection } from "../../lib/camera-move";

/**
 * Spec 261 — where each arrow sits on the picture, and its icon. On a phone the
 * side arrows sit a little above the middle: the right one stays clear of the
 * zoom buttons, even on a picture 248 px wide (a sheet on a 320 px screen).
 */
const PLACES: Record<CameraDirection, { place: string; Icon: typeof ChevronUp }> = {
  up: { place: "top-1 left-1/2 -translate-x-1/2", Icon: ChevronUp },
  down: { place: "bottom-1 left-1/2 -translate-x-1/2", Icon: ChevronDown },
  left: { place: "left-1 top-1/2 -translate-y-1/2 max-sm:-mt-1.5", Icon: ChevronLeft },
  right: { place: "right-1 top-1/2 -translate-y-1/2 max-sm:-mt-1.5", Icon: ChevronRight },
};

/** A round, half-transparent button over a camera picture. */
export const overlayButton =
  "flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-black/40 text-white transition-colors duration-150 hover:bg-black/60 disabled:opacity-40 disabled:cursor-not-allowed";

interface CameraMoveArrowsProps {
  directions: readonly CameraDirection[];
  busy: boolean;
  onMove: (direction: CameraDirection) => void;
}

/** Spec 261 — one arrow per direction the camera accepts; a press is one step. */
export function CameraMoveArrows({ directions, busy, onMove }: CameraMoveArrowsProps) {
  const { t } = useTranslation();
  return (
    <>
      {directions.map((direction) => {
        const { place, Icon } = PLACES[direction];
        return (
          <button
            key={direction}
            type="button"
            disabled={busy}
            onClick={() => onMove(direction)}
            aria-label={t(`cameras.move.${direction}`)}
            title={t(`cameras.move.${direction}`)}
            className={`absolute ${place} ${overlayButton}`}
          >
            <Icon size={22} strokeWidth={2} />
          </button>
        );
      })}
    </>
  );
}
