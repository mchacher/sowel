import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, userEvent } from "../../test-utils";
import i18n from "../../i18n";
import * as api from "../../api";
import { useAnnexes } from "../../store/useAnnexes";
import { useZones } from "../../store/useZones";
import type { Annex, DiscoveredBox } from "../../types";
import { AnnexesPage } from "../../pages/AnnexesPage";
import { DISCOVERY_POLL_MS, DiscoveredBoxes } from "./DiscoveredBoxes";

// Spec 230 (FR13) — the boxes heard on the network, above the address field of
// « Add an annex »: picking one fills the address; nothing shown when none.

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getDiscoveredBoxes: vi.fn(),
}));
const mockedDiscovered = vi.mocked(api.getDiscoveredBoxes);

const detached: Annex = {
  id: "annex-1",
  name: "Garage",
  boxName: "solite-aaaaaa",
  address: "http://192.168.1.40",
  version: "0.12.0",
  parentZoneId: "root",
  zoneId: "grafted",
  status: "detached",
  statusDetail: null,
  boxMode: "normal",
  attachedAt: "2026-12-03T00:00:00Z",
  updates: { software: null, recipes: [] },
};

const free: DiscoveredBox = {
  boxName: "solite-b5a42c",
  address: "http://192.168.1.42",
  version: "0.12.0",
  attached: false,
  boxAttached: false,
};

beforeEach(() => {
  mockedDiscovered.mockReset();
  useZones.setState({ fetchZones: async () => undefined } as never);
  useAnnexes.setState({
    annexes: [detached],
    loaded: true,
    refresh: async () => undefined,
    fetchAutomations: async () => undefined,
    automations: {},
  });
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

async function openAdd() {
  render(<AnnexesPage />);
  await userEvent.click(screen.getByRole("button", { name: "Attach a Solite" }));
}

describe("the boxes on the network in the attach form", () => {
  it("lists a box; picking it fills the address, the code and the name stay to type", async () => {
    mockedDiscovered.mockResolvedValue([free]);
    await openAdd();
    const entry = await screen.findByRole("button", { name: /solite-b5a42c/ });
    expect(screen.getByText("On the network")).toBeTruthy();
    expect(screen.getByText("http://192.168.1.42, 0.12.0")).toBeTruthy();
    await userEvent.click(entry);
    expect((screen.getByLabelText("Address of the Solite") as HTMLInputElement).value).toBe(
      "http://192.168.1.42",
    );
    expect(entry.getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Pairing code") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Attach" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("says nothing when no box is heard", async () => {
    mockedDiscovered.mockResolvedValue([]);
    await openAdd();
    await vi.waitFor(() => expect(mockedDiscovered).toHaveBeenCalled());
    expect(screen.queryByText("On the network")).toBeNull();
    expect(screen.getByLabelText("Address of the Solite")).toBeTruthy();
  });

  it("says nothing when the list cannot be read", async () => {
    mockedDiscovered.mockRejectedValue(new Error("Admin access required"));
    await openAdd();
    await vi.waitFor(() => expect(mockedDiscovered).toHaveBeenCalled());
    expect(screen.queryByText("On the network")).toBeNull();
  });

  it("a box already an annex here, or attached to another Sowel, cannot be picked", async () => {
    mockedDiscovered.mockResolvedValue([
      { ...free, boxName: "solite-aaaaaa", attached: true, boxAttached: true },
      { ...free, boxName: "solite-cccccc", address: "http://192.168.1.43", boxAttached: true },
    ]);
    await openAdd();
    const here = await screen.findByRole("button", { name: /solite-aaaaaa/ });
    const elsewhere = screen.getByRole("button", { name: /solite-cccccc/ });
    expect((here as HTMLButtonElement).disabled).toBe(true);
    expect(here.textContent).toContain("Already attached here");
    expect((elsewhere as HTMLButtonElement).disabled).toBe(true);
    expect(elsewhere.textContent).toContain("Attached to a Sowel");
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    mockedDiscovered.mockResolvedValue([{ ...free, attached: true }]);
    render(<AnnexesPage />);
    await userEvent.click(screen.getByRole("button", { name: "Rattacher un Solite" }));
    expect(await screen.findByText("Sur le réseau")).toBeTruthy();
    expect(screen.getByText("Déjà rattaché ici")).toBeTruthy();
  });

  it("is not in « Attach again », which keeps the annex's address", async () => {
    mockedDiscovered.mockResolvedValue([free]);
    render(<AnnexesPage />);
    await userEvent.click(screen.getByRole("button", { name: "Attach again" }));
    expect(screen.getByLabelText("Address of the Solite")).toBeTruthy();
    expect(mockedDiscovered).not.toHaveBeenCalled();
  });

  it("reads the list every 3 s while open, and stops once closed", async () => {
    vi.useFakeTimers();
    try {
      mockedDiscovered.mockResolvedValue([]);
      const { unmount } = render(<DiscoveredBoxes selected="" onPick={() => undefined} />);
      expect(mockedDiscovered).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(DISCOVERY_POLL_MS);
      expect(mockedDiscovered).toHaveBeenCalledTimes(2);
      unmount();
      await vi.advanceTimersByTimeAsync(DISCOVERY_POLL_MS * 5);
      expect(mockedDiscovered).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
