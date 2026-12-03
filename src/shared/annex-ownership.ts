// Spec 230 (FR9) — who owns a row. What an annex brings (its zones, its
// equipments, its devices) is changed on the box, never in Sowel: the zone,
// equipment and device managers refuse every change of such a row with this
// text, unless the caller is the annex mirror through its own entry points
// (the `mirror*` methods).

import type Database from "better-sqlite3";

/** The core integration that holds every annex's devices (spec 230, FR5). */
export const SOLITE_INTEGRATION_ID = "solite";

/**
 * Spec 230 (FR11) — why an order on an annex's equipment failed when nothing
 * reached the box (the link is down, or it did not answer). The UI words it.
 */
export const ANNEX_UNREACHABLE = "Annex unreachable";

/** The HTTP status of the refusal. */
export const ANNEX_OWNED_STATUS = 409;

/** The refusal's text, the same everywhere (API, UI, docs). */
export function managedByAnnexMessage(annexName: string): string {
  return `Managed by the annex "${annexName}": change it on the box`;
}

/**
 * The annex of a mirrored device, from its source id (`<annexId>/<box device id>`),
 * or undefined for any device that is not an annex's.
 */
export function annexIdOfDevice(integrationId: string, sourceDeviceId: string): string | undefined {
  if (integrationId !== SOLITE_INTEGRATION_ID) return undefined;
  const slash = sourceDeviceId.indexOf("/");
  return slash > 0 ? sourceDeviceId.slice(0, slash) : undefined;
}

/** The annex's name for the refusal; its id when the row is gone (never throws). */
export function annexNameOf(db: Database.Database, annexId: string): string {
  try {
    const row = db.prepare("SELECT name FROM annexes WHERE id = ?").get(annexId) as
      { name: string } | undefined;
    return row?.name ?? annexId;
  } catch {
    return annexId;
  }
}
