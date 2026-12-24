// Spec 243 (FR2) — the state of everything, and the actions of each line.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, userEvent, waitFor, within } from "../test-utils";
import * as api from "../api";
import * as mobile from "../hooks/useIsMobile";
import i18n from "../i18n";
import {
  emptyHouse,
  fedBy,
  instanceOf,
  integrationOf,
  server,
  tell,
  visit,
} from "../components/connections/test-house";
import { mosquitto, zigbee2mqtt } from "../components/services/fixtures";

vi.mock("../hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));
vi.mock("../api/connections", async (orig) => ({
  ...(await orig<typeof import("../api/connections")>()),
  getCapabilities: vi.fn(),
  getExternalServices: vi.fn(),
  getSetup: vi.fn(),
  probeService: vi.fn(),
}));
vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getServiceInstances: vi.fn(),
  getServiceAvailability: vi.fn(),
  getServiceCatalog: vi.fn(),
  getSerialDevices: vi.fn(),
  getServiceLog: vi.fn(),
  getIntegrations: vi.fn(),
  getPlugins: vi.fn(),
  getPluginStore: vi.fn(),
  getPluginSources: vi.fn(),
  refreshPluginStore: vi.fn(),
  getPluginRequirements: vi.fn(),
  getPluginOAuthUrl: vi.fn(),
  getSettings: vi.fn(),
  updatePlugin: vi.fn(),
  updateService: vi.fn(),
  enablePlugin: vi.fn(),
  disablePlugin: vi.fn(),
  restartIntegration: vi.fn(),
  refreshIntegration: vi.fn(),
  actOnService: vi.fn(),
}));

const BROKER = "mqtt-broker";
const user = () => userEvent.setup();
const where = () => screen.getByTestId("where").textContent;
/** The line whose name is this. */
const row = async (name: RegExp) =>
  within((await screen.findByRole("link", { name })).closest("li")!);
const menuOf = async (name: string) => {
  await user().click(await screen.findByRole("button", { name: `Actions of ${name}` }));
  return within(await screen.findByRole("menu"));
};
const actions = (menu: ReturnType<typeof within>) =>
  menu.getAllByRole("menuitem").map((i: HTMLElement) => i.textContent);

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.clearAllMocks();
  vi.mocked(mobile.useIsMobile).mockReturnValue(false);
  // jsdom has no layout.
  Element.prototype.scrollIntoView = vi.fn();
  emptyHouse();
  visit("/connections");
});

