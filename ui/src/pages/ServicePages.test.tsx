import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, userEvent, waitFor } from "../test-utils";
import * as api from "../api";
import i18n from "../i18n";
import { useServices } from "../store/useServices";
import { available, instanceOf, mosquitto, zigbee2mqtt } from "../components/services/fixtures";
import { emptyHouse, fedBy, server, visit } from "../components/connections/test-house";
import type { ServiceInstanceView } from "../types";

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
  getSettings: vi.fn(),
  getPluginRequirements: vi.fn().mockResolvedValue([]),
  linkPluginRequirement: vi.fn().mockResolvedValue([]),
  installService: vi.fn(),
  reconfigureService: vi.fn(),
  updateService: vi.fn(),
  recreateService: vi.fn(),
  uninstallService: vi.fn(),
  actOnService: vi.fn(),
  prepareManualInstall: vi.fn(),
  revealServiceSecrets: vi.fn(),
}));

const DONGLE = {
  path: "/dev/serial/by-id/usb-Sonoff-if00",
  name: "Sonoff",
  usbId: null,
  adapter: "zstack",
  usedBy: null,
};
const user = () => userEvent.setup();
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const click = async (name: string | RegExp) => user().click(await button(name));

function show(path: string, instances: ServiceInstanceView[]) {
  server.instances = instances;
  visit(path);
}

const showOne = (over: Partial<ServiceInstanceView>, others: ServiceInstanceView[] = []) => {
  const instance = instanceOf(zigbee2mqtt, over);
  show(`/connections/services/${instance.id}`, [instance, ...others]);
  return instance;
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.clearAllMocks();
  emptyHouse();
  vi.mocked(api.getSerialDevices).mockResolvedValue([DONGLE]);
});

