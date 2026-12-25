import type { ServiceAvailability, ServiceCatalogItem } from "../types";

/** Why this machine cannot run a service, as a key of the locales. */
export function blockedBy(
  service: ServiceCatalogItem,
  availability: ServiceAvailability | null,
): string | null {
  if (!service.compatible) return "sowel_too_old";
  if (!availability?.available) return null;
  const { architecture, hostNetwork } = availability;
  if (architecture && !service.architectures.includes(architecture)) return "architecture";
  return service.manifest.network === "host" && !hostNetwork ? "host_network" : null;
}
