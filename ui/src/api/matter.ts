import type { MatterExposureView, MatterStatus } from "../types";
import { fetchJSON, API_BASE } from "./client";

// ============================================================
// Matter bridge (spec 236) — admin-only routes.
// ============================================================

export async function getMatterStatus(): Promise<MatterStatus> {
  return fetchJSON<MatterStatus>(`${API_BASE}/matter`);
}

export async function setMatterEnabled(enabled: boolean): Promise<MatterStatus> {
  return fetchJSON<MatterStatus>(`${API_BASE}/matter`, {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}

export async function resetMatterPairing(): Promise<MatterStatus> {
  return fetchJSON<MatterStatus>(`${API_BASE}/matter/reset`, { method: "POST" });
}

export async function getMatterExposures(): Promise<MatterExposureView[]> {
  return fetchJSON<MatterExposureView[]>(`${API_BASE}/matter/exposures`);
}

export async function setEquipmentMatter(
  equipmentId: string,
  body: { exposed: boolean; voiceName: string | null },
): Promise<MatterExposureView> {
  return fetchJSON<MatterExposureView>(
    `${API_BASE}/equipments/${encodeURIComponent(equipmentId)}/matter`,
    { method: "PUT", body: JSON.stringify(body) },
  );
}
