import type { AnnexAutomations, AnnexRecipeInstance } from "../types";

// Spec 230 (FR12) — what runs on an annex's box, as Sowel shows it: the
// instances of a zone (those without a zone on the grafted zone), their
// state, and the box's active modes.

/**
 * The box's instances to list on a zone's page: those of that zone, and on
 * the grafted zone also those that name no zone Sowel knows.
 */
export function annexInstancesOfZone(
  automations: AnnexAutomations | undefined,
  zoneId: string,
  graftedZoneId: string | null | undefined,
): AnnexRecipeInstance[] {
  if (!automations) return [];
  return automations.recipeInstances.filter(
    (inst) => inst.zoneId === zoneId || (inst.zoneId === null && zoneId === graftedZoneId),
  );
}

/** In error first (the box reported it), then enabled or disabled. */
export function annexInstanceState(inst: AnnexRecipeInstance): "error" | "enabled" | "disabled" {
  if (inst.error) return "error";
  return inst.enabled ? "enabled" : "disabled";
}

/** The names of the box's active modes, in the box's order. */
export function activeModeNames(automations: AnnexAutomations | undefined): string[] {
  return (automations?.modes ?? []).filter((m) => m.active).map((m) => m.name);
}
