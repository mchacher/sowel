import { describe, expect, it } from "vitest";
import { brightnessPercent, brightnessRaw, brightnessScale } from "./brightness.js";

describe("brightnessRaw", () => {
  it.each([
    [{}, 0, 0],
    [{}, 100, 254],
    [{ min: 0, max: 100 }, 37, 37],
    [{ min: 1, max: 255 }, 0, 1],
  ])("on %j, %i %% is %i", (order, percent, raw) => {
    expect(brightnessRaw(percent, brightnessScale(order))).toBe(raw);
  });

  it("round-trips every percentage on the Zigbee scale", () => {
    const scale = brightnessScale();
    for (let p = 0; p <= 100; p++) {
      expect(brightnessPercent(brightnessRaw(p, scale), scale)).toBe(p);
    }
  });
});
