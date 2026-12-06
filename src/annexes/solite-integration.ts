// Spec 230 (FR5, open point 3) — the core integration `solite`. Every annex's
// devices belong to it, so that they belong to a known integration (the
// equipment status, the freshness budget and the Integrations page look the
// integration up). It has no settings and starts nothing: the annexes' links
// are the AnnexManager's. Registered in `src/index.ts`, not by the plugin
// loader.

import type { IntegrationPlugin } from "../integrations/integration-registry.js";
import type { IntegrationStatus } from "../shared/types.js";
import { SOLITE_INTEGRATION_ID } from "../shared/annex-ownership.js";
import type { AnnexManager } from "./annex-manager.js";

/** The refusal of an order sent to an annex's device: orders go to the box's equipments. */
export const SOLITE_ORDER_REFUSED =
  "Orders to an annex go to the box's equipment, not to its devices";

export function createSoliteIntegration(annexes: Pick<AnnexManager, "getAll">): IntegrationPlugin {
  return {
    id: SOLITE_INTEGRATION_ID,
    name: "Solite",
    description: "Solite devices attached to this Sowel",
    icon: "Box",
    getStatus(): IntegrationStatus {
      const all = annexes.getAll();
      // No annex: nothing to connect. Not `disconnected`, which would hold the
      // recipes' start for its readiness timeout on every boot.
      if (all.length === 0) return "not_configured";
      if (all.some((a) => a.status === "connected")) return "connected";
      return "disconnected";
    },
    getStatusDetail(): string | null {
      const all = annexes.getAll();
      if (all.length === 0) return "No annex attached";
      return null;
    },
    isConfigured: () => annexes.getAll().length > 0,
    getSettingsSchema: () => [],
    start: async () => undefined,
    stop: async () => undefined,
    executeOrder: async () => {
      throw new Error(SOLITE_ORDER_REFUSED);
    },
  };
}
