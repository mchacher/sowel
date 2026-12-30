import type {
  Equipment,
  EquipmentFamily,
  EquipmentType,
  EnergyLoadProfile,
  ArbiterPublicState,
  BatteryControlView,
  ArbiterTimeline,
  EquipmentWithDetails,
  DataBinding,
  DataCategory,
  OrderBinding,
  SolarProfile,
  TimedAction,
  TimedCommand,
  CameraNotify,
} from "../types";
import { fetchJSON, API_BASE, getAccessToken } from "./client";

// ============================================================
// Equipments
// ============================================================

export async function getEquipments(): Promise<EquipmentWithDetails[]> {
  return fetchJSON<EquipmentWithDetails[]>(`${API_BASE}/equipments`);
}

export async function getEquipment(id: string): Promise<EquipmentWithDetails> {
  return fetchJSON<EquipmentWithDetails>(`${API_BASE}/equipments/${id}`);
}

export async function createEquipment(data: {
  name: string;
  type: EquipmentType;
  zoneId: string;
  icon?: string;
  description?: string;
  invertDirection?: boolean;
  /** Spec 267 — bound with the equipment: all of it, or no equipment. */
  deviceIds?: string[];
  /** Device id to the channel picked. */
  channels?: Record<string, string>;
}): Promise<Equipment> {
  return fetchJSON<Equipment>(`${API_BASE}/equipments`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateEquipment(
  id: string,
  updates: {
    name?: string;
    type?: EquipmentType;
    zoneId?: string;
    icon?: string | null;
    description?: string | null;
    enabled?: boolean;
    /** Spec 140 — flexible-load declaration; null clears it. */
    energyProfile?: EnergyLoadProfile | null;
    /** Spec 146 — opt-in confirmation before actuating (gate v1). */
    requireConfirmation?: boolean;
    /** Spec 154 — invert shutter-family command direction. */
    invertDirection?: boolean;
    /** Spec 188 O10 — follow orders to their outcome; null = the type's default. */
    trackOrderOutcome?: boolean | null;
    /** Spec 160 — declared array geometry; null clears it. */
    solarProfile?: SolarProfile | null;
    /** Spec 173 — the meter that already counts this one; null clears it. */
    meteringParentId?: string | null;
    /** Spec 179 — this meter is fed by a separate supply. */
    separateSupply?: boolean;
    /** Spec 195 — negative power on this meter is local production. */
    localProduction?: boolean;
    /** Spec 208 — a switch's family; null puts it back with the plugs. */
    family?: EquipmentFamily | null;
    /** Spec 191 — this electric vehicle is a plug-in hybrid. */
    plugInHybrid?: boolean;
    /** Spec 193 — an EV charger's usual vehicle; null clears it. */
    usualVehicleId?: string | null;
    /** Spec 174 phase 2 — the timed command this equipment offers; null clears it. */
    timedCommand?: TimedCommand | null;
    /** Spec 251 — a camera's notifications, `{}` for the defaults; null turns them off. */
    cameraNotify?: Partial<CameraNotify> | null;
  },
): Promise<Equipment> {
  return fetchJSON<Equipment>(`${API_BASE}/equipments/${id}`, {
    method: "PUT",
    body: JSON.stringify(updates),
  });
}

// ============================================================
// Energy capacity arbiter (spec 140)
// ============================================================

export async function getArbiterState(): Promise<ArbiterPublicState> {
  return fetchJSON<ArbiterPublicState>(`${API_BASE}/energy/arbiter`);
}

/** Spec 273 — how Sowel runs the home battery. */
export async function getBatteryControl(): Promise<BatteryControlView> {
  return fetchJSON<BatteryControlView>(`${API_BASE}/energy/battery-control`);
}

// Spec 148 (Phase B) — arbitrage timeline for a 6h window, paged back to 48h.
export async function getArbiterTimeline(
  hours = 6,
  offset = 0,
  step = 15,
): Promise<ArbiterTimeline> {
  return fetchJSON<ArbiterTimeline>(
    `${API_BASE}/energy/arbiter/timeline?hours=${hours}&offset=${offset}&step=${step}`,
  );
}

export async function resumeArbiterEquipment(equipmentId: string): Promise<void> {
  await fetchJSON(`${API_BASE}/energy/arbiter/resume/${equipmentId}`, { method: "POST" });
}

/**
 * Spec 267 — gives an equipment other devices, all its bindings at once.
 * `channels`: device id to channel, for a device that has several.
 */
export async function replaceEquipmentDevices(
  id: string,
  choice: { deviceIds: string[]; channels: Record<string, string>; invertDirection?: boolean },
): Promise<EquipmentWithDetails> {
  return fetchJSON<EquipmentWithDetails>(`${API_BASE}/equipments/${id}/devices`, {
    method: "PUT",
    body: JSON.stringify(choice),
  });
}

export async function deleteEquipment(id: string): Promise<void> {
  return fetchJSON<void>(`${API_BASE}/equipments/${id}`, { method: "DELETE" });
}

export async function executeEquipmentOrder(
  equipmentId: string,
  alias: string,
  value: unknown,
): Promise<void> {
  return fetchJSON<void>(`${API_BASE}/equipments/${equipmentId}/orders/${alias}`, {
    method: "POST",
    body: JSON.stringify({ value }),
  });
}

// ============================================================
// Camera media proxy (spec 133)
// ============================================================

/**
 * Fetch the current snapshot for a camera equipment as a Blob — used to
 * build an object URL for an <img>. A plain <img src="..."> can't carry
 * the Authorization header, so the caller must fetch + createObjectURL.
 */
/** The widths the server makes thumbnails in (spec 253). */
export type SnapshotWidth = 480 | 960;

/**
 * `maxAge`: how old, in seconds, a picture Sowel already has may be. Without
 * `width`, the picture comes as the camera sends it.
 */
export async function fetchCameraSnapshot(
  equipmentId: string,
  { width, maxAge }: { width?: SnapshotWidth; maxAge: number },
): Promise<{ picture: Blob; takenAt: string }> {
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const query = `maxAge=${maxAge}${width ? `&width=${width}` : ""}`;
  const response = await fetch(`${API_BASE}/equipments/${equipmentId}/camera/snapshot?${query}`, {
    headers,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      (body as { error?: string }).error ?? `HTTP ${response.status}: ${response.statusText}`,
    );
  }
  const age = Number(response.headers.get("x-picture-age") ?? 0);
  return {
    picture: await response.blob(),
    takenAt: new Date(Date.now() - age * 1000).toISOString(),
  };
}

/** Same-origin path for the live stream — consumed by hls.js, which
 * attaches the Authorization header per-request via xhrSetup (see
 * CameraPanel.tsx). Not fetched directly here. */
export function getCameraStreamUrl(equipmentId: string): string {
  return `${API_BASE}/equipments/${equipmentId}/camera/stream`;
}

// getAccessToken (used by hls.js's xhrSetup, see CameraPanel.tsx) lives in ./client.

// ============================================================
// DataBindings
// ============================================================

export async function addDataBinding(
  equipmentId: string,
  data: { deviceDataId: string; alias: string },
): Promise<DataBinding> {
  return fetchJSON<DataBinding>(`${API_BASE}/equipments/${equipmentId}/data-bindings`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

/** Spec 245 — what a reading measures; null goes back to what the device declares. */
export async function setDataBindingCategory(
  equipmentId: string,
  bindingId: string,
  category: DataCategory | null,
): Promise<void> {
  return fetchJSON<void>(`${API_BASE}/equipments/${equipmentId}/data-bindings/${bindingId}`, {
    method: "PATCH",
    body: JSON.stringify({ category }),
  });
}

export async function removeDataBinding(equipmentId: string, bindingId: string): Promise<void> {
  return fetchJSON<void>(`${API_BASE}/equipments/${equipmentId}/data-bindings/${bindingId}`, {
    method: "DELETE",
  });
}

// ============================================================
// OrderBindings
// ============================================================

export async function addOrderBinding(
  equipmentId: string,
  data: { deviceOrderId: string; alias: string },
): Promise<OrderBinding> {
  return fetchJSON<OrderBinding>(`${API_BASE}/equipments/${equipmentId}/order-bindings`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function removeOrderBinding(equipmentId: string, bindingId: string): Promise<void> {
  return fetchJSON<void>(`${API_BASE}/equipments/${equipmentId}/order-bindings/${bindingId}`, {
    method: "DELETE",
  });
}

// ============================================================
// Timed command (spec 174)
// ============================================================

/**
 * Arm the equipment's configured timed command: act now, revert at the deadline.
 *
 * The body is empty on purpose — the three values live on the equipment, and a
 * tile restating them is how two surfaces come to arm two different things.
 * Pressing again while a window is open extends it and dispatches nothing.
 *
 * Spec 178 — with a ladder configured, a further press climbs to the next rung,
 * and a press past the top answers `{ disarmed: true }`: the deadline is given
 * up and nothing is dispatched, so the equipment stays where it is.
 */
export async function armTimedCommand(
  equipmentId: string,
): Promise<TimedAction | { disarmed: true }> {
  return fetchJSON<TimedAction | { disarmed: true }>(
    `${API_BASE}/equipments/${equipmentId}/timed-action`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

/**
 * End the window. `revert: true` sends the revert now, which is what somebody
 * looking at an open gate means by "close it"; the default drops the deadline
 * and sends nothing, for a caller who already reverted by hand.
 */
export async function cancelTimedCommand(equipmentId: string, revert = true): Promise<void> {
  return fetchJSON<void>(
    `${API_BASE}/equipments/${equipmentId}/timed-action?revert=${revert ? "true" : "false"}`,
    { method: "DELETE" },
  );
}
