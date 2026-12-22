import { useEffect } from "react";
import { useServices } from "../../store/useServices";

/** Spec 238 — the number of managed services with an update. Admin only. */
export function useServiceUpdates(isAdmin: boolean): number {
  const loaded = useServices((s) => s.loaded);
  const refresh = useServices((s) => s.refresh);
  const count = useServices((s) => s.instances.filter((i) => i.updateVersion).length);
  useEffect(() => {
    if (isAdmin && !loaded) void refresh();
  }, [isAdmin, loaded, refresh]);
  return isAdmin ? count : 0;
}
