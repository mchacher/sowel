/**
 * Spec 220 — My account holds what concerns the person, in three tabs, for
 * every role; an old admin `?tab=` link is sent to the page the tab moved to.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "../i18n";
import { render, screen, within } from "../test-utils";
import { SettingsPage } from "./SettingsPage";
import { useAuth } from "../store/useAuth";
import type { User, UserRole } from "../types";

vi.mock("../components/settings/PushNotificationsSection", () => ({
  PushNotificationsSection: () => <section data-testid="card">push</section>,
}));

function renderAt(search: string) {
  return render(
    <MemoryRouter initialEntries={[`/settings${search}`]}>
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/contract" element={<p>contract page</p>} />
        <Route path="/users" element={<p>users page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function setRole(role: UserRole) {
  useAuth.setState({
    user: { id: "u1", username: "a", role, preferences: {} } as unknown as User,
  });
}

function tabLabels(): (string | null)[] {
  return within(screen.getByRole("tablist"))
    .getAllByRole("tab")
    .map((el) => el.textContent);
}

describe("My account (spec 220)", () => {
  beforeEach(() => {
    void i18n.changeLanguage("en");
  });

  it("shows the same three tabs to an admin and a standard user", () => {
    setRole("admin");
    const { unmount } = renderAt("");
    expect(tabLabels()).toEqual(["Profile", "Notifications", "Security"]);
    unmount();
    setRole("standard");
    renderAt("");
    expect(tabLabels()).toEqual(["Profile", "Notifications", "Security"]);
  });

  it("opens the tab the link names", () => {
    setRole("standard");
    renderAt("?tab=notifications");
    expect(screen.getByRole("tab", { name: "Notifications" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByTestId("card").textContent).toBe("push");
  });

  it("sends an admin's old Energy link to the Contract page", () => {
    setRole("admin");
    renderAt("?tab=energy");
    expect(screen.getByText("contract page")).toBeTruthy();
  });

  it("sends an admin's old Administration link to the Users page", () => {
    setRole("admin");
    renderAt("?tab=admin");
    expect(screen.getByText("users page")).toBeTruthy();
  });

  it("keeps a standard user on Profile for an old admin link", () => {
    setRole("standard");
    renderAt("?tab=energy");
    expect(screen.getByRole("tab", { name: "Profile" }).getAttribute("aria-selected")).toBe("true");
  });
});
