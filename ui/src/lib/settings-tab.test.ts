import { describe, it, expect } from "vitest";
import { initialAccountTab, legacySettingsTarget, revealScrollLeft } from "./settings-tab";

describe("initialAccountTab (spec 220)", () => {
  it("opens the tab the link names", () => {
    expect(initialAccountTab("profile")).toBe("profile");
    expect(initialAccountTab("notifications")).toBe("notifications");
    expect(initialAccountTab("security")).toBe("security");
  });

  it("keeps the old notifications anchor working", () => {
    expect(initialAccountTab("account", "#notifications")).toBe("notifications");
    expect(initialAccountTab(null, "#notifications")).toBe("notifications");
  });

  it("falls back to profile for an unknown, old or absent param", () => {
    expect(initialAccountTab("account")).toBe("profile");
    expect(initialAccountTab("energy")).toBe("profile");
    expect(initialAccountTab("nonsense")).toBe("profile");
    expect(initialAccountTab(null)).toBe("profile");
  });
});

describe("legacySettingsTarget (spec 220)", () => {
  it("sends an admin to the page each old tab moved to", () => {
    expect(legacySettingsTarget("general", true)).toBe("/house");
    expect(legacySettingsTarget("energy", true)).toBe("/contract");
    expect(legacySettingsTarget("solar", true)).toBe("/solar");
    expect(legacySettingsTarget("admin", true)).toBe("/users");
  });

  it("keeps a standard user on My account rather than on an admin route", () => {
    expect(legacySettingsTarget("energy", false)).toBeNull();
    expect(legacySettingsTarget("general", false)).toBeNull();
  });

  it("stays put for the account tabs, an unknown or an absent param", () => {
    expect(legacySettingsTarget("account", true)).toBeNull();
    expect(legacySettingsTarget("security", true)).toBeNull();
    expect(legacySettingsTarget("nonsense", true)).toBeNull();
    expect(legacySettingsTarget(null, true)).toBeNull();
  });
});

describe("revealScrollLeft", () => {
  // A 390 px phone: bar 390 wide, 16 px side padding, five tabs past the edge.
  it("leaves the bar alone when the tab is already in view", () => {
    expect(revealScrollLeft(0, 390, 16, 70, 16)).toBeNull();
  });

  it("scrolls right just enough to show a tab past the edge, padding kept", () => {
    // « Administration » at 360..470: 470 + 16 - 390 = 96.
    expect(revealScrollLeft(0, 390, 360, 110, 16)).toBe(96);
  });

  it("scrolls back left to a tab hidden on the left, never below zero", () => {
    expect(revealScrollLeft(200, 390, 100, 70, 16)).toBe(84);
    expect(revealScrollLeft(200, 390, 10, 70, 16)).toBe(0);
  });
});
