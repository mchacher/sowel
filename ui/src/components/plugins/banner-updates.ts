import type { PluginInfo } from "../../types";

export interface ServiceUpdate {
  id: string;
  name: string;
  version: string;
  /** Its own page has to ask something first. */
  asks: boolean;
  /** Null when the banner cannot do it: it asks something, or Docker cannot be used. */
  update: (() => Promise<boolean>) | null;
}

/** A single update the banner can do itself: its row needs no button then (spec 249). */
export function bannerDoesIt(plugins: PluginInfo[], services: ServiceUpdate[]): boolean {
  const pending = plugins.filter((p) => p.latestVersion);
  return (
    pending.length + services.length === 1 &&
    pending.every((p) => p.source !== "personal") &&
    services.every((s) => s.update !== null)
  );
}
