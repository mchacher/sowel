import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { CONFIRM_TIMEOUT_MS, SETTLE_MS, useCameraMonitoring } from "./useCameraMonitoring";

const order = vi.fn();
const mount = (reported: unknown) =>
  renderHook(({ value }) => useCameraMonitoring(value, order), {
    initialProps: { value: reported },
  });
const toggle = (hook: ReturnType<typeof mount>, on: boolean) =>
  act(async () => hook.result.current.toggle(on));

describe("useCameraMonitoring (spec 248, FR11)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    order.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it("shows the state asked at once, until the camera reports it", async () => {
    const hook = mount(true);
    await toggle(hook, false);
    expect(hook.result.current).toMatchObject({ on: false, pending: true });
    hook.rerender({ value: false });
    expect(hook.result.current).toMatchObject({ on: false, pending: false, unconfirmed: false });
  });

  it("follows the camera again once it answered", async () => {
    const hook = mount(true);
    await toggle(hook, false);
    hook.rerender({ value: false });
    hook.rerender({ value: true });
    expect(hook.result.current).toMatchObject({ on: true, pending: false });
  });

  it("returns to the reported state and says so when nothing comes", async () => {
    const hook = mount(true);
    await toggle(hook, false);
    act(() => void vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS));
    expect(hook.result.current).toMatchObject({ on: true, pending: false, unconfirmed: true });
    // The state asked comes at last: nothing left to say.
    hook.rerender({ value: false });
    expect(hook.result.current).toMatchObject({ on: false, unconfirmed: false });
  });

  it("returns to the reported state when the order fails", async () => {
    order.mockRejectedValueOnce(new Error("boom"));
    const hook = mount(true);
    await toggle(hook, false);
    expect(hook.result.current).toMatchObject({ on: true, pending: false, unconfirmed: false });
  });

  it("holds the last order when the one before shows up late", async () => {
    const hook = mount(true);
    await toggle(hook, false);
    await toggle(hook, true);
    expect(order.mock.calls).toEqual([[false], [true]]);
    expect(hook.result.current).toMatchObject({ on: true, pending: true });
    hook.rerender({ value: false });
    expect(hook.result.current).toMatchObject({ on: true, pending: true });
    act(() => void vi.advanceTimersByTime(SETTLE_MS));
    expect(hook.result.current).toMatchObject({ on: true, pending: true });
    hook.rerender({ value: true });
    expect(hook.result.current).toMatchObject({ on: true, pending: false });
  });

  it("stops waiting when the order before never shows up", async () => {
    const hook = mount(true);
    await toggle(hook, false);
    await toggle(hook, true);
    act(() => void vi.advanceTimersByTime(SETTLE_MS));
    expect(hook.result.current).toMatchObject({ on: true, pending: false, unconfirmed: false });
  });

  it("forgets the order once a silent camera starts reporting", async () => {
    const hook = mount(null);
    await toggle(hook, true);
    hook.rerender({ value: false });
    expect(hook.result.current).toMatchObject({ on: false, known: true, pending: false });
  });

  it("does not wait for a camera that never reports its monitoring", async () => {
    const hook = mount(null);
    await toggle(hook, true);
    expect(hook.result.current).toMatchObject({ on: true, known: false, pending: false });
  });
});
