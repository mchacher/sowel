/**
 * Spec 220 — the version is now a page of its own: it must say it is loading,
 * or why it could not read the version, never show an empty card.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import i18n from "../../i18n";
import { act, fireEvent, render, screen } from "../../test-utils";
import { ApiError, checkSystemVersion, getSystemVersion } from "../../api";
import { VersionCard } from "./VersionCard";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getSystemVersion: vi.fn(),
  checkSystemVersion: vi.fn(),
}));

const mocked = vi.mocked(getSystemVersion);
const mockedCheck = vi.mocked(checkSystemVersion);

type VersionInfo = Awaited<ReturnType<typeof getSystemVersion>>;
const upToDate = {
  current: "1.91.0",
  latest: "1.91.0",
  updateAvailable: false,
  releaseUrl: null,
  dockerAvailable: true,
  composeManaged: true,
} as unknown as VersionInfo;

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

describe("VersionCard check feedback (#1344)", () => {
  beforeEach(() => {
    void i18n.changeLanguage("en");
    mocked.mockReset();
    mockedCheck.mockReset();
    mocked.mockResolvedValue(upToDate);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function clickCheck() {
    expect(await screen.findByText("v1.91.0")).toBeTruthy();
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByTitle("Check for updates"));
    });
  }

  it("says Up to date for about 5 s after a check that finds nothing newer", async () => {
    mockedCheck.mockResolvedValue(upToDate);
    render(<VersionCard />);
    await clickCheck();
    expect(screen.getByText("Up to date")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(4900);
    });
    expect(screen.queryByText("Up to date")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText("Up to date")).toBeNull();
  });

  it("says it in French", async () => {
    void i18n.changeLanguage("fr");
    mockedCheck.mockResolvedValue(upToDate);
    render(<VersionCard />);
    expect(await screen.findByText("v1.91.0")).toBeTruthy();
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByTitle("Vérifier les mises à jour"));
    });
    expect(screen.getByText("À jour")).toBeTruthy();
  });

  it("says nothing extra when the check finds a newer version", async () => {
    mockedCheck.mockResolvedValue({
      ...upToDate,
      latest: "1.92.0",
      updateAvailable: true,
    } as VersionInfo);
    render(<VersionCard />);
    await clickCheck();
    expect(screen.getByText("v1.92.0")).toBeTruthy();
    expect(screen.queryByText("Up to date")).toBeNull();
  });

  it("shows the server's text when the check is refused", async () => {
    mockedCheck.mockRejectedValue(new ApiError(429, "Please wait 42s before checking again"));
    render(<VersionCard />);
    await clickCheck();
    expect(screen.getByText("Please wait 42s before checking again")).toBeTruthy();
    expect(screen.queryByText("Up to date")).toBeNull();
  });

  it("clears its timer when the page is left", async () => {
    mockedCheck.mockResolvedValue(upToDate);
    const { unmount } = render(<VersionCard />);
    await clickCheck();
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts no timer when the page is left while the check runs", async () => {
    let resolveCheck: (v: VersionInfo) => void = () => {};
    mockedCheck.mockReturnValue(new Promise((r) => (resolveCheck = r)));
    const { unmount } = render(<VersionCard />);
    await clickCheck();
    unmount();
    await act(async () => {
      resolveCheck(upToDate);
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
