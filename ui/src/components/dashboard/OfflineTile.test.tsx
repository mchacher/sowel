/** #1578: one offline tile for every equipment type, on a computer and on a phone. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "../../test-utils";
import * as api from "../../api";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useAnnexes } from "../../store/useAnnexes";
import { TYPE_LABELS } from "../equipments/equipment-type-meta";
import { OFFLINE_CARD } from "../equipments/useShownOffline";
import { WidgetGrid } from "./WidgetGrid";
import { EquipmentDetailSheet } from "./WidgetDetailSheet";
import { OFFLINE_EXCEPTIONS } from "./offline-tile";
import type { DashboardWidget, EquipmentType, EquipmentWithDetails } from "../../types";

// The curves of a sensor's panel load late, and need an IntersectionObserver jsdom lacks.
vi.mock("../history/Sparkline", () => ({ Sparkline: () => null }));
vi.mock("../../hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));
vi.mock("../../api", async (orig) => ({
  ...(await orig<typeof import("../../api")>()),
  armTimedCommand: vi.fn().mockResolvedValue({}),
  cancelTimedCommand: vi.fn().mockResolvedValue(undefined),
  getEquipments: vi.fn().mockResolvedValue([]),
}));

const TYPES = Object.keys(TYPE_LABELS) as EquipmentType[];
const SHARED = TYPES.filter((type) => OFFLINE_EXCEPTIONS[type] !== "own-tile");
const SURFACES = [
  ["computer", false],
  ["phone", true],
] as const;

// One value and one order of each kind, so that every type has something to show and to send.
const DATA = [
  ["state", "on_off_state", true],
  ["power", "power", 1234],
  ["temperature", "temperature", 21.5],
  ["position", "shutter_position", 40],
  ["gate_state", "opening_state", "closed"],
  ["occupancy", "motion", true],
  ["battery", "battery", 9],
] as const;
const ORDERS = [
  ["state", "toggle_power", "boolean"],
  ["power", "toggle_power", "boolean"],
  ["command", "gate_trigger", "enum"],
  ["valve", "toggle_power", "boolean"],
] as const;

function make(type: EquipmentType, over: Partial<EquipmentWithDetails> = {}) {
  return {
    id: "e",
    name: "Thing",
    zoneId: "z",
    type,
    enabled: true,
    status: "offline",
    dataBindings: DATA.map(([alias, category, value]) => ({
      id: alias,
      key: alias,
      alias,
      category,
      type: typeof value,
      value,
      deviceId: "d",
      deviceName: "Device",
      lastUpdated: new Date().toISOString(),
      lastChanged: null,
    })),
    orderBindings: ORDERS.map(([alias, category, orderType]) => ({
      id: alias,
      alias,
      category,
      type: orderType,
      enumValues: [],
    })),
    ...over,
  } as unknown as EquipmentWithDetails;
}

const send = vi.fn().mockResolvedValue(undefined);

function show(equipment: EquipmentWithDetails, widget: Partial<DashboardWidget> = {}) {
  return render(
    <MemoryRouter>
      <WidgetGrid
        widgets={
          [
            { id: "w", type: "equipment", equipmentId: "e", ...widget },
          ] as unknown as DashboardWidget[]
        }
        equipments={[equipment]}
        equipmentMap={new Map([[equipment.id, equipment]])}
        zoneMap={new Map()}
        zoneLabels={new Map()}
        equipmentZones={new Map()}
        editMode={false}
        onExecuteOrder={send}
        onDelete={vi.fn()}
        onReorder={vi.fn()}
      />
    </MemoryRouter>,
  ).container;
}

beforeEach(() => {
  vi.clearAllMocks();
  useAnnexes.setState({ loaded: false, annexes: [] });
});

describe.each(SURFACES)("offline tile, %s", (_surface, mobile) => {
  beforeEach(() => vi.mocked(useIsMobile).mockReturnValue(mobile));

  it.each(SHARED)("%s: the badge, no last value, no control, no order", (type) => {
    const tile = show(make(type)).querySelector(".card") as HTMLElement;
    expect(screen.getByText("Disconnected")).toBeTruthy();
    const battery = type === "sensor" && !mobile ? "9%" : "";
    expect(tile.textContent?.replace(/, .*/, "")).toBe(`ThingDisconnected${battery}`);
    expect(tile.querySelector("button, input")).toBeNull();
    expect(tile.className).toContain(OFFLINE_CARD);
    fireEvent.click(tile);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["sensor", true],
    ["light_dimmable", true],
    ["thermostat", true],
    ["switch", true], // it measures its power (spec 255)
    ["light_onoff", false],
    ["gate", false],
    ["energy_meter", false],
  ] as const)("%s: opens its panel when it has one (%s)", (type, opens) => {
    const tile = show(make(type)).querySelector(".card") as HTMLElement;
    expect(/, open details/.test(tile.textContent ?? "")).toBe(mobile && opens);
    fireEvent.click(tile);
    expect(screen.queryByText(/Open the page/) !== null).toBe(opens);
  });

  it("a solar panel keeps « Standby »", () => {
    show(make("solar_panel"));
    expect(screen.queryByText("Disconnected")).toBeNull();
    expect(screen.getByText("Standby")).toBeTruthy();
  });

  it.each(["online", "degraded"] as const)("%s: the ordinary tile, which switches", (status) => {
    // One relay: a light with several is sent an order for each (spec 266).
    const orderBindings = make("light_onoff").orderBindings.slice(0, 1);
    const light = make("light_onoff", { status, orderBindings });
    const tile = show(light).querySelector(".card") as HTMLElement;
    expect(screen.queryByText("Disconnected")).toBeNull();
    expect(tile.className).not.toContain(OFFLINE_CARD);
    fireEvent.click(tile);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("no data bound: nothing is marked, whatever the engine says", () => {
    show(make("light_onoff", { dataBindings: [] }));
    expect(screen.queryByText("Disconnected")).toBeNull();
  });

  it("an equipment whose annex is unreachable is offline too (spec 230)", () => {
    useAnnexes.setState({ loaded: true, annexes: [{ id: "a", status: "unreachable" }] as never });
    const tile = show(make("light_onoff", { status: "online", annexId: "a" })).querySelector(
      ".card",
    ) as HTMLElement;
    expect(screen.getByText("Disconnected")).toBeTruthy();
    fireEvent.click(tile);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the icon the user chose, at rest", () => {
    const tile = show(make("switch"), { icon: "printer_3d" });
    expect(tile.querySelector('.card svg[data-state="off"]')).toBeTruthy();
  });

  describe("timed tile", () => {
    const timed = { config: { timed: true } } as unknown as Partial<DashboardWidget>;
    const timedCommand = { alias: "command", value: null, revertValue: null, durationMs: 900_000 };

    it("arms nothing", () => {
      const tile = show(
        make("gate", { timedCommand } as unknown as Partial<EquipmentWithDetails>),
        timed,
      ).querySelector(".card") as HTMLElement;
      expect(screen.getByText("Disconnected")).toBeTruthy();
      expect(tile.querySelector("button")).toBeNull();
      fireEvent.click(tile);
      expect(api.armTimedCommand).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it("keeps a running countdown, which can only be cancelled", () => {
      const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
      const timedAction = {
        ...timedCommand,
        armedAt: at(-5),
        expiresAt: at(10),
        stepIndex: 0,
        nextDurationMs: 900_000,
      };
      const tile = show(
        make("gate", { timedCommand, timedAction } as unknown as Partial<EquipmentWithDetails>),
        timed,
      ).querySelector(".card") as HTMLElement;
      // Under the title: beside the countdown there is no room for it on a phone (#1585).
      expect(screen.getByText("Disconnected")).toBeTruthy();
      const [extend, cancel] = [...tile.querySelectorAll("button")];
      fireEvent.click(tile);
      fireEvent.click(extend);
      expect(api.armTimedCommand).not.toHaveBeenCalled();
      fireEvent.click(cancel);
      expect(api.cancelTimedCommand).toHaveBeenCalledTimes(1);
    });
  });
});

describe("the panel says what its tile says (#1585)", () => {
  beforeEach(() => vi.mocked(useIsMobile).mockReturnValue(false));

  /** Opens the panel, and says whether the type has one. */
  function open(equipment: EquipmentWithDetails) {
    render(
      <MemoryRouter>
        <EquipmentDetailSheet
          widget={{ id: "w", type: "equipment", equipmentId: "e" } as unknown as DashboardWidget}
          equipment={equipment}
          onExecuteOrder={send}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    return screen.queryByRole("heading", { name: "Thing" }) !== null;
  }

  // The others have no panel: a type that gets one leaves this list, and is then checked.
  const NO_PANEL: EquipmentType[] = [
    "light_onoff",
    "water_heater",
    "energy_meter",
    "main_energy_meter",
    "energy_production_meter",
    "solar_panel",
    "water_valve",
    "pool_pump",
    "display",
    "ups",
    "home_battery",
  ];

  it.each(TYPES)("%s: the badge when offline or degraded, nothing when online", (type) => {
    expect(open(make(type))).toBe(!NO_PANEL.includes(type));
    expect(screen.queryAllByText("Disconnected")).toHaveLength(NO_PANEL.includes(type) ? 0 : 1);
    cleanup();
    open(make(type, { status: "degraded" }));
    expect(screen.queryAllByText("Degraded")).toHaveLength(NO_PANEL.includes(type) ? 0 : 1);
    cleanup();
    open(make(type, { status: "online" }));
    expect(screen.queryByText(/Disconnected|Degraded/)).toBeNull();
  });

  it("the annex of the equipment is unreachable", () => {
    useAnnexes.setState({ loaded: true, annexes: [{ id: "a", status: "unreachable" }] as never });
    open(make("shutter", { status: "online", annexId: "a" }));
    expect(screen.getByText("Disconnected")).toBeTruthy();
  });
});
