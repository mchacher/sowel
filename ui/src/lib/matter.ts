import type { MatterExposableType, MatterExposureView } from "../types";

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

/** The Matter limit for a node label, in UTF-8 bytes. */
export const MAX_VOICE_NAME_BYTES = 32;

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The name a voice assistant hears: the voice name as given, or the equipment name cut to fit. */
export function effectiveVoiceName(equipmentName: string, voiceName: string): string {
  const base = voiceName.trim() === "" ? equipmentName.trim() : voiceName.trim();
  let out = "";
  let bytes = 0;
  for (const char of base) {
    const size = utf8Length(char);
    if (bytes + size > MAX_VOICE_NAME_BYTES) break;
    out += char;
    bytes += size;
  }
  return out;
}

/** Case- and accent-insensitive form two names are compared by (as the server does). */
export function voiceNameKey(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The other exposed equipment that already answers to the name this equipment
 * would get, if any: the same rule as the server's refusal, shown before saving.
 */
export function voiceNameTakenBy(
  exposures: readonly MatterExposureView[],
  equipmentId: string,
  equipmentName: string,
  voiceName: string,
): MatterExposureView | undefined {
  const mine = voiceNameKey(effectiveVoiceName(equipmentName, voiceName));
  return exposures.find(
    (v) =>
      v.equipmentId !== equipmentId &&
      v.exposed &&
      v.eligible &&
      voiceNameKey(v.effectiveName) === mine,
  );
}
