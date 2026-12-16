import type { MatterExposableType } from "../types";

/** The equipment types the Matter bridge can drive (spec 236). */
const EXPOSABLE_TYPES: readonly string[] = [
  "light_onoff",
  "switch",
  "shutter",
  "awning",
  "gate",
] satisfies MatterExposableType[];

export function isMatterExposable(type: string): boolean {
  return EXPOSABLE_TYPES.includes(type);
}
