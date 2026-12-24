import { create } from "zustand";

/** `error`: why, unless the page of the thing says it already. */
interface Failed {
  error: string | null;
}

/**
 * The updates started from this browser: under way, or failed and why. Kept
 * out of the components, since the list and the page of a thing both show it.
 */
interface UpdatesStore {
  items: Record<string, "busy" | Failed>;
  set: (key: string, state: "busy" | Failed | null) => void;
}

export const useUpdates = create<UpdatesStore>((set) => ({
  items: {},
  set: (key, state) =>
    set(({ items }) => ({
      items:
        state === null
          ? Object.fromEntries(Object.entries(items).filter(([k]) => k !== key))
          : { ...items, [key]: state },
    })),
}));

/** Packages go by their id. A service may have the id of one. */
export const serviceKey = (instanceId: string): string => `service:${instanceId}`;
