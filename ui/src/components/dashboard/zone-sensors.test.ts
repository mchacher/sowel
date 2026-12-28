import { describe, expect, it } from "vitest";
import type { EquipmentWithDetails } from "../../types";
import { summarizeZoneSensors } from "./zone-sensors";

const sensor = (...values: unknown[]) =>
  ({
    status: "online",
    dataBindings: values.map((value, i) => ({ alias: `motion_${i}`, category: "motion", value })),
  }) as unknown as EquipmentWithDetails;

// #1631: a room whose motion sensors were never heard from read "Calm".
describe("the motion of a room's sensors", () => {
  it("is unknown while no sensor has reported", () => {
    expect(summarizeZoneSensors([sensor(null), sensor(undefined)]).motion).toBeNull();
    expect(summarizeZoneSensors([]).motion).toBeNull();
  });

  it("is what the sensors that reported say", () => {
    expect(summarizeZoneSensors([sensor(null), sensor(false)]).motion).toBe(false);
    expect(summarizeZoneSensors([sensor(null), sensor("ON")]).motion).toBe(true);
  });
});
