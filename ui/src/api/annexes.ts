import type { Annex, AnnexAutomations, DiscoveredBox } from "../types";
import { fetchJSON, API_BASE } from "./client";

// ============================================================
// Annexes (spec 230) — Solite boxes attached to this Sowel. Reads for any
// session, writes for the administrators. A refusal of the box comes back
// translated: never a 401, which would end this session.
// ============================================================

const BASE = `${API_BASE}/annexes`;

export async function getAnnexes(): Promise<Annex[]> {
  return fetchJSON<Annex[]>(BASE);
}

/** 201 for a new annex, 200 when the box was already one (the same annex, a new token). */
export async function attachAnnex(body: {
  address: string;
  code: string;
  name: string;
  parentZoneId: string;
}): Promise<Annex> {
  return fetchJSON<Annex>(BASE, { method: "POST", body: JSON.stringify(body) });
}

export async function updateAnnex(
  id: string,
  body: { address?: string; name?: string; parentZoneId?: string },
): Promise<Annex> {
  return fetchJSON<Annex>(`${BASE}/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export async function removeAnnex(id: string): Promise<void> {
  return fetchJSON<void>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/**
 * What runs on the box (spec 230, FR12): its recipe instances and modes, the
 * last known. `lang`: the interface's language, for the box's recipe names.
 */
export async function getAnnexAutomations(id: string, lang?: string): Promise<AnnexAutomations> {
  const query = lang ? `?lang=${encodeURIComponent(lang)}` : "";
  return fetchJSON<AnnexAutomations>(`${BASE}/${encodeURIComponent(id)}/automations${query}`);
}

/**
 * The Solite boxes heard on the network in the last minute (spec 230, FR13),
 * for the attach form; administrators only. Empty when Sowel hears no
 * multicast (the shipped Docker compose file's bridge network).
 */
export async function getDiscoveredBoxes(): Promise<DiscoveredBox[]> {
  return fetchJSON<DiscoveredBox[]>(`${BASE}/discovered`);
}
