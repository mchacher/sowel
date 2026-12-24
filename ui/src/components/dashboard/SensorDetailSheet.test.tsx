import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, userEvent, waitFor } from "../../test-utils";
import { useWebSocket } from "../../store/useWebSocket";
import { EquipmentDetailSheet } from "./WidgetDetailSheet";
import type { BatteryAlert, DashboardWidget, EquipmentWithDetails } from "../../types";

vi.mock("../history/Sparkline", () => ({ Sparkline: () => null }));

// #1486: a sensor's panel lists all its data, whatever its tile shows.

const readings = [
  { id: "1", alias: "temperature", category: "temperature", value: 21.5, unit: "°C" },
  { id: "2", alias: "humidity", category: "humidity", value: 48, unit: "%" },
  { id: "3", alias: "battery", category: "battery", value: 87, unit: "%" },
];
const technical = [
  { id: "4", alias: "voltage", category: "voltage", value: 2990, unit: "mV" },
  { id: "5", alias: "rssi", category: "generic", value: -67, unit: "dBm" },
];

async function open(
  data: object[],
  config?: DashboardWidget["config"],
  status: EquipmentWithDetails["status"] = "online",
) {
  render(
    <MemoryRouter>
      <EquipmentDetailSheet
        widget={{ id: "w", type: "equipment", equipmentId: "s", config } as DashboardWidget}
        equipment={
          {
            id: "s",
            name: "Bedroom",
            zoneId: "z",
            type: "sensor",
            enabled: true,
            status,
            dataBindings: data.map((b) => ({ deviceId: "dev", deviceName: "SNZB", ...b })),
            orderBindings: [],
          } as unknown as EquipmentWithDetails
        }
        onExecuteOrder={vi.fn()}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  // The rows come from their own chunk.
  await waitFor(() => expect(document.querySelector(".animate-spin")).toBeNull());
}

describe("sensor sheet (#1486)", () => {
  afterEach(() => useWebSocket.setState({ batteryAlerts: [] }));

  it("shows a healthy battery and the readings the tile hides", async () => {
    await open(readings, { visibleBindings: ["temperature"] });
    expect(screen.getByText(/21[.,]5/)).toBeTruthy();
    expect(screen.getByText("48")).toBeTruthy();
    expect(screen.getByText("87")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open the page/ })).toBeTruthy();
  });

  it("folds the technical data, which open on a click", async () => {
    await open([...readings, ...technical]);
    expect(screen.queryByText("Signal (RSSI)")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Other data (2)" }));
    expect(screen.getByText("Voltage")).toBeTruthy();
    expect(screen.getByText("Signal (RSSI)")).toBeTruthy();
    expect(screen.getByText(/67/)).toBeTruthy();
  });

  it("offers no fold when the device reports nothing else", async () => {
    await open(readings);
    expect(screen.queryByRole("button", { name: /Other data/ })).toBeNull();
  });

  it("leaves the motion sensitivity to its admin row in Configuration (spec 234)", async () => {
    await open([
      ...readings,
      { id: "6", alias: "sensitivity", category: "motion_sensitivity", value: "low" },
    ]);
    expect(screen.queryByRole("button", { name: /Other data/ })).toBeNull();
  });

  it("states each of two contacts, a string-valued one included", async () => {
    await open([
      { id: "1", alias: "contact", category: "contact_door", value: true },
      { id: "2", alias: "contact_2", category: "contact_door", value: "OPEN" },
    ]);
    expect(screen.getByText("Closed").className).toContain("text-text-tertiary");
    expect(screen.getByText("Open").className).not.toContain("text-text-tertiary");
  });

  const contact = (id: string, alias: string, device: string, value: boolean) => ({
    id,
    alias,
    category: "contact_window",
    value,
    deviceId: device,
    deviceName: device,
  });
  const lines = () => screen.getAllByRole("listitem").map((li) => li.textContent);

  it("names each source by its device (#1493)", async () => {
    await open([
      contact("1", "contact", "North window", false),
      contact("2", "contact_2", "South window", true),
    ]);
    expect(lines()).toEqual(["North windowOpen", "South windowClosed"]);
  });

  it("names the sources of one device by their alias, numbers included", async () => {
    await open([
      { id: "1", alias: "temperature", category: "temperature", value: 21, unit: "°C" },
      { id: "2", alias: "temperature_floor", category: "temperature", value: 25, unit: "°C" },
    ]);
    expect(lines()).toEqual(["Temperature21°C", "Temperature floor25°C"]);
  });

  it("adds the alias to a device that has several sources among others", async () => {
    await open([
      contact("1", "contact_left", "Bay", false),
      contact("2", "contact_right", "Bay", true),
      contact("3", "contact", "Door", true),
    ]);
    expect(lines()).toEqual(["Bay, Contact leftOpen", "Bay, Contact rightClosed", "DoorClosed"]);
  });

  it("tells two devices of the same name apart by their alias", async () => {
    await open([
      { ...contact("1", "contact", "d1", false), deviceName: "Window" },
      { ...contact("2", "contact_2", "d2", true), deviceName: "Window" },
    ]);
    expect(lines()).toEqual(["ContactOpen", "Contact 2Closed"]);
  });

  it("names nothing for a single source", async () => {
    await open([contact("1", "contact", "North window", false)]);
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.queryByText("North window")).toBeNull();
  });

  it.each(["online", "offline"] as const)("says beside the title when %s (#1492)", async (s) => {
    await open(readings, undefined, s);
    expect(screen.queryAllByText("Disconnected")).toHaveLength(s === "offline" ? 1 : 0);
  });

  it("marks nothing beside the title when no data is bound", async () => {
    await open([], undefined, "offline");
    expect(screen.queryByText("Disconnected")).toBeNull();
  });

  it("still warns about a device whose battery is not bound", async () => {
    useWebSocket.setState({
      batteryAlerts: [{ deviceId: "dev", deviceName: "SNZB", value: "9" } as BatteryAlert],
    });
    await open(readings.slice(0, 2));
    expect(screen.getByTitle(/SNZB/)).toBeTruthy();
  });
});
