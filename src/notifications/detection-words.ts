import { detectionKind, isDetectionKind, type DetectionKind } from "../shared/camera-detection.js";

const WORDS: Record<DetectionKind, { en: string; fr: string }> = {
  person: { en: "Person detected", fr: "Personne détectée" },
  animal: { en: "Animal detected", fr: "Animal détecté" },
  vehicle: { en: "Vehicle detected", fr: "Véhicule détecté" },
  movement: { en: "Movement detected", fr: "Mouvement détecté" },
};

/** What a camera saw, for a notification; null for a kind Sowel does not know. */
export function wordDetection(value: string): { en: string; fr: string } | null {
  const kind = detectionKind(value);
  return isDetectionKind(kind) ? WORDS[kind] : null;
}