describe("A line that works", () => {
  it("says so, and offers its actions in words", async () => {
    await tell({ integrations: [integrationOf("legrand_control", { polling: {} as never })] });
    const line = await row(/^Legrand/);
    expect(line.getByText("Connected")).toBeTruthy();
    expect(line.getByText("3 devices")).toBeTruthy();
    expect(actions(await menuOf("Legrand and Bubendorff"))).toEqual([
      "Refresh",
      "Restart",
      "Pause",
    ]);
    await user().click(screen.getByRole("menuitem", { name: "Pause" }));
    expect(api.disablePlugin).toHaveBeenCalledWith("legrand_control");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(where()).toBe("/connections");
  });

  it("offers for a service its interface only when it has one", async () => {
    await tell({ instances: [instanceOf(mosquitto), instanceOf(zigbee2mqtt)] });
    expect((await row(/^Mosquitto/)).getByText("Running")).toBeTruthy();
    expect(actions(await menuOf("Mosquitto"))).toEqual(["See the log", "Restart", "Stop"]);
    await user().keyboard("{Escape}");
    expect(actions(await menuOf("Zigbee2MQTT"))[0]).toBe("Open its interface");
    await user().click(screen.getByRole("menuitem", { name: "See the log" }));
    await waitFor(() => expect(where()).toBe("/connections/services/zigbee2mqtt-1"));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("opens a sheet with the same actions on a phone", async () => {
    vi.mocked(mobile.useIsMobile).mockReturnValue(true);
    await tell({ integrations: [integrationOf("legrand_control")] });
    await user().click(
      await screen.findByRole("button", { name: "Actions of Legrand and Bubendorff" }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
    await user().click(screen.getByRole("button", { name: "Restart" }));
    expect(api.restartIntegration).toHaveBeenCalledWith("legrand_control");
    expect(screen.getAllByRole("link", { name: "Add" })).toHaveLength(1);
  });
});

describe("Stopping a service", () => {
  it("names the integrations it cuts off first, without those in pause", async () => {
    await tell({
      instances: [instanceOf(mosquitto, { plugins: ["tasmota", "shelly_mqtt"] })],
      integrations: [
        fedBy("tasmota", { [BROKER]: "mosquitto-1" }),
        fedBy("shelly_mqtt", { [BROKER]: "mosquitto-1" }, { enabled: false }),
      ],
    });
    await menuOf("Mosquitto");
    await user().click(screen.getByRole("menuitem", { name: "Stop" }));
    const dialog = within(screen.getByRole("dialog", { name: "Stop Mosquitto?" }));
    expect(dialog.getByText(/^Tasmota will receive nothing/)).toBeTruthy();
    expect(api.actOnService).not.toHaveBeenCalled();
    vi.mocked(api.actOnService).mockResolvedValue(instanceOf(mosquitto, { state: "stopped" }));
    await user().click(dialog.getByRole("button", { name: "Stop" }));
    expect(api.actOnService).toHaveBeenCalledWith("mosquitto-1", "stop");
  });

  it("does not ask when nothing uses it", async () => {
    await tell({ instances: [instanceOf(mosquitto, { plugins: [], usedBy: [] })] });
    vi.mocked(api.actOnService).mockResolvedValue(instanceOf(mosquitto, { state: "stopped" }));
    await menuOf("Mosquitto");
    await user().click(screen.getByRole("menuitem", { name: "Stop" }));
    expect(api.actOnService).toHaveBeenCalledWith("mosquitto-1", "stop");
  });
});

describe("A line in fault", () => {
  it.each([
    ["down", { status: "disconnected", statusDetail: "No route to host" }, "Retry"],
    ["paused", { enabled: false }, "Resume"],
  ] as const)("carries the button that settles it: %s", async (_, over, label) => {
    await tell({ integrations: [integrationOf("shelly_mqtt", over)] });
    const line = await row(/^Shelly/);
    await user().click(line.getByRole("button", { name: label }));
    expect(label === "Retry" ? api.restartIntegration : api.enablePlugin).toHaveBeenCalledWith(
      "shelly_mqtt",
    );
    if (label === "Retry") expect(line.getByText("No route to host")).toBeTruthy();
  });

  it("signs in again from there", async () => {
    vi.mocked(api.getPluginOAuthUrl).mockRejectedValue(new api.ApiError(400, "no address"));
    await tell({
      integrations: [
        integrationOf("legrand_control", { status: "disconnected", supportsOAuth: true }),
      ],
    });
    const line = await row(/^Legrand/);
    await user().click(line.getByRole("button", { name: "Reconnect" }));
    expect(await line.findByText("no address")).toBeTruthy();
  });

  it("leads to the end of an installation", async () => {
    await tell({ integrations: [fedBy("tasmota", {}, { missing: [BROKER] })] });
    const line = await row(/^Tasmota/);
    expect(line.getByRole("link", { name: "Finish" }).getAttribute("href")).toBe(
      "/connections/add/tasmota",
    );
  });

  it("has none while it waits for a shared service", async () => {
    const issue = {
      instanceId: "mosquitto-1",
      name: "Mosquitto",
      state: "stopped",
      reason: "stopped",
      action: "start",
    } as const;
    await tell({
      instances: [instanceOf(mosquitto, { state: "stopped", plugins: ["tasmota", "shelly_mqtt"] })],
      integrations: [
        fedBy("tasmota", { [BROKER]: "mosquitto-1" }, { serviceIssues: [issue] }),
        fedBy("shelly_mqtt", { [BROKER]: "mosquitto-1" }, { serviceIssues: [issue] }),
      ],
    });
    const line = await row(/^Tasmota/);
    expect(line.getByText("Waiting for Mosquitto")).toBeTruthy();
    expect(line.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Actions of Tasmota",
    ]);
  });
});

describe("An update", () => {
  it("is offered, shown under way, then told when it failed", async () => {
    await tell({ integrations: [integrationOf("shelly_mqtt", { latestVersion: "9.0.0" })] });
    const line = await row(/^Shelly/);
    expect(line.getByText("Version 9.0.0 available")).toBeTruthy();
    let refuse: (err: Error) => void = () => {};
    vi.mocked(api.updatePlugin).mockReturnValue(new Promise((_, no) => (refuse = no)));
    // The only update has its button above, so the row has none.
    expect(line.queryByRole("button", { name: "Update" })).toBeNull();
    await user().click(screen.getByRole("button", { name: "Update" }));
    expect(line.getByText("Updating")).toBeTruthy();
    expect(line.queryByRole("button")).toBeNull();
    await act(async () => refuse(new Error("checksum mismatch")));
    expect(line.getByText(/^The update failed, version .* is still in place\.$/)).toBeTruthy();
    // Its page says why.
    await user().click(screen.getByRole("link", { name: /^Shelly/ }));
    expect(await screen.findByText("checksum mismatch")).toBeTruthy();
  });

  it("of a service goes on to its end", async () => {
    const old = instanceOf(mosquitto, { updateVersion: "9.0.0", updateUpstreamVersion: "9.9.9" });
    await tell({ instances: [old] });
    const line = await row(/^Mosquitto/);
    expect(line.getByText("Version 9.9.9 available")).toBeTruthy();
    vi.mocked(api.updateService).mockResolvedValue({ ...old, state: "updating", busy: true });
    await user().click(screen.getByRole("button", { name: "Update" }));
    expect(line.getByText("Updating")).toBeTruthy();
    // Gone back to the version before.
    await act(() => tell({ instances: [old] }));
    await waitFor(() => expect(line.getByText(/^The update failed/)).toBeTruthy());
  });

  it("counts the services in the banner", async () => {
    await tell({
      integrations: [integrationOf("shelly_mqtt", { latestVersion: "9.0.0" })],
      instances: [instanceOf(mosquitto, { updateVersion: "9.0.0" })],
    });
    expect(await screen.findByText("2 updates available")).toBeTruthy();
    expect(server.instances).toHaveLength(1);
    // From two, each row has its own button again.
    expect(screen.getAllByRole("button", { name: "Update" })).toHaveLength(2);
  });

  it("from a personal source keeps the button of its row, which has to ask", async () => {
    await tell({
      integrations: [integrationOf("shelly_mqtt", { latestVersion: "9.0.0" })],
      packages: { shelly_mqtt: { source: "personal" } },
    });
    const line = await row(/^Shelly/);
    expect(line.getByRole("button", { name: "Update" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Update" })).toHaveLength(1);
  });
});

describe("Looking for updates (spec 249)", () => {
  const answer = (over: object) => ({
    count: 1,
    source: "remote" as const,
    checkedAt: new Date().toISOString(),
    skipped: false,
    ...over,
  });

  it("is done by opening the page, which then shows what is new", async () => {
    vi.mocked(api.refreshPluginStore).mockImplementation(async () => {
      server.integrations = [integrationOf("shelly_mqtt", { latestVersion: "9.0.0" })];
      return answer({});
    });
    await tell({ integrations: [integrationOf("shelly_mqtt")] });
    expect(await screen.findByText("1 update available")).toBeTruthy();
    expect(screen.getByText("Shelly, version 9.0.0")).toBeTruthy();
    expect(screen.getByText(/^Updates checked/)).toBeTruthy();
    expect(api.refreshPluginStore).toHaveBeenCalledTimes(1);
    expect(api.refreshPluginStore).toHaveBeenCalledWith(true);
    expect(api.getServiceCatalog).toHaveBeenCalledWith(true);
  });

  it("does not hold the list back", async () => {
    vi.mocked(api.refreshPluginStore).mockReturnValue(new Promise(() => {}));
    await tell({ integrations: [integrationOf("shelly_mqtt")] });
    expect((await row(/^Shelly/)).getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Looking for updates")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("is done again on demand, whenever the last time was", async () => {
    await tell({ integrations: [integrationOf("shelly_mqtt")] });
    expect(await screen.findByText(/^Everything is up to date, checked/)).toBeTruthy();
    await user().click(screen.getByRole("button", { name: "Refresh" }));
    expect(api.refreshPluginStore).toHaveBeenLastCalledWith(false);
  });

  it("is not done again by coming back a moment later", async () => {
    await tell({ integrations: [integrationOf("shelly_mqtt")] });
    await screen.findByText(/^Everything is up to date/);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(api.refreshPluginStore).toHaveBeenCalledTimes(1);
  });

  it("asks the server again when it left the last one out", async () => {
    vi.mocked(api.refreshPluginStore).mockResolvedValue(answer({ skipped: true }));
    await tell({ integrations: [integrationOf("shelly_mqtt")] });
    await screen.findByText(/^Everything is up to date/);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(api.refreshPluginStore).toHaveBeenCalledTimes(2);
  });

  it("says when GitHub does not answer, and since when, without losing the known update", async () => {
    vi.mocked(api.refreshPluginStore).mockResolvedValue(
      answer({ source: "local", checkedAt: new Date(Date.now() - 7_200_000).toISOString() }),
    );
    await tell({ integrations: [integrationOf("shelly_mqtt", { latestVersion: "9.0.0" })] });
    expect(await screen.findByText(/^Could not look for updates\. Last check: 2/)).toBeTruthy();
    expect(screen.getByText("1 update available")).toBeTruthy();
    vi.mocked(api.refreshPluginStore).mockRejectedValue(new Error("offline"));
    await user().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
