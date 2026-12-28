/** The Live page renders at every meter reading: the arbitration panel must not follow it. */
import { expect, it, vi } from "vitest";
import { act, render, screen } from "../../test-utils";
import { useArbiter } from "../../store/useArbiter";
import type { ArbiterPublicState } from "../../types";
import { ArbitrationSurface } from "./ArbitrationSurface";

const timeline = vi.hoisted(() => vi.fn(() => null));
vi.mock("./ArbiterTimeline", () => ({ ArbiterTimeline: timeline }));

it("renders when the arbiter's state changes, not when the page does", () => {
  const state = {
    enabled: true,
    state: "active",
    availableSurplusW: 1900,
    loads: [],
    engageMarginW: 100,
    dormant: false,
  } as unknown as ArbiterPublicState;
  useArbiter.setState({ state, fetch: async () => {} });
  const page = (reading: number) => (
    <div data-reading={reading}>
      <ArbitrationSurface />
    </div>
  );
  const { rerender } = render(page(1));
  expect(timeline).toHaveBeenCalledTimes(1);

  rerender(page(2));
  expect(timeline).toHaveBeenCalledTimes(1);

  act(() => useArbiter.getState().patchStatus("active", 700));
  expect(timeline).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/700/)).toBeTruthy();
});
