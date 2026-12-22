// Spec 238 — the shipped catalog and instances of it, for the tests.
import registry from "../../../../services/registry.json";
import type { ServiceAvailability, ServiceCatalogItem, ServiceInstanceView } from "../../types";

export const catalog = registry.map((entry) => ({
  ...entry,
  compatible: true,
})) as unknown as ServiceCatalogItem[];

export const [mosquitto, zigbee2mqtt] = catalog;

export const available: ServiceAvailability = {
  available: true,
  reason: null,
  architecture: "amd64",
  hostNetwork: true,
};

export function instanceOf(
  service: ServiceCatalogItem,
  over: Partial<ServiceInstanceView> = {},
): ServiceInstanceView {
  return {
    id: `${service.id}-1`,
    serviceId: service.id,
    serviceName: service.name,
    icon: service.icon,
    name: service.name,
    containerName: `sowel-${service.id}`,
    version: service.version,
    upstreamVersion: service.upstreamVersion,
    updateVersion: null,
    updateUpstreamVersion: null,
    changelog: service.changelog,
    pendingUpdate: null,
    form: { inputs: service.manifest.inputs, requires: service.manifest.requires },
    inCatalog: true,
    inputs: {},
    requires: Object.fromEntries(service.manifest.requires.map((r) => [r.capability, null])),
    provides: service.manifest.provides.map((p) => p.capability),
    usedBy: [],
    plugins: [],
    hasUi: service.id === "zigbee2mqtt",
    preciousData: service.manifest.preciousData === true,
    busy: false,
    state: "running",
    stateReason: null,
    createdAt: "2026-12-22T08:00:00.000Z",
    updatedAt: "2026-12-22T08:00:00.000Z",
    ...over,
  };
}
