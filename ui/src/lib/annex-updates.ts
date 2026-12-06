import type { Annex } from "../types";

/**
 * #1377 — how many updates a Solite has: its software (one) and each of its
 * recipes. Installed on Solite; Sowel only counts and links.
 */
export function annexUpdateCount(annex: Annex): number {
  const updates = annex.updates;
  if (!updates) return 0;
  return (updates.software ? 1 : 0) + updates.recipes.length;
}

/** Every attached Solite's updates, for the top bar's pill and the menu's dot. */
export function soliteUpdateCount(annexes: Annex[]): number {
  return annexes.reduce((sum, annex) => sum + annexUpdateCount(annex), 0);
}

/** Solite's own page where it is updated: Version for its software, Plugins for its recipes. */
export function soliteUpdatePage(annex: Annex, what: "software" | "recipes"): string {
  return `${annex.address}/#/${what === "software" ? "version" : "plugins"}`;
}
