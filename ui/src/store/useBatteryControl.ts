import { create } from "zustand";
import type { BatteryControlView } from "../types";
import { getBatteryControl } from "../api";

/** Spec 273 — how Sowel runs the home battery. Null until read, or on an older engine. */
interface BatteryControlStore {
  control: BatteryControlView | null;
  fetch: () => Promise<void>;
}

export const useBatteryControl = create<BatteryControlStore>((set) => ({
  control: null,
  fetch: async () => {
    try {
      set({ control: await getBatteryControl() });
    } catch {
      // The last state stays: a dropped connection must not take the switch away.
    }
  },
}));
