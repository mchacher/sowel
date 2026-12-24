import { useEffect, useRef, useState } from "react";
import { fetchCameraSnapshot } from "../api";

/** A camera switched back on needs a moment before it serves a picture. */
const WAKE_RETRY_MS = 3_000;
const WAKE_RETRIES = 4;

/**
 * Polls the camera media-proxy snapshot route and exposes it as an object
 * URL. A plain <img src="..."> can't carry the Authorization header the
 * route requires (spec 133), so every camera thumbnail goes through this
 * blob-fetch + createObjectURL dance instead.
 *
 * `takenAt` is when Sowel fetched the picture shown. A change of `monitoring`
 * asks for a new picture and forgets the last failure: a camera whose monitoring
 * is off may serve none, which says nothing of the same camera switched on
 * (spec 248).
 */
export function useCameraSnapshot(
  equipmentId: string,
  enabled: boolean,
  refreshMs: number,
  monitoring?: boolean,
): { url: string | null; takenAt: string | null; error: boolean; refresh: () => void } {
  const [picture, setPicture] = useState<{ id: string; url: string; takenAt: string } | null>(null);
  // What the last failure was about; a success clears it.
  const [failed, setFailed] = useState<string | null>(null);
  const subject = `${equipmentId} ${String(monitoring)}`;
  const lastMonitoring = useRef(monitoring);
  const [tick, setTick] = useState(0);
  // Outlives a refresh: the picture stays valid until another one replaces it.
  const shown = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let retries = monitoring === true && lastMonitoring.current === false ? WAKE_RETRIES : 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    lastMonitoring.current = monitoring;

    const load = async () => {
      try {
        const blob = await fetchCameraSnapshot(equipmentId);
        if (cancelled) return;
        const previous = shown.current;
        shown.current = URL.createObjectURL(blob);
        setPicture({ id: equipmentId, url: shown.current, takenAt: new Date().toISOString() });
        setFailed(null);
        retries = 0;
        if (previous) URL.revokeObjectURL(previous);
      } catch {
        if (cancelled) return;
        if (retries > 0) {
          retries--;
          clearTimeout(retry);
          retry = setTimeout(load, WAKE_RETRY_MS);
        } else {
          setFailed(subject);
        }
      }
    };

    void load();
    const interval = setInterval(load, refreshMs);
    return () => {
      cancelled = true;
      clearInterval(interval);
      clearTimeout(retry);
    };
  }, [equipmentId, enabled, refreshMs, tick, monitoring, subject]);

  useEffect(
    () => () => {
      if (shown.current) URL.revokeObjectURL(shown.current);
      shown.current = null;
    },
    [],
  );

  // Never the picture of the camera shown before this one.
  const own = picture?.id === equipmentId ? picture : null;
  return {
    url: own?.url ?? null,
    takenAt: own?.takenAt ?? null,
    error: failed === subject,
    refresh: () => setTick((t) => t + 1),
  };
}
