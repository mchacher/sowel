/** The form creates in one request: an equipment with its devices, or none (spec 267). */
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, userEvent } from "../../test-utils";
import * as api from "../../api";
import type { DeviceWithData } from "../../api";
import { useDevices } from "../../store/useDevices";
import type { Equipment, ZoneWithChildren } from "../../types";
import { createFromForm } from "./create-from-form";
import { EquipmentForm } from "./EquipmentForm";

vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  getDevices: vi.fn(),
  getEquipments: vi.fn(async () => []),
  createEquipment: vi.fn(),
  updateEquipment: vi.fn(),
  addDataBinding: vi.fn(),
  addOrderBinding: vi.fn(),
}));

const relays = {
  id: "Relays",
  name: "Relays",
  status: "online",
  data: ["power1", "power2"].map((key) => ({
    id: `d-${key}`,
    key,
    category: "on_off_state",
    type: "boolean",
    value: false,
  })),
  orders: ["power1", "power2"].map((key) => ({
    id: `o-${key}`,
    key,
    category: "toggle_power",
    type: "boolean",
  })),
} as unknown as DeviceWithData;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(api.createEquipment).mockResolvedValue({ id: "made" } as Equipment);
  vi.mocked(api.getDevices).mockResolvedValue([relays]);
  await useDevices.getState().fetchDevices();
});

const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const fill = async () => {
  const onClose = vi.fn();
  render(
    <EquipmentForm
      title="New"
      zones={[{ id: "z", name: "Garage", children: [] } as unknown as ZoneWithChildren]}
      defaultZoneId="z"
      onSubmit={createFromForm}
      onClose={onClose}
    />,
  );
  await userEvent.type(screen.getByRole("textbox"), "Lamp");
  await press(/devices/i);
  await userEvent.click(await screen.findByText("Relays"));
  await userEvent.click(screen.getByText("power2"));
  return onClose;
};

it("sends the devices and the channel picked, and nothing else", async () => {
  const onClose = await fill();
  await press("Create");
  expect(vi.mocked(api.createEquipment).mock.calls).toEqual([
    [
      {
        name: "Lamp",
        type: "light_onoff",
        zoneId: "z",
        deviceIds: ["Relays"],
        channels: { Relays: "power2" },
      },
    ],
  ]);
  for (const other of [api.addDataBinding, api.addOrderBinding, api.updateEquipment]) {
    expect(other).not.toHaveBeenCalled();
  }
  expect(onClose).toHaveBeenCalledOnce();
});

it("stays open with the reason when the server refuses", async () => {
  vi.mocked(api.createEquipment).mockRejectedValueOnce(new api.ApiError(409, "Already there"));
  const onClose = await fill();
  await press("Create");
  await screen.findByText(/Already there/);
  expect(onClose).not.toHaveBeenCalled();
});

it("forgets the channel picked for another type", async () => {
  await fill();
  await press("Back");
  await userEvent.selectOptions(screen.getAllByRole("combobox")[0], "switch");
  await press(/devices/i);
  await userEvent.click(await screen.findByText("Relays"));
  await press("Create");
  expect(vi.mocked(api.createEquipment).mock.calls).toEqual([
    [{ name: "Lamp", type: "switch", zoneId: "z", deviceIds: ["Relays"], channels: {} }],
  ]);
});

it("names no channel for a type that has none, whatever was picked before", async () => {
  await fill();
  await press("Back");
  await userEvent.selectOptions(screen.getAllByRole("combobox")[0], "heater");
  await press(/devices/i);
  await userEvent.click(await screen.findByText("Relays"));
  await press("Create");
  expect(vi.mocked(api.createEquipment).mock.calls).toEqual([
    [{ name: "Lamp", type: "heater", zoneId: "z", deviceIds: ["Relays"], channels: {} }],
  ]);
});

it("creates the camera even if its notices cannot be switched on", async () => {
  vi.mocked(api.updateEquipment).mockRejectedValue(new Error("no"));
  await createFromForm({
    name: "Door",
    type: "camera",
    zoneId: "z",
    selectedDeviceIds: ["cam"],
    notifyDetections: true,
  });
  expect(api.createEquipment).toHaveBeenCalledWith({
    name: "Door",
    type: "camera",
    zoneId: "z",
    deviceIds: ["cam"],
    channels: {},
  });
  expect(api.updateEquipment).toHaveBeenCalledWith("made", { cameraNotify: {} });
});
