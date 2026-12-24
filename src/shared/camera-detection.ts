/** Spec 251: what a camera can tell apart, whatever its maker calls it. */
export const DETECTION_KINDS = ["person", "animal", "vehicle", "movement"] as const;
export type DetectionKind = (typeof DETECTION_KINDS)[number];

/** Who is told of a camera's detections: every phone that turned notifications on. */
export interface CameraNotify {
  kinds: DetectionKind[];
  /** At most one notification for a same kind during this time. */
  throttleMs: number;
}

export const DEFAULT_NOTIFY_THROTTLE_MS = 5 * 60_000;
export const MAX_NOTIFY_THROTTLE_MS = 24 * 3_600_000;

/** Makers name the same thing in several ways: one kind for each. */
export function detectionKind(value: string): string {
  if (value === "human") return "person";
  if (value === "motion") return "movement";
  return value;
}

export function isDetectionKind(value: unknown): value is DetectionKind {
  return (DETECTION_KINDS as readonly unknown[]).includes(value);
}

/**
 * The kinds a camera reports, from the values its integration declares. One
 * that declares nothing may report any of them.
 */
export function declaredKinds(enumValues: readonly string[] | undefined): DetectionKind[] {
  if (!enumValues?.length) return [...DETECTION_KINDS];
  const kinds = new Set(enumValues.map(detectionKind));
  return DETECTION_KINDS.filter((k) => kinds.has(k));
}
