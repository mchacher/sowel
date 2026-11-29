/**
 * Issue #1308 — the server refuses to disable the last enabled admin or one's
 * own account. The UI keeps the own-account toggle out of reach and shows the
 * server's reason when a row change is refused.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import i18n from "../../i18n";
import { render, screen, fireEvent } from "../../test-utils";
import { getUsers, updateUser } from "../../api";
import { UserManagementSection } from "./UserManagementSection";
import type { User } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getUsers: vi.fn(),
  updateUser: vi.fn(),
}));

const users = [
  { id: "me", username: "me", displayName: "Me", role: "admin", enabled: true },
  { id: "a-2", username: "ann", displayName: "Ann", role: "admin", enabled: true },
] as unknown as User[];

describe("UserManagementSection (issue #1308)", () => {
  beforeEach(() => {
    void i18n.changeLanguage("en");
    vi.mocked(getUsers).mockReset().mockResolvedValue(users);
    vi.mocked(updateUser).mockReset();
  });

  // Guards behaviour that predates #1308: the own-row toggle stays out of reach.
  it("keeps the enable toggle of one's own row disabled", async () => {
    render(<UserManagementSection currentUserId="me" />);
    await screen.findByText("Ann");
    const toggles = screen.getAllByRole("button", { name: "Enabled" });
    expect((toggles[0] as HTMLButtonElement).disabled).toBe(true);
    expect((toggles[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the server's refusal when a row change is refused", async () => {
    vi.mocked(updateUser).mockRejectedValue(new Error("Cannot disable the last admin"));
    render(<UserManagementSection currentUserId="me" />);
    await screen.findByText("Ann");
    fireEvent.click(screen.getAllByRole("button", { name: "Enabled" })[1]);
    expect((await screen.findByRole("alert")).textContent).toBe("Cannot disable the last admin");
  });
});
