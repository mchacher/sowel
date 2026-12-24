import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EquipmentWithDetails } from "../types";

const api = vi.hoisted(() => ({ getEquipments: vi.fn() }));
vi.mock("../api", async (original) => ({ ...(await original<object>()), ...api }));

import { forgetCameraPictures, keepCameraPicture, readCameraPicture } from "../lib/camera-pictures";
import { useEquipments } from "./useEquipments";

const camera = (monitoring: boolean) =>
  ({
    id: "cam",
    type: "camera",
    dataBindings: [
      { alias: "surveillance", category: "camera_monitoring", value: monitoring },
      { alias: "motion", category: "motion", value: true },
    ],
    orderBindings: [],
  }) as unknown as EquipmentWithDetails;

/** Spec 253, FR4: on any page, a picture does not outlive the monitoring. */
describe("the picture of a camera in the equipment store", () => {
  beforeEach(() => {
    URL.createObjectURL = () => "blob:1";
    URL.revokeObjectURL = () => {};
    keepCameraPicture("cam", new Blob(["x"]), new Date().toISOString());
    useEquipments.setState({ equipments: [camera(true)] });
  });
  afterEach(() => {
    forgetCameraPictures();
    useEquipments.setState({ equipments: [] });
  });

  it("is erased when the monitoring is turned off, not by another value", () => {
    const { handleEquipmentDataChanged } = useEquipments.getState();
    handleEquipmentDataChanged("cam", "motion", false);
    handleEquipmentDataChanged("cam", "surveillance", true);
    expect(readCameraPicture("cam")).not.toBeNull();
    handleEquipmentDataChanged("cam", "surveillance", false);
    expect(readCameraPicture("cam")).toBeNull();
  });

  it("is erased when the cut was missed and read later", async () => {
    api.getEquipments.mockResolvedValue([camera(false)]);
    await useEquipments.getState().fetchEquipments();
    expect(readCameraPicture("cam")).toBeNull();
  });
});
