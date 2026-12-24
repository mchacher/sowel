import { create } from "zustand";
import { refreshPluginStore } from "../api";
import { refreshPluginUpdateCount } from "../components/layout/usePluginUpdates";
import { useServices } from "./useServices";

/** The server has the same limit, for all the screens together. */
const AUTO_INTERVAL_MS = 10 * 60 * 1000;

interface UpdateCheckStore {
  checking: boolean;
  /** When GitHub last answered, by the server. */
  checkedAt: string | null;
  failed: boolean;
  /**
   * Looks for new versions of the integrations, the recipes and the services.
   * With `auto`, only when the last look is not recent. Resolves true when there
   * may be something new to read; never rejects, `failed` says it.
   */
  check: (auto?: boolean) => Promise<boolean>;
}

let running: Promise<boolean> | null = null;
/** By this browser's clock, which may differ from the server's. */
let answeredAt = -Infinity;

export const useUpdateCheck = create<UpdateCheckStore>((set) => {
  const look = async (auto: boolean) => {
    set({ checking: true });
    try {
      const { checkedAt, skipped, source } = await refreshPluginStore(auto);
      const failed = source === "local";
      if (!skipped) {
        // The versions of the services come from a catalogue of their own.
        await useServices.getState().loadCatalog(true);
        await useServices.getState().refresh();
        refreshPluginUpdateCount();
      }
      // Skipped by the server, nothing was read now: it decides again next time.
      if (!failed && !skipped) answeredAt = Date.now();
      set({ checking: false, checkedAt, failed });
      return !skipped;
    } catch {
      set({ checking: false, failed: true });
      return false;
    }
  };
  return {
    checking: false,
    checkedAt: null,
    failed: false,
    check: (auto = false) => {
      if (running) return running;
      if (auto && Date.now() - answeredAt < AUTO_INTERVAL_MS) return Promise.resolve(false);
      running = look(auto).finally(() => {
        running = null;
      });
      return running;
    },
  };
});

/** For the tests: as if the page had just been loaded. */
export function forgetUpdateCheck(): void {
  running = null;
  answeredAt = -Infinity;
  useUpdateCheck.setState({ checking: false, checkedAt: null, failed: false });
}
