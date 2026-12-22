import { useCallback, useEffect, useState } from "react";
import type { PluginRequirementView } from "../../types";
import { ApiError, getPluginRequirements } from "../../api";
import { useServices } from "../../store/useServices";

/** What a plugin needs from the services, read again when one of them changes. */
export function usePluginNeeds(pluginId: string | undefined) {
  const instances = useServices((s) => s.instances);
  const refresh = useServices((s) => s.refresh);
  const loadCatalog = useServices((s) => s.loadCatalog);
  const [read, setRead] = useState<{ pluginId: string; needs: PluginRequirementView[] } | null>(
    null,
  );

  const reload = useCallback(async () => {
    if (!pluginId) return;
    try {
      const needs = await getPluginRequirements(pluginId);
      setRead({ pluginId, needs });
    } catch (err) {
      // A plugin without a manifest on disk has none to tell. Any other failure
      // says nothing new: forgetting them would unlock the settings they fill.
      if (err instanceof ApiError && err.status === 404) setRead({ pluginId, needs: [] });
    }
  }, [pluginId]);

  useEffect(() => {
    void reload();
  }, [reload, instances]);

  const needs = read && read.pluginId === pluginId ? read.needs : [];
  const some = needs.length > 0;
  useEffect(() => {
    if (!some) return;
    void refresh();
    void loadCatalog();
  }, [some, refresh, loadCatalog]);

  /** Setting key → the services that fill it. */
  const filledBy = new Map<string, string>();
  for (const need of needs) {
    const names = instances.filter((i) => need.instances.includes(i.id)).map((i) => i.name);
    if (names.length > 0) for (const key of need.settings) filledBy.set(key, names.join(", "));
  }
  return { needs, filledBy, reload };
}
