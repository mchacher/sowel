import { useEffect } from "react";
import { create } from "zustand";
import { getPlugins } from "../../api";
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
    if (isAdmin) refresh();
  }, [isAdmin, refresh]);

  return counts;
}

/** Call this after a plugin update/install/uninstall to refresh the count everywhere. */
export function refreshPluginUpdateCount(): void {
  usePluginUpdateStore.getState().refresh();
}
