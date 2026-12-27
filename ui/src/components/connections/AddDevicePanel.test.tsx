import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, userEvent, waitFor, within } from "../../test-utils";
import capabilities from "../../../../services/capabilities.json";
import * as api from "../../api";
import * as connections from "../../api/connections";
import i18n from "../../i18n";
import "../../i18n/connections";
import "../../i18n/services";
import { useDevices } from "../../store/useDevices";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import type {
  Device,
  DeviceData,
  EquipmentWithDetails,
  IntegrationInfo,
  PairingState,
  ZoneWithChildren,
} from "../../types";
import { mosquitto } from "../services/fixtures";
import { AddDevicePanel } from "./AddDevicePanel";
import { entryOf } from "./catalog";
import { fedBy, instanceOf, integrationOf, manifestOf, services } from "./test-house";
import type { ConnectionsHouse } from "./useHouse";

vi.mock("../../api/connections", async (orig) => ({
  ...(await orig<typeof import("../../api/connections")>()),
  getPairing: vi.fn(),
  openPairing: vi.fn(),
  closePairing: vi.fn(),
}));
vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getDevices: vi.fn(),
  getDevice: vi.fn(),
  getEquipments: vi.fn(),
  getZones: vi.fn(),
  getSettings: vi.fn(),
  createEquipment: vi.fn(),
  addDataBinding: vi.fn(),
  addOrderBinding: vi.fn(),
  updateDevice: vi.fn(),
  reconfigureService: vi.fn(),
  refreshIntegration: vi.fn(),
  restartIntegration: vi.fn(),
}));

const BROKER = "mqtt-broker";
const user = () => userEvent.setup();
const click = async (name: string | RegExp) =>
  user().click(await screen.findByRole("button", { name }));
const zone = (id: string, name: string, children: ZoneWithChildren[] = []) =>
  ({ id, name, parentId: null, displayOrder: 0, children }) as unknown as ZoneWithChildren;

let devices: Device[];
let equipments: EquipmentWithDetails[];
const deviceOf = (id: string, integrationId: string, over: Partial<Device> = {}): Device =>
  ({
    id,
    integrationId,
    sourceDeviceId: id,
    name: id,
    status: "online",
    manufacturer: "Aqara",
    model: "T1",
    createdAt: `2026-12-23T10:00:0${devices.length}.000Z`,
    updatedAt: "2026-12-23T10:00:00.000Z",
    ...over,
  }) as Device;
const temperature = (id: string) =>
  [
    { id: `${id}-t`, deviceId: id, key: "temperature", category: "temperature", type: "number" },
  ].map((d) => ({ ...d, value: 21.4, unit: "°C" }) as unknown as DeviceData);
const arrives = (device: Device) => {
  devices.push(device);
  act(() => useDevices.getState().addDevice(device));
};
const closed: PairingState = { open: false, secondsLeft: 0, joining: 0 };
const searching: PairingState = { open: true, secondsLeft: 200, joining: 0 };

const houseOf = (over: Partial<ConnectionsHouse> = {}) =>
  ({
    integrations: [],
    instances: [],
    externals: [],
    capabilities,
    services,
    entries: [],
    packages: [],
    sources: [],
    core: [],
    setup: null,
    canInstall: true,
    blocked: null,
    ...over,
  }) as unknown as ConnectionsHouse;
const show = (integration: IntegrationInfo, over: Partial<ConnectionsHouse> = {}) => {
  const entry = entryOf(manifestOf(integration.id), "en");
  return render(
    <MemoryRouter>
      <AddDevicePanel
        integration={integration}
        entry={entry}
        house={houseOf({ entries: [entry], integrations: [integration], ...over })}
        onClose={() => {}}
      />
    </MemoryRouter>,
  );
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.resetAllMocks();
  devices = [];
  equipments = [];
  useDevices.setState({ devices: {}, deviceData: {}, error: null });
  useEquipments.setState({ equipments: [], error: null });
  useZones.setState({ tree: [], error: null });
  vi.mocked(api.getDevices).mockImplementation(async () =>
    devices.map((d) => ({ ...d, data: [] })),
  );
  vi.mocked(api.getDevice).mockImplementation(async (id) => ({
    ...devices.find((d) => d.id === id)!,
    data: temperature(id),
    orders: [],
  }));
  vi.mocked(api.getEquipments).mockImplementation(async () => equipments);
  vi.mocked(api.getZones).mockResolvedValue([zone("kitchen", "Kitchen"), zone("den", "Den")]);
  vi.mocked(api.getSettings).mockResolvedValue({ "system.lan_address": "192.168.1.20" });
  vi.mocked(api.createEquipment).mockImplementation(async ({ name, type, zoneId }) => {
    const deviceId = devices.find((d) => !equipments.some((e) => e.id === `e-${d.id}`))!.id;
    const made = {
      id: `e-${deviceId}`,
      name,
      type,
      zoneId,
      dataBindings: [{ deviceId, alias: "temperature" }],
      orderBindings: [],
    } as unknown as EquipmentWithDetails;
    equipments = [...equipments, made];
    return made;
  });
  vi.mocked(connections.openPairing).mockResolvedValue(searching);
  vi.mocked(connections.getPairing).mockResolvedValue(searching);
  vi.mocked(connections.closePairing).mockResolvedValue(closed);
});
afterEach(() => vi.useRealTimers());

