import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, userEvent, waitFor } from "../../test-utils";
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
    expect(screen.queryByText("old")).toBeNull();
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

  it("asks which network when there are several", async () => {
    const networks = ["home", "garage"];
    vi.mocked(connections.openPairing).mockResolvedValue({ ...searching, networks });
    vi.mocked(connections.getPairing).mockResolvedValue({ ...searching, networks });
    show(zigbee());
    await user().selectOptions(await screen.findByLabelText("Network"), "garage");
    await waitFor(() =>
      expect(connections.openPairing).toHaveBeenLastCalledWith("zigbee2mqtt", "garage"),
    );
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
