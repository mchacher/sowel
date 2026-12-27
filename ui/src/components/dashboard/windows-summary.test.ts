import { describe, expect, it } from "vitest";
import { windowsSummary } from "./windows-summary";
import type { EquipmentWithDetails } from "../../types";

/** A window at a position, or one that reports nothing. */
const win = (position: number | null) =>
  ({
    type: "window",
    dataBindings:
      position === null
        ? []
        : [{ alias: "position", category: "shutter_position", value: position }],
  }) as unknown as EquipmentWithDetails;

describe("windowsSummary (spec 257)", () => {
  it("says all closed only when every window is proven closed", () => {
    expect(windowsSummary([win(0), win(0)])).toEqual({
      open: 0,
      total: 2,
      labelKey: "controls.windowsAllClosed",
    });
  });

  it("says unknown when none is open but one says nothing", () => {
    expect(windowsSummary([win(0), win(null)]).labelKey).toBe("controls.windowsUnknown");
  });

  it("counts as soon as one is open, whatever the others say", () => {
    expect(windowsSummary([win(5), win(null), win(0)])).toEqual({
      open: 1,
      total: 3,
      labelKey: null,
    });
  });
});
