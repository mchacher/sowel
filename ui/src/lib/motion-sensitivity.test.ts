import { describe, it, expect } from "vitest";
import { reportedSensitivity, sensitivityRowState } from "./motion-sensitivity";

describe("sensitivityRowState (spec 234)", () => {
  it("shows the reported value when nothing was picked", () => {
    expect(sensitivityRowState(null, "medium")).toEqual({
      selected: "medium",
      waiting: false,
      summary: "value",
    });
  });

  it("says unknown when the sensor never reported it", () => {
    expect(sensitivityRowState(null, null)).toEqual({
      selected: null,
      waiting: false,
      summary: "unknown",
    });
  });

  it("selects the pick and waits while the sensor still reports the old value", () => {
    expect(sensitivityRowState("low", "medium")).toEqual({
      selected: "low",
      waiting: true,
      summary: "waiting",
    });
    expect(sensitivityRowState("low", null).waiting).toBe(true);
  });

  it("stops waiting once the sensor reports the pick", () => {
    expect(sensitivityRowState("low", "low")).toEqual({
      selected: "low",
      waiting: false,
      summary: "value",
    });
  });
});

describe("reportedSensitivity", () => {
  it("reads null, undefined and empty as unknown", () => {
    expect(reportedSensitivity(null)).toBeNull();
    expect(reportedSensitivity(undefined)).toBeNull();
    expect(reportedSensitivity("")).toBeNull();
    expect(reportedSensitivity("high")).toBe("high");
  });
});
