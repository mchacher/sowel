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
  afterEach(() => vi.restoreAllMocks());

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

  it("asks again when monitoring changes, and keeps a usable picture meanwhile", async () => {
    const { result, rerender, unmount } = mount();
    await waitFor(() => expect(result.current.url).toBe("blob:1"));

    api.fetchCameraSnapshot.mockRejectedValueOnce(new Error("502"));
    rerender({ on: false });
    await waitFor(() => expect(result.current.error).toBe(true));
    // Still shown, so not revoked.
    expect(result.current.url).toBe("blob:1");
    expect(revoked).toEqual([]);

    rerender({ on: true });
    await waitFor(() => expect(result.current.url).toBe("blob:2"));
    expect(result.current.error).toBe(false);
    expect(revoked).toEqual(["blob:1"]);

    act(() => unmount());
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });
});
