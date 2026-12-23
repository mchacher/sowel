import type { RecipeInstance } from "../types";
import type { ZoneOption } from "./zone-path";

/**
 * Where a recipe runs across the house (spec 242): what no single zone page
 * can say.
 */
export type RecipeState = "active" | "paused" | "unused" | "disabled";

export interface InstancePlace {
  instance: RecipeInstance;
  /** The zone it runs in; null when that zone is gone or was never set. */
  zone: ZoneOption | null;
  /** Why `zone` is null. */
  missing?: "deleted" | "none";
}

export interface RecipeUsage {
  state: RecipeState;
  /** Enabled instances. */
  active: number;
  /** Every instance, in the order of the zone tree, the ones without a zone last. */
  places: InstancePlace[];
  /** The zones to name on the row, each once: those of the enabled instances,
   *  or all of them when none is enabled. */
  rooms: ZoneOption[];
}

export function recipeUsage(
  recipeId: string,
  instances: readonly RecipeInstance[],
  zones: readonly ZoneOption[],
  packageEnabled = true,
): RecipeUsage {
  const rank = new Map(zones.map((z, i) => [z.id, i]));
  const order = (p: InstancePlace) => (p.zone ? rank.get(p.zone.id)! : zones.length);
  const places = instances
    .filter((i) => i.recipeId === recipeId)
    .map((instance): InstancePlace => {
      const id = instance.params.zone;
      if (typeof id !== "string" || id === "") return { instance, zone: null, missing: "none" };
      const at = rank.get(id);
      return at === undefined
        ? { instance, zone: null, missing: "deleted" }
        : { instance, zone: zones[at] };
    })
    .sort((a, b) => order(a) - order(b));
  const enabled = places.filter((p) => p.instance.enabled);
  const state: RecipeState = !packageEnabled
    ? "disabled"
    : enabled.length > 0
      ? "active"
      : places.length > 0
        ? "paused"
        : "unused";
  return {
    state,
    active: enabled.length,
    places,
    rooms: distinctRooms(enabled.length > 0 ? enabled : places),
  };
}

/** The zones of some instances, each once. */
export function distinctRooms(places: readonly InstancePlace[]): ZoneOption[] {
  const rooms = new Map<string, ZoneOption>();
  for (const { zone } of places) if (zone) rooms.set(zone.id, zone);
  return [...rooms.values()];
}

/** The first rooms by name, and how many more there are. */
export function shortRooms(
  rooms: readonly ZoneOption[],
  shown = 3,
): { names: string; more: number } {
  return {
    names: rooms
      .slice(0, shown)
      .map((r) => r.label)
      .join(", "),
    more: Math.max(0, rooms.length - shown),
  };
}
