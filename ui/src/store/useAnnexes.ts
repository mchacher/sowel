import { create } from "zustand";
import type { Annex, AnnexAutomations, AnnexStatus } from "../types";
import { getAnnexAutomations, getAnnexes } from "../api";
import { apiErrorText } from "../lib/api-error";
import i18n from "../i18n";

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
  /**
   * What runs on each annex's box (FR12), by annex id: read when a page shows
   * it, and again on `annex.automations.changed`.
   */
  automations: Record<string, AnnexAutomations>;
  fetchAutomations: (annexId: string) => Promise<void>;
}

function sorted(list: Annex[]): Annex[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** The read of the list in flight: callers at once share it (#1377, layout and page). */
let listing: Promise<void> | null = null;

/** The latest read asked of each annex's automations. */
const automationsSeq = new Map<string, number>();

export const useAnnexes = create<AnnexesStore>((set) => ({
  annexes: [],
  loaded: false,
  error: null,
  automations: {},

  refresh: () => {
    listing ??= (async () => {
      try {
        const annexes = await getAnnexes();
        set({ annexes: sorted(annexes), loaded: true, error: null });
      } catch (err) {
        set({ error: apiErrorText(err), loaded: true });
      } finally {
        listing = null;
      }
    })();
    return listing;
  },

  upsert: (annex) =>
    set((s) => ({ annexes: sorted([...s.annexes.filter((a) => a.id !== annex.id), annex]) })),

  remove: (annexId) =>
    set((s) => {
      const automations = { ...s.automations };
      delete automations[annexId];
      return { annexes: s.annexes.filter((a) => a.id !== annexId), automations };
    }),

  fetchAutomations: async (annexId) => {
    // Two reads can overlap (the page's own and an event's, or a change of
    // language): only the latest one asked is kept.
    const seq = (automationsSeq.get(annexId) ?? 0) + 1;
    automationsSeq.set(annexId, seq);
    try {
      // The box's recipe names in the language the interface shows.
      const lang = i18n.language?.startsWith("fr") ? "fr" : "en";
      const automations = await getAnnexAutomations(annexId, lang);
      if (automationsSeq.get(annexId) !== seq) return;
      set((s) => ({ automations: { ...s.automations, [annexId]: automations } }));
    } catch {
      // Kept as it was: the next change or page shown reads it again.
    }
  },

  setStatus: (annexId, status, statusDetail) =>
    set((s) => ({
      annexes: s.annexes.map((a) => (a.id === annexId ? { ...a, status, statusDetail } : a)),
    })),
}));
