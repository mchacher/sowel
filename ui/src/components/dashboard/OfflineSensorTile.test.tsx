/** #1496: the dashboard tile of an offline sensor, on a computer and on a phone. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "../../test-utils";
import { EquipmentWidget } from "./EquipmentWidget";
import { MobileWidgetCard } from "./MobileWidgetCard";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

const WIDGET = { id: "w", type: "equipment", equipmentId: "s" } as unknown as DashboardWidget;

const READINGS = [
  { alias: "occupancy", category: "motion", value: true },
  { alias: "temperature", category: "temperature", value: 21.5, unit: "°C" },
  { alias: "battery", category: "battery", value: 9, unit: "%" },
];
const PRESS = [{ alias: "action", category: "action", value: "single" }];

function make(
  status: EquipmentWithDetails["status"],
  type: "sensor" | "button" = "sensor",
): EquipmentWithDetails {
  return {
    id: "s",
    name: "Corridor",
    zoneId: "z",
    type,
    enabled: true,
    status,
    dataBindings: (type === "sensor" ? READINGS : PRESS).map((b) => ({
      id: b.alias,
      deviceId: "dev",
      deviceName: "PIR",
      lastUpdated: null,
      lastChanged: null,
      ...b,
    })),
    orderBindings: [],
  } as unknown as EquipmentWithDetails;
}

const onOpen = vi.fn();
const desktop = (equipment: EquipmentWithDetails) =>
  render(
    <EquipmentWidget
      widget={WIDGET}
      equipment={equipment}
      onExecuteOrder={vi.fn()}
      onOpenDetail={onOpen}
    />,
  );
const phone = (equipment: EquipmentWithDetails) =>
  render(
    <MobileWidgetCard widget={WIDGET} equipment={equipment} onClick={onOpen} tapKind="sheet" />,
  );

describe.each([
  ["desktop", desktop],
  ["phone", phone],
])("sensor tile, %s", (_surface, show) => {
  it("shows the badge instead of the last readings, and still opens the panel", () => {
    onOpen.mockClear();
    show(make("offline"));
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.queryByText(/Detected|21[.,]5/)).toBeNull();
    fireEvent.click(screen.getByText("Corridor"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each(["online", "degraded"] as const)("keeps its readings when %s", (status) => {
    show(make(status));
    expect(screen.queryByText("Disconnected")).toBeNull();
    expect(screen.getByText(/Detected/)).toBeTruthy();
    expect(screen.getByText(/21[.,]5/)).toBeTruthy();
  });

  it("marks nothing on a sensor with no data bound, whose status is offline too", () => {
    show({ ...make("offline"), dataBindings: [] });
    expect(screen.queryByText("Disconnected")).toBeNull();
  });

  it("leaves an offline button's last press alone", () => {
    show(make("offline", "button"));
    expect(screen.queryByText("Disconnected")).toBeNull();
  });
});

it("keeps the low battery on the desktop tile of an offline sensor", () => {
  desktop(make("offline"));
  expect(screen.getByText("9%")).toBeTruthy();
});
