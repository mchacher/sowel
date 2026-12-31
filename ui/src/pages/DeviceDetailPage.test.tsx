import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { fireEvent, render, screen, waitFor } from "../test-utils";
import i18n from "../i18n";
import { DeviceDetailPage } from "./DeviceDetailPage";
import { useAuth } from "../store/useAuth";
import { useDevices } from "../store/useDevices";
import { ApiError } from "../api/client";
import * as api from "../api";
import type { DeviceWithDetails } from "../types";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getDevice: vi.fn(),
  getDeviceRawExpose: vi.fn().mockResolvedValue({ expose: null }),
  updateDevice: vi.fn(),
}));

const plug = {
  id: "d1",
  name: "Plug",
  source: "zigbee2mqtt",
  sourceDeviceId: "plug",
  status: "online",
  data: [{ id: "a", deviceId: "d1", key: "power", category: "power", type: "number", value: 12 }],
  orders: [{ id: "b", deviceId: "d1", key: "state", category: "toggle_power", type: "boolean" }],
} as unknown as DeviceWithDetails;

const open = async (over: Partial<DeviceWithDetails> = {}, role = "admin") => {
  const detail = { ...plug, ...over };
  vi.mocked(api.getDevice).mockResolvedValue(detail);
  useAuth.setState({ user: { role } as never });
  useDevices.setState({ devices: { d1: detail }, deviceData: { d1: detail.data } });
  render(
    <MemoryRouter initialEntries={["/devices/d1"]}>
      <Routes>
        <Route path="/devices/:id" element={<DeviceDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText(i18n.t("devices.data"));
};
const toggle = () =>
  screen.queryByRole("switch", { name: i18n.t("devices.measuresOnly.label") }) as HTMLElement;
const isOn = () => toggle().getAttribute("aria-checked");

describe("DeviceDetailPage, measures only (spec 263)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getDeviceRawExpose).mockResolvedValue({ expose: null } as never);
    void i18n.changeLanguage("en");
  });

  it("turns on at once when no equipment uses its commands", async () => {
    vi.mocked(api.updateDevice).mockResolvedValue(plug);
    await open();
    expect(isOn()).toBe("false");
    expect(screen.queryByText(i18n.t("devices.measuresOnly.hintOff"))).toBeNull();
    fireEvent.click(toggle());
    await waitFor(() => expect(isOn()).toBe("true"));
    expect(screen.getByText(i18n.t("devices.measuresOnly.hintOff"))).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(i18n.t("devices.measuresOnly.unused"))).toBeTruthy();
  });

  it("names the equipments first; cancel changes nothing, confirm removes", async () => {
    vi.mocked(api.updateDevice).mockRejectedValue(
      new ApiError(409, "bound", { body: { equipments: [{ id: "e1", name: "Freezer" }] } }),
    );
    await open();
    fireEvent.click(toggle());
    expect(await screen.findByText("Freezer")).toBeTruthy();
    fireEvent.click(screen.getByText(i18n.t("common.cancel")));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isOn()).toBe("false");
    expect(api.updateDevice).toHaveBeenCalledTimes(1);

    fireEvent.click(toggle());
    await screen.findByText("Freezer");
    vi.mocked(api.updateDevice).mockResolvedValue(plug);
    fireEvent.click(screen.getByText(i18n.t("devices.measuresOnly.confirm")));
    await waitFor(() => expect(isOn()).toBe("true"));
    expect(api.updateDevice).toHaveBeenLastCalledWith("d1", {
      measuresOnly: true,
      removeOrderBindings: true,
    });
  });

  it("says why when it cannot be saved", async () => {
    vi.mocked(api.updateDevice).mockRejectedValue(new ApiError(429, "busy"));
    await open();
    fireEvent.click(toggle());
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(isOn()).toBe("false");
  });

  it("is not offered on a device without commands", async () => {
    await open({ orders: [] });
    expect(toggle()).toBeNull();
  });
  it("is not offered to a standard user", async () => {
    await open({}, "standard");
    expect(toggle()).toBeNull();
  });
  it("is not offered on an annex's device", async () => {
    await open({ annexId: "x" });
    expect(toggle()).toBeNull();
  });
});

it("opened directly, waits for the list instead of saying the device does not exist (spec 276)", async () => {
  await i18n.changeLanguage("en");
  vi.mocked(api.getDevice).mockResolvedValue(plug);
  vi.mocked(api.getDeviceRawExpose).mockResolvedValue({ expose: null } as never);
  useAuth.setState({ user: { role: "admin" } as never });
  let listed = () => {};
  const fetchDevices = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        listed = () => {
          useDevices.setState({ devices: { d1: plug }, deviceData: { d1: plug.data } });
          resolve();
        };
      }),
  );
  useDevices.setState({ devices: {}, deviceData: {}, fetchDevices });
  render(
    <MemoryRouter initialEntries={["/devices/d1"]}>
      <Routes>
        <Route path="/devices/:id" element={<DeviceDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(fetchDevices).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByText(i18n.t("devices.notFound.title"))).toBeNull();
  listed();
  await screen.findByText(i18n.t("devices.data"));
});
