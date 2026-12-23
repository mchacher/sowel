import type { PluginInfo } from "../types";

/** Outdated packages, split like the menu: Plugins and Recipes (spec 242). */
export interface PluginUpdateCounts {
  integrations: number;
  recipes: number;
  total: number;
}

export function countUpdates(plugins: readonly PluginInfo[]): PluginUpdateCounts {
  const outdated = plugins.filter((p) => p.latestVersion);
  const recipes = outdated.filter((p) => p.manifest.type === "recipe").length;
  return { integrations: outdated.length - recipes, recipes, total: outdated.length };
}

/** The badge of one menu entry. */
export function packageUpdates(to: string, counts: PluginUpdateCounts): number {
  if (to === "/plugins") return counts.integrations;
  if (to === "/recipes") return counts.recipes;
  return 0;
}
