import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, userEvent, waitFor, within } from "../test-utils";
import * as api from "../api";
import * as connections from "../api/connections";
import * as clipboard from "../lib/clipboard";
import i18n from "../i18n";
import { useDevices } from "../store/useDevices";
import { useServices } from "../store/useServices";
import { useUpdates } from "../store/useUpdates";
import type { Device } from "../types";
import {
  emptyHouse,
  fedBy,
  instanceOf,
  integrationOf,
  jobOf,
  manifestOf,
  orchid,
  server,
  tank,
  tell,
  visit,
} from "../components/connections/test-house";
import { mosquitto, zigbee2mqtt } from "../components/services/fixtures";

vi.mock("../api/connections", async (orig) => ({
  ...(await orig<typeof import("../api/connections")>()),
  getCapabilities: vi.fn(),
  getExternalServices: vi.fn(),
  getSetup: vi.fn(),
  probeService: vi.fn(),
  startSetup: vi.fn(),
  dismissSetup: vi.fn(),
  updateExternalService: vi.fn(),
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
  updateSettings: vi.fn(),
  installPlugin: vi.fn(),
  uninstallPlugin: vi.fn(),
  updatePlugin: vi.fn(),
  enablePlugin: vi.fn(),
  disablePlugin: vi.fn(),
  restartIntegration: vi.fn(),
  refreshIntegration: vi.fn(),
  reconfigureService: vi.fn(),
  uninstallService: vi.fn(),
  actOnService: vi.fn(),
  revealServiceSecrets: vi.fn(),
}));

const BROKER = "mqtt-broker";
const DONGLE = {
  path: "/dev/serial/by-id/usb-Sonoff-if00",
  name: "Sonoff",
  usbId: null,
  adapter: "zstack",
  usedBy: null,
};
const DESK = {
  key: "ext:nas",
  capability: BROKER,
  values: { url: "mqtt://192.168.1.5:1883", username: "me" },
  integrations: ["tasmota", "shelly_mqtt"],
  instances: [],
};
const user = () => userEvent.setup();
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const click = async (name: string | RegExp) => user().click(await button(name));
const link = (name: string | RegExp) => screen.findByRole("link", { name });
const where = () => screen.getByTestId("where").textContent;
const setups = () => vi.mocked(connections.startSetup).mock.calls;
const refusal = (body: Record<string, unknown>) => new api.ApiError(400, "refused", { body });

/** The server downloads the integration, then goes on with the rest. */
const serverInstalls = () =>
  vi.mocked(connections.startSetup).mockImplementation(async (id) => {
    server.setup = jobOf(id, {
      steps: [{ kind: "package", integrationId: id, status: "running" }],
    });
    return server.setup;
  });

beforeEach(async () => {
  localStorage.removeItem("sowel-connections-moved");
  await i18n.changeLanguage("en");
  vi.clearAllMocks();
  emptyHouse();
});

