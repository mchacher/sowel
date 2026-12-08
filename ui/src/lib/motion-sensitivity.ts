// ============================================================
// Spec 234 — the motion sensitivity row of the equipment page
// ============================================================
//
// A battery motion sensor takes an order only when it wakes up, so the value the
// admin picked and the value the sensor reports differ for a while. The row shows
// the pick at once and says it waits for the sensor, until the report catches up.

export type SensitivitySummary = "value" | "unknown" | "waiting";

export interface SensitivityRowState {
  /** The segment drawn as selected, null when nothing is known. */
  selected: string | null;
  /** A pick the sensor has not reported back yet. */
  waiting: boolean;
  /** What the collapsed row says: the value, « Inconnue », or « En attente ». */
  summary: SensitivitySummary;
}

/** The reported value as a string, or null when the sensor never sent one. */
export function reportedSensitivity(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

export function sensitivityRowState(
  requested: string | null,
  reported: string | null,
): SensitivityRowState {
  const waiting = requested !== null && requested !== reported;
  const selected = waiting ? requested : reported;
  const summary: SensitivitySummary = waiting ? "waiting" : reported === null ? "unknown" : "value";
  return { selected, waiting, summary };
}

/** The values with a translated label; any other value is shown as the plugin sends it. */
export const KNOWN_SENSITIVITY_VALUES: readonly string[] = ["low", "medium", "high"];
