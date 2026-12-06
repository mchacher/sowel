import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useAnnexes } from "../../store/useAnnexes";
import * as api from "../../api";
import type { Annex } from "../../types";
import { useSoliteUpdates } from "./useSoliteUpdates";

// #1377 — the Solite updates counted in the top bar and the menu: an admin's only.

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getAnnexes: vi.fn(),
}));

const solite = {
  id: "annex-1",
  name: "Garage",
  address: "http://192.168.1.42",
  version: "0.12.0",
  updates: {
    software: { latest: "0.13.0", releaseUrl: null },
    recipes: [{ id: "a", name: "A", version: "1.0.0", latestVersion: "1.1.0" }],
  },
} as unknown as Annex;

afterEach(() => {
  useAnnexes.setState({ annexes: [], loaded: false });
  vi.clearAllMocks();
});

describe("useSoliteUpdates", () => {
  it("counts the software and the recipes for an admin, reading the list once", async () => {
    vi.mocked(api.getAnnexes).mockResolvedValue([solite]);
    const { result } = renderHook(() => {
      // Two callers at once (the layout's and the sidebar's): one read.
      useSoliteUpdates(true);
      return useSoliteUpdates(true);
    });
    await waitFor(() => expect(result.current).toBe(2));
    expect(api.getAnnexes).toHaveBeenCalledTimes(1);
  });

  it("is zero for a standard user and reads nothing", () => {
    useAnnexes.setState({ annexes: [solite], loaded: false });
    const { result } = renderHook(() => useSoliteUpdates(false));
    expect(result.current).toBe(0);
    expect(api.getAnnexes).not.toHaveBeenCalled();
  });
});
