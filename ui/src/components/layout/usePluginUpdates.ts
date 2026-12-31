import { useEffect } from "react";
import { create } from "zustand";
import { getPlugins } from "../../api";
import { useServices } from "../../store/useServices";
import { afterFirstLoadEffect } from "../../lib/first-load";
import { countUpdates, type PluginUpdateCounts } from "../../lib/package-updates";

interface PluginUpdateState {
  counts: PluginUpdateCounts;
  refresh: () => void;
}

const usePluginUpdateStore = create<PluginUpdateState>((set) => ({
  counts: { integrations: 0, recipes: 0, total: 0 },
  refresh: () => {
    getPlugins()
      .then((plugins) => set({ counts: countUpdates(plugins) }))
      .catch(() => {});
  },
}));

/** Returns the numbers of packages with available updates. Auto-fetches on first admin mount. */
export function usePluginUpdates(isAdmin: boolean): PluginUpdateCounts {
  const counts = usePluginUpdateStore((s) => s.counts);
  const refresh = usePluginUpdateStore((s) => s.refresh);

  useEffect(() => {
    // A counter: the page's own data first (spec 276).
    if (isAdmin) afterFirstLoadEffect(refresh);
  }, [isAdmin, refresh]);

  return counts;
}

/** The server reads the published versions again every hour: this is only to hear of it. */
const WATCH_MS = 10 * 60 * 1000;

/** Spec 249: the counts of the menu and the top bar follow on their own. Mounted once. */
export function useUpdateWatch(isAdmin: boolean): void {
  useEffect(() => {
    if (!isAdmin) return;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      usePluginUpdateStore.getState().refresh();
      void useServices.getState().refresh();
    };
    const timer = setInterval(read, WATCH_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [isAdmin]);
}

/** Tells when the counts are read again. Returns how to stop. */
export function onUpdateCounts(told: (counts: PluginUpdateCounts) => void): () => void {
  return usePluginUpdateStore.subscribe((s) => told(s.counts));
}

/** Call this after a plugin update/install/uninstall to refresh the count everywhere. */
export function refreshPluginUpdateCount(): void {
  usePluginUpdateStore.getState().refresh();
}
