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
  attachedAt: "2026-12-03T00:00:00Z",
};

function withModes(modes: { id: string; name: string; active: boolean }[]) {
  useAnnexes.setState({
    annexes: [annex],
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
  it("speaks French in the plural with two active modes", async () => {
    await i18n.changeLanguage("fr");
    withModes([
      { id: "n", name: "Nuit", active: true },
      { id: "h", name: "Hiver", active: true },
    ]);
    render(<AnnexesPage />);
    expect(
      screen.getByText("Actifs sur le boîtier\u202f: Nuit, Hiver", { normalizer: (text) => text }),
    ).toBeTruthy();
  });

  it("says which modes are active on the box", () => {
    withModes([
      { id: "a", name: "Absent", active: false },
      { id: "n", name: "Nuit", active: true },
      { id: "h", name: "Hiver", active: true },
    ]);
    render(<AnnexesPage />);
    expect(screen.getByText("Active on the box: Nuit, Hiver")).toBeTruthy();
  });

  it("says nothing when no mode is active", () => {
    withModes([{ id: "a", name: "Absent", active: false }]);
    render(<AnnexesPage />);
    expect(screen.queryByText(/Active on the box/)).toBeNull();
  });

  it("follows a change of the box's modes", () => {
    withModes([{ id: "n", name: "Nuit", active: true }]);
    render(<AnnexesPage />);
    expect(screen.getByText("Active on the box: Nuit")).toBeTruthy();
    act(() => withModes([{ id: "j", name: "Jour", active: true }]));
    expect(screen.getByText("Active on the box: Jour")).toBeTruthy();
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    withModes([{ id: "n", name: "Nuit", active: true }]);
    render(<AnnexesPage />);
    // The narrow no-break space of French typography, kept as is.
    expect(
      screen.getByText("Actif sur le boîtier\u202f: Nuit", { normalizer: (text) => text }),
    ).toBeTruthy();
  });
});
