import type {
  CapabilityInfo,
  ExternalService,
  PairingState,
  ProbeResult,
  SetupJob,
  SetupRequest,
} from "../types";
import { API_BASE, fetchJSON } from "./client";

// Spec 243 — an integration set up with its services, and the services that run
// on another machine (admin).

const SETUP = `${API_BASE}/integrations/setup`;
const EXTERNAL = `${API_BASE}/services/external`;
const post = (body: object): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const startSetup = (integrationId: string, request: SetupRequest) =>
  fetchJSON<SetupJob>(`${API_BASE}/integrations/${integrationId}/setup`, post(request));
export const getSetup = () => fetchJSON<{ job: SetupJob | null }>(SETUP).then((r) => r.job);
export const dismissSetup = () => fetchJSON<void>(SETUP, { method: "DELETE" });

export const getCapabilities = () =>
  fetchJSON<Record<string, CapabilityInfo>>(`${API_BASE}/services/capabilities`);
export const getExternalServices = () => fetchJSON<ExternalService[]>(EXTERNAL);
export const updateExternalService = (key: string, values: Record<string, string>) =>
  fetchJSON<SetupJob>(`${EXTERNAL}/${key}`, { method: "PUT", body: JSON.stringify({ values }) });

/** With `key`, the password in use completes what is not typed. */
export const probeService = (request: {
  capability?: string;
  values?: Record<string, string>;
  key?: string;
}) =>
  fetchJSON<{ result: ProbeResult }>(`${API_BASE}/services/probe`, post(request)).then(
    (r) => r.result,
  );

const pairing = (id: string) => `${API_BASE}/integrations/${encodeURIComponent(id)}/pairing`;
export const getPairing = (id: string) => fetchJSON<PairingState>(pairing(id));
export const openPairing = (id: string, network?: string) =>
  fetchJSON<PairingState>(pairing(id), {
    method: "POST",
    body: JSON.stringify(network === undefined ? {} : { network }),
  });
export const closePairing = (id: string) =>
  fetchJSON<PairingState>(pairing(id), { method: "DELETE" });
