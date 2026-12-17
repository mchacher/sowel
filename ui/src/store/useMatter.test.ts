import { describe, it, expect, vi, beforeEach } from "vitest";
import type { MatterStatus } from "../types";

// Spec 236 — `matter.status.changed` carries no pairing codes (the event bus
// reaches every plugin), so the store must re-read the status, not replace it.
const hooks = vi.hoisted(() => ({ current: null as null | { onStatus: () => void } }));
vi.mock("./useWebSocket", () => ({
  registerMatterWsHooks: (h: { onStatus: () => void }) => {
    hooks.current = h;
  },
}));
vi.mock("../api", () => ({ getMatterStatus: vi.fn(), getMatterExposures: vi.fn() }));
vi.mock("../i18n/matter", () => ({}));

import * as api from "../api";
import { useMatter } from "./useMatter";

const withPairing: MatterStatus = {
  enabled: true,
  state: "waiting_pairing",
  port: 5540,
  pairing: { qrPairingCode: "MT:ABC", manualPairingCode: "34970112332", qrSvg: "<svg/>" },
  fabrics: [],
  exposedCount: 0,
  shadowMode: false,
};

beforeEach(() => {
  useMatter.getState().reset();
  vi.mocked(api.getMatterStatus).mockReset().mockResolvedValue(withPairing);
  vi.mocked(api.getMatterExposures).mockReset().mockResolvedValue([]);
});

describe("useMatter — status events", () => {
  it("re-reads the status on the event and keeps the pairing block", async () => {
    await useMatter.getState().refresh();
    const { pairing: _p, ...bare } = withPairing;
    void _p;
    // What the server now emits: the status without its pairing.
    useMatter.setState({ status: bare as MatterStatus });
    hooks.current!.onStatus();
    await vi.waitFor(() => expect(useMatter.getState().status?.pairing).toBeDefined());
    expect(api.getMatterStatus).toHaveBeenCalledTimes(2);
  });

  it("does nothing while no screen has loaded the store", () => {
    hooks.current!.onStatus();
    expect(api.getMatterStatus).not.toHaveBeenCalled();
  });
});
