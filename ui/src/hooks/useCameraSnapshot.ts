import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fetchCameraSnapshot, type SnapshotWidth } from "../api";
import { keepLastPicture, readLastPicture } from "../lib/camera-last-picture";
import {
  forgetCameraPicture,
  keepCameraPicture,
  onCameraPictures,
  readCameraPicture,
} from "../lib/camera-pictures";

/** A camera switched back on needs a moment before it serves a picture. */
const WAKE_RETRY_MS = 3_000;
const WAKE_RETRIES = 4;
/** In seconds: a page opens on what the server has, then a refresh reads the camera. */
const OPENING_MAX_AGE = 60;
const REFRESH_MAX_AGE = 5;

/**
 * Polls the camera media-proxy snapshot route and exposes it as an object
 * URL. A plain <img src="..."> can't carry the Authorization header the
 * route requires (spec 133), so every camera thumbnail goes through this
 * blob-fetch + createObjectURL dance instead.
 *
 * A picture already seen shows at once, whichever view read it (spec 253).
 * `width` asks for a thumbnail. `takenAt` is when Sowel read the picture from
 * the camera. While `monitoring` is false nothing is fetched and no picture is
 * given, even by a camera that would still serve one; switched back on, it
 * starts anew (spec 248). `last` is the tiny copy to blur whenever there is no
 * picture to show.
 */
export function useCameraSnapshot(
  equipmentId: string,
  enabled: boolean,
  refreshMs: number,
  monitoring?: boolean,
  width?: SnapshotWidth,
): {
  url: string | null;
  takenAt: string | null;
  last: string | null;
  error: boolean;
  refresh: () => void;
} {
  const kept = useSyncExternalStore(
    onCameraPictures,
    useCallback(() => readCameraPicture(equipmentId, width), [equipmentId, width]),
  );
  const picture = monitoring === false ? null : kept;
  // What the last failure was about; a success clears it.
  const [failed, setFailed] = useState<string | null>(null);
  const subject = `${equipmentId} ${String(monitoring)}`;
  const lastMonitoring = useRef(monitoring);
  const [tick, setTick] = useState(0);
  const lastTick = useRef(tick);
  /** Back from the live view: the picture from before it would pass for the current one. */
  const paused = useRef(false);

  // A failure from before the cut: the camera gets its time to wake up.
  if (monitoring === false && failed !== null) setFailed(null);

  useEffect(() => {
    if (monitoring === false) {
      lastMonitoring.current = false;
      forgetCameraPicture(equipmentId);
      return;
    }
    if (!enabled) {
      paused.current = true;
      return;
    }
    let cancelled = false;
    let retries = monitoring === true && lastMonitoring.current === false ? WAKE_RETRIES : 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    lastMonitoring.current = monitoring;
    const asked = tick !== lastTick.current || paused.current;
    lastTick.current = tick;
    paused.current = false;

    const load = async (maxAge: number) => {
      try {
        const { picture, takenAt } = await fetchCameraSnapshot(equipmentId, { width, maxAge });
        if (cancelled) return;
        keepCameraPicture(equipmentId, picture, takenAt, width);
        setFailed(null);
        retries = 0;
        void keepLastPicture(equipmentId, picture);
      } catch {
        if (cancelled) return;
        if (retries > 0) {
          retries--;
          clearTimeout(retry);
          retry = setTimeout(() => void load(maxAge), WAKE_RETRY_MS);
        } else {
          setFailed(subject);
        }
      }
    };

    void load(asked ? 0 : OPENING_MAX_AGE);
    const interval = setInterval(() => void load(REFRESH_MAX_AGE), refreshMs);
    return () => {
      cancelled = true;
      clearInterval(interval);
      clearTimeout(retry);
    };
  }, [equipmentId, enabled, refreshMs, tick, monitoring, subject, width]);

  return {
    url: picture?.url ?? null,
    takenAt: picture?.takenAt ?? null,
    last: picture ? null : readLastPicture(equipmentId),
    error: monitoring !== false && failed === subject,
    refresh: () => setTick((t) => t + 1),
  };
}
