import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EnergyStatus } from "../types";

const api = vi.hoisted(() => ({ getEnergyStatus: vi.fn(), getEnergyHistory: vi.fn() }));
vi.mock("../api", () => api);

import { useEnergy } from "./useEnergy";

const status = (available: boolean): EnergyStatus => ({
  available,
  hasProduction: available,
  sources: [],
  lastDataAt: null,
  tariffConfigured: available,
});

describe("checkAvailability (#1685)", () => {
  beforeEach(() => {
    api.getEnergyStatus.mockReset();
    useEnergy.setState({ available: null, hasProduction: false, tariffConfigured: false });
  });

  it("keeps what it knew when the server does not answer", async () => {
    api.getEnergyStatus.mockResolvedValueOnce(status(true));
    await useEnergy.getState().checkAvailability();

    api.getEnergyStatus.mockRejectedValueOnce(new Error("network"));
    await useEnergy.getState().checkAvailability();
    expect(useEnergy.getState()).toMatchObject({
      available: true,
      hasProduction: true,
      tariffConfigured: true,
    });
  });

  it("ignores an answer that arrives after a more recent one", async () => {
    let answerFirst: (s: EnergyStatus) => void = () => {};
    api.getEnergyStatus.mockReturnValueOnce(new Promise((r) => (answerFirst = r)));
    api.getEnergyStatus.mockResolvedValueOnce(status(true));

    const first = useEnergy.getState().checkAvailability();
    await useEnergy.getState().checkAvailability();
    answerFirst(status(false));
    await first;
    expect(useEnergy.getState().available).toBe(true);
  });
});