describe("Adding an integration (spec 243, FR5)", () => {
  it("proposes each service once, then sends one setup with everything", async () => {
    vi.mocked(api.getSerialDevices).mockResolvedValue([DONGLE]);
    serverInstalls();
    visit("/connections/add/zigbee2mqtt");
    expect(await screen.findByRole("radio", { name: /^Install Zigbee2MQTT/ })).toBeTruthy();
    expect(screen.getAllByRole("radio", { name: /^Install Mosquitto/ })).toHaveLength(1);
    // The only free dongle is taken without a question.
    await waitFor(() =>
      expect((screen.getByLabelText("Zigbee coordinator") as HTMLSelectElement).value).toBe(
        DONGLE.path,
      ),
    );
    await click("Add");
    await waitFor(() => expect(setups()).toHaveLength(1));
    const [id, request] = setups()[0];
    expect(id).toBe("zigbee2mqtt");
    expect(request.sources).toMatchObject({
      zigbee2mqtt: {
        kind: "new",
        serviceId: "zigbee2mqtt",
        inputs: { coordinator: DONGLE.path, adapter: "zstack" },
      },
      [BROKER]: { kind: "new", serviceId: "mosquitto" },
    });
    // The addresses are the server's to fill.
    expect(request.settings).not.toHaveProperty("mqtt_url");
    expect(await screen.findByText(/You can leave this page/)).toBeTruthy();
    expect(screen.getByText("Download Zigbee")).toBeTruthy();

    await act(() =>
      tell({
        integrations: [integrationOf("zigbee2mqtt", { deviceCount: 0 })],
        setup: jobOf("zigbee2mqtt", { status: "done" }),
      }),
    );
    await waitFor(() => expect(where()).toBe("/connections/zigbee2mqtt"));
  });

  it("asks nothing about a broker already there", async () => {
    server.instances = [instanceOf(mosquitto, { plugins: ["shelly_mqtt"] })];
    server.integrations = [fedBy("shelly_mqtt", { [BROKER]: "mosquitto-1" })];
    serverInstalls();
    visit("/connections/add/tasmota");
    expect(await screen.findByText("Already installed")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    await click("Add");
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0][1].sources![BROKER]).toMatchObject({
      kind: "instance",
      instanceIds: ["mosquitto-1"],
    });
  });

  it("tries an address typed by hand, and lets the admin insist", async () => {
    serverInstalls();
    vi.mocked(connections.probeService).mockResolvedValue("unreachable");
    visit("/connections/add/tasmota");
    await user().click(await screen.findByRole("radio", { name: "I already have one elsewhere" }));
    await user().type(await screen.findByLabelText(/address/i), "mqtt://192.168.1.5:1883");
    await click("Add");
    expect(await screen.findByText("Nothing answers at this address.")).toBeTruthy();
    expect(setups()).toHaveLength(0);
    await click("Save anyway");
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0][1].sources![BROKER]).toEqual({
      kind: "external",
      values: { url: "mqtt://192.168.1.5:1883" },
    });
  });

  it("gives an example of an address that is not one, without a way around", async () => {
    vi.mocked(connections.probeService).mockResolvedValue("malformed");
    visit("/connections/add/tasmota");
    await user().click(await screen.findByRole("radio", { name: "I already have one elsewhere" }));
    await user().type(await screen.findByLabelText(/address/i), "192.168.1.5");
    await click("Add");
    expect(await screen.findByText(/does not have the right form/)).toBeTruthy();
    expect(screen.getByText(/Example: mqtt:/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
    expect(setups()).toHaveLength(0);
  });

  it("asks once to accept a third party's integration (spec 089)", async () => {
    vi.mocked(connections.startSetup).mockRejectedValueOnce(
      refusal({ code: "community_confirmation", owner: "someone" }),
    );
    visit("/connections/add/weather-forecast");
    await click("Add");
    expect(await screen.findByText(/someone/)).toBeTruthy();
    serverInstalls();
    await click(/Install anyway|Install/);
    await waitFor(() => expect(setups()).toHaveLength(2));
    expect(setups()[1][1].confirmed).toBe(true);
    await waitFor(() => expect(screen.queryByText(/someone/)).toBeNull());
  });

  it("installs a personal package by its fingerprint, then sets up what it is (spec 136)", async () => {
    server.offers = { orchids: { tier: "personal" } };
    vi.mocked(api.installPlugin)
      .mockRejectedValueOnce(
        new api.PersonalPluginConfirmationRequiredError("me/lab", "me", "1.0.0", "abc123"),
      )
      .mockResolvedValueOnce({ success: true, manifest: manifestOf("legrand_control") });
    visit("/connections/add/orchids");
    await user().type(await screen.findByLabelText("Species"), "vanda");
    await user().type(screen.getByLabelText("Pot number"), "3");
    await click("Add");
    expect(await screen.findByText(/^abc123/)).toBeTruthy();
    expect(setups()).toHaveLength(0);
    server.integrations = [
      integrationOf("legrand_control", { configured: false, status: "not_configured" }),
    ];
    await click(/^Trust/);
    // The package told its own id once it was there.
    await waitFor(() => expect(where()).toBe("/connections/add/legrand_control"));
  });

  it("says why nothing can be installed here, and takes an address instead", async () => {
    vi.mocked(api.getServiceAvailability).mockResolvedValue({
      available: false,
      reason: "no_socket",
      architecture: null,
      hostNetwork: false,
    });
    visit("/connections/add/tasmota");
    expect(await screen.findByText("Sowel has no access to Docker on this machine.")).toBeTruthy();
    expect(await screen.findByLabelText(/address/i)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect((await link("Prepare an install by hand")).getAttribute("href")).toBe(
      "/connections/add",
    );
  });

  it("sends nothing while a required value is missing, and says which", async () => {
    visit("/connections/add/legrand_control");
    await click("Add");
    expect((await screen.findAllByText("This field is required.")).length).toBeGreaterThan(1);
    expect(setups()).toHaveLength(0);
  });

  it("shows under its field a value the server refuses, and keeps what was typed", async () => {
    server.integrations = [
      integrationOf("legrand_control", { configured: false, status: "not_configured" }),
    ];
    vi.mocked(connections.startSetup).mockRejectedValue(
      refusal({
        code: "invalid_setting",
        settings: [{ key: "integration.legrand_control.client_id", reason: "pattern" }],
      }),
    );
    visit("/connections/add/legrand_control");
    const id = await screen.findByLabelText("Client ID");
    await user().type(id, "abc");
    await user().type(screen.getByLabelText("Client secret"), "secret");
    await user().type(screen.getByLabelText("Refresh token"), "token");
    await click("Finish the installation");
    expect(await screen.findByText("This does not have the expected form.")).toBeTruthy();
    expect((id as HTMLInputElement).value).toBe("abc");
    await user().type(id, "d");
    expect(screen.queryByText("This does not have the expected form.")).toBeNull();
  });

  it("asks what to do with kept data before anything starts", async () => {
    server.integrations = [
      fedBy(
        "orchids",
        {},
        { configured: false, status: "not_configured", missing: ["orchid-bridge"] },
      ),
    ];
    vi.mocked(connections.startSetup).mockRejectedValueOnce(
      refusal({
        code: "kept_data",
        kept: {
          orchid: [
            { containerName: "sowel-orchid-2", name: "My orchids", createdAt: "2026-03-01T10:00" },
            { containerName: "sowel-orchid", name: "My orchids", createdAt: "2026-12-24T18:30" },
          ],
        },
      }),
    );
    visit("/connections/add/orchids");
    await user().type(await screen.findByLabelText("Species"), "vanda");
    await user().type(screen.getByLabelText("Pot number"), "3");
    await click("Finish the installation");
    expect(await screen.findByRole("radio", { name: /My orchids.*March 1, 2026/ })).toBeTruthy();
    const reuse = screen.getByRole("radio", { name: /My orchids.*December 24, 2026/ });
    // The question comes up under what was filled in: it leads there, twice.
    expect(document.activeElement?.contains(reuse)).toBe(true);
    await click("Finish the installation");
    expect(setups()).toHaveLength(1);
    await waitFor(() => expect(document.activeElement?.contains(reuse)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
    await user().click(reuse);
    vi.mocked(connections.startSetup).mockResolvedValue(jobOf("orchids"));
    await click("Finish the installation");
    await waitFor(() => expect(setups()).toHaveLength(2));
    expect(setups()[1][1].sources!["orchid-bridge"]).toMatchObject({ keptData: "sowel-orchid" });
  });

  it("tries again with what was sent, not with an address kept from before", async () => {
    serverInstalls();
    visit("/connections/add/tasmota");
    await click("Add");
    await waitFor(() => expect(setups()).toHaveLength(1));
    // Downloaded, it is listed with the settings it had before it was removed.
    await act(() =>
      tell({
        externals: [DESK],
        integrations: [fedBy("tasmota", { [BROKER]: DESK.key })],
        setup: jobOf("tasmota", {
          status: "failed",
          steps: [{ kind: "service", serviceId: "mosquitto", status: "failed" }],
          error: { code: "port_taken", message: "", port: 1883 },
        }),
      }),
    );
    await click("Retry");
    await waitFor(() => expect(setups()).toHaveLength(2));
    expect(setups()[1][1].sources).toEqual(setups()[0][1].sources);
  });

  it("shows what the service said when it did not start", async () => {
    server.integrations = [
      fedBy("tasmota", {}, { configured: false, status: "not_configured", missing: [BROKER] }),
    ];
    server.setup = jobOf("tasmota", {
      status: "failed",
      steps: [{ kind: "service", serviceId: "mosquitto", status: "failed" }],
      error: { code: "not_healthy", message: "It stopped: bad configuration line 3" },
    });
    visit("/connections/add/tasmota");
    expect(await screen.findByText("It stopped: bad configuration line 3")).toBeTruthy();
  });

  it("says why it stopped, and tries again with what is already there", async () => {
    server.integrations = [
      fedBy(
        "orchids",
        {},
        { configured: false, status: "not_configured", missing: ["orchid-bridge"] },
      ),
    ];
    server.instances = [instanceOf(tank)];
    server.setup = jobOf("orchids", {
      status: "failed",
      steps: [
        { kind: "service", serviceId: "tank", instanceId: "tank-1", status: "done" },
        { kind: "service", serviceId: "orchid", status: "failed" },
      ],
      error: { code: "port_taken", message: "", port: 1883 },
    });
    visit("/connections/add/orchids");
    expect(await screen.findByText("Install Orchid bridge")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(
      /Port 1883 is already used.*"I already have one elsewhere"/,
    );
    await user().type(screen.getByLabelText("Species"), "vanda");
    await user().type(screen.getByLabelText("Pot number"), "3");
    vi.mocked(connections.startSetup).mockResolvedValue(jobOf("orchids"));
    await click("Retry");
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0][1].sources).toMatchObject({
      "water-tank": { kind: "instance", instanceIds: ["tank-1"] },
      "orchid-bridge": { kind: "new", serviceId: "orchid" },
    });
  });

  it("leads to its page what is already added, and to the catalogue what is unknown", async () => {
    server.integrations = [integrationOf("legrand_control")];
    const { unmount } = visit("/connections/add/legrand_control");
    await waitFor(() => expect(where()).toBe("/connections/legrand_control"));
    unmount();
    visit("/connections/add/nothing");
    expect(await screen.findByText("This integration is not in the catalogue.")).toBeTruthy();
  });

  it("does not start a second setup beside another one", async () => {
    server.integrations = [integrationOf("legrand_control")];
    server.setup = jobOf("legrand_control");
    visit("/connections/add/tasmota");
    expect(await screen.findByText(/Legrand and Bubendorff is being installed/)).toBeTruthy();
    expect(((await button("Add")) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("A setup that does not go as planned (spec 243, FR5 and FR10)", () => {
  const account = (over = {}) =>
    integrationOf("smartthings", {
      configured: false,
      status: "not_configured",
      deviceCount: 0,
      supportsOAuth: true,
      settingValues: { client_id: "abc", client_secret: "••••", redirect_uri: "https://x" },
      ...over,
    });

  it("leads to the first sign in when nothing is left to type", async () => {
    server.integrations = [account()];
    visit("/connections/add/smartthings");
    await waitFor(() => expect(where()).toBe("/connections/smartthings"));
    expect(
      await screen.findByText("Sowel is not linked to your Samsung account yet."),
    ).toBeTruthy();
    vi.mocked(api.getPluginOAuthUrl).mockRejectedValue(new api.ApiError(400, "No client"));
    await click("Sign in");
    expect(api.getPluginOAuthUrl).toHaveBeenCalledWith("smartthings");
  });

  it("shows a refusal even when an earlier setup of it had ended well", async () => {
    server.integrations = [
      integrationOf("legrand_control", { configured: false, status: "not_configured" }),
    ];
    visit("/connections/add/legrand_control");
    await screen.findByLabelText("Client ID");
    act(() => useServices.setState({ setup: jobOf("legrand_control", { status: "done" }) }));
    await user().type(screen.getByLabelText("Client ID"), "abc");
    await user().type(screen.getByLabelText("Client secret"), "secret");
    await user().type(screen.getByLabelText("Refresh token"), "token");
    vi.mocked(connections.startSetup).mockRejectedValue(refusal({ code: "busy" }));
    await click("Finish the installation");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Another operation/);
    expect(where()).toBe("/connections/add/legrand_control");
  });

  it("closes a failed setup before the integration is there", async () => {
    server.setup = jobOf("tasmota", { status: "failed", error: { code: "failed", message: "x" } });
    vi.mocked(connections.dismissSetup).mockImplementation(async () => {
      server.setup = null;
    });
    visit("/connections/add/tasmota");
    await click("Close");
    expect(connections.dismissSetup).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close" })).toBeNull());
    expect(await button("Add")).toBeTruthy();
  });

  it("goes on after a reload with what was asked", async () => {
    vi.mocked(api.getSerialDevices).mockResolvedValue([DONGLE]);
    serverInstalls();
    const sources = {
      zigbee2mqtt: {
        kind: "new" as const,
        serviceId: "zigbee2mqtt",
        inputs: { coordinator: DONGLE.path, adapter: "zstack", channel: "20" },
        keptData: "new",
      },
      [BROKER]: { kind: "external" as const, values: { url: "mqtt://nas:1883" } },
    };
    server.setup = jobOf("zigbee2mqtt", {
      status: "failed",
      error: { code: "download_failed", message: "x" },
      request: { settings: { battery_refresh_hours: "12" }, sources },
    });
    visit("/connections/add/zigbee2mqtt");
    await screen.findByDisplayValue("mqtt://nas:1883");
    await click("Retry");
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0][1].sources).toEqual({
      ...sources,
      zigbee2mqtt: { ...sources.zigbee2mqtt, inputs: expect.objectContaining({ channel: "20" }) },
    });
    expect(setups()[0][1].settings).toMatchObject({ battery_refresh_hours: "12" });
  });

  it("says that another setup runs only while it does", async () => {
    vi.mocked(connections.startSetup).mockImplementation(async () => {
      server.setup = jobOf("shelly_mqtt");
      throw refusal({ code: "setup_running", integrationId: "shelly_mqtt" });
    });
    visit("/connections/add/tasmota");
    await click("Add");
    expect(await screen.findByText(/Shelly.* is being installed/)).toBeTruthy();
    await act(() => tell({ setup: jobOf("shelly_mqtt", { status: "done" }) }));
    await waitFor(() => expect(screen.queryByText(/is being installed/)).toBeNull());
  });

  it("leads to the first field that is missing", async () => {
    visit("/connections/add/legrand_control");
    await click("Add");
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(document.querySelector('[aria-invalid="true"]'));
  });

  it("sends nothing once it is closed while an address is being tried", async () => {
    let answer: (result: "ok") => void = () => {};
    vi.mocked(connections.probeService).mockImplementation(() => new Promise((r) => (answer = r)));
    server.externals = [DESK];
    server.integrations = [
      fedBy("tasmota", { [BROKER]: DESK.key }),
      fedBy("shelly_mqtt", { [BROKER]: DESK.key }),
    ];
    const change = visit("/connections/tasmota");
    await click(/^Change/);
    let dialog = within(screen.getByRole("dialog"));
    await user().click(dialog.getByRole("radio", { name: "I already have one elsewhere" }));
    await user().type(dialog.getByLabelText(/address/i), "mqtt://nas:1883");
    await user().click(dialog.getByRole("button", { name: "Change" }));
    await waitFor(() => expect(connections.probeService).toHaveBeenCalledTimes(1));
    await user().click(dialog.getByRole("button", { name: "Cancel" }));
    await act(async () => answer("ok"));
    expect(setups()).toHaveLength(0);
    change.unmount();

    visit(`/connections/services/external/${DESK.key}`);
    await click("Edit");
    dialog = within(screen.getByRole("dialog"));
    await user().type(dialog.getByLabelText(/address/i), "9");
    await user().click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(connections.probeService).toHaveBeenCalledTimes(2));
    await user().click(dialog.getByRole("button", { name: "Cancel" }));
    await act(async () => answer("ok"));
    expect(connections.updateExternalService).not.toHaveBeenCalled();
  });

  it("sends the dongle it had picked again on a second try", async () => {
    vi.mocked(api.getSerialDevices).mockResolvedValue([DONGLE]);
    serverInstalls();
    visit("/connections/add/zigbee2mqtt");
    const picked = async () =>
      waitFor(() =>
        expect((screen.getByLabelText("Zigbee coordinator") as HTMLSelectElement).value).toBe(
          DONGLE.path,
        ),
      );
    await screen.findByLabelText("Zigbee coordinator");
    await picked();
    await click("Add");
    await waitFor(() => expect(setups()).toHaveLength(1));
    // Installed on that dongle, then a later step failed.
    vi.mocked(api.getSerialDevices).mockResolvedValue([{ ...DONGLE, usedBy: "Zigbee2MQTT" }]);
    await act(() =>
      tell({
        instances: [instanceOf(zigbee2mqtt, { inputs: { coordinator: DONGLE.path } })],
        setup: jobOf("zigbee2mqtt", { status: "failed", error: { code: "failed", message: "x" } }),
      }),
    );
    // The list of dongles is read again every few seconds.
    await screen.findByRole("option", { name: /used by/i }, { timeout: 6000 });
    await click("Retry");
    await waitFor(() => expect(setups()).toHaveLength(2));
    expect(setups()[1][1].sources!.zigbee2mqtt).toEqual(setups()[0][1].sources!.zigbee2mqtt);
  });

  it("changes nothing while an address is being tried", async () => {
    let answer: (result: "ok") => void = () => {};
    vi.mocked(connections.probeService).mockReturnValue(new Promise((r) => (answer = r)));
    serverInstalls();
    visit("/connections/add/tasmota");
    await user().click(await screen.findByRole("radio", { name: "I already have one elsewhere" }));
    const address = await screen.findByLabelText(/address/i);
    await user().clear(address);
    await user().type(address, "mqtt://nas:1883");
    await click("Add");
    await waitFor(() => expect(connections.probeService).toHaveBeenCalled());
    await user().type(address, "9");
    await act(async () => answer("ok"));
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0][1].sources![BROKER]).toMatchObject({ values: { url: "mqtt://nas:1883" } });
  });
});

describe("What cannot be read (spec 243)", () => {
  it("says it instead of a house without services, and reads again", async () => {
    server.integrations = [integrationOf("legrand_control")];
    vi.mocked(api.getServiceInstances).mockRejectedValueOnce(new api.ApiError(400, "disk full"));
    visit("/connections");
    expect(await screen.findByText(/disk full/)).toBeTruthy();
    expect(screen.queryByText("Integrations")).toBeNull();
    await click("Retry");
    expect(await screen.findByText("Integrations")).toBeTruthy();
    expect(screen.queryByText(/disk full/)).toBeNull();
  });

  it("does not take a catalogue it could not read for an empty one", async () => {
    vi.mocked(api.getPluginStore).mockRejectedValueOnce(new api.ApiError(400, "no network"));
    visit("/connections/add/tasmota");
    expect(await screen.findByText(/no network/)).toBeTruthy();
    await click("Retry");
    expect(await screen.findByRole("heading", { name: /Tasmota/ })).toBeTruthy();
    expect(screen.queryByText(/no network/)).toBeNull();
  });

  it("says on a form why no service can be offered", async () => {
    vi.mocked(api.getServiceCatalog).mockRejectedValue(new api.ApiError(400, "no catalogue"));
    visit("/connections/add/tasmota");
    expect(await screen.findByText(/no catalogue/)).toBeTruthy();
  });
});

describe("The list (spec 243, FR2)", () => {
  it("puts first those that have the most devices, and tells two brokers apart", async () => {
    server.integrations = [
      fedBy("tasmota", { [BROKER]: "ext:nas" }, { deviceCount: 1 }),
      fedBy("shelly_mqtt", { [BROKER]: "ext:pi" }, { deviceCount: 9 }),
    ];
    server.externals = [
      { ...DESK, integrations: ["tasmota"] },
      { ...DESK, key: "ext:pi", values: { url: "mqtt://pi:1883" }, integrations: ["shelly_mqtt"] },
    ];
    visit("/connections");
    await screen.findByText("Integrations");
    const names = screen.getAllByRole("link").map((l) => l.textContent ?? "");
    const at = (text: RegExp) => names.findIndex((n) => text.test(n));
    expect(at(/^Shelly/)).toBeLessThan(at(/^Tasmota/));
    expect(at(/192\.168\.1\.5/)).toBeGreaterThan(-1);
    expect(at(/mqtt:\/\/pi/)).toBeGreaterThan(-1);
  });

  it("says the fault of a shared service once, with who waits for it", async () => {
    server.instances = [
      instanceOf(mosquitto, { state: "stopped", plugins: ["tasmota", "shelly_mqtt"] }),
    ];
    const issue = {
      instanceId: "mosquitto-1",
      name: "Mosquitto",
      state: "stopped",
      reason: "stopped",
      action: "start",
    } as const;
    const waiting = { status: "disconnected", serviceIssues: [issue] } as const;
    server.integrations = [
      integrationOf("legrand_control"),
      fedBy("tasmota", { [BROKER]: "mosquitto-1" }, { ...waiting, serviceIssues: [issue] }),
      fedBy("shelly_mqtt", { [BROKER]: "mosquitto-1" }, { ...waiting, serviceIssues: [issue] }),
    ];
    visit("/connections");
    expect(await screen.findByText("Mosquitto is stopped.")).toBeTruthy();
    expect(screen.getByText(/are waiting for it/).textContent).toMatch(/Tasmota/);
    expect(screen.getAllByText("Waiting for Mosquitto")).toHaveLength(2);
    vi.mocked(api.actOnService).mockResolvedValue(instanceOf(mosquitto));
    await click("Start");
    expect(api.actOnService).toHaveBeenCalledWith("mosquitto-1", "start");
  });

  it("starts an empty house with what most people have", async () => {
    visit("/connections");
    expect(await screen.findByText("Where to start?")).toBeTruthy();
    expect((await link(/^Zigbee/)).getAttribute("href")).toBe("/connections/add/zigbee2mqtt");
  });

  it("shows the one being added before it is there, and when it stopped", async () => {
    server.setup = jobOf("tasmota");
    visit("/connections");
    expect((await link(/^Tasmota.*Installing/)).getAttribute("href")).toBe(
      "/connections/add/tasmota",
    );
    await act(() => tell({ setup: jobOf("tasmota", { status: "failed" }) }));
    expect(await link(/^Tasmota.*The installation stopped/)).toBeTruthy();
  });

  it("never shows as connected one whose service is missing", async () => {
    server.integrations = [
      fedBy("orchids", {}, { missing: ["orchid-bridge"], status: "disconnected" }),
    ];
    visit("/connections");
    expect(await screen.findByText("Missing: Orchid bridge")).toBeTruthy();
  });

  it("updates several integrations at once", async () => {
    server.integrations = [
      integrationOf("legrand_control", { latestVersion: "9.0.0" }),
      integrationOf("shelly_mqtt", { latestVersion: "9.0.0" }),
    ];
    visit("/connections");
    expect(await screen.findByText("2 updates available")).toBeTruthy();
    await click("Update all");
    await waitFor(() => expect(api.updatePlugin).toHaveBeenCalledTimes(2));
    // The rows are freed 1.5 s later: left running, that would wipe the state of a later test.
    await waitFor(() => expect(useUpdates.getState().items).toEqual({}), { timeout: 4000 });
  });
});

describe("The page of an integration (spec 243, FR3)", () => {
  it("shows a service's settings with those of the integration it alone serves", async () => {
    server.instances = [
      instanceOf(orchid, {
        inputs: { pot: "3", light: "7" },
        plugins: ["orchids"],
        requires: { "water-tank": "tank-1" },
      }),
      instanceOf(tank, { usedBy: ["orchid-1"] }),
    ];
    server.integrations = [
      fedBy("orchids", { "orchid-bridge": "orchid-1" }, { settingValues: { species: "vanda" } }),
    ];
    vi.mocked(api.reconfigureService).mockResolvedValue(server.instances[0]);
    visit("/connections/orchids");
    expect(await screen.findByText("Pot number")).toBeTruthy();
    await click("Edit");
    const dialog = within(screen.getByRole("dialog"));
    await user().clear(dialog.getByLabelText("Pot number"));
    await user().type(dialog.getByLabelText("Pot number"), "4");
    await user().click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.updateSettings).not.toHaveBeenCalled();
    expect(api.reconfigureService).toHaveBeenCalledWith("orchid-1", { inputs: { pot: "4" } });
    expect(api.restartIntegration).toHaveBeenCalledWith("orchids");
  });

  it("says that a change of its service was undone, and why", async () => {
    server.instances = [instanceOf(orchid, { plugins: ["orchids"], state: "running" })];
    server.integrations = [fedBy("orchids", { "orchid-bridge": "orchid-1" })];
    visit("/connections/orchids");
    await screen.findByText("Pot number");
    const undone = { code: "not_healthy", message: "No such pot", at: "2026-12-23T00:10:00Z" };
    act(() =>
      useServices.setState({
        instances: [{ ...server.instances[0], undone }],
        progress: {
          "orchid-1": [
            {
              instanceId: "orchid-1",
              operation: "reconfigure",
              step: "health",
              status: "failed",
              message: "No such pot",
            },
          ],
        },
      }),
    );
    expect(await screen.findByText(/It is back to how it was/)).toBeTruthy();
    expect(screen.getByText("No such pot")).toBeTruthy();
    await click("Close");
    expect(screen.queryByText("No such pot")).toBeNull();
  });

  it("says that a part was saved when a service refuses the rest, and uses it at once", async () => {
    server.instances = [
      instanceOf(orchid, { inputs: { pot: "3", light: "7" }, plugins: ["orchids"] }),
    ];
    server.integrations = [
      fedBy("orchids", { "orchid-bridge": "orchid-1" }, { settingValues: { species: "vanda" } }),
    ];
    vi.mocked(api.restartIntegration).mockResolvedValue(undefined as never);
    vi.mocked(api.reconfigureService).mockRejectedValueOnce(
      new api.ApiError(409, "busy", { body: { code: "busy" } }),
    );
    visit("/connections/orchids");
    await click("Edit");
    const dialog = within(screen.getByRole("dialog"));
    await user().type(dialog.getByLabelText("Pot number"), "4");
    await user().type(dialog.getByDisplayValue("vanda"), "2");
    await user().click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText(/Your other changes are saved/)).toBeTruthy();
    expect(api.updateSettings).toHaveBeenCalledWith({ "integration.orchids.species": "vanda2" });
    expect(api.restartIntegration).toHaveBeenCalledWith("orchids");
  });

  it("still says it to a page opened afterwards, until it is closed", async () => {
    const undone = { code: "not_healthy", message: "No such pot", at: "2026-12-24T00:10:00Z" };
    server.instances = [instanceOf(orchid, { plugins: ["orchids"], state: "running", undone })];
    server.integrations = [fedBy("orchids", { "orchid-bridge": "orchid-1" })];
    const first = visit("/connections/orchids");
    expect(await screen.findByText("No such pot")).toBeTruthy();
    await click("Close");
    expect(screen.queryByText("No such pot")).toBeNull();
    first.unmount();
    visit("/connections/orchids");
    await screen.findByText("Pot number");
    expect(screen.queryByText("No such pot")).toBeNull();
  });

  it("tells of its own service stopped while it is connected", async () => {
    server.instances = [instanceOf(orchid, { plugins: ["orchids"], state: "stopped" })];
    server.integrations = [
      fedBy(
        "orchids",
        { "orchid-bridge": "orchid-1" },
        {
          status: "connected",
          serviceIssues: [
            {
              instanceId: "orchid-1",
              name: "Orchid bridge",
              state: "stopped",
              reason: null,
              action: "start",
            },
          ],
        },
      ),
    ];
    visit("/connections/orchids");
    expect(await screen.findByRole("button", { name: "Start" })).toBeTruthy();
    expect(screen.queryByText("Connected")).toBeNull();
  });

  it("counts a device as soon as it arrives", async () => {
    server.integrations = [integrationOf("legrand_control", { deviceCount: 0 })];
    visit("/connections/legrand_control");
    expect(await screen.findByText("No device yet")).toBeTruthy();
    server.integrations = [integrationOf("legrand_control", { deviceCount: 1 })];
    act(() => useDevices.getState().addDevice({ id: "d1", status: "online" } as Device));
    expect(await screen.findByText("1 device")).toBeTruthy();
  });

  it("leaves a password alone unless it is typed again", async () => {
    server.integrations = [
      integrationOf("legrand_control", {
        settingValues: {
          client_id: "abc",
          client_secret: "••••••••",
          refresh_token: "••••••••",
          polling_interval: "300",
        },
      }),
    ];
    visit("/connections/legrand_control");
    await click("Edit");
    const dialog = within(screen.getByRole("dialog"));
    const client = dialog.getByDisplayValue("abc");
    await user().clear(client);
    await user().type(client, "xyz");
    await user().click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalled());
    // Nor the rest: another page may have changed it since.
    expect(vi.mocked(api.updateSettings).mock.calls[0][0]).toEqual({
      "integration.legrand_control.client_id": "xyz",
    });
  });

  it("changes the source, and that of the others", async () => {
    server.externals = [DESK];
    server.integrations = [
      fedBy("tasmota", { [BROKER]: DESK.key }),
      fedBy("shelly_mqtt", { [BROKER]: DESK.key }),
    ];
    vi.mocked(connections.startSetup).mockImplementation(async (id) => {
      server.setup = jobOf(id);
      return server.setup;
    });
    visit("/connections/tasmota");
    await click(/^Change/);
    const dialog = within(screen.getByRole("dialog"));
    const submit = dialog.getByRole("button", { name: "Change" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await user().click(dialog.getByRole("radio", { name: /^Install Mosquitto/ }));
    expect((dialog.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    await user().click(submit);
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0]).toEqual([
      "tasmota",
      {
        sources: {
          [BROKER]: {
            kind: "new",
            serviceId: "mosquitto",
            inputs: expect.objectContaining({ lan: true }),
          },
        },
        alsoFor: { [BROKER]: ["shelly_mqtt"] },
      },
    ]);
    await act(() =>
      tell({
        instances: [
          instanceOf(mosquitto, { plugins: ["tasmota", "shelly_mqtt"], inputs: { lan: true } }),
        ],
        integrations: [
          fedBy("tasmota", { [BROKER]: "mosquitto-1" }),
          fedBy("shelly_mqtt", { [BROKER]: "mosquitto-1" }),
        ],
        externals: [],
        setup: jobOf("tasmota", { status: "done" }),
      }),
    );
    // Sowel cannot move the devices themselves.
    expect(await screen.findByText(/still send to the former address/)).toBeTruthy();
  });

  it("still says that the devices have to move to who left the page meanwhile", async () => {
    server.externals = [{ ...DESK, integrations: ["tasmota"] }];
    server.integrations = [fedBy("tasmota", { [BROKER]: DESK.key })];
    vi.mocked(connections.startSetup).mockImplementation(async (id) => {
      server.setup = jobOf(id);
      return server.setup;
    });
    const page = visit("/connections/tasmota");
    await click(/^Change/);
    await user().click(await screen.findByRole("radio", { name: /^Install Mosquitto/ }));
    await user().click(within(screen.getByRole("dialog")).getByRole("button", { name: "Change" }));
    await waitFor(() => expect(setups()).toHaveLength(1));
    page.unmount();
    server.instances = [instanceOf(mosquitto, { plugins: ["tasmota"], inputs: { lan: true } })];
    server.integrations = [fedBy("tasmota", { [BROKER]: "mosquitto-1" })];
    server.externals = [];
    server.setup = null;
    useServices.setState({ setup: null });
    const again = visit("/connections/tasmota");
    expect(await screen.findByText(/still send to the former address/)).toBeTruthy();
    await click("Close");
    again.unmount();
    visit("/connections/tasmota");
    await screen.findByText("Services used");
    expect(screen.queryByText(/still send to the former address/)).toBeNull();
  });

  it("installs another service on the source of the integration, whatever else is there", async () => {
    vi.mocked(api.getSerialDevices).mockResolvedValue([
      { ...DONGLE, path: "/dev/serial/by-id/usb-Other-if00" },
    ]);
    server.externals = [{ ...DESK, integrations: ["zigbee2mqtt"] }];
    server.instances = [
      instanceOf(mosquitto),
      instanceOf(zigbee2mqtt, { plugins: ["zigbee2mqtt"], requires: { [BROKER]: null } }),
    ];
    server.integrations = [
      fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1", [BROKER]: DESK.key }),
    ];
    vi.mocked(connections.startSetup).mockResolvedValue(jobOf("zigbee2mqtt"));
    visit("/connections/zigbee2mqtt");
    await click("Add another");
    const dialog = within(screen.getByRole("dialog"));
    const name = dialog.getByLabelText("Name");
    await user().clear(name);
    await user().type(name, "Garage");
    await waitFor(() => expect(dialog.getByDisplayValue(/Sonoff/)).toBeTruthy());
    const topic = dialog.queryByLabelText(/topic/i) as HTMLInputElement | null;
    if (topic) expect(topic.value).not.toBe("zigbee2mqtt");
    await user().click(dialog.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(setups()).toHaveLength(1));
    expect(setups()[0][1].sources).toMatchObject({
      zigbee2mqtt: { kind: "new", serviceId: "zigbee2mqtt", name: "Garage" },
      [BROKER]: { kind: "external", key: DESK.key },
    });
  });

  it("uses a second service installed on its own, and stops using one of two", async () => {
    const twins = ["zigbee2mqtt-1", "zigbee2mqtt-2"].map((id, i) =>
      instanceOf(zigbee2mqtt, {
        id,
        name: ["House", "Garage"][i],
        plugins: i ? [] : ["zigbee2mqtt"],
        requires: { [BROKER]: null },
      }),
    );
    server.instances = [instanceOf(mosquitto, { plugins: ["zigbee2mqtt"] }), ...twins];
    server.integrations = [
      fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1", [BROKER]: "mosquitto-1" }),
    ];
    vi.mocked(connections.startSetup).mockImplementation(async (id) => jobOf(id));
    visit("/connections/zigbee2mqtt");
    await click("Use Garage too");
    await waitFor(() => expect(setups()).toHaveLength(1));
    // Not on the broker it happens to use, but on the integration's.
    expect(setups()[0][1].sources?.[BROKER]).toEqual({
      kind: "instance",
      instanceIds: ["mosquitto-1"],
    });
    const chosen = (i: number) => setups()[i][1].sources?.zigbee2mqtt;
    expect(chosen(0)).toEqual({
      kind: "instance",
      instanceIds: ["zigbee2mqtt-1", "zigbee2mqtt-2"],
    });

    const both = fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1", [BROKER]: "mosquitto-1" });
    both.sources!.find((s) => s.capability === "zigbee2mqtt")!.instances.push("zigbee2mqtt-2");
    await act(() =>
      tell({ integrations: [both], setup: jobOf("zigbee2mqtt", { status: "done" }) }),
    );
    // Devices stop answering: it says so first, and takes a no.
    await click("Stop using House");
    let dialog = await screen.findByRole("dialog", { name: "Stop using House?" });
    expect(dialog.textContent).toMatch(/stay in Sowel with their equipments, but stop answering/);
    await user().click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setups()).toHaveLength(1);
    await click("Stop using House");
    dialog = await screen.findByRole("dialog");
    await user().click(within(dialog).getByRole("button", { name: "Stop using" }));
    await waitFor(() => expect(setups()).toHaveLength(2));
    expect(chosen(1)).toEqual({ kind: "instance", instanceIds: ["zigbee2mqtt-2"] });
  });

  it("tells two accounts of one broker apart", async () => {
    server.integrations = [
      fedBy("tasmota", { [BROKER]: "ext:nas" }),
      fedBy("shelly_mqtt", { [BROKER]: "ext:two" }),
    ];
    server.externals = [
      { ...DESK, integrations: ["tasmota"] },
      {
        ...DESK,
        key: "ext:two",
        values: { ...DESK.values, username: "you" },
        integrations: ["shelly_mqtt"],
      },
    ];
    visit("/connections/tasmota");
    await click(/^Change/);
    expect(await screen.findByRole("radio", { name: /1883 \(me\)/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /1883 \(you\)/ })).toBeTruthy();
  });

  it("does not say that the devices moved when the change failed", async () => {
    server.integrations = [fedBy("tasmota", { [BROKER]: "ext:nas" })];
    server.externals = [{ ...DESK, integrations: ["tasmota"] }];
    vi.mocked(connections.startSetup).mockImplementation(async (id) => jobOf(id));
    visit("/connections/tasmota");
    await click(/^Change/);
    await user().click(await screen.findByRole("radio", { name: /^Install Mosquitto/ }));
    const dialog = screen.getByRole("dialog");
    await user().click(within(dialog).getByRole("button", { name: "Change" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const failed = jobOf("tasmota", { status: "failed", error: { code: "failed", message: "" } });
    await act(() => tell({ setup: failed }));
    vi.mocked(connections.dismissSetup).mockResolvedValue(undefined as never);
    server.setup = null;
    await click("Close");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close" })).toBeNull());
  });

  it("tells on the page of each integration that its devices still send elsewhere", async () => {
    const before = [
      fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1", [BROKER]: "ext:nas" }),
      fedBy("tasmota", { [BROKER]: "ext:nas" }),
    ].map((i) => ({ ...i, deviceCount: 2 }));
    server.integrations = before;
    server.externals = [{ ...DESK, integrations: ["zigbee2mqtt", "tasmota"] }];
    server.instances = [
      instanceOf(mosquitto),
      instanceOf(zigbee2mqtt, { plugins: ["zigbee2mqtt"], requires: { [BROKER]: "ext:nas" } }),
    ];
    vi.mocked(connections.startSetup).mockImplementation(async (id) => jobOf(id));
    const page = visit("/connections/zigbee2mqtt");
    await click(/^Change: MQTT/);
    const dialog = await screen.findByRole("dialog");
    await user().click(within(dialog).getByRole("radio", { name: /^Use Mosquitto/ }));
    const also = within(dialog).getByRole<HTMLInputElement>("checkbox", { name: /Tasmota/ });
    if (!also.checked) await user().click(also);
    await user().click(within(dialog).getByRole("button", { name: "Change" }));
    await waitFor(() => expect(setups()).toHaveLength(1));
    page.unmount();

    server.setup = null;
    useServices.setState({ setup: null });
    server.externals = [];
    server.integrations = ["zigbee2mqtt", "tasmota"].map((id) => ({
      ...fedBy(id, { [BROKER]: "mosquitto-1" }),
      deviceCount: 2,
    }));
    visit("/connections/tasmota");
    expect(await screen.findByText(/^The devices of Tasmota/)).toBeTruthy();
  });

  it("tells why another service could not be added, once its panel is closed", async () => {
    server.instances = [instanceOf(zigbee2mqtt, { plugins: ["zigbee2mqtt"] })];
    server.integrations = [fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1" })];
    visit("/connections/zigbee2mqtt");
    await screen.findAllByText("Zigbee2MQTT");
    act(() =>
      useServices.setState({
        install: {
          serviceIds: ["zigbee2mqtt"],
          current: 0,
          instanceId: null,
          status: "failed",
          refusal: "The dongle is taken.",
          made: {},
          kept: [],
        },
      }),
    );
    expect(await screen.findByText("The dongle is taken.")).toBeTruthy();
  });

  it("links the account again while it works", async () => {
    server.integrations = [integrationOf("smartthings", { supportsOAuth: true })];
    vi.mocked(api.getPluginOAuthUrl).mockRejectedValue(new api.ApiError(400, "Not now"));
    visit("/connections/smartthings");
    await click("Reconnect the account");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Not now/);
  });

  it("removes the services nothing uses any more, one before those it relies on", async () => {
    server.instances = [
      instanceOf(tank, { usedBy: ["orchid-1"] }),
      instanceOf(orchid, { plugins: ["orchids"], requires: { "water-tank": "tank-1" } }),
      instanceOf(mosquitto, { plugins: ["tasmota"] }),
    ];
    server.integrations = [
      fedBy("orchids", { "orchid-bridge": "orchid-1" }),
      fedBy("tasmota", { [BROKER]: "mosquitto-1" }),
    ];
    vi.mocked(api.uninstallPlugin).mockImplementation(async () => {
      server.integrations = server.integrations.filter((i) => i.id !== "orchids");
      return { success: true };
    });
    vi.mocked(api.uninstallService).mockImplementation(async (id) => {
      const view = server.instances.find((i) => i.id === id)!;
      setTimeout(() => void tell({ instances: server.instances.filter((i) => i.id !== id) }), 10);
      return { ...view, busy: true };
    });
    visit("/connections/orchids");
    await click("Remove");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("checkbox", { name: /Orchid bridge and Water tank/ })).toBeTruthy();
    await user().click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(where()).toBe("/connections"));
    expect(vi.mocked(api.uninstallService).mock.calls).toEqual([
      ["orchid-1", { deleteData: false }],
      ["tank-1", { deleteData: false }],
    ]);
  });

  it("says which service did not leave, and finishes on a second try", async () => {
    server.instances = [instanceOf(orchid, { plugins: ["orchids"] })];
    server.integrations = [fedBy("orchids", { "orchid-bridge": "orchid-1" })];
    vi.mocked(api.uninstallPlugin).mockResolvedValue({ success: true });
    vi.mocked(api.uninstallService).mockResolvedValueOnce(server.instances[0]);
    visit("/connections/orchids");
    await click("Remove");
    const dialog = within(screen.getByRole("dialog"));
    await user().click(dialog.getByRole("button", { name: "Remove" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(/Orchid bridge/);
    vi.mocked(api.uninstallService).mockImplementationOnce(async () => {
      const view = server.instances[0];
      server.instances = [];
      return { ...view, busy: false };
    });
    await user().click(dialog.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(where()).toBe("/connections"));
    expect(api.uninstallPlugin).toHaveBeenCalledTimes(1);
  });

  it("says a refused removal, pause and update", async () => {
    server.integrations = [integrationOf("legrand_control", { latestVersion: "9.0.0" })];
    vi.mocked(api.uninstallPlugin).mockRejectedValue(
      new api.ApiError(400, "Package is not installed"),
    );
    vi.mocked(api.disablePlugin).mockRejectedValue(new api.ApiError(400, "No pause today"));
    vi.mocked(api.updatePlugin).mockRejectedValue(new api.ApiError(400, "Checksum mismatch"));
    visit("/connections/legrand_control");
    await click("Pause");
    expect((await screen.findByRole("alert")).textContent).toMatch(/No pause today/);
    await click("Update");
    expect(await screen.findByText(/Checksum mismatch/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await click("Remove");
    const dialog = within(screen.getByRole("dialog"));
    await user().click(dialog.getByRole("button", { name: "Remove" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(/not installed/);
  });

  it("asks to trust a personal package again before updating it (spec 136)", async () => {
    server.integrations = [integrationOf("legrand_control", { latestVersion: "9.0.0" })];
    server.packages = { legrand_control: { source: "personal" } };
    vi.mocked(api.updatePlugin).mockRejectedValueOnce(
      new api.PersonalPluginConfirmationRequiredError("me/lab", "me", "9.0.0", "abc123"),
    );
    visit("/connections/legrand_control");
    await click("Update");
    await click("Trust and update");
    expect(api.updatePlugin).toHaveBeenLastCalledWith("legrand_control", {
      confirmed: true,
      expectedSha256: "abc123",
    });
  });

  it("offers to sign in again, and tells how the return went", async () => {
    server.integrations = [
      integrationOf("smartthings", { status: "disconnected", supportsOAuth: true }),
    ];
    vi.mocked(api.getPluginOAuthUrl).mockRejectedValue(
      new api.ApiError(400, "Set the client first"),
    );
    visit("/connections/smartthings?oauth_error=access_denied");
    expect(await screen.findByText("access_denied")).toBeTruthy();
    await click("Close");
    expect(where()).toBe("/connections/smartthings");
    expect(screen.getByText("Your Samsung account must sign in again.")).toBeTruthy();
    await click("Reconnect");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Set the client first/);
  });

  it("gives the reason the integration gives, and its own logs", async () => {
    server.integrations = [
      integrationOf("legrand_control", { status: "error", statusDetail: "Token refused" }),
    ];
    visit("/connections/legrand_control");
    expect(await screen.findByText(/Token refused/)).toBeTruthy();
    expect((await link("See the logs")).getAttribute("href")).toBe(
      "/logs?module=plugin%3Alegrand_control",
    );
    await click("Retry");
    expect(api.restartIntegration).toHaveBeenCalledWith("legrand_control");
  });
});

describe("Services (spec 243, FR7 and FR12)", () => {
  it("does not uninstall one an integration needs, and says which", async () => {
    server.instances = [instanceOf(mosquitto, { plugins: ["tasmota"] })];
    server.integrations = [fedBy("tasmota", { [BROKER]: "mosquitto-1" })];
    visit("/connections/services/mosquitto-1");
    await click("Uninstall");
    expect(await screen.findByText(/Tasmota needs Mosquitto/)).toBeTruthy();
    expect(api.uninstallService).not.toHaveBeenCalled();
  });

  it("gives the devices the address of the machine on the house network, never a public one", async () => {
    server.instances = [instanceOf(mosquitto, { plugins: ["tasmota"], inputs: { lan: true } })];
    server.integrations = [fedBy("tasmota", { [BROKER]: "mosquitto-1" })];
    vi.mocked(api.revealServiceSecrets).mockResolvedValue({ devices: "s3cret" });
    vi.mocked(api.updateSettings).mockResolvedValue(undefined as never);
    visit("/connections/services/mosquitto-1");
    // jsdom is on "localhost": nothing a device could use.
    const field = await screen.findByLabelText("Address of this machine on your network");
    await user().type(field, "sowel.example.org");
    expect(((await button("Save")) as HTMLButtonElement).disabled).toBe(true);
    await user().clear(field);
    await user().type(field, "192.168.1.20");
    await click("Save");
    expect(await screen.findByText("192.168.1.20")).toBeTruthy();
    expect(api.updateSettings).toHaveBeenCalledWith({ "system.lan_address": "192.168.1.20" });
    expect(screen.queryByText("s3cret")).toBeNull();
    await click("Show the password");
    expect(await screen.findByText("s3cret")).toBeTruthy();
    // The machine got another address.
    await click("Change the address");
    const again = await screen.findByLabelText("Address of this machine on your network");
    expect((again as HTMLInputElement).value).toBe("192.168.1.20");
    await user().clear(again);
    await user().type(again, "192.168.1.30");
    await click("Save");
    expect(await screen.findByText("192.168.1.30")).toBeTruthy();
  });

  it("copies over plain HTTP too, and says when the browser refuses", async () => {
    server.instances = [instanceOf(mosquitto, { plugins: ["tasmota"], inputs: { lan: true } })];
    server.integrations = [fedBy("tasmota", { [BROKER]: "mosquitto-1" })];
    vi.mocked(api.getSettings).mockResolvedValue({ "system.lan_address": "192.168.1.20" });
    const copy = vi.spyOn(clipboard, "copyToClipboard").mockResolvedValue(false);
    visit("/connections/services/mosquitto-1");
    await click("Copy: Address");
    expect(copy).toHaveBeenCalledWith("192.168.1.20");
    expect(await screen.findByText(/refuses to copy/)).toBeTruthy();
    copy.mockRestore();
  });

  it("changes an address elsewhere for all that use it, the password staying as it is", async () => {
    server.externals = [DESK];
    server.integrations = [
      fedBy("tasmota", { [BROKER]: DESK.key }),
      fedBy("shelly_mqtt", { [BROKER]: DESK.key }),
    ];
    vi.mocked(connections.probeService).mockResolvedValueOnce("refused");
    vi.mocked(connections.updateExternalService).mockResolvedValue(jobOf(null));
    visit(`/connections/services/external/${DESK.key}`);
    await click("Edit");
    const dialog = within(screen.getByRole("dialog"));
    const address = dialog.getByLabelText(/address/i);
    await user().clear(address);
    await user().type(address, "mqtt://192.168.1.9:1883");
    await user().click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText(/refuses this username or password/)).toBeTruthy();
    await user().click(dialog.getByRole("button", { name: "Save anyway" }));
    await waitFor(() =>
      expect(connections.updateExternalService).toHaveBeenCalledWith(DESK.key, {
        url: "mqtt://192.168.1.9:1883",
        username: "me",
      }),
    );
    await act(() => tell({ externals: [], setup: jobOf(null, { status: "done" }) }));
    await waitFor(() => expect(where()).toBe("/connections"));
  });

  it("sends the settings of a service one integration owns to that integration", async () => {
    server.instances = [
      instanceOf(zigbee2mqtt, { plugins: ["zigbee2mqtt"], inputs: { channel: "11" } }),
    ];
    server.integrations = [fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1" })];
    visit("/connections/services/zigbee2mqtt-1");
    expect(await screen.findByText(/Its settings are in the integration/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("The catalogue (spec 243, FR4)", () => {
  it("finds by brand, by kind and by service, and says what one must own", async () => {
    visit("/connections/add");
    expect((await link(/^Orchids/)).textContent).toMatch(/Needs Orchid bridge/);
    // An unknown group is listed with the others.
    expect(screen.getByText("Others")).toBeTruthy();
    const search = screen.getByRole("textbox", { name: /Brand/ });
    await user().type(search, "aqara");
    expect(await link(/^Zigbee/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Orchids/ })).toBeNull();
    await user().clear(search);
    await user().type(search, "orchid bridge");
    expect(await link(/^Orchids/)).toBeTruthy();
    await user().clear(search);
    await user().type(search, "broker");
    expect(await link(/^Tasmota/)).toBeTruthy();
    await user().clear(search);
    await user().type(search, "submarine");
    expect(await screen.findByText(/Nothing for/)).toBeTruthy();
  });

  it("keeps the install a panel started apart from a setup", async () => {
    server.integrations = [integrationOf("legrand_control")];
    server.setup = jobOf("legrand_control");
    visit("/connections/add");
    await act(async () => useServices.setState({ setup: server.setup }));
    const service = (await button(/^Mosquitto/)) as HTMLButtonElement;
    expect(service.disabled).toBe(true);
  });
});
