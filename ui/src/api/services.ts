import type {
  ManualInstall,
  PluginRequirementView,
  SerialDevice,
  ServiceAvailability,
  ServiceCatalogItem,
  ServiceInputValue,
  ServiceInstanceView,
  ServiceLog,
  ServiceRequirementSource,
} from "../types";
import { API_BASE, fetchJSON, fetchText } from "./client";

// Spec 238 — managed services (admin).

const BASE = `${API_BASE}/services`;
const instanceUrl = (id: string) => `${BASE}/instances/${id}`;
const send = (method: string, body?: object): RequestInit => ({
  method,
  ...(body ? { body: JSON.stringify(body) } : {}),
});

export interface ServiceSettings {
  name?: string;
  inputs?: Record<string, ServiceInputValue>;
  requires?: Record<string, ServiceRequirementSource>;
}

export interface ServiceInstallRequest extends ServiceSettings {
  serviceId: string;
  name: string;
  start?: boolean;
  keptData?: string;
  plugins?: string[];
}

export const getServiceAvailability = () => fetchJSON<ServiceAvailability>(`${BASE}/availability`);
/** `fresh`: the published one, read now. */
export const getServiceCatalog = (fresh = false) =>
  fetchJSON<ServiceCatalogItem[]>(`${BASE}/catalog${fresh ? "?refresh=true" : ""}`);
export const getServiceInstances = () => fetchJSON<ServiceInstanceView[]>(`${BASE}/instances`);
export const getSerialDevices = () => fetchJSON<SerialDevice[]>(`${BASE}/host/serial-devices`);

export const installService = (request: ServiceInstallRequest) =>
  fetchJSON<ServiceInstanceView>(`${BASE}/instances`, send("POST", request));
export const reconfigureService = (id: string, settings: ServiceSettings) =>
  fetchJSON<ServiceInstanceView>(instanceUrl(id), send("PUT", settings));
export const updateService = (id: string, settings: ServiceSettings = {}) =>
  fetchJSON<ServiceInstanceView>(`${instanceUrl(id)}/update`, send("POST", settings));
export const recreateService = (id: string, newData = false) =>
  fetchJSON<ServiceInstanceView>(`${instanceUrl(id)}/recreate`, send("POST", { newData }));
export const uninstallService = (
  id: string,
  options: { deleteData: boolean; confirmName?: string },
) => fetchJSON<ServiceInstanceView>(instanceUrl(id), send("DELETE", options));
export const actOnService = (id: string, action: "start" | "stop" | "restart") =>
  fetchJSON<ServiceInstanceView>(`${instanceUrl(id)}/${action}`, send("POST"));

/** The log made readable, or what came after `since`. */
export const getServiceLog = (id: string, since?: string) =>
  fetchJSON<ServiceLog>(
    `${instanceUrl(id)}/log-entries${since ? `?since=${encodeURIComponent(since)}` : ""}`,
  );
/** The whole log, as the service wrote it. */
export const getServiceLogFile = (id: string) => fetchText(`${instanceUrl(id)}/logs?all=true`);
export const revealServiceSecrets = (id: string) =>
  fetchJSON<Record<string, string>>(`${instanceUrl(id)}/secrets/reveal`, send("POST"));
/** Sets the cookie a tab needs, and gives the address to open. */
export const openServiceUiSession = (id: string) =>
  fetchJSON<{ path: string }>(`${instanceUrl(id)}/ui-session`, send("POST"));

export const prepareManualInstall = (
  serviceId: string,
  body: {
    inputs: Record<string, ServiceInputValue>;
    external: Record<string, Record<string, string>>;
  },
) => fetchJSON<ManualInstall>(`${BASE}/${serviceId}/manual`, send("POST", body));

export const getPluginRequirements = (pluginId: string) =>
  fetchJSON<PluginRequirementView[]>(`${API_BASE}/plugins/${pluginId}/requirements`);
/** An empty list detaches: the settings keep their values, to edit by hand. */
export const linkPluginRequirement = (
  pluginId: string,
  capability: string,
  instanceIds: string[],
) =>
  fetchJSON<PluginRequirementView[]>(
    `${API_BASE}/plugins/${pluginId}/requirements/${capability}`,
    send("PUT", { instanceIds }),
  );
