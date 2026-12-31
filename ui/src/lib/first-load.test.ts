import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as FirstLoad from "./first-load";

let lib: typeof FirstLoad;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  lib = await import("./first-load");
});
afterEach(() => vi.useRealTimers());

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("first load (spec 276)", () => {
  it("runs at once when nothing is being loaded", () => {
    const run = vi.fn();
    lib.afterFirstLoad(run);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("waits for every read, a failed one included, then runs at once again", async () => {
    let done = () => {};
    lib.beginFirstLoad([
      Promise.reject(new Error("down")),
      new Promise<void>((resolve) => (done = resolve)),
    ]);
    const run = vi.fn();
    lib.afterFirstLoad(run);
    await flush();
    expect(run).not.toHaveBeenCalled();
    done();
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    lib.afterFirstLoad(run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not wait for ever for a read that never ends", async () => {
    lib.beginFirstLoad([new Promise(() => {})]);
    const run = vi.fn();
    lib.afterFirstLoad(run);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
