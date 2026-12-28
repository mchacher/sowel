import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { act, render, screen, waitFor } from "../test-utils";
import i18n from "../i18n";
import { DevicesPage } from "./DevicesPage";
import { useDevices } from "../store/useDevices";
import * as api from "../api";
import type { DeviceWithData } from "../api";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  getDevices: vi.fn(),
  getIntegrations: vi.fn().mockResolvedValue([]),
}));

const device = (id: string, name: string) =>
  ({
    id,
    name,
    integrationId: "miele",
    source: "miele",
    status: "online",
    data: [{ id: `${id}-state`, deviceId: id, key: "state", value: "off" }],
  }) as unknown as DeviceWithData;

const renderPage = () =>
  render(
    <MemoryRouter>
      <DevicesPage />
    </MemoryRouter>,
  );

describe("DevicesPage, a device added while the app is open", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    void i18n.changeLanguage("en");
    useDevices.setState({ devices: {}, deviceData: {}, loading: false, error: null });
  });
  afterEach(() => vi.useRealTimers());

  it("shows a device discovered while another page was open", async () => {
    const { data, ...old } = device("d1", "Old lamp");
    useDevices.setState({ devices: { d1: old }, deviceData: { d1: data } });
    vi.mocked(api.getDevices).mockResolvedValue([
      device("d1", "Old lamp"),
      device("d2", "Washing machine"),
    ]);
    renderPage();

    // The known list stays on screen while the new one loads.
    expect(screen.getAllByText("Old lamp").length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Washing machine")).length).toBeGreaterThan(0);
  });

  it("keeps the known list when the read fails, and says so only with nothing to show", async () => {
    const { data, ...old } = device("d1", "Old lamp");
    useDevices.setState({ devices: { d1: old }, deviceData: { d1: data } });
    vi.mocked(api.getDevices).mockRejectedValue(new Error("busy"));
    const { unmount } = renderPage();
    await waitFor(() => expect(useDevices.getState().error).toBeTruthy());
    expect(screen.getAllByText("Old lamp").length).toBeGreaterThan(0);
    expect(screen.queryByText(i18n.t("devices.error.title"))).toBeNull();
    unmount();

    useDevices.setState({ devices: {}, deviceData: {}, error: null });
    renderPage();
    expect(await screen.findByText(i18n.t("devices.error.title"))).toBeTruthy();
  });

  it("reads the data of discovered devices, once for a burst", async () => {
    vi.useFakeTimers();
    vi.mocked(api.getDevices).mockResolvedValue([device("d1", "A"), device("d2", "B")]);
    useDevices.getState().addDevice(device("d1", "A"));
    useDevices.getState().addDevice(device("d2", "B"));
    expect(Object.keys(useDevices.getState().devices)).toEqual(["d1", "d2"]);
    expect(useDevices.getState().deviceData.d1).toEqual([]);

    await act(() => vi.advanceTimersByTimeAsync(400));

    expect(api.getDevices).toHaveBeenCalledTimes(1);
    expect(useDevices.getState().deviceData.d1[0].value).toBe("off");
  });
});
