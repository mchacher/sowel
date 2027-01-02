import { describe, expect, it } from "vitest";
import type { EquipmentWithDetails } from "../../types";
import { awningsSummary, shuttersPosition } from "./covers-summary";

/** `undefined`: no position binding at all, as with a one-way remote. */
const cover = (position: number | null | undefined) =>
  ({
    dataBindings:
      position === undefined
        ? []
        : [{ alias: "position", category: "shutter_position", value: position }],
  }) as unknown as EquipmentWithDetails;

describe("shuttersPosition", () => {
  it("is the rounded mean of the known positions", () => {
    expect(shuttersPosition([cover(0), cover(25), cover(null)])).toBe(13);
    expect(shuttersPosition([cover(0), cover(0)])).toBe(0);
  });

  it("is unknown when nothing is known", () => {
    expect(shuttersPosition([])).toBeNull();
    expect(shuttersPosition([cover(null), cover(undefined)])).toBeNull();
  });

  it("does not read closed when one shutter does not say where it is (#1768)", () => {
    expect(shuttersPosition([cover(0), cover(null)])).toBeNull();
    expect(shuttersPosition([cover(0), cover(undefined)])).toBeNull();
    // 4 % is drawn closed too.
    expect(shuttersPosition([0, 0, 0, 0, 20, null].map(cover))).toBeNull();
  });
});

describe("awningsSummary", () => {
  it("reads a position bound by name, as the awning's own tile does", () => {
    const named = {
      dataBindings: [{ alias: "position", category: "generic", value: 0 }],
    } as unknown as EquipmentWithDetails;
    expect(awningsSummary([named]).deployed).toBe(0);
  });

  it("has a word only when every awning says the same", () => {
    expect(awningsSummary([cover(0), cover(0)])).toEqual({
      deployed: 0,
      total: 2,
      labelKey: "controls.retracted",
    });
    expect(awningsSummary([cover(40), cover(100)]).labelKey).toBe("controls.deployed");
    expect(awningsSummary([cover(0), cover(100)]).labelKey).toBeNull();
    expect(awningsSummary([]).labelKey).toBeNull();
  });

  it("counts an awning that does not say as deployed, without the word (#1768)", () => {
    expect(awningsSummary([cover(null), cover(undefined)])).toEqual({
      deployed: 2,
      total: 2,
      labelKey: null,
    });
  });
});
