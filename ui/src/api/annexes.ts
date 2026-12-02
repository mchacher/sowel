import type { Annex } from "../types";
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
