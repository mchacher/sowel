/**
 * Spec 172 — the top-bar updates panel can finish a personal-source update.
 *
 * The panel offered an Update button for every outdated package, including the
 * ones spec 136 refuses to update without a fresh fingerprint approval. The
 * request came back 409 and the panel printed its raw code, so the only way
 * through was the Plugins page. These pin the flow that replaced that.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "../../test-utils";
import { UpdatesSheet } from "./UpdatesSheet";
import { useWebSocket } from "../../store/useWebSocket";
import { useAnnexes } from "../../store/useAnnexes";
import { useServices } from "../../store/useServices";
import { available, catalog, instanceOf, mosquitto } from "../services/fixtures";
import * as api from "../../api";
import type { Annex, PluginInfo } from "../../types";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getPlugins: vi.fn(),
  updatePlugin: vi.fn(),
  updateService: vi.fn(),
  getServiceInstances: vi.fn(),
  getServiceCatalog: vi.fn(),
  getServiceAvailability: vi.fn(),
  triggerSystemUpdate: vi.fn(),
}));

function pkg(over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    manifest: {
      id: "delivery-gate",
      name: "Delivery Gate",
      version: "0.2.0",
      description: "",
      icon: "Truck",
      type: "recipe",
      author: "adn-dev-adrien",
      repo: "adn-dev-adrien/sowel-recipe-delivery-gate",
    },
    enabled: true,
    installedAt: "2026-08-30T00:00:00.000Z",
    latestVersion: "0.3.0",
    ...over,
  } as PluginInfo;
}

const FINGERPRINT = "203d1da100543f47bb63953098e3c76e3af880e5316b318c66a99d0c4e94f159";

const refused = () =>
  new api.PersonalPluginConfirmationRequiredError(
    "adn-dev-adrien/sowel-recipe-delivery-gate",
    "adn-dev-adrien",
    "0.3.0",
    FINGERPRINT,
  );

/** Render, wait for the list, and click the row's Update button. */
async function clickUpdate() {
  render(<UpdatesSheet open onClose={() => {}} />);
  const button = await screen.findByRole("button", { name: "Update" });
  await act(async () => {
    fireEvent.click(button);
  });
}

beforeEach(() => {
  useWebSocket.setState({ updateAvailable: null });
  vi.mocked(api.getPlugins).mockResolvedValue([pkg({ source: "personal" })]);
  vi.mocked(api.updatePlugin).mockResolvedValue({ success: true });
});
afterEach(() => vi.clearAllMocks());

describe("UpdatesSheet — personal-source confirmation (spec 172)", () => {
  it("asks for the fingerprint instead of printing the refusal", async () => {
    vi.mocked(api.updatePlugin).mockRejectedValueOnce(refused());
    await clickUpdate();

    expect(screen.getByText("Personal plugin")).toBeTruthy();
    expect(screen.getByText("adn-dev-adrien/sowel-recipe-delivery-gate")).toBeTruthy();
    expect(screen.getByText("0.3.0")).toBeTruthy();
    // Truncated on screen, whole value in the title attribute.
    const shown = screen.getByText(`${FINGERPRINT.slice(0, 12)}…`);
    expect(shown.getAttribute("title")).toBe(FINGERPRINT);
    // The raw 409 code must not reach the user as an error.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.updatePlugin).toHaveBeenCalledTimes(1);
  });

  it("retries with the pinned fingerprint once confirmed", async () => {
    vi.mocked(api.updatePlugin).mockRejectedValueOnce(refused());
    await clickUpdate();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Trust and update" }));
    });

    expect(api.updatePlugin).toHaveBeenLastCalledWith("delivery-gate", {
      confirmed: true,
      expectedSha256: FINGERPRINT,
    });
    // The row leaves the list once the backend has had its settling moment.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Update" })).toBeNull(), {
      timeout: 3000,
    });
  });

  it("sends nothing more when the confirmation is dismissed", async () => {
    vi.mocked(api.updatePlugin).mockRejectedValueOnce(refused());
    await clickUpdate();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });

    expect(api.updatePlugin).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Personal plugin")).toBeNull();
    // And the row is still there, still updatable.
    const retry = screen.getByRole("button", { name: "Update" });
    expect(retry.hasAttribute("disabled")).toBe(false);
  });

  it("marks a personal row, so the extra step is expected", async () => {
    render(<UpdatesSheet open onClose={() => {}} />);
    expect(await screen.findByText("Personal")).toBeTruthy();
  });

  it("updates an ordinary package in one click, with no dialog", async () => {
    vi.mocked(api.getPlugins).mockResolvedValue([pkg()]);
    await clickUpdate();

    expect(api.updatePlugin).toHaveBeenCalledWith("delivery-gate", {});
    expect(screen.queryByText("Personal plugin")).toBeNull();
    expect(screen.queryByText("Personal")).toBeNull();
  });

  it("still surfaces an ordinary failure in the error line", async () => {
    vi.mocked(api.updatePlugin).mockRejectedValueOnce(new Error("Tarball SHA256 mismatch"));
    await clickUpdate();

    expect(screen.getByRole("alert").textContent).toContain("Tarball SHA256 mismatch");
    expect(screen.queryByText("Personal plugin")).toBeNull();
  });
});

