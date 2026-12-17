/**
 * Spec 236 — the « Voice assistants (Matter) » row: save sends the exposure and
 * the voice name, a name over 32 bytes is refused before any request, a taken
 * name shows the server's refusal, a gate says what voice opening risks, and
 * the row stays with a note while the bridge is off.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent } from "../../test-utils";
import { MatterExposurePanel } from "./MatterExposurePanel";
import * as api from "../../api";
import { useMatter } from "../../store/useMatter";
import type { EquipmentWithDetails, MatterExposureView, MatterStatus } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getMatterStatus: vi.fn(),
  getMatterExposures: vi.fn(),
  setEquipmentMatter: vi.fn(),
}));

const status: MatterStatus = {
  enabled: true,
  state: "waiting_pairing",
  port: 5540,
  fabrics: [],
  exposedCount: 0,
  shadowMode: false,
};

function equipment(type: string): EquipmentWithDetails {
  return { id: "e1", name: "Lampes", type } as unknown as EquipmentWithDetails;
}

function view(over: Partial<MatterExposureView> = {}): MatterExposureView {
  return {
    equipmentId: "e1",
    equipmentName: "Lampes",
    zoneName: "Chambre",
    type: "light_onoff",
    exposed: false,
    voiceName: null,
    effectiveName: "Lampes",
    truncated: false,
    eligible: true,
    reachable: true,
    ...over,
  };
}

function renderPanel(type = "light_onoff") {
  return render(
    <MemoryRouter>
      <MatterExposurePanel equipment={equipment(type)} defaultOpen />
    </MemoryRouter>,
  );
}

function seed(v: MatterExposureView, s: MatterStatus = status) {
  vi.mocked(api.getMatterStatus).mockResolvedValue(s);
  vi.mocked(api.getMatterExposures).mockResolvedValue([v]);
  useMatter.setState({ status: s, exposures: [v], loaded: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  useMatter.getState().reset();
});

describe("MatterExposurePanel", () => {
  it("exposes under a voice name and saves both", async () => {
    seed(view());
    vi.mocked(api.setEquipmentMatter).mockResolvedValue(view({ exposed: true }));
    renderPanel();
    expect((screen.getByRole("button", { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    await userEvent.click(screen.getByRole("switch", { name: /expose to voice assistants/i }));
    await userEvent.type(screen.getByLabelText(/voice name/i), "Ma chambre");
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));

    expect(api.setEquipmentMatter).toHaveBeenCalledWith("e1", {
      exposed: true,
      voiceName: "Ma chambre",
    });
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("an exposed equipment that is no longer eligible can only be turned off", async () => {
    seed(view({ exposed: true, eligible: false, voiceName: "Ma chambre" }));
    vi.mocked(api.setEquipmentMatter).mockResolvedValue(view({ eligible: false }));
    renderPanel();
    expect(screen.getByText(/no longer eligible/i)).toBeTruthy();
    expect(screen.queryByLabelText(/voice name/i)).toBeNull();

    await userEvent.click(screen.getByRole("switch", { name: /expose to voice assistants/i }));
    // Off now: it cannot be turned back on.
    expect(
      (screen.getByRole("switch", { name: /expose to voice assistants/i }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));

    expect(api.setEquipmentMatter).toHaveBeenCalledWith("e1", {
      exposed: false,
      voiceName: "Ma chambre",
    });
  });

  it("refuses a name over 32 bytes without sending it (an accent counts twice)", async () => {
    seed(view({ exposed: true }));
    renderPanel();
    await userEvent.type(screen.getByLabelText(/voice name/i), "é".repeat(17));
    expect(screen.getByRole("alert").textContent).toMatch(/32 bytes at most/i);
    expect((screen.getByRole("button", { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(api.setEquipmentMatter).not.toHaveBeenCalled();
  });

  it("shows the refusal of a name another equipment already answers to", async () => {
    seed(view({ exposed: true }));
    vi.mocked(api.setEquipmentMatter).mockRejectedValue(
      new api.ApiError(409, "message that is not parsed", {
        body: { conflictEquipmentId: "e2", conflictName: "Lampes du salon" },
      }),
    );
    renderPanel();
    await userEvent.type(screen.getByLabelText(/voice name/i), "Salon");
    await userEvent.click(screen.getByRole("button", { name: /^save$/i }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "“Lampes du salon” is already used by another exposed equipment.",
    );
  });

  it("shows a name collision inline before saving, and does not send the request", async () => {
    vi.mocked(api.getMatterStatus).mockResolvedValue(status);
    const other = view({
      equipmentId: "e2",
      equipmentName: "Lampes du salon",
      exposed: true,
      effectiveName: "Salon",
    });
    vi.mocked(api.getMatterExposures).mockResolvedValue([view({ exposed: true }), other]);
    useMatter.setState({ status, exposures: [view({ exposed: true }), other], loaded: true });
    renderPanel();
    await userEvent.type(screen.getByLabelText(/voice name/i), "salon");
    expect(screen.getByRole("alert").textContent).toBe(
      "“Lampes du salon” is already used by another exposed equipment.",
    );
    expect((screen.getByRole("button", { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(api.setEquipmentMatter).not.toHaveBeenCalled();
  });

  it("keeps the row with a link to the Matter page while the bridge is off", () => {
    seed(view(), { ...status, enabled: false, state: "disabled" });
    renderPanel();
    expect(screen.getByText(/the matter bridge is off/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /matter page/i }).getAttribute("href")).toBe("/matter");
  });

  it("warns that a gate opens by voice for anyone, unless confirmation is on", () => {
    seed(view({ type: "gate", exposed: true, warning: "gate_unconfirmed_voice" }));
    renderPanel("gate");
    expect(screen.getByText(/can open this gate by voice/i)).toBeTruthy();
  });

  it("says opening is refused when the gate asks for confirmation", () => {
    seed(view({ type: "gate", exposed: true }));
    renderPanel("gate");
    expect(screen.getByText(/opening by voice is refused/i)).toBeTruthy();
  });
});
