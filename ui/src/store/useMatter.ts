import { create } from "zustand";
import type { MatterExposureView, MatterStatus } from "../types";
import { getMatterExposures, getMatterStatus } from "../api";
import { apiErrorText } from "../lib/api-error";
import { registerMatterWsHooks } from "./useWebSocket";
// Spec 236 — the `matter.*` texts load with this chunk, not with the first load.
import "../i18n/matter";

/**
 * Spec 236 — the Matter bridge's status and its exposed equipments, read on
 * mount of the Matter page and of an equipment's voice-assistant row, and kept
 * current by the admin-only `matter.*` events.
 *
 * `status` is null until a read succeeded (or the user is not an admin): the
 * entry points then say nothing rather than guess "off".
 */
interface MatterStore {
  status: MatterStatus | null;
  exposures: MatterExposureView[];
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  refreshExposures: () => Promise<void>;
  refreshExposuresSoon: () => void;
  setStatus: (status: MatterStatus) => void;
  reset: () => void;
}

let exposuresTimer: ReturnType<typeof setTimeout> | null = null;

export const useMatter = create<MatterStore>((set, get) => ({
  status: null,
  exposures: [],
  loaded: false,
  error: null,

  refresh: async () => {
    try {
      const [status, exposures] = await Promise.all([getMatterStatus(), getMatterExposures()]);
      set({ status, exposures, loaded: true, error: null });
    } catch (err) {
      set({ error: apiErrorText(err) });
    }
  },

  refreshExposures: async () => {
    try {
      set({ exposures: await getMatterExposures(), error: null });
    } catch (err) {
      set({ error: apiErrorText(err) });
    }
  },

  refreshExposuresSoon: () => {
    if (exposuresTimer) clearTimeout(exposuresTimer);
    exposuresTimer = setTimeout(() => {
      exposuresTimer = null;
      void get().refreshExposures();
    }, 300);
  },

  setStatus: (status) => set({ status }),

  reset: () => set({ status: null, exposures: [], loaded: false, error: null }),
}));

registerMatterWsHooks({
  onReconnect: () => {
    if (useMatter.getState().loaded) void useMatter.getState().refresh();
  },
  // The event carries no pairing codes: re-read the status instead of replacing it.
  onStatus: () => {
    if (useMatter.getState().loaded) void useMatter.getState().refresh();
  },
  onExposureChanged: () => useMatter.getState().refreshExposuresSoon(),
});
