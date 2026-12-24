import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ fetchCameraSnapshot: vi.fn() }));
vi.mock("../api", () => api);

import { useCameraSnapshot } from "./useCameraSnapshot";

describe("useCameraSnapshot", () => {
  let made = 0;
  const revoked: string[] = [];

  beforeEach(() => {
    made = 0;
    revoked.length = 0;
    api.fetchCameraSnapshot.mockReset().mockResolvedValue(new Blob(["x"]));
    URL.createObjectURL = () => `blob:${++made}`;
    URL.revokeObjectURL = (url) => void revoked.push(url);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const mount = () =>
    renderHook(({ on }) => useCameraSnapshot("cam", true, 60_000, on), {
      initialProps: { on: true },
    });

  it("dates the picture it shows", async () => {
    const { result } = mount();
    expect(result.current.takenAt).toBeNull();
    await waitFor(() => expect(result.current.url).toBe("blob:1"));
    expect(Date.now() - Date.parse(result.current.takenAt!)).toBeLessThan(5_000);
  });

  it("shows and fetches nothing while monitoring is off, then starts anew", async () => {
    const { result, rerender, unmount } = mount();
    await waitFor(() => expect(result.current.url).toBe("blob:1"));

    localStorage.setItem("sowel_camera_last_cam", "data:tiny");
    rerender({ on: false });
    expect(result.current).toMatchObject({ url: null, last: "data:tiny", error: false });
    expect(api.fetchCameraSnapshot).toHaveBeenCalledTimes(1);
    expect(revoked).toEqual(["blob:1"]);

    rerender({ on: true });
    // The sharp view from before the cut does not come back.
    expect(result.current).toMatchObject({ url: null, last: "data:tiny" });
    await waitFor(() => expect(result.current.url).toBe("blob:2"));
    expect(result.current).toMatchObject({ last: null, error: false });
    expect(revoked).toEqual(["blob:1"]);

    act(() => unmount());
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });

  it("does not call a camera switched back on broken while it wakes up", async () => {
    vi.useFakeTimers();
    try {
      api.fetchCameraSnapshot.mockRejectedValue(new Error("502"));
      const { result, rerender } = renderHook(
        ({ on }) => useCameraSnapshot("cam", true, 60_000, on),
        { initialProps: { on: false } },
      );
      await act(async () => {});

      rerender({ on: true });
      expect(result.current.error).toBe(false);
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
      expect(result.current.error).toBe(false);

      api.fetchCameraSnapshot.mockResolvedValue(new Blob(["x"]));
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
      expect(result.current.url).toBe("blob:1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgets a failure from before the cut", async () => {
    vi.useFakeTimers();
    try {
      api.fetchCameraSnapshot.mockRejectedValue(new Error("502"));
      const { result, rerender } = mount();
      await act(async () => {});
      expect(result.current.error).toBe(true);
      rerender({ on: false });
      rerender({ on: true });
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
      expect(result.current.error).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so when it never comes back", async () => {
    vi.useFakeTimers();
    try {
      api.fetchCameraSnapshot.mockRejectedValue(new Error("502"));
      const { result, rerender } = renderHook(
        ({ on }) => useCameraSnapshot("cam", true, 60_000, on),
        { initialProps: { on: false } },
      );
      await act(async () => {});
      rerender({ on: true });
      await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
      expect(result.current.error).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never shows one camera's picture for another", async () => {
    const { result, rerender } = renderHook(({ id }) => useCameraSnapshot(id, true, 60_000), {
      initialProps: { id: "a" },
    });
    await waitFor(() => expect(result.current.url).toBe("blob:1"));
    api.fetchCameraSnapshot.mockRejectedValue(new Error("502"));
    rerender({ id: "b" });
    expect(result.current.url).toBeNull();
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.url).toBeNull();
  });
});
