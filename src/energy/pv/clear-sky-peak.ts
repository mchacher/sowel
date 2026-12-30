import type { SolarPlane } from "../../shared/types.js";
import { MIN_ELEVATION_RAD, planeOfArray, solarPosition, totalPeakWc } from "./solar-geometry.js";

/**
 * What is left between the panels' rated output and the meter: heat, wiring and
 * inverter. Checked on the reference house: 3.73 to 3.81 kW on most clear days
 * for 4 kWc facing south at 35 degrees, where this file says 3.78, and 2.80 to
 * 2.87 kW for the 3 kWc it had before, where it says 2.84.
 */
const SYSTEM_YIELD = 0.95;

/** Rated output is quoted at this irradiance, W/m2. */
const RATED_IRRADIANCE = 1000;

/** Diffuse light of a clear sky, as a share of the direct beam. */
const CLEAR_SKY_DIFFUSE_SHARE = 0.1;

const DAY_MS = 86_400_000;
const STEP_DAYS = 10;
const STEP_MS = 30 * 60_000;

/** Direct beam under a clear sky, W/m2 (Meinel): thinner air, stronger beam. */
function clearSkyDni(elevationRad: number): number {
  const airMass = 1 / Math.sin(elevationRad);
  return 1353 * 0.7 ** (airMass ** 0.678);
}

/**
 * The highest power an array gives in a year, in watts (spec 274).
 *
 * Its rated power is a laboratory figure. Facing the sun squarely it stops about
 * 5 % short, and planes that never face it together stop far below their sum: an
 * east and west roof at 35 degrees tops out at 73 % of it.
 *
 * Without a location the orientation cannot be judged: only the yield applies.
 */
export function clearSkyPeakW(
  planes: readonly SolarPlane[],
  location: { latitude: number; longitude: number } | null,
): number {
  const rated = totalPeakWc(planes);
  if (!location) return rated * SYSTEM_YIELD;

  let best = 0;
  // Any year will do: the sun's path repeats to a fraction of a degree.
  const start = Date.UTC(2026, 0, 1);
  for (let day = 0; day < 365; day += STEP_DAYS) {
    for (let t = 0; t < DAY_MS; t += STEP_MS) {
      const at = new Date(start + day * DAY_MS + t);
      const sun = solarPosition(at, location.latitude, location.longitude);
      if (sun.elevationRad < MIN_ELEVATION_RAD) continue;
      const dni = clearSkyDni(sun.elevationRad);
      best = Math.max(best, planeOfArray(planes, dni, dni * CLEAR_SKY_DIFFUSE_SHARE, sun));
    }
  }
  return rated * SYSTEM_YIELD * Math.min(best / RATED_IRRADIANCE, 1);
}
