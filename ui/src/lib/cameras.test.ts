import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import type { EquipmentWithDetails, ZoneWithChildren } from "../types";
import { detectionLabel, isMonitoringOff, listCameras } from "./cameras";

const eq = (over: Partial<EquipmentWithDetails>) =>
  ({ type: "camera", enabled: true, dataBindings: [], ...over }) as EquipmentWithDetails;
const zone = (id: string, name: string, children: ZoneWithChildren[] = []) =>
  ({ id, name, children }) as unknown as ZoneWithChildren;
const tree = [zone("root", "Maison", [zone("out", "Extérieur"), zone("living", "Salon")])];

describe("listCameras", () => {
  it("keeps the cameras in use, in the order of the rooms, then by name", () => {
    const list = listCameras(
      [
        eq({ id: "1", name: "Salon", zoneId: "living" }),
        eq({ id: "2", name: "Terrasse", zoneId: "out" }),
        eq({ id: "3", name: "Garage", zoneId: "out" }),
        eq({ id: "4", name: "Off", zoneId: "out", enabled: false }),
        eq({ id: "5", name: "Lampe", zoneId: "out", type: "light_onoff" }),
      ],
      tree,
    );
    expect(list.map((c) => [c.camera.name, c.room])).toEqual([
      ["Garage", "Extérieur"],
      ["Terrasse", "Extérieur"],
      ["Salon", "Salon"],
    ]);
  });

  it("lists a camera whose room is not loaded, last and without a room", () => {
    const list = listCameras(
      [eq({ id: "1", name: "A", zoneId: "?" }), eq({ id: "2", name: "B", zoneId: "out" })],
      tree,
    );
    expect(list.map((c) => [c.camera.name, c.room])).toEqual([
      ["B", "Extérieur"],
      ["A", null],
    ]);
  });
});

describe("isMonitoringOff", () => {
  const withValue = (value: unknown) =>
    ({
      dataBindings: [{ category: "camera_monitoring", value }],
    }) as unknown as EquipmentWithDetails;

  it("is true only when the camera says so", () => {
    expect(isMonitoringOff(withValue(false))).toBe(true);
    expect(isMonitoringOff(withValue(true))).toBe(false);
    expect(isMonitoringOff(withValue(null))).toBe(false);
    expect(isMonitoringOff(eq({}))).toBe(false);
  });
});

describe("detectionLabel", () => {
  const t = ((key: string) => key) as unknown as TFunction;

  it("names the kinds Sowel knows and leaves the others as sent", () => {
    expect(detectionLabel("human", t)).toBe("cameras.detection.person");
    expect(detectionLabel("person", t)).toBe("cameras.detection.person");
    expect(detectionLabel("vehicle", t)).toBe("cameras.detection.vehicle");
    expect(detectionLabel("motion", t)).toBe("cameras.detection.movement");
    expect(detectionLabel("package", t)).toBe("package");
  });
});
