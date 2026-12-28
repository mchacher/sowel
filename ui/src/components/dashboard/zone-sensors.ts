import type { EquipmentWithDetails } from "../../types";
import { isBooleanActive, isBooleanKnown } from "../equipments/sensorUtils";

/** The alarms a zone tells before any reading, the most urgent first (#1641). */
const SENSOR_ALERTS = ["smoke", "water_leak"] as const;
export type SensorAlert = (typeof SENSOR_ALERTS)[number];

export const SENSOR_ALERT_LABELS: Record<SensorAlert, string> = {
  smoke: "aggregation.smoke",
  water_leak: "aggregation.waterLeak",
};

export interface ZoneSensorsSummary {
  /** The kinds of detector in alert; empty when all is well. */
  alerts: SensorAlert[];
  avgTemp: number | null;
  avgHumidity: number | null;
  /** True as soon as one sensor detects motion; null when none has said anything (#1631). */
  motion: boolean | null;
}

const average = (values: number[]): number | null =>
  values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;

/**
 * What a zone "Sensors" widget sums up, on its tile and in its panel (#1487).
 * An offline sensor is left out, as in the zone's own aggregation (spec 116):
 * its last value would otherwise hold the tile on "Motion" for good.
 */
export function summarizeZoneSensors(equipments: EquipmentWithDetails[]): ZoneSensorsSummary {
  const bindings = equipments
    .filter((eq) => eq.status !== "offline")
    .flatMap((eq) => eq.dataBindings);
  const numbers = (category: string) =>
    bindings.flatMap((b) =>
      b.category === category && typeof b.value === "number" ? [b.value] : [],
    );
  const motions = bindings.filter(
    (b) => b.category === "motion" && isBooleanKnown(b.category, b.value),
  );
  return {
    alerts: SENSOR_ALERTS.filter((category) =>
      bindings.some((b) => b.category === category && isBooleanActive(b.category, b.value)),
    ),
    avgTemp: average(numbers("temperature")),
    avgHumidity: average(numbers("humidity")),
    motion: motions.length > 0 ? motions.some((b) => isBooleanActive(b.category, b.value)) : null,
  };
}
