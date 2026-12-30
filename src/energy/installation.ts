import type { EnergyInstallation, Equipment, TariffContract } from "../shared/types.js";
import { clearSkyPeakW } from "./pv/clear-sky-peak.js";
import { isActiveSolarProfile } from "./pv/solar-profile.js";
import { totalPeakWc } from "./pv/solar-geometry.js";

/**
 * What an energy display scales itself on (spec 274).
 *
 * The solar figures are given for the whole house or not at all: with one meter
 * of two left undeclared, a partial sum would be a scale the sun overflows.
 */
export function describeInstallation(
  contract: Pick<TariffContract, "kva">,
  equipments: readonly Pick<Equipment, "type" | "enabled" | "solarProfile">[],
  location: { latitude: number; longitude: number } | null,
): EnergyInstallation {
  const profiles = equipments
    .filter((eq) => eq.type === "energy_production_meter" && eq.enabled !== false)
    .map((eq) => eq.solarProfile);
  const planes = profiles.filter(isActiveSolarProfile).flatMap((p) => p.planes);
  const known = profiles.length > 0 && profiles.every(isActiveSolarProfile);

  return {
    subscribedKva: contract.kva,
    solarPeakWc: known ? totalPeakWc(planes) : null,
    solarMaxW: known ? Math.round(clearSkyPeakW(planes, location) / 100) * 100 : null,
  };
}
