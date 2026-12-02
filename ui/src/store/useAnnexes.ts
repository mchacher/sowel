import { create } from "zustand";
import type { Annex, AnnexStatus } from "../types";
import { getAnnexes } from "../api";
import { apiErrorText } from "../lib/api-error";

/**
 * Spec 230 — the annexes, read on the page's mount and kept current by the
 * `annex.*` events of the `system` topic.
 */
interface AnnexesStore {
  annexes: Annex[];
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  upsert: (annex: Annex) => void;
  remove: (annexId: string) => void;
  setStatus: (annexId: string, status: AnnexStatus, statusDetail: string | null) => void;
}

function sorted(list: Annex[]): Annex[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export const useAnnexes = create<AnnexesStore>((set) => ({
  annexes: [],
  loaded: false,
  error: null,

  refresh: async () => {
    try {
      const annexes = await getAnnexes();
      set({ annexes: sorted(annexes), loaded: true, error: null });
    } catch (err) {
      set({ error: apiErrorText(err), loaded: true });
    }
  },

  upsert: (annex) =>
    set((s) => ({ annexes: sorted([...s.annexes.filter((a) => a.id !== annex.id), annex]) })),

  remove: (annexId) => set((s) => ({ annexes: s.annexes.filter((a) => a.id !== annexId) })),

  setStatus: (annexId, status, statusDetail) =>
    set((s) => ({
      annexes: s.annexes.map((a) => (a.id === annexId ? { ...a, status, statusDetail } : a)),
    })),
}));
