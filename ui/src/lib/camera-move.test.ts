import { describe, expect, it } from "vitest";
import {
  cameraHasOpticalZoom,
  cameraMoveDirections,
  cameraPresets,
  clampPan,
  nextZoom,
  PRESET_NAME_MAX,
  presetNameValid,
} from "./camera-move";

describe("cameraMoveDirections (spec 261)", () => {
  it("draws the four arrows when the list is missing or empty", () => {
    expect(cameraMoveDirections(undefined)).toEqual(["up", "down", "left", "right"]);
    expect(cameraMoveDirections([])).toEqual(["up", "down", "left", "right"]);
  });

  it("keeps the accepted directions in a fixed order, zoom aside", () => {
    expect(cameraMoveDirections(["right", "left", "zoom_in"])).toEqual(["left", "right"]);
  });

  it("ignores a word it does not know", () => {
    expect(cameraMoveDirections(["up", "spin"])).toEqual(["up"]);
  });
});

describe("cameraHasOpticalZoom", () => {
  it("needs both ways", () => {
    expect(cameraHasOpticalZoom(["zoom_in", "zoom_out", "up"])).toBe(true);
    expect(cameraHasOpticalZoom(["zoom_in"])).toBe(false);
    expect(cameraHasOpticalZoom(undefined)).toBe(false);
  });
});

describe("cameraPresets", () => {
  it("reads a good list", () => {
    expect(
      cameraPresets([
        { id: "1", name: "Portail" },
        { id: 2, name: " Allée " },
      ]),
    ).toEqual([
      { id: "1", name: "Portail" },
      { id: "2", name: "Allée" },
    ]);
  });

  it("reads anything else as no position", () => {
    expect(cameraPresets(null)).toEqual([]);
    expect(cameraPresets("1,2")).toEqual([]);
    expect(cameraPresets({ id: "1" })).toEqual([]);
  });

  it("skips the rows without a usable id, keeps a missing name empty", () => {
    expect(cameraPresets([{ name: "x" }, null, { id: "" }, { id: "3" }])).toEqual([
      { id: "3", name: "" },
    ]);
  });
});

describe("nextZoom", () => {
  it("goes 1, 2, 4 and stays at the ends", () => {
    expect(nextZoom(1, 1)).toBe(2);
    expect(nextZoom(2, 1)).toBe(4);
    expect(nextZoom(4, 1)).toBe(4);
    expect(nextZoom(2, -1)).toBe(1);
    expect(nextZoom(1, -1)).toBe(1);
  });
});

describe("clampPan", () => {
  it("allows no offset at x1", () => {
    expect(clampPan({ x: 0.3, y: -0.2 }, 1)).toEqual({ x: 0, y: 0 });
  });

  it("keeps an offset inside the picture", () => {
    expect(clampPan({ x: 0.2, y: -0.4 }, 2)).toEqual({ x: 0.2, y: -0.4 });
  });

  it("stops at the picture's edge", () => {
    expect(clampPan({ x: 0.9, y: -0.9 }, 2)).toEqual({ x: 0.5, y: -0.5 });
    expect(clampPan({ x: 3, y: 0 }, 4)).toEqual({ x: 1.5, y: 0 });
  });
});

describe("presetNameValid", () => {
  it("needs 1 to 32 characters that are not only spaces", () => {
    expect(presetNameValid("")).toBe(false);
    expect(presetNameValid("   ")).toBe(false);
    expect(presetNameValid("x".repeat(PRESET_NAME_MAX + 1))).toBe(false);
    expect(presetNameValid("Portail")).toBe(true);
  });
});