describe("A device that is paired (spec 243, FR9)", () => {
  const zigbee = () => integrationOf("zigbee2mqtt", { supportsPairing: true });

  it("opens the search, shows what arrives, and closes with the panel", async () => {
    devices = [];
    arrives(deviceOf("old", "zigbee2mqtt"));
    const { unmount } = show(zigbee());
    expect(await screen.findByText("Searching")).toBeTruthy();
    expect(await screen.findByText("3:20 left")).toBeTruthy();
    expect(connections.openPairing).toHaveBeenCalledWith("zigbee2mqtt");
    await waitFor(() => expect(api.getDevices).toHaveBeenCalled());
    // Another integration's is not for here.
    arrives(deviceOf("lamp", "tasmota"));
    arrives(deviceOf("0x00158d0001a2b3c4", "zigbee2mqtt"));
    expect(await screen.findByText("Aqara T1")).toBeTruthy();
    expect(await screen.findByText(/21\.4/)).toBeTruthy();
    // An address is no name.
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("");
    // The one that was there is offered apart, and has no form of its own accord.
    const idle = screen.getByText("One device already there, without an equipment");
    expect(within(idle.parentElement!).getByText("old")).toBeTruthy();
    expect(screen.queryByText("lamp")).toBeNull();
    unmount();
    expect(connections.closePairing).toHaveBeenCalledWith("zigbee2mqtt");
  });

  it("makes an equipment of it, then goes to the next one in the same room", async () => {
    show(zigbee());
    await screen.findByText("3:20 left");
    await waitFor(() => expect(useZones.getState().tree).toHaveLength(2));
    arrives(deviceOf("probe", "zigbee2mqtt"));
    await screen.findByLabelText("Room");
    // The next one does not take the place of the form being filled in.
    await user().clear(screen.getByLabelText("Name"));
    await user().type(screen.getByLabelText("Name"), "Fridge");
    arrives(deviceOf("second", "zigbee2mqtt"));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Fridge");
    expect(await screen.findByRole("button", { name: "Set up" })).toBeTruthy();
    await user().selectOptions(screen.getByLabelText("Room"), "kitchen");
    await click("Create the equipment");
    expect(api.createEquipment).toHaveBeenCalledWith({
      name: "Fridge",
      type: "sensor",
      zoneId: "kitchen",
    });
    expect(api.addDataBinding).toHaveBeenCalledWith("e-probe", {
      deviceDataId: "probe-t",
      alias: "temperature",
    });
    const link = await screen.findByRole("link", { name: "See the equipment" });
    expect(link.getAttribute("href")).toBe("/equipments/e-probe");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("second");
    expect((screen.getByLabelText("Room") as HTMLSelectElement).value).toBe("kitchen");
  });

  describe("that is, or measures, the home battery (spec 258)", () => {
    const found = async (...points: [category: string, value: number][]) => {
      const data = points.map(([category, value]) => ({
        id: `clamp-${category}`,
        deviceId: "clamp",
        key: category,
        category,
        type: "number",
        value,
      })) as unknown as DeviceData[];
      vi.mocked(api.getZones).mockResolvedValue([zone("den", "Den")]);
      vi.mocked(api.getDevice).mockImplementation(async (id) => ({
        ...devices.find((d) => d.id === id)!,
        data,
        orders: [],
      }));
      vi.mocked(api.getDevices).mockImplementation(async () =>
        devices.map((d) => ({ ...d, data })),
      );
      arrives(deviceOf("clamp", "zigbee2mqtt"));
      show(zigbee());
      await click("Set up");
      await screen.findByLabelText("Name");
    };
    const create = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Create the eq/ });

    it("asks a meter's direction before it makes the battery", async () => {
      await found(["power", -1900]);
      await user().selectOptions(await screen.findByLabelText("Used as"), "home_battery");
      await screen.findByText(/^This meter reads -1\.9.kW right now/);
      expect(create().disabled).toBe(true);
      await click("Charging");
      await user().click(create());
      expect(api.createEquipment).toHaveBeenCalledWith({
        name: "clamp",
        type: "home_battery",
        zoneId: "den",
        invertDirection: true,
      });
      expect(api.addDataBinding).toHaveBeenCalledWith("e-clamp", {
        deviceDataId: "clamp-power",
        alias: "battery_power",
      });
    });

    it("sends a level alone to the form, where a meter goes with it", async () => {
      await found(["home_battery_level", 60]);
      await screen.findByText(/^This device only gives a battery's level/);
      expect(create().disabled).toBe(true);
    });

    it("says that the house has its battery already", async () => {
      equipments = [
        {
          id: "first",
          name: "Garage battery",
          type: "home_battery",
          enabled: true,
          dataBindings: [],
          orderBindings: [],
        } as unknown as EquipmentWithDetails,
      ];
      await found(["battery_power", 1900]);
      await screen.findByText(/^This home already has a battery: Garage battery/);
      expect(create().disabled).toBe(true);
    });
  });

  it("sets up one that came while no panel was open", async () => {
    arrives(deviceOf("old", "zigbee2mqtt"));
    vi.mocked(api.getZones).mockResolvedValue([zone("den", "Den")]);
    show(zigbee());
    await screen.findByText("One device already there, without an equipment");
    expect(screen.queryByLabelText("Name")).toBeNull();
    await click("Set up");
    await waitFor(() => expect(screen.getByText(/21\.4/)).toBeTruthy());
    await click("Create the equipment");
    const link = await screen.findByRole("link", { name: "See the equipment" });
    expect(link.getAttribute("href")).toBe("/equipments/e-old");
  });

  it("creates nothing of a device that has not said what it does, and waits for it", async () => {
    vi.mocked(api.getZones).mockResolvedValue([zone("den", "Den")]);
    vi.mocked(api.getDevice).mockImplementation(async (id) => ({
      ...devices.find((d) => d.id === id)!,
      data: [],
      orders: [],
    }));
    show(zigbee());
    await screen.findByText("3:20 left");
    arrives(deviceOf("probe", "zigbee2mqtt"));
    expect(await screen.findByText(/has not sent anything Sowel can use/)).toBeTruthy();
    const create = screen.getByRole("button", { name: "Create the equipment" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    vi.mocked(api.getDevice).mockImplementation(async (id) => ({
      ...devices.find((d) => d.id === id)!,
      data: temperature(id),
      orders: [],
    }));
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false), {
      timeout: 4_000,
    });
  });

  it("does not make the same equipment twice when its connection is refused", async () => {
    vi.mocked(api.getZones).mockResolvedValue([zone("den", "Den")]);
    vi.mocked(api.addDataBinding).mockRejectedValueOnce(new api.ApiError(429, "Too many"));
    // Without a binding, nothing in the list says that it is this device's.
    vi.mocked(api.createEquipment).mockImplementation(
      async ({ name, zoneId }) =>
        ({ id: "bare", name, zoneId, dataBindings: [], orderBindings: [] }) as never,
    );
    show(zigbee());
    await screen.findByText("3:20 left");
    arrives(deviceOf("probe", "zigbee2mqtt"));
    await waitFor(() => expect(screen.getByText(/21\.4/)).toBeTruthy());
    await click("Create the equipment");
    expect(await screen.findByText(/some of its readings are missing/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create the equipment" })).toBeNull();
    await click("Retry");
    await waitFor(() => expect(screen.queryByText(/some of its readings are missing/)).toBeNull());
    expect(api.createEquipment).toHaveBeenCalledOnce();
    expect(api.addDataBinding).toHaveBeenCalledTimes(2);
  });

  it("reads a device again after a failure, and forgets it", async () => {
    vi.mocked(api.getDevice).mockRejectedValueOnce(new api.ApiError(400, "Not now"));
    show(zigbee());
    await screen.findByText("3:20 left");
    arrives(deviceOf("probe", "zigbee2mqtt"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Not now/);
    await waitFor(() => expect(screen.getByText(/21\.4/)).toBeTruthy(), { timeout: 4_000 });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says a refusal, and leaves a device for later", async () => {
    vi.mocked(api.createEquipment).mockRejectedValue(new api.ApiError(400, "Name taken"));
    vi.mocked(api.getZones).mockResolvedValue([zone("den", "Den")]);
    show(zigbee());
    await screen.findByText("3:20 left");
    await waitFor(() => expect(useZones.getState().tree).toHaveLength(1));
    arrives(deviceOf("probe", "zigbee2mqtt"));
    await waitFor(() => expect(screen.getByText(/21\.4/)).toBeTruthy());
    await click("Create the equipment");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Name taken/);
    await click("Later");
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.getByRole("link", { name: "Devices" }).getAttribute("href")).toBe(
      "/devices?tab=zigbee2mqtt",
    );
  });

  it("says why the search did not start, and starts it again", async () => {
    vi.mocked(connections.getPairing).mockResolvedValue(closed);
    vi.mocked(connections.openPairing).mockRejectedValueOnce(
      new api.ApiError(502, "no answer", { body: { code: "pairing_failed" } }),
    );
    show(zigbee());
    expect((await screen.findByRole("alert")).textContent).toBe("The search could not start.");
    vi.mocked(connections.getPairing).mockResolvedValue(searching);
    await click("Search again");
    expect(await screen.findByText("3:20 left")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stops the clock when the search is refused after all", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let refuse: (err: Error) => void = () => {};
    vi.mocked(connections.openPairing).mockReturnValue(new Promise((_, no) => (refuse = no)));
    vi.mocked(connections.getPairing).mockResolvedValueOnce(searching).mockResolvedValue(closed);
    show(zigbee());
    expect(await screen.findByText(/left$/, {}, { timeout: 5_000 })).toBeTruthy();
    refuse(new api.ApiError(502, "no answer", { body: { code: "pairing_failed" } }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/left$/)).toBeNull();
    vi.useRealTimers();
  });

  it("asks which network when there are several", async () => {
    const networks = ["home", "garage"];
    vi.mocked(connections.openPairing).mockResolvedValue({ ...searching, networks });
    vi.mocked(connections.getPairing).mockResolvedValue({ ...searching, networks });
    const [service] = services.filter((s) => s.id === "zigbee2mqtt");
    const garage = { plugins: ["zigbee2mqtt"], name: "Garage", inputs: { base_topic: "garage" } };
    show(zigbee(), { instances: [instanceOf(service, garage)] });
    await user().selectOptions(await screen.findByLabelText("Network"), "Garage");
    await waitFor(() =>
      expect(connections.openPairing).toHaveBeenLastCalledWith("zigbee2mqtt", "garage"),
    );
  });

  it("opens no other network once the panel is closed", async () => {
    const networks = ["zigbee2mqtt", "garage"];
    vi.mocked(connections.openPairing).mockResolvedValue({ ...searching, networks });
    vi.mocked(connections.getPairing).mockResolvedValue({ ...searching, networks });
    const page = show(zigbee());
    const select = await screen.findByLabelText("Network");
    let answer = () => {};
    vi.mocked(connections.closePairing).mockReturnValueOnce(
      new Promise((done) => (answer = () => done(closed))),
    );
    await user().selectOptions(select, "garage");
    expect((select as HTMLSelectElement).disabled).toBe(true);
    page.unmount();
    await act(async () => answer());
    expect(connections.openPairing).toHaveBeenCalledTimes(1);
  });

  it("does not take what was there for new when it could not be read", async () => {
    arrives(deviceOf("old", "zigbee2mqtt"));
    vi.mocked(api.getDevices).mockRejectedValueOnce(new api.ApiError(400, "Try later"));
    show(zigbee());
    expect((await screen.findByRole("alert")).textContent).toMatch(/Try later/);
    expect(screen.queryByLabelText("Name")).toBeNull();
    await click("Retry");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("leads to the service's own page when the integration cannot search", async () => {
    const [service] = services.filter((s) => s.id === "zigbee2mqtt");
    show(integrationOf("zigbee2mqtt"), {
      instances: [instanceOf(service, { plugins: ["zigbee2mqtt"], hasUi: true })],
    });
    expect(await screen.findByRole("button", { name: "Open Zigbee2MQTT" })).toBeTruthy();
    expect(connections.openPairing).not.toHaveBeenCalled();
  });

  it("says to open the network when the service runs on another machine", async () => {
    const key = "ext:z2m";
    show(fedBy("zigbee2mqtt", { zigbee2mqtt: key }), {
      externals: [
        {
          key,
          capability: "zigbee2mqtt",
          values: { base_topic: "zigbee2mqtt" },
          integrations: ["zigbee2mqtt"],
          instances: [],
        },
      ],
    });
    expect(await screen.findByText(/^Open Zigbee2MQTT and allow/)).toBeTruthy();
  });
});

describe("A device that connects by itself (spec 243, FR9)", () => {
  const tasmota = () => fedBy("tasmota", { [BROKER]: "mosquitto-1" });

  it("gives the values to copy, then waits", async () => {
    show(tasmota(), { instances: [instanceOf(mosquitto, { inputs: { lan: true } })] });
    expect(await screen.findByText("192.168.1.20")).toBeTruthy();
    expect(screen.getByText("Waiting for the first message")).toBeTruthy();
    arrives(deviceOf("plug", "tasmota"));
    expect(await screen.findByLabelText("Name")).toBeTruthy();
    expect(screen.queryByText("Waiting for the first message")).toBeNull();
  });

  it("gives the address of this machine for a broker it runs itself", async () => {
    const key = "ext:here";
    show(fedBy("tasmota", { [BROKER]: key }), {
      externals: [
        {
          key,
          capability: BROKER,
          values: { url: "mqtt://host.docker.internal" },
          integrations: ["tasmota"],
          instances: [],
        },
      ],
    });
    expect(await screen.findByText("192.168.1.20")).toBeTruthy();
    expect(screen.getByText("1883")).toBeTruthy();
    expect(screen.queryByText(/host\.docker/)).toBeNull();
  });

  it("does not say to copy values it does not have", async () => {
    show(integrationOf("supla_mqtt"));
    expect(await screen.findByText(/Give it the address and credentials set for/)).toBeTruthy();
    expect(screen.queryByText("Copy these values, then save.")).toBeNull();
  });

  it("opens the broker to the house first when it is closed", async () => {
    const closedBroker = instanceOf(mosquitto, { inputs: { lan: false } });
    vi.mocked(api.reconfigureService).mockRejectedValueOnce(
      new api.ApiError(409, "busy", { body: { code: "busy" } }),
    );
    show(tasmota(), { instances: [closedBroker] });
    await click("Let them connect");
    expect(api.reconfigureService).toHaveBeenCalledWith("mosquitto-1", {
      inputs: expect.objectContaining({ lan: true }),
    });
    expect((await screen.findByRole("alert")).textContent).toMatch(/Another operation/);
  });
});

describe("A device of an account (spec 243, FR9)", () => {
  it("reads the account again, and says when there is nothing new", async () => {
    vi.mocked(api.refreshIntegration).mockResolvedValue(undefined as never);
    show(integrationOf("legrand_control", { supportsRefresh: true }));
    await click("Read the list again");
    expect(await screen.findByText("List read again. Nothing new.")).toBeTruthy();
    expect(api.refreshIntegration).toHaveBeenCalledWith("legrand_control");
    vi.mocked(api.refreshIntegration).mockRejectedValue(new api.ApiError(400, "Token refused"));
    await click("Read the list again");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Token refused/);
    expect(screen.queryByText("List read again. Nothing new.")).toBeNull();
    vi.mocked(api.refreshIntegration).mockResolvedValue(undefined as never);
    vi.mocked(api.getDevices).mockRejectedValue(new api.ApiError(400, "Disk full"));
    await click("Read the list again");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Disk full/);
    expect(screen.queryByText("List read again. Nothing new.")).toBeNull();
  });

  it("offers those without an equipment, one form at a time", async () => {
    arrives(deviceOf("placed", "legrand_control"));
    arrives(deviceOf("one", "legrand_control"));
    arrives(deviceOf("two", "legrand_control"));
    equipments = [
      { id: "e", name: "Lamp", dataBindings: [{ deviceId: "placed" }], orderBindings: [] },
    ] as unknown as EquipmentWithDetails[];
    show(integrationOf("legrand_control"));
    expect(((await screen.findByLabelText("Name")) as HTMLInputElement).value).toBe("one");
    await click("Set up");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("two");
    expect(api.getDevice).not.toHaveBeenCalledWith("placed");
  });
});
