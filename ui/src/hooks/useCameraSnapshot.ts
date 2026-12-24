import { useEffect, useRef, useState } from "react";
import { fetchCameraSnapshot } from "../api";

/**
 * Polls the camera media-proxy snapshot route and exposes it as an object
 * URL. A plain <img src="..."> can't carry the Authorization header the
 * route requires (spec 133), so every camera thumbnail goes through this
 * blob-fetch + createObjectURL dance instead.
 *
 * `takenAt` is when Sowel fetched the picture shown. `monitoring` only asks for
 * a new picture when it changes: a camera whose monitoring is off may stop
 * serving one (spec 248).
 */
export function useCameraSnapshot(
  equipmentId: string,
  enabled: boolean,
  refreshMs: number,
  monitoring?: boolean,
): { url: string | null; takenAt: string | null; error: boolean; refresh: () => void } {
  const [picture, setPicture] = useState<{ url: string; takenAt: string } | null>(null);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  // Outlives a refresh: the picture stays valid until another one replaces it.
  const shown = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const load = async () => {
      try {
        const blob = await fetchCameraSnapshot(equipmentId);
        if (cancelled) return;
        const previous = shown.current;
        shown.current = URL.createObjectURL(blob);
        setPicture({ url: shown.current, takenAt: new Date().toISOString() });
        setError(false);
        if (previous) URL.revokeObjectURL(previous);
      } catch {
        if (!cancelled) setError(true);
      }
    };

    void load();
    const interval = setInterval(load, refreshMs);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [equipmentId, enabled, refreshMs, tick, monitoring]);

  useEffect(
    () => () => {
      if (shown.current) URL.revokeObjectURL(shown.current);
      shown.current = null;
    },
    [],
  );

  return {
    url: picture?.url ?? null,
    takenAt: picture?.takenAt ?? null,
    error,
    refresh: () => setTick((t) => t + 1),
  };
}
