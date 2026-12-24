import { useCallback, useEffect, useRef, useState } from "react";
import { getPlugins, getPluginSources, getPluginStore } from "../../api";
import { onUpdateCounts, refreshPluginUpdateCount } from "../layout/usePluginUpdates";
import { useRecipes } from "../../store/useRecipes";
import { apiErrorText } from "../../lib/api-error";
import type { PluginInfo, PluginManifest, PluginSource } from "../../types";

const isRecipe = (manifest: PluginManifest) => manifest.type === "recipe";

export interface RecipePackages {
  installed: PluginInfo[];
  /** Catalogue entries not installed; empty unless asked for. */
  store: PluginManifest[];
  sources: PluginSource[];
}

/**
 * The recipe packages (spec 242), with the loaded recipes and their instances
 * refreshed in the store. Read again when the tab comes back to the front: a
 * package may have been installed or updated from another screen.
 */
export function useRecipePackages({ catalogue = false } = {}): {
  data: RecipePackages | null;
  error: string | null;
  reload: () => Promise<void>;
} {
  const fetchRecipes = useRecipes((s) => s.fetchRecipes);
  const fetchInstances = useRecipes((s) => s.fetchInstances);
  const [data, setData] = useState<RecipePackages | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The updates on the page, to compare with those of the menu. */
  const pending = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const [plugins, store, sources] = await Promise.all([
        getPlugins(),
        catalogue ? getPluginStore() : [],
        catalogue ? getPluginSources() : [],
        fetchRecipes(),
        fetchInstances(),
      ]);
      const installed = plugins.filter((p) => isRecipe(p.manifest));
      const ids = new Set(installed.map((p) => p.manifest.id));
      pending.current = installed.filter((p) => p.latestVersion).length;
      setData({ installed, store: store.filter((m) => isRecipe(m) && !ids.has(m.id)), sources });
      setError(null);
      refreshPluginUpdateCount();
    } catch (err) {
      setError(apiErrorText(err));
    }
  }, [catalogue, fetchRecipes, fetchInstances]);

  useEffect(() => {
    void reload();
    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    // A page left open says the same as the menu (spec 249).
    const stop = onUpdateCounts(({ recipes }) => {
      if (pending.current !== null && recipes !== pending.current) void reload();
    });
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);

  return { data, error, reload };
}
