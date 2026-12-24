const WORDS: Record<string, { en: string; fr: string }> = {
  person: { en: "Person detected", fr: "Personne détectée" },
  animal: { en: "Animal detected", fr: "Animal détecté" },
  vehicle: { en: "Vehicle detected", fr: "Véhicule détecté" },
  movement: { en: "Movement detected", fr: "Mouvement détecté" },
};

/** Makers name the same thing in several ways: one kind for each. */
export function detectionKind(value: string): string {
  if (value === "human") return "person";
  if (value === "motion") return "movement";
  return value;
}

/** What a camera saw, for a notification; null for a kind Sowel does not know. */
export function wordDetection(value: string): { en: string; fr: string } | null {
  const kind = detectionKind(value);
  return Object.hasOwn(WORDS, kind) ? WORDS[kind] : null;
}
