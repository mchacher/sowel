import { describe, expect, it } from "vitest";
import { declaredKinds } from "./camera-detection.js";

describe("declaredKinds (spec 251)", () => {
  it("reads the makers' words, in one order", () => {
    expect(declaredKinds(["vehicle", "human", "person", "doorbell"])).toEqual([
      "person",
      "vehicle",
    ]);
  });
  it("offers every kind when the integration declares nothing", () => {
    expect(declaredKinds(undefined)).toEqual(["person", "animal", "vehicle", "movement"]);
  });
  it("offers none when nothing declared is a detection Sowel knows", () => {
    expect(declaredKinds(["doorbell"])).toEqual([]);
  });
});
