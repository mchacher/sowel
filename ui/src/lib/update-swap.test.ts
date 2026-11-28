import { describe, it, expect } from "vitest";
import { isSwapDone, type Baseline } from "./update-swap";

const NOW = Date.UTC(2026, 10, 28, 23, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const up = (ms: number, version?: string) => ({ uptime: { ms }, version });
const fresh = (version: string | null = null): Baseline => ({
  mountedAt: NOW,
  boot: null,
  version,
});

describe("isSwapDone (#1337, #1338)", () => {
  it("only records the baseline on the first answer", () => {
    const b = fresh();
    expect(isSwapDone(b, up(3 * DAY, "1.65.0"), NOW, NOW + 200)).toBe(false);
    expect(b).toMatchObject({ boot: NOW + 200 - 3 * DAY, version: "1.65.0" });
  });

  it("keeps a version seeded from the store", () => {
    const b = fresh("1.65.0");
    isSwapDone(b, up(3 * DAY, "1.65.0"), NOW, NOW + 200);
    expect(b.version).toBe("1.65.0");
  });

  it("is done at once when the first answer already runs another version", () => {
    expect(isSwapDone(fresh("1.65.0"), up(4000, "1.66.0"), NOW, NOW + 200)).toBe(true);
  });

  it("is not done for the same process answering later", () => {
    const b = fresh();
    isSwapDone(b, up(3 * DAY), NOW, NOW + 200);
    expect(isSwapDone(b, up(3 * DAY + 30_000), NOW + 29_900, NOW + 30_100)).toBe(false);
  });

  // The review's case: a request in flight while the phone sleeps comes back
  // minutes late, from the same process. It must not look like a younger one.
  it("is not done for a same-process answer that took minutes to arrive", () => {
    const b = fresh();
    isSwapDone(b, up(3 * DAY), NOW, NOW + 200);
    const sentAt = NOW + 3000;
    expect(isSwapDone(b, up(3 * DAY + 3100), sentAt, sentAt + 5 * 60_000)).toBe(false);
  });

  it("is done when a younger process answers with the same version", () => {
    const b = fresh();
    isSwapDone(b, up(3 * DAY, "1.65.0"), NOW, NOW + 200);
    expect(isSwapDone(b, up(4000, "1.65.0"), NOW + 20_000, NOW + 20_200)).toBe(true);
  });

  it("is done when the first answer comes from a process started after mount", () => {
    // The old process was already gone when the overlay opened (restart).
    expect(isSwapDone(fresh(), up(4000), NOW + 15_000, NOW + 15_200)).toBe(true);
  });

  it("is done on a new version even without a version on the first answer", () => {
    const b = fresh("1.65.0");
    isSwapDone(b, up(3 * DAY), NOW, NOW + 200);
    expect(isSwapDone(b, up(3 * DAY + 3000, "1.66.0"), NOW + 3000, NOW + 3200)).toBe(true);
  });
});
