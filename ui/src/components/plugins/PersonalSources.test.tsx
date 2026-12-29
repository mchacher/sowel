import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "../../test-utils";
import i18n from "../../i18n";
import { PersonalSourcesSection } from "./PersonalSources";
import type { PluginSource } from "../../types";

// Issue #1686: a refusal by GitHub used to read "no release yet".

function show(source: Pick<PluginSource, "releaseStatus" | "latestVersion">) {
  render(
    <PersonalSourcesSection
      sources={[{ repo: "me/plug", addedAt: "2026-01-01T00:00:00.000Z", ...source }]}
      onRefresh={() => {}}
    />,
  );
}

describe("PersonalSourcesSection", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });

  it.each([
    ["none", "no release yet"],
    ["no_package", "no package in the latest release"],
    ["unavailable", "could not check, try again later"],
    ["not_checked", "not checked yet"],
  ] as const)("says why there is no version: %s", (releaseStatus, text) => {
    show({ releaseStatus });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("says it in French", async () => {
    await i18n.changeLanguage("fr");
    show({ releaseStatus: "unavailable" });
    expect(screen.getByText("vérification impossible, réessayez plus tard")).toBeTruthy();
  });

  it("shows a known version even when the last lookup failed", () => {
    show({ releaseStatus: "unavailable", latestVersion: "1.2.0" });
    expect(screen.getByText("1.2.0")).toBeTruthy();
    expect(screen.queryByText(/could not check/)).toBeNull();
  });
});
