import { describe, expect, it } from "vitest";
import { CellGuard, type CellsInput } from "./battery-cells.js";

const LOW = 3.08;
const FINE = 3.2;

/** Readings every 10 s from `t`: what the last one allows. */
function feed(
  guard: CellGuard,
  fromS: number,
  forS: number,
  input: Partial<CellsInput>,
  everyS = 10,
) {
  let most: number | null = null;
  for (let s = fromS; s <= fromS + forS; s += everyS) {
    most = guard.next({
      at: 1e12 + s * 1000,
      minV: LOW,
      powerW: -900,
      level: 12,
      thresholdV: 3.1,
      ...input,
    });
  }
  return most;
}

describe("CellGuard (spec 275, FR2)", () => {
  it("goes down in steps while the cells stay low, then rests", () => {
    const guard = new CellGuard();
    expect(feed(guard, 0, 50, {})).toBeNull();
    expect(feed(guard, 60, 0, {})).toBe(450);
    expect(feed(guard, 70, 50, { powerW: -450 })).toBe(450);
    expect(feed(guard, 130, 0, { powerW: -450 })).toBe(225);
    expect(feed(guard, 140, 60, { powerW: -225 })).toBe(0);
    // At rest they rise again, which proves nothing.
    expect(feed(guard, 210, 7200, { powerW: 0, minV: 3.23 })).toBe(0);
  });

  it("a step that was enough stays there", () => {
    const guard = new CellGuard();
    feed(guard, 0, 60, {});
    expect(feed(guard, 70, 3600, { powerW: -450, minV: 3.13 })).toBe(450);
  });

  it("low at a small power, the cells are empty: rest at once after the 60 s", () => {
    expect(feed(new CellGuard(), 0, 60, { powerW: -250 })).toBe(0);
  });

  it("an oven that beats never counts", () => {
    const guard = new CellGuard();
    for (let beat = 0; beat < 40; beat++) {
      feed(guard, beat * 70, 30, {});
      expect(feed(guard, beat * 70 + 40, 20, { powerW: -250, minV: FINE })).toBeNull();
    }
  });

  it("0.10 V lower: a start says nothing, 15 s make a step, and not to zero", () => {
    const guard = new CellGuard();
    expect(feed(guard, 0, 10, { minV: 2.95 }, 5)).toBeNull();
    expect(feed(guard, 15, 0, { minV: FINE })).toBeNull();
    expect(feed(guard, 20, 10, { minV: 3.0 }, 5)).toBeNull();
    expect(feed(guard, 35, 0, { minV: 3.0 })).toBe(450);
  });

  it.each([
    ["the level fell to 0", 0, 9, 10],
    ["the level stayed at 40 %", 40, 49, 50],
    ["it cannot gain 10 points", 95, 99, 100],
  ])("is lifted by a real charge: %s", (_name, lowest, notYet, lifted) => {
    const guard = new CellGuard();
    feed(guard, 0, 60, { level: lowest + 1 });
    feed(guard, 70, 0, { level: lowest, powerW: 0 });
    expect(feed(guard, 80, 0, { level: notYet, powerW: 700 })).toBe(450);
    expect(feed(guard, 90, 0, { level: null, powerW: 700 })).toBe(450);
    expect(feed(guard, 100, 0, { level: lifted, powerW: 700 })).toBeNull();
  });

  it("the same reading counts once, and a gap starts afresh", () => {
    const guard = new CellGuard();
    for (let i = 0; i < 100; i++) expect(feed(guard, 0, 0, {})).toBeNull();
    expect(feed(guard, 61, 0, {})).toBeNull();
    expect(feed(guard, 200, 50, {})).toBeNull();
    expect(feed(guard, 260, 0, {})).toBe(450);
  });

  it("says nothing of cells at rest or in charge, however low", () => {
    const guard = new CellGuard();
    expect(feed(guard, 0, 600, { powerW: 0, minV: 2.9 })).toBeNull();
    expect(feed(guard, 610, 600, { powerW: 730, minV: 2.9 })).toBeNull();
  });

  it("another threshold starts afresh", () => {
    const guard = new CellGuard();
    expect(feed(guard, 0, 60, {})).toBe(450);
    expect(feed(guard, 70, 600, { thresholdV: 3.0 })).toBeNull();
  });
});
