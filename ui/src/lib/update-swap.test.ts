import { describe, it, expect } from "vitest";
import { isSwapDone, type Baseline } from "./update-swap";

const NOW = Date.UTC(2026, 10, 28, 23, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const up = (ms: number, version?: string) => ({ uptime: { ms }, version });

describe("isSwapDone (#1337, #1338)", () => {
  it("only records the baseline on the first answer", () => {
    const b: Baseline = { boot: null, version: null };
    expect(isSwapDone(b, up(3 * DAY, "1.65.0"), NOW)).toBe(false);
    expect(b).toEqual({ boot: NOW - 3 * DAY, version: "1.65.0" });
  });

  it("keeps a version seeded from the store", () => {
    const b: Baseline = { boot: null, version: "1.65.0" };
    isSwapDone(b, up(3 * DAY, "1.65.0"), NOW);
    expect(b.version).toBe("1.65.0");
  });

  it("is done at once when the first answer already runs another version", () => {
    const b: Baseline = { boot: null, version: "1.65.0" };
    expect(isSwapDone(b, up(4000, "1.66.0"), NOW)).toBe(true);
  });

  it("is not done for the same process answering later, latency included", () => {
    const b: Baseline = { boot: null, version: null };
    isSwapDone(b, up(3 * DAY), NOW);
    // 30 s later, the answer took 3 s longer than the first one.
    expect(isSwapDone(b, up(3 * DAY + 27_000), NOW + 30_000)).toBe(false);
  });

  it("is done when a younger process answers with the same version", () => {
    const b: Baseline = { boot: null, version: null };
    isSwapDone(b, up(3 * DAY, "1.65.0"), NOW);
    expect(isSwapDone(b, up(4000, "1.65.0"), NOW + 20_000)).toBe(true);
  });

  it("is done on a new version even without a version on the first answer", () => {
    const b: Baseline = { boot: null, version: "1.65.0" };
    isSwapDone(b, up(3 * DAY), NOW);
    expect(isSwapDone(b, up(3 * DAY + 3000, "1.66.0"), NOW + 3000)).toBe(true);
  });
});
