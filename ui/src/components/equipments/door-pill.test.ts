import { describe, it, expect } from "vitest";
import type { EquipmentType, EquipmentWithDetails } from "../../types";
import { doorWordPill, isDoorLike } from "./door-pill";

function equipment(type: EquipmentType, word: string | null): EquipmentWithDetails {
  return {
    type,
    dataBindings: word === null ? [] : [{ alias: "state", category: "generic", value: word }],
  } as unknown as EquipmentWithDetails;
}

describe("door pill (spec 190, spec 257)", () => {
  it("treats a door and a window alike, nothing else", () => {
    expect(isDoorLike("door")).toBe(true);
    expect(isDoorLike("window")).toBe(true);
    expect(isDoorLike("shutter")).toBe(false);
    expect(isDoorLike("awning")).toBe(false);
  });

  it("gives a window the door's words", () => {
    expect(doorWordPill(equipment("window", "CLOSED"))?.key).toBe("controls.doorClosed");
    expect(doorWordPill(equipment("window", "OPEN"))?.key).toBe("controls.doorOpen");
    expect(doorWordPill(equipment("window", "CLOSING"))?.key).toBe("controls.doorMoving");
    expect(doorWordPill(equipment("window", "FAULT"))?.key).toBe("controls.doorFault");
  });

  it("leaves the pill to the position when a window has no known word", () => {
    expect(doorWordPill(equipment("window", null))).toBeNull();
    expect(doorWordPill(equipment("window", "UNKNOWN"))).toBeNull();
  });

  it("draws no word pill for a shutter", () => {
    expect(doorWordPill(equipment("shutter", "CLOSED"))).toBeNull();
  });
});
