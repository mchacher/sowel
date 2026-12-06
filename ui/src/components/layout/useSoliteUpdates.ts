import { useEffect } from "react";
import { useAnnexes } from "../../store/useAnnexes";
import { soliteUpdateCount } from "../../lib/annex-updates";

/**
 * #1377 — the number of updates the attached Solite have (software and
 * recipes). Admin only, as Sowel's own updates: reads the annexes once if no
 * page did, then follows their `annex.*` events.
 */
export function useSoliteUpdates(isAdmin: boolean): number {
  const loaded = useAnnexes((s) => s.loaded);
  const refresh = useAnnexes((s) => s.refresh);
  const count = useAnnexes((s) => soliteUpdateCount(s.annexes));
  useEffect(() => {
    if (isAdmin && !loaded) void refresh();
  }, [isAdmin, loaded, refresh]);
  return isAdmin ? count : 0;
}
