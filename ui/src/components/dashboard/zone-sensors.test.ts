import { describe, expect, it } from "vitest";
import type { EquipmentWithDetails } from "../../types";
import { summarizeZoneSensors } from "./zone-sensors";

const sensor = (...values: unknown[]) =>
  ({
    status: "online",
    dataBindings: values.map((value, i) => ({ alias: `motion_${i}`, category: "motion", value })),
  }) as unknown as EquipmentWithDetails;

// #1631: a room whose motion sensors were never heard from read "Calm".
// #1641: the tile said nothing of a smoke or leak detector in alert.
describe("the alerts of a room's sensors", () => {
  const detector = (category: string, value: unknown, status = "online") =>
    ({ status, dataBindings: [{ alias: category, category, value }] }) as never;

  it("are the detectors in alert, smoke first", () => {
    expect(
      summarizeZoneSensors([detector("water_leak", true), detector("smoke", "ON")]).alerts,
    ).toEqual(["smoke", "water_leak"]);
  });

  it("leave out a detector at rest, offline, or never heard from", () => {
    expect(
      summarizeZoneSensors([
        detector("smoke", false),
        detector("smoke", null),
        detector("water_leak", true, "offline"),
      ]).alerts,
    ).toEqual([]);
  });
});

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
