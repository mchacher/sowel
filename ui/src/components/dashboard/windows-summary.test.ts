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

  it("counts a window that says nothing as open (#1768)", () => {
    expect(windowsSummary([win(0), win(null)])).toEqual({ open: 1, total: 2, labelKey: null });
  });

  it("counts as soon as one is open, whatever the others say", () => {
    expect(windowsSummary([win(5), win(null), win(0)])).toEqual({
      open: 2,
      total: 3,
      labelKey: null,
    });
  });
});
