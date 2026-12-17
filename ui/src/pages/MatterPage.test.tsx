/**
 * Spec 236 — the Matter page: the switch drives the bridge, the pairing block
 * shows the QR and the manual code, a paired bridge offers a confirmed reset,
 * and the exposed list only names what is exposed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent, waitFor } from "../test-utils";
import { MatterPage } from "./MatterPage";
import * as api from "../api";
import { useMatter } from "../store/useMatter";
import type { MatterExposureView, MatterStatus } from "../types";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getMatterStatus: vi.fn(),
  getMatterExposures: vi.fn(),
  setMatterEnabled: vi.fn(),
  resetMatterPairing: vi.fn(),
}));

const off: MatterStatus = {
  enabled: false,
  state: "disabled",
  port: 5540,
  fabrics: [],
  exposedCount: 0,
  shadowMode: false,
};
const waiting: MatterStatus = {
  ...off,
  enabled: true,
  state: "waiting_pairing",
  pairing: {
    qrPairingCode: "MT:Y.K9042C00KA0648G00",
    manualPairingCode: "34970112332",
    qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>',
  },
};
const paired: MatterStatus = {
  ...off,
  enabled: true,
  state: "paired",
  fabrics: [{ fabricIndex: 1, label: "", vendorId: 0x1217, vendorName: "Amazon" }],
  exposedCount: 1,
};

function view(over: Partial<MatterExposureView>): MatterExposureView {
  return {
    equipmentId: "e1",
    equipmentName: "Lampes",
    zoneName: "Chambre",
    type: "light_onoff",
    exposed: true,
    voiceName: "Ma chambre",
    effectiveName: "Ma chambre",
    truncated: false,
    eligible: true,
    reachable: true,
    ...over,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <MatterPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useMatter.getState().reset();
  vi.mocked(api.getMatterExposures).mockResolvedValue([
    view({}),
    view({ equipmentId: "e2", equipmentName: "Volet", exposed: false }),
  ]);
});

describe("MatterPage", () => {
  it("says the bridge is off and turns it on from the switch", async () => {
    vi.mocked(api.getMatterStatus).mockResolvedValue(off);
    vi.mocked(api.setMatterEnabled).mockResolvedValue(waiting);
    renderPage();
    const sw = await screen.findByRole("switch", { name: /matter bridge/i });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/nothing listens on the Matter port/i)).toBeTruthy();

    await userEvent.click(sw);
    expect(api.setMatterEnabled).toHaveBeenCalledWith(true);
    expect(await screen.findByText("3497-011-2332")).toBeTruthy();
    expect(screen.getByAltText(/pairing QR code/i)).toBeTruthy();
  });

  it("lists only the exposed equipments, as links", async () => {
    vi.mocked(api.getMatterStatus).mockResolvedValue(waiting);
    renderPage();
    const link = await screen.findByRole("link", { name: "Lampes" });
    expect(link.getAttribute("href")).toBe("/equipments/e1");
    expect(screen.queryByRole("link", { name: "Volet" })).toBeNull();
    expect(screen.getByText("Ma chambre")).toBeTruthy();
  });

  it("asks before resetting a paired bridge, and cancelling sends nothing", async () => {
    vi.mocked(api.getMatterStatus).mockResolvedValue(paired);
    vi.mocked(api.resetMatterPairing).mockResolvedValue(waiting);
    renderPage();
    expect(await screen.findByText("Amazon")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /reset pairing/i }));
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(api.resetMatterPairing).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /reset pairing/i }));
    await userEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    await waitFor(() => expect(api.resetMatterPairing).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("3497-011-2332")).toBeTruthy();
  });

  it("shows why the bridge could not start", async () => {
    vi.mocked(api.getMatterStatus).mockResolvedValue({
      ...off,
      enabled: true,
      state: "error",
      error: "Port 5540 is already in use",
    });
    renderPage();
    expect(await screen.findByText("Port 5540 is already in use")).toBeTruthy();
  });
});
