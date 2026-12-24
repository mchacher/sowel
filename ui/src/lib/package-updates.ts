import type { PluginInfo } from "../types";

/** Outdated packages, split like the menu: Connections and Recipes. */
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

/** What a version of a package brings, on its repository. */
export const releaseNotesUrl = (repo: string | undefined, version: string): string | null =>
  repo ? `https://github.com/${repo}/releases/tag/v${version}` : null;

/** The badge of one menu entry. */
export function packageUpdates(to: string, counts: PluginUpdateCounts, services = 0): number {
  if (to === "/connections") return counts.integrations + services;
  if (to === "/recipes") return counts.recipes;
  return 0;
}