describe("Services of the catalogue (specs 238 and 243)", () => {
  it("lists what is installed, and no longer offers a service that takes one copy", async () => {
    show("/connections/add", [instanceOf(mosquitto)]);
    expect(await button(/^Zigbee2MQTT/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Mosquitto/ })).toBeNull();
    // Looked for by its name, it is found where it is.
    await user().type(screen.getByRole("textbox", { name: /Brand/ }), "mosquitto");
    expect(await screen.findByRole("link", { name: /^Mosquitto.*Already installed/ })).toBeTruthy();
  });

  it("offers only the install by hand without Docker", async () => {
    vi.mocked(api.getServiceAvailability).mockResolvedValue({
      ...available,
      available: false,
      reason: "no_socket",
    });
    vi.mocked(api.prepareManualInstall).mockResolvedValue({
      compose: "services:\n",
      files: [{ path: "./mosquitto/passwd", content: "x" }],
      provides: [{ capability: "mqtt-broker", values: { url: "mqtt://sowel-mosquitto:1883" } }],
    });
    show("/connections/add", [instanceOf(zigbee2mqtt)]);
    expect(await screen.findByText(/no access to Docker/)).toBeTruthy();
    await click(/^Mosquitto.*Install by hand/);
    await click("Prepare the files");
    expect(await screen.findByText("docker-compose.override.yml")).toBeTruthy();
    expect(screen.getByText("mqtt://sowel-mosquitto:1883")).toBeTruthy();
    expect(api.getSerialDevices).not.toHaveBeenCalled();
  });

  it("installs Zigbee2MQTT on the chosen dongle, with the installed broker", async () => {
    const broker = instanceOf(mosquitto);
    vi.mocked(api.installService).mockResolvedValue(instanceOf(zigbee2mqtt, { busy: true }));
    show("/connections/add", [broker]);
    await click(/^Zigbee2MQTT/);
    await user().selectOptions(await screen.findByLabelText("Zigbee coordinator"), DONGLE.path);
    await user().click(screen.getAllByRole("button", { name: "Install" }).at(-1)!);
    await waitFor(() => expect(api.installService).toHaveBeenCalled());
    expect(vi.mocked(api.installService).mock.calls[0][0]).toEqual({
      serviceId: "zigbee2mqtt",
      name: "Zigbee2MQTT",
      start: true,
      inputs: {
        coordinator: DONGLE.path,
        adapter: "zstack",
        base_topic: "zigbee2mqtt",
        channel: "11",
      },
      requires: { "mqtt-broker": { kind: "instance", instanceId: broker.id } },
    });
  });

  it("sends nothing while a required setting is empty", async () => {
    show("/connections/add", [instanceOf(mosquitto)]);
    await click(/^Zigbee2MQTT/);
    await screen.findByLabelText("Zigbee coordinator");
    await user().click(screen.getAllByRole("button", { name: "Install" }).at(-1)!);
    expect((await screen.findAllByText("This field is required.")).length).toBe(2);
    expect(api.installService).not.toHaveBeenCalled();
  });

  it("asks what to do with the data a previous install left", async () => {
    vi.mocked(api.installService).mockRejectedValueOnce(
      new api.ApiError(409, "kept", {
        body: { code: "kept_data", kept: [{ containerName: "sowel-zigbee2mqtt", name: "Old" }] },
      }),
    );
    show("/connections/add", [instanceOf(mosquitto)]);
    await click(/^Zigbee2MQTT/);
    await user().selectOptions(await screen.findByLabelText("Zigbee coordinator"), DONGLE.path);
    const submit = () => user().click(screen.getAllByRole("button", { name: "Install" }).at(-1)!);
    await submit();
    const reuse = await screen.findByRole("radio", { name: /Take over the data of "Old"/ });
    // No answer is not an answer.
    await submit();
    expect(api.installService).toHaveBeenCalledTimes(1);
    await user().click(reuse);
    vi.mocked(api.installService).mockResolvedValue(instanceOf(zigbee2mqtt, { busy: true }));
    await submit();
    await waitFor(() => expect(api.installService).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.installService).mock.calls[1][0].keptData).toBe("sowel-zigbee2mqtt");
  });

  const refusedAfterTheBroker = () => {
    vi.mocked(api.installService)
      .mockImplementationOnce(async () => {
        server.instances = [instanceOf(mosquitto)];
        return instanceOf(mosquitto);
      })
      .mockRejectedValueOnce(
        new api.ApiError(409, "kept", {
          body: { code: "kept_data", kept: [{ containerName: "sowel-zigbee2mqtt", name: "Old" }] },
        }),
      );
  };
  const installBoth = async () => {
    show("/connections/add", []);
    await click(/^Zigbee2MQTT/);
    await user().selectOptions(await screen.findByLabelText("Zigbee coordinator"), DONGLE.path);
    await user().click(screen.getAllByRole("button", { name: "Install" }).at(-1)!);
  };

  it("goes on with the broker just installed when the second part is refused", async () => {
    refusedAfterTheBroker();
    await installBoth();
    await click("Back to the form");
    await user().click(await screen.findByRole("radio", { name: /Take over the data of "Old"/ }));
    vi.mocked(api.installService).mockResolvedValue(instanceOf(zigbee2mqtt, { busy: true }));
    await user().click(screen.getAllByRole("button", { name: "Install" }).at(-1)!);
    await waitFor(() => expect(api.installService).toHaveBeenCalledTimes(3));
    expect(vi.mocked(api.installService).mock.calls[2][0]).toMatchObject({
      serviceId: "zigbee2mqtt",
      keptData: "sowel-zigbee2mqtt",
      requires: { "mqtt-broker": { kind: "instance", instanceId: "mosquitto-1" } },
    });
  });

  it("tells an install that failed once its panel was closed", async () => {
    show("/connections/add", []);
    await button(/^Zigbee2MQTT/);
    useServices.setState({
      install: {
        serviceIds: ["mosquitto", "zigbee2mqtt"],
        current: 1,
        instanceId: null,
        status: "failed",
        refusal: "Another operation is under way.",
        made: {},
        kept: [],
      },
    });
    expect(await screen.findByText("Zigbee2MQTT could not be installed.")).toBeTruthy();
    expect(screen.getByText("Another operation is under way.")).toBeTruthy();
    await click("Close");
    expect(screen.queryByText("Zigbee2MQTT could not be installed.")).toBeNull();
  });
});

