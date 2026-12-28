/**
 * Spec 266 — which binding of an equipment plays a role.
 *
 * One rule, for the core and the interface: by category, then by alias, then by
 * pattern (spec 110). The last two are for the equipments bound before the
 * categories existed.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import type { DataCategory, OrderCategory } from "./types.js";

interface Point<C extends string = string> {
  alias: string;
  category?: C;
}

export interface Role<C extends string = string> {
  categories: readonly C[];
  aliases?: readonly string[];
  patterns?: readonly RegExp[];
}

/**
 * Every point that plays the role: those of the first step that has any, in the
 * order of the list. Bindings come sorted by alias.
 */
export function pointsOf<C extends string, T extends Point<C>>(
  points: readonly T[],
  { categories, aliases = [], patterns = [] }: Role<C>,
): T[] {
  const steps: ((point: T) => boolean)[] = [
    ({ category }) => category !== undefined && categories.includes(category),
    ({ alias }) => aliases.includes(alias),
    ({ alias }) => patterns.some((pattern) => pattern.test(alias)),
  ];
  for (const plays of steps) {
    const found = points.filter(plays);
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * The first order that plays the role. `undefined`: the equipment has none, and
 * the action is unavailable.
 */
export const findOrderByCategory = <T extends Point<OrderCategory>>(
  bindings: readonly T[],
  categories: readonly OrderCategory[],
  aliases?: readonly string[],
  patterns?: readonly RegExp[],
): T | undefined => pointsOf(bindings, { categories, aliases, patterns })[0];

/** The first reading that plays the role. */
export const findDataByCategory = <T extends Point<DataCategory>>(
  bindings: readonly T[],
  categories: readonly DataCategory[],
  aliases?: readonly string[],
  patterns?: readonly RegExp[],
): T | undefined => pointsOf(bindings, { categories, aliases, patterns })[0];
