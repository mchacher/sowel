import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen } from "../../test-utils";
import i18n from "../../i18n";
import { useAnnexes } from "../../store/useAnnexes";
import type { Annex, AnnexAutomations } from "../../types";
import { AnnexRecipesSection } from "./AnnexRecipesSection";

// Spec 230 (FR12) — the box's recipes on a mirrored zone's page: name, state,
// a link to the box, no toggle.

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
};

const automations: AnnexAutomations = {
  recipeInstances: [
    {
      id: "a",
      recipeId: "motion-light",
      recipeName: "Motion Light",
      icon: "Lightbulb",
      zoneId: "atelier",
      enabled: true,
      error: null,
    },
    {
      id: "b",
      recipeId: "schedule-on-off",
      recipeName: "Schedule On/Off",
      zoneId: "atelier",
      enabled: false,
      error: null,
    },
    {
      id: "c",
      recipeId: "motion-light",
      recipeName: "Motion Light",
      zoneId: null,
      enabled: true,
      error: "Script recipe failed: out of memory",
    },
  ],
  modes: [{ id: "m", name: "Nuit", active: true }],
};

beforeEach(() => {
  useAnnexes.setState({
    annexes: [annex],
    loaded: true,
    automations: { [annex.id]: automations },
    fetchAutomations: async () => undefined,
  });
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("AnnexRecipesSection", () => {
  it("lists the room's instances with their state and a link to the box, and no toggle", () => {
    render(<AnnexRecipesSection zoneId="atelier" annexId={annex.id} />);
    expect(screen.getByText("Runs on the box")).toBeTruthy();
    expect(screen.getByText("Motion Light")).toBeTruthy();
    expect(screen.getByText("Enabled")).toBeTruthy();
    expect(screen.getByText("Disabled")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: "Set on the box" });
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("http://192.168.1.42");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    // The instance without a zone is not on a room.
    expect(screen.queryByText(/In error/)).toBeNull();
  });

  it("shows the instances without a zone on the grafted zone, with the box's error", () => {
    render(<AnnexRecipesSection zoneId="grafted" annexId={annex.id} />);
    expect(screen.getByText("In error: Script recipe failed: out of memory")).toBeTruthy();
  });

  it("shows nothing on a zone with no instance of the box", () => {
    const { container } = render(<AnnexRecipesSection zoneId="cave" annexId={annex.id} />);
    expect(container.textContent).toBe("");
  });

  it("speaks French", async () => {
    await i18n.changeLanguage("fr");
    render(<AnnexRecipesSection zoneId="atelier" annexId={annex.id} />);
    expect(screen.getByText("Tourne sur le boîtier")).toBeTruthy();
    expect(screen.getByText("Activée")).toBeTruthy();
    expect(screen.getByText("Désactivée")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Régler sur le boîtier" })).toHaveLength(2);
  });
});
