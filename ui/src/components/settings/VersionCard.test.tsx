/**
 * Spec 220 — the version is now a page of its own: it must say it is loading,
 * or why it could not read the version, never show an empty card.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import i18n from "../../i18n";
import { render, screen } from "../../test-utils";
import { getSystemVersion } from "../../api";
import { VersionCard } from "./VersionCard";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getSystemVersion: vi.fn(),
}));

const mocked = vi.mocked(getSystemVersion);

describe("VersionCard (spec 220)", () => {
  beforeEach(() => {
    void i18n.changeLanguage("en");
    mocked.mockReset();
  });

  it("shows a spinner while the version loads", () => {
    mocked.mockReturnValue(new Promise(() => {}));
    render(<VersionCard />);
    expect(screen.getByLabelText("Loading...")).toBeTruthy();
  });

  it("says why when the version cannot be read", async () => {
    mocked.mockRejectedValue(new Error("Forbidden"));
    render(<VersionCard />);
    expect(await screen.findByText("Could not read the version: Forbidden")).toBeTruthy();
  });

  it("shows the running version once read", async () => {
    mocked.mockResolvedValue({
      current: "1.91.0",
      latest: null,
      updateAvailable: false,
      releaseUrl: null,
      dockerAvailable: true,
      composeManaged: true,
    } as unknown as Awaited<ReturnType<typeof getSystemVersion>>);
    render(<VersionCard />);
    expect(await screen.findByText("v1.91.0")).toBeTruthy();
  });
});