describe("UpdatesSheet — the attached Solite's updates (#1377)", () => {
  const solite = {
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
    updates: {
      software: { latest: "0.13.0", releaseUrl: "https://example.org/v0.13.0" },
      recipes: [
        { id: "motion-light", name: "Motion Light", version: "1.1.2", latestVersion: "1.2.0" },
      ],
    },
  } as Annex;

  beforeEach(() => {
    vi.mocked(api.getPlugins).mockResolvedValue([]);
    useAnnexes.setState({ annexes: [solite], loaded: true });
  });
  afterEach(() => useAnnexes.setState({ annexes: [], loaded: false }));

  it("lists Solite's software and recipe updates with a link to Solite, no update button", async () => {
    render(<UpdatesSheet open onClose={() => {}} />);
    expect(await screen.findByText("Garage")).toBeTruthy();
    expect(screen.getByText("Motion Light")).toBeTruthy();
    expect(screen.getByText("Garage, v1.1.2 → v1.2.0")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    const links = screen.getAllByRole("link", { name: "On Solite" });
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "http://192.168.1.42/#/version",
      "http://192.168.1.42/#/plugins",
    ]);
  });
});

describe("UpdatesSheet, managed services (spec 238)", () => {
  const old = instanceOf(mosquitto, { updateVersion: "1.1.0", updateUpstreamVersion: "2.2.0" });
  beforeEach(() => {
    vi.mocked(api.getPlugins).mockResolvedValue([]);
    useServices.setState({ instances: [old] });
    vi.mocked(api.getServiceCatalog).mockResolvedValue(catalog);
    vi.mocked(api.getServiceAvailability).mockResolvedValue(available);
    vi.mocked(api.updateService).mockResolvedValue({ ...old, busy: true });
  });
  afterEach(() => useServices.setState({ instances: [], availability: null }));

  it("updates a service, and its row goes", async () => {
    vi.mocked(api.getServiceInstances).mockResolvedValue([instanceOf(mosquitto)]);
    const waiting = clickUpdate();
    await waiting;
    expect(api.updateService).toHaveBeenCalledWith("mosquitto-1");
    // The event of its end makes the list read again.
    await act(() => useServices.getState().refresh());
    expect(await screen.findByText("Everything's up to date.")).toBeTruthy();
  });

  it("keeps the row while the new version starts", async () => {
    const starting = instanceOf(mosquitto, { busy: true, state: "starting" });
    vi.mocked(api.getServiceInstances).mockResolvedValue([starting]);
    await clickUpdate();
    await act(() => useServices.getState().refresh());
    expect(screen.getByText("Mosquitto")).toBeTruthy();
    expect(screen.getByText(/2\.2\.0/)).toBeTruthy();
    vi.mocked(api.getServiceInstances).mockResolvedValue([instanceOf(mosquitto)]);
    await act(() => useServices.getState().refresh());
    expect(await screen.findByText("Everything's up to date.")).toBeTruthy();
  });

  it("sends to the page of the service when the version asks something new", async () => {
    vi.mocked(api.updateService).mockRejectedValue(
      new api.ApiError(400, "missing", { body: { code: "invalid_input" } }),
    );
    await clickUpdate();
    expect((await screen.findByRole("alert")).textContent).toMatch(/from its page/);
  });

  it("updates nothing on a shadow copy", async () => {
    vi.mocked(api.getServiceAvailability).mockResolvedValue({
      ...available,
      available: false,
      reason: "shadow",
    });
    render(<UpdatesSheet open onClose={() => {}} />);
    expect(await screen.findByText(/shadow copy/)).toBeTruthy();
    const update = screen.getByRole("button", { name: "Update" }) as HTMLButtonElement;
    expect(update.disabled).toBe(true);
  });

  it("says so when Sowel went back to the version before", async () => {
    vi.mocked(api.getServiceInstances).mockResolvedValue([old]);
    await clickUpdate();
    await act(() => useServices.getState().refresh());
    expect((await screen.findByRole("alert")).textContent).toMatch(/update failed/);
  });
});
