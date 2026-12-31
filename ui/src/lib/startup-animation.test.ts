import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberStartupAnimation, STARTUP_ANIMATION_KEY } from "./startup-animation";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("rememberStartupAnimation (spec 276)", () => {
  it("keeps « off » only for an explicit false", () => {
    rememberStartupAnimation({ language: "fr", startupAnimation: false });
    expect(store.get(STARTUP_ANIMATION_KEY)).toBe("off");
  });

  it("forgets it when the animation is on again, or was never chosen", () => {
    store.set(STARTUP_ANIMATION_KEY, "off");
    rememberStartupAnimation({ language: "fr", startupAnimation: true });
    expect(store.has(STARTUP_ANIMATION_KEY)).toBe(false);
    store.set(STARTUP_ANIMATION_KEY, "off");
    rememberStartupAnimation({ language: "fr" });
    expect(store.has(STARTUP_ANIMATION_KEY)).toBe(false);
  });

  it("does not throw without storage", () => {
    const refuse = () => {
      throw new Error("SecurityError");
    };
    vi.stubGlobal("localStorage", { setItem: refuse, removeItem: refuse });
    expect(() =>
      rememberStartupAnimation({ language: "fr", startupAnimation: false }),
    ).not.toThrow();
    expect(() => rememberStartupAnimation(undefined)).not.toThrow();
  });
});
