import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { render, screen } from "../test-utils";
import i18n from "../i18n";
import { useAnnexes } from "../store/useAnnexes";
import { useZones } from "../store/useZones";
import type { Annex } from "../types";
import { AnnexesPage } from "./AnnexesPage";

// Spec 230 (FR12) — the annex's card names the box's active modes, which are
// the box's own and never in Sowel's Modes page.

const annex: Annex = {
  id: "annex-1",
  name: "Garage",
  boxName: "solite",
  address: "http://192.168.1.42",
  version: "0.12.0",
  parentZoneId: "root",
  zoneId: "grafted",
  status: "connected",
  statusDetail: null,
  boxMode: "normal",
  attachedAt: "2026-12-03T00:00:00Z",
  updates: { software: null, recipes: [] },
};

function withModes(modes: { id: string; name: string; active: boolean }[], shown: Annex = annex) {
  useAnnexes.setState({
    annexes: [shown],
    loaded: true,
    refresh: async () => undefined,
    fetchAutomations: async () => undefined,
    automations: { [annex.id]: { recipeInstances: [], modes } },
  });
}

beforeEach(() => {
  useZones.setState({ fetchZones: async () => undefined } as never);
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("the annex card", () => {
  it("says what Solite has to update and links to it (#1377)", () => {
    withModes([], {
      ...annex,
      updates: {
        software: { latest: "0.13.0", releaseUrl: null },
        recipes: [
          { id: "a", name: "A", version: "1.0.0", latestVersion: "1.1.0" },
          { id: "b", name: "B", version: "2.0.0", latestVersion: "2.1.0" },
        ],
      },
    });
    render(<AnnexesPage />);
    expect(screen.getByText("Update available: 0.13.0")).toBeTruthy();
    expect(screen.getByText("2 recipes to update")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Update on Solite" }).getAttribute("href")).toBe(
      `${annex.address}/#/version`,
    );
  });

  it("says nothing when Solite has nothing to update", () => {
    withModes([]);
    render(<AnnexesPage />);
    expect(screen.queryByText(/Update available/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Update on Solite" })).toBeNull();
  });

  it("speaks French in the plural with two active modes", async () => {
    await i18n.changeLanguage("fr");
    withModes([
      { id: "n", name: "Nuit", active: true },
      { id: "h", name: "Hiver", active: true },
    ]);
    render(<AnnexesPage />);
    expect(
      screen.getByText("Actifs sur Solite\u202f: Nuit, Hiver", { normalizer: (text) => text }),
    ).toBeTruthy();
  });

  it("says which modes are active on the box", () => {
    withModes([
      { id: "a", name: "Absent", active: false },
      { id: "n", name: "Nuit", active: true },
      { id: "h", name: "Hiver", active: true },
    ]);
    render(<AnnexesPage />);
    expect(screen.getByText("Active on Solite: Nuit, Hiver")).toBeTruthy();
  });

  it("says nothing when no mode is active", () => {
    withModes([{ id: "a", name: "Absent", active: false }]);
    render(<AnnexesPage />);
    expect(screen.queryByText(/Active on Solite/)).toBeNull();
  });

  it("follows a change of the box's modes", () => {
    withModes([{ id: "n", name: "Nuit", active: true }]);
    render(<AnnexesPage />);
    expect(screen.getByText("Active on Solite: Nuit")).toBeTruthy();
    act(() => withModes([{ id: "j", name: "Jour", active: true }]));
    expect(screen.getByText("Active on Solite: Jour")).toBeTruthy();
  });

  it("says the box is in safe mode while connected, and what it means", () => {
    withModes([], { ...annex, boxMode: "safe" });
    render(<AnnexesPage />);
    expect(screen.getByText("Connected, Solite is in safe mode")).toBeTruthy();
    expect(screen.getByText("Its automations are stopped. Open Solite to see why.")).toBeTruthy();
  });

  it("says nothing of safe mode for a box running normally, or not connected", () => {
    withModes([]);
    const { unmount } = render(<AnnexesPage />);
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.queryByText(/safe mode/)).toBeNull();
    unmount();
    withModes([], { ...annex, boxMode: "safe", status: "unreachable" });
    render(<AnnexesPage />);
    expect(screen.getByText("Unreachable")).toBeTruthy();
    expect(screen.queryByText(/safe mode/)).toBeNull();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    withModes([{ id: "n", name: "Nuit", active: true }]);
    render(<AnnexesPage />);
    // The narrow no-break space of French typography, kept as is.
    expect(
      screen.getByText("Actif sur Solite\u202f: Nuit", { normalizer: (text) => text }),
    ).toBeTruthy();
  });
});