describe("ServiceInstancePage (spec 238)", () => {
  it("never starts a service whose data is gone without a confirmation", async () => {
    showOne({ state: "error", stateReason: "data_lost" });
    vi.mocked(api.recreateService).mockResolvedValue(instanceOf(zigbee2mqtt));
    expect(await screen.findByText("Restore a backup")).toBeTruthy();
    await click("Start from scratch");
    expect(api.recreateService).not.toHaveBeenCalled();
    await user().click(screen.getAllByRole("button", { name: "Start from scratch" }).at(-1)!);
    expect(api.recreateService).toHaveBeenCalledWith("zigbee2mqtt-1", true);
  });

  it("goes back to the version before after an update cut short", async () => {
    showOne({ state: "error", stateReason: "interrupted", pendingUpdate: "undo" });
    vi.mocked(api.recreateService).mockResolvedValue(instanceOf(zigbee2mqtt));
    await click("Go back to the version before");
    expect(api.recreateService).toHaveBeenCalledWith("zigbee2mqtt-1");
  });

  it("opens the form when the dongle is not plugged in", async () => {
    showOne({ state: "needs_attention", stateReason: "device_missing" });
    await click("Choose the dongle");
    expect(await screen.findByRole("dialog", { name: "Settings of Zigbee2MQTT" })).toBeTruthy();
  });

  it("keeps a broker typed by hand when another setting changes", async () => {
    const inputs = {
      coordinator: DONGLE.path,
      adapter: "zstack",
      base_topic: "zigbee2mqtt",
      channel: "11",
    };
    showOne({ inputs });
    vi.mocked(api.reconfigureService).mockResolvedValue(instanceOf(zigbee2mqtt));
    await click("Edit");
    const channel = await screen.findByLabelText("Zigbee channel");
    await user().clear(channel);
    await user().type(channel, "15");
    await click("Save and restart");
    expect(api.reconfigureService).toHaveBeenCalledWith("zigbee2mqtt-1", {
      name: "Zigbee2MQTT",
      inputs: { ...inputs, channel: "15" },
    });
  });

  it("leaves that broker alone once another was looked at and put back", async () => {
    const inputs = {
      coordinator: DONGLE.path,
      adapter: "zstack",
      base_topic: "zigbee2mqtt",
      channel: "11",
    };
    showOne({ inputs }, [instanceOf(mosquitto)]);
    vi.mocked(api.reconfigureService).mockResolvedValue(instanceOf(zigbee2mqtt));
    await click("Edit");
    const broker = await screen.findByLabelText("Mosquitto to use");
    await user().selectOptions(broker, "i:mosquitto-1");
    await user().selectOptions(broker, "keep");
    await click("Save and restart");
    expect(vi.mocked(api.reconfigureService).mock.calls[0][1]).not.toHaveProperty("requires");
  });

  it("shows the events of a service, and the rest on demand", async () => {
    const line = { time: "2026-12-22T15:59:11.592959244Z", level: "info", routine: false } as const;
    vi.mocked(api.getServiceLog).mockResolvedValue({
      entries: [
        { ...line, subject: "Shutter_09", text: "OTA update available" },
        { ...line, level: "error", text: "Failed to stop" },
        { ...line, subject: "Plug", text: "power 23", detail: '{"power":23}', routine: true },
      ],
      routine: 1731,
    });
    showOne({});
    expect(await screen.findByText("OTA update available")).toBeTruthy();
    expect(screen.queryByText("power 23")).toBeNull();
    expect(screen.getByText(/1,731 routine lines hidden/)).toBeTruthy();
    await click("Alerts (1)");
    expect(screen.queryByText("OTA update available")).toBeNull();
    expect(screen.getByText("Failed to stop")).toBeTruthy();
    await click("All");
    await click(/power 23/);
    expect(screen.getByText('{"power":23}')).toBeTruthy();
    await user().type(screen.getByLabelText("Filter"), "shutter");
    expect(screen.queryByText("Failed to stop")).toBeNull();
    expect(screen.getByText("OTA update available")).toBeTruthy();
  });

  it("reads on from the last line, and stops when paused", async () => {
    const time = "2026-12-22T15:59:11.592959244Z";
    const entry = { time, level: "info", text: "first", routine: false } as const;
    vi.mocked(api.getServiceLog)
      .mockResolvedValueOnce({ entries: [entry], routine: 0, next: time })
      .mockResolvedValueOnce({
        entries: [{ ...entry, time: time.replace(":11.", ":12."), text: "second" }],
        routine: 0,
      });
    showOne({});
    expect(await screen.findByText("first")).toBeTruthy();
    expect(await screen.findByText("second", {}, { timeout: 4_000 })).toBeTruthy();
    expect(screen.getByText("first")).toBeTruthy();
    expect(vi.mocked(api.getServiceLog).mock.calls[1]).toEqual(["zigbee2mqtt-1", time]);
    await click("Pause");
    const calls = vi.mocked(api.getServiceLog).mock.calls.length;
    await new Promise((r) => setTimeout(r, 2_300));
    expect(api.getServiceLog).toHaveBeenCalledTimes(calls);
  }, 12_000);

  it("asks what a new version needs before updating", async () => {
    showOne({
      updateVersion: "1.1.0",
      updateUpstreamVersion: "2.15.0",
      inputs: { coordinator: DONGLE.path },
    });
    await screen.findByText("Zigbee2MQTT 2.15.0 is available.");
    await click("Update");
    expect(await screen.findByRole("dialog", { name: "Update Zigbee2MQTT" })).toBeTruthy();
    expect(screen.getByLabelText("Coordinator type")).toBeTruthy();
    expect(screen.queryByLabelText("Zigbee channel")).toBeNull();
    expect(api.updateService).not.toHaveBeenCalled();
  });

  it("links the plugin to the broker its service uses", async () => {
    vi.mocked(api.getPluginRequirements).mockResolvedValue([
      {
        capability: "mqtt-broker",
        optional: false,
        multiple: false,
        settings: ["mqtt_url"],
        instances: [],
        differsFrom: ["zigbee2mqtt-1"],
        met: true,
      },
    ]);
    server.integrations = [fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1" })];
    showOne({ plugins: ["zigbee2mqtt"], requires: { "mqtt-broker": "mosquitto-1" } }, [
      instanceOf(mosquitto),
    ]);
    await click("Link to Mosquitto");
    expect(api.linkPluginRequirement).toHaveBeenCalledWith("zigbee2mqtt", "mqtt-broker", [
      "mosquitto-1",
    ]);
  });

  it("deletes precious data only once the name is typed", async () => {
    showOne({});
    vi.mocked(api.uninstallService).mockResolvedValue(instanceOf(zigbee2mqtt, { busy: true }));
    await click("Uninstall");
    await user().click(await screen.findByRole("radio", { name: /Delete the data too/ }));
    const submit = (await button("Delete everything")) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await user().type(screen.getByLabelText(/to confirm/), "Zigbee2MQTT");
    await user().click(submit);
    expect(api.uninstallService).toHaveBeenCalledWith("zigbee2mqtt-1", {
      deleteData: true,
      confirmName: "Zigbee2MQTT",
    });
  });

  it("gives the users of a service one signs in to, on demand", async () => {
    vi.mocked(api.revealServiceSecrets).mockResolvedValue({ sowel: "s3cret" });
    show("/connections/services/mosquitto-1", [instanceOf(mosquitto)]);
    await click("Show the passwords");
    expect(await screen.findByText("s3cret")).toBeTruthy();
    await click("Hide");
    expect(screen.queryByText("s3cret")).toBeNull();
  });

  it("asks an integration to let a second one go before it is uninstalled", async () => {
    server.integrations = [fedBy("zigbee2mqtt", { zigbee2mqtt: "zigbee2mqtt-1" })];
    const source = server.integrations[0].sources!.find((s) => s.instances.length > 0)!;
    source.instances = ["zigbee2mqtt-1", "zigbee2mqtt-2"];
    showOne({ plugins: ["zigbee2mqtt"] });
    await click("Uninstall");
    expect(await screen.findByText(/First tell it to stop, from its page/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("names who uses a service instead of uninstalling it", async () => {
    show("/connections/services/mosquitto-1", [
      instanceOf(mosquitto, { usedBy: ["zigbee2mqtt-1"] }),
      instanceOf(zigbee2mqtt),
    ]);
    await click("Uninstall");
    expect(await screen.findByText(/Zigbee2MQTT uses Mosquitto/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
