/** #1487 — the zone "Sensors" widget: phone tile, desktop tile and panel. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, within } from "../../test-utils";
import { useWebSocket } from "../../store/useWebSocket";
import { MobileZoneCard, WidgetGrid } from "./WidgetGrid";
import { ZoneWidget } from "./ZoneWidget";
import { ZoneDetailSheet } from "./WidgetDetailSheet";
import type {
  BatteryAlert,
  DashboardWidget,
  EquipmentWithDetails,
  ZoneWithChildren,
} from "../../types";

const room = (id: string, name: string) => ({ id, name, children: [] });
const ZONE = {
  id: "z",
  name: "Floor",
  children: [room("a", "Bedroom"), room("b", "Bathroom")],
} as unknown as ZoneWithChildren;
const WIDGET = {
  id: "w",
  type: "zone",
  zoneId: "z",
  family: "sensors",
} as unknown as DashboardWidget;

const UNITS: Record<string, string> = { temperature: "°C", humidity: "%", battery: "%" };

function sensor(
  id: string,
  values: Record<string, unknown>,
  { name = id, zoneId = "a" } = {},
): EquipmentWithDetails {
  return {
    id,
    name,
    zoneId,
    type: "sensor",
    enabled: true,
    status: "online",
    dataBindings: Object.entries(values).map(([category, value]) => ({
      id: `${id}-${category}`,
      deviceId: `dev-${id}`,
      deviceName: id,
      alias: category,
      category,
      value,
      unit: UNITS[category],
    })),
    orderBindings: [],
  } as unknown as EquipmentWithDetails;
}

const BOTH = [
  sensor("s1", { temperature: 18, humidity: 40, motion: false }),
  sensor("s2", { temperature: 22, humidity: 60, motion: "ON" }, { zoneId: "b" }),
];

describe("phone tile", () => {
  const stateOf = (equipments: EquipmentWithDetails[]) => {
    render(
      <MobileZoneCard widget={WIDGET} zone={ZONE} equipments={equipments} onClick={() => {}} />,
    );
    return screen.getByRole("button").textContent;
  };

  it("shows the averages, and motion as soon as one sensor detects it", () => {
    expect(stateOf(BOTH)).toBe("Floor20.0° – 50% – Motion, open details");
  });

  it("leaves an offline sensor out of the averages and of the motion", () => {
    const stuck = sensor("s3", { temperature: 40, humidity: 90, motion: true });
    expect(stateOf([BOTH[0], { ...stuck, status: "offline" }])).toBe(
      "Floor18.0° – 40% – Calm, open details",
    );
  });

  it("tells a smoke or leak alert before the readings (#1641)", () => {
    const alerts = [sensor("s4", { smoke: true }), sensor("s5", { water_leak: true })];
    expect(stateOf([...BOTH, ...alerts])).toBe(
      "FloorSmoke, Water leak – 20.0° – 50% – Motion, open details",
    );
    expect(screen.getByText("Smoke, Water leak").className).toContain("text-error");
  });

  it("shows no reading when every sensor is offline", () => {
    expect(stateOf([{ ...BOTH[1], status: "offline" }])).toBe("Floor, open details");
  });

  it.each([
    [{ humidity: 40 }, "Floor40%, open details"],
    [{ motion: false }, "FloorCalm, open details"],
    [{ luminosity: 12 }, "Floor, open details"],
  ])("leaves no empty separator for %o", (values, expected) => {
    expect(stateOf([sensor("s", values)])).toBe(expected);
  });
});

describe("desktop tile", () => {
  it("shows the motion status and opens the panel once, by the card or its button", () => {
    const onOpenDetail = vi.fn();
    render(
      <ZoneWidget widget={WIDGET} zone={ZONE} equipments={BOTH} onOpenDetail={onOpenDetail} />,
    );
    expect(screen.getByText("Motion")).toBeTruthy();
    fireEvent.click(screen.getByText("Floor", { selector: "span:not(.sr-only)" }));
    expect(onOpenDetail).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Floor.*Motion.*open details$/ }));
    expect(onOpenDetail).toHaveBeenCalledTimes(2);
  });

  it("tells a smoke or leak alert in red, above the readings (#1641)", () => {
    const alerts = [sensor("s4", { smoke: true }), sensor("s5", { water_leak: true })];
    render(<ZoneWidget widget={WIDGET} zone={ZONE} equipments={[...BOTH, ...alerts]} />);
    const smoke = screen.getByText("Smoke");
    expect(smoke.className).toContain("text-error");
    expect(smoke.parentElement?.textContent).toBe("SmokeWater leak20.0°50%Motion");
  });

  it("says nothing of motion without a motion sensor", () => {
    render(<ZoneWidget widget={WIDGET} zone={ZONE} equipments={[sensor("s", { humidity: 4 })]} />);
    expect(screen.queryByText(/Motion|Calm/)).toBeNull();
  });

  it.each([false, true])("opens the panel from the grid unless editing (edit: %s)", (editMode) => {
    render(
      <MemoryRouter>
        <WidgetGrid
          widgets={[WIDGET]}
          equipmentMap={new Map(BOTH.map((e) => [e.id, e]))}
          zoneMap={new Map([["z", ZONE]])}
          zoneLabels={new Map([["z", "Floor"]])}
          equipmentZones={new Map()}
          equipments={BOTH}
          editMode={editMode}
          onExecuteOrder={vi.fn()}
          onReorder={vi.fn()}
          onDelete={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText("20.0°"));
    expect(screen.queryAllByRole("link")).toHaveLength(editMode ? 0 : 2);
  });
});

describe("panel", () => {
  afterEach(() => useWebSocket.setState({ batteryAlerts: [] }));

  const open = (equipments: EquipmentWithDetails[]) =>
    render(
      <MemoryRouter>
        <ZoneDetailSheet widget={WIDGET} zone={ZONE} equipments={equipments} onClose={vi.fn()} />
      </MemoryRouter>,
    );

  it("shows the averages, then a row per sensor leading to its page", () => {
    open(BOTH);
    expect(screen.getByText("20.0")).toBeTruthy();
    expect(screen.getByText("Motion")).toBeTruthy();
    const rows = screen.getAllByRole("link");
    expect(rows.map((r) => r.getAttribute("href"))).toEqual(["/equipments/s1", "/equipments/s2"]);
    expect(within(rows[0]).getByText(/^18/)).toBeTruthy();
    expect(within(rows[1]).getByText(/^22/)).toBeTruthy();
  });

  it("shows only its row for a single sensor", () => {
    open([BOTH[0]]);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByText("18.0")).toBeNull();
    expect(screen.queryByText("Calm")).toBeNull();
  });

  it("tells sensors of the same name apart by their room", () => {
    open([
      sensor("s1", { temperature: 18 }, { name: "Climate", zoneId: "a" }),
      sensor("s2", { temperature: 22 }, { name: "Climate", zoneId: "b" }),
    ]);
    expect(screen.getByText("Climate, Bedroom")).toBeTruthy();
    expect(screen.getByText("Climate, Bathroom")).toBeTruthy();
  });

  it("marks an offline sensor instead of giving its last readings, and keeps its battery", () => {
    open([
      sensor("s1", { temperature: 18, battery: 95 }),
      { ...sensor("s2", { temperature: 22, motion: true, battery: 9 }), status: "offline" },
    ]);
    const rows = screen.getAllByRole("link");
    expect(within(rows[0]).queryByText("Disconnected")).toBeNull();
    expect(within(rows[1]).getByText("Disconnected")).toBeTruthy();
    expect(within(rows[1]).queryByText(/^22|Detected/)).toBeNull();
    expect(within(rows[1]).getByText("9%")).toBeTruthy();
    expect(rows[1].getAttribute("href")).toBe("/equipments/s2");
  });

  it("marks no row for a sensor with no data bound, whose status is offline too", () => {
    open([BOTH[0], { ...sensor("s2", {}), status: "offline" }]);
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.queryByText("Disconnected")).toBeNull();
  });

  it("flags a low battery on its own row and leaves a healthy one out", () => {
    useWebSocket.setState({
      batteryAlerts: [{ deviceId: "dev-s3", deviceName: "s3", value: "9" } as BatteryAlert],
    });
    open([
      sensor("s1", { temperature: 18, battery: 12 }),
      sensor("s2", { temperature: 22, battery: 95 }),
      sensor("s3", { temperature: 20 }),
    ]);
    const rows = screen.getAllByRole("link");
    expect(within(rows[0]).getByText("12%")).toBeTruthy();
    expect(within(rows[1]).queryByText("95%")).toBeNull();
    expect(within(rows[2]).getByText("9%")).toBeTruthy();
  });
});
