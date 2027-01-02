import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, userEvent, waitFor } from "../../test-utils";
import { EquipmentWidget } from "./EquipmentWidget";
import type { DashboardWidget, EquipmentWithDetails } from "../../types";

// Component-test tier (issue #458). EquipmentWidget dispatches to a per-category
// sub-widget; these pin the highest-value path — a switch renders its ON/OFF
// state and its toggle fires onExecuteOrder with the right alias/value — plus a
// couple of guard rails (disabled hides the control, another category renders).

function makeEquipment(over: Partial<EquipmentWithDetails> = {}): EquipmentWithDetails {
  return {
    id: "eq-1",
    name: "Plug",
    zoneId: "z-1",
    type: "switch",
    enabled: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    status: "online",
    dataBindings: [
      {
        id: "db-1",
        equipmentId: "eq-1",
        deviceDataId: "dd-1",
        alias: "state",
        deviceId: "dev-1",
        deviceName: "Plug",
        key: "state",
        type: "boolean",
        category: "on_off_state",
        value: false,
        lastUpdated: "2026-01-01T00:00:00Z",
        lastChanged: "2026-01-01T00:00:00Z",
        stale: false,
      },
    ] as EquipmentWithDetails["dataBindings"],
    orderBindings: [
      {
        id: "ob-1",
        equipmentId: "eq-1",
        deviceOrderId: "do-1",
        alias: "state",
        deviceId: "dev-1",
        deviceName: "Plug",
        key: "state",
        type: "enum",
        enumValues: ["ON", "OFF"],
      },
    ] as EquipmentWithDetails["orderBindings"],
    ...over,
  };
}

function tempSensor(): EquipmentWithDetails {
  return makeEquipment({
    id: "eq-2",
    name: "Temperature",
    type: "sensor",
    orderBindings: [],
    dataBindings: [
      {
        id: "db-2",
        equipmentId: "eq-2",
        deviceDataId: "dd-2",
        alias: "temperature",
        deviceId: "dev-2",
        deviceName: "Sensor",
        key: "temperature",
        type: "number",
        category: "temperature",
        value: 21.5,
        unit: "°C",
        lastUpdated: "2026-01-01T00:00:00Z",
        lastChanged: "2026-01-01T00:00:00Z",
        stale: false,
      },
    ] as EquipmentWithDetails["dataBindings"],
  });
}

function makeWidget(over: Partial<DashboardWidget> = {}): DashboardWidget {
  return {
    id: "w-1",
    type: "equipment",
    equipmentId: "eq-1",
    displayOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

describe("EquipmentWidget", () => {
  it("renders a switch as OFF and fires ON on toggle", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment()}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    expect(screen.getByText("Off")).toBeTruthy();
    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).toHaveBeenCalledWith("eq-1", "state", "ON");
  });

  it("renders a switch as ON and fires OFF on toggle", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const eq = makeEquipment();
    eq.dataBindings[0].value = true;
    render(
      <EquipmentWidget widget={makeWidget()} equipment={eq} onExecuteOrder={onExecuteOrder} />,
    );

    expect(screen.getByText("On")).toBeTruthy();
    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).toHaveBeenCalledWith("eq-1", "state", "OFF");
  });

  it("hides the toggle when the equipment is disabled", () => {
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment({ enabled: false })}
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("dispatches another category (sensor) without crashing and shows its label", () => {
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "eq-2", label: "Living room temp" })}
        equipment={tempSensor()}
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(screen.getByText("Living room temp")).toBeTruthy();
  });

  it("never lets the readings be the column that gives ground", () => {
    // There is no layout engine here, so what is pinned is the rule the fix
    // rests on. Measured in a browser on a 224 px card: the readings needed
    // 51 px and their `1fr` track handed them 39, because an item that
    // scrolls has an automatic minimum size of zero — "16.8°C" was cut and a
    // scrollbar appeared under it. `min-w-fit` gives the minimum back, and
    // the picto may scale down to 72 px, so the empty spacer yields first and
    // the drawing second.
    const { container } = render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "eq-2" })}
        equipment={tempSensor()}
        onExecuteOrder={vi.fn()}
      />,
    );

    const zone2 = container.querySelector(".grid");
    const readings = zone2?.lastElementChild;
    expect(readings?.className).toContain("min-w-fit");
    expect(readings?.className).toContain("overflow-x-hidden");

    const picto = zone2?.children[1];
    expect(picto?.className).toContain("min-w-[72px]");
    expect(picto?.className).toContain("[&>svg]:max-w-full");
  });

  // Spec 139 — two widgets on homonym equipments are told apart by their zone,
  // on a second line so the name itself never gets truncated away.
  it("shows the zone under the name, and a manual label replaces both", () => {
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment()}
        equipmentZone="Bureau"
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(screen.getByText("Plug")).toBeTruthy();
    expect(screen.getByText("Bureau")).toBeTruthy();

    render(
      <EquipmentWidget
        widget={makeWidget({ label: "Imprimante 3D" })}
        equipment={makeEquipment()}
        equipmentZone="Bureau"
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(screen.getByText("Imprimante 3D")).toBeTruthy();
    expect(screen.queryAllByText("Bureau")).toHaveLength(1); // only the first render's
  });

  // Issue #324 — a media_player used to fall through to the generic widget on
  // desktop. It now renders the source and a power toggle.
  it("renders a media_player with its source and fires the power toggle", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const tv = makeEquipment({
      id: "tv-1",
      name: "TV",
      type: "media_player",
      dataBindings: [
        {
          id: "db-p",
          equipmentId: "tv-1",
          deviceDataId: "dd-p",
          alias: "power",
          deviceId: "dev-tv",
          deviceName: "TV",
          key: "power",
          type: "boolean",
          category: "on_off_state",
          value: true,
          lastUpdated: "2026-01-01T00:00:00Z",
          lastChanged: "2026-01-01T00:00:00Z",
          stale: false,
        },
        {
          id: "db-s",
          equipmentId: "tv-1",
          deviceDataId: "dd-s",
          alias: "input_source",
          deviceId: "dev-tv",
          deviceName: "TV",
          key: "input_source",
          type: "string",
          category: "generic",
          value: "HDMI1",
          lastUpdated: "2026-01-01T00:00:00Z",
          lastChanged: "2026-01-01T00:00:00Z",
          stale: false,
        },
      ] as EquipmentWithDetails["dataBindings"],
      orderBindings: [
        {
          id: "ob-p",
          equipmentId: "tv-1",
          deviceOrderId: "do-p",
          alias: "power",
          deviceId: "dev-tv",
          deviceName: "TV",
          key: "power",
          type: "boolean",
        },
      ] as EquipmentWithDetails["orderBindings"],
    });
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "tv-1" })}
        equipment={tv}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    expect(screen.getByText("HDMI1")).toBeTruthy();
    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).toHaveBeenCalledWith("tv-1", "power", false);
  });

  // Spec 149 — the pool pump descriptor exposes the daily runtime as a
  // secondary state line (was desktop-only before the resolver migration).
  it("renders a pool_pump with its ON state and daily runtime", () => {
    const pump = makeEquipment({
      id: "pp-1",
      name: "Pool pump",
      type: "pool_pump",
      computedData: [{ alias: "runtime_daily", value: 5400, lastUpdated: "2026-01-01T00:00:00Z" }],
    });
    pump.dataBindings[0].value = true;
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "pp-1" })}
        equipment={pump}
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.getByText(/^1\sh\s30$/)).toBeTruthy();
  });

  // Issue #325 — a multi-action gate exposed NO way to act on desktop (the
  // mobile detail sheet had one button per enum action, the desktop card none).
  it("renders one button per action on a multi-action gate and fires the enum value", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const gate = makeEquipment({
      id: "g-1",
      name: "Portail",
      type: "gate",
      dataBindings: [
        {
          id: "db-g",
          equipmentId: "g-1",
          deviceDataId: "dd-g",
          alias: "state",
          deviceId: "dev-g",
          deviceName: "Gate",
          key: "state",
          type: "enum",
          category: "opening_state",
          value: "closed",
          lastUpdated: "2026-01-01T00:00:00Z",
          lastChanged: "2026-01-01T00:00:00Z",
          stale: false,
        },
      ] as EquipmentWithDetails["dataBindings"],
      orderBindings: [
        {
          id: "ob-g",
          equipmentId: "g-1",
          deviceOrderId: "do-g",
          alias: "command",
          deviceId: "dev-g",
          deviceName: "Gate",
          key: "command",
          type: "enum",
          category: "gate_trigger",
          enumValues: ["OPEN", "CLOSE", "PEDESTRIAN"],
        },
      ] as EquipmentWithDetails["orderBindings"],
    });
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "g-1" })}
        equipment={gate}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    // Spec 196 — the buttons say it in words; a value Sowel has no word for stays as is.
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.queryByText("OPEN")).toBeNull();
    await userEvent.click(screen.getByText("PEDESTRIAN"));
    expect(onExecuteOrder).toHaveBeenCalledWith("g-1", "command", "PEDESTRIAN");
  });

  it("draws a gate whose state is unknown open, without a state word (#1768)", () => {
    const gate = (value: string) =>
      makeEquipment({
        id: "g-3",
        name: "Garage",
        type: "gate",
        dataBindings: [
          { alias: "state", category: "opening_state", deviceId: "", value },
        ] as EquipmentWithDetails["dataBindings"],
      });
    const draw = (value: string) => {
      const { container, unmount } = render(
        <EquipmentWidget
          widget={makeWidget({ equipmentId: "g-3" })}
          equipment={gate(value)}
          onExecuteOrder={vi.fn()}
        />,
      );
      const drawing = container.querySelector("svg")!.innerHTML.replace(/_r_\w+_|:r\w+:/g, "");
      const text = container.textContent;
      unmount();
      return { drawing, text };
    };
    const unknown = draw("unknown");
    expect(unknown.drawing).toBe(draw("open").drawing);
    expect(unknown.drawing).not.toBe(draw("closed").drawing);
    expect(unknown.text).not.toMatch(/Unknown|Open|Closed/);
  });

  it("keeps the single-action gate as a tap-the-card action (no button row)", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const gate = makeEquipment({
      id: "g-2",
      name: "Garage",
      type: "gate",
      dataBindings: [
        {
          id: "db-g2",
          equipmentId: "g-2",
          deviceDataId: "dd-g2",
          alias: "state",
          deviceId: "dev-g2",
          deviceName: "Gate",
          key: "state",
          type: "enum",
          category: "opening_state",
          value: "closed",
          lastUpdated: "2026-01-01T00:00:00Z",
          lastChanged: "2026-01-01T00:00:00Z",
          stale: false,
        },
      ] as EquipmentWithDetails["dataBindings"],
      orderBindings: [
        {
          id: "ob-g2",
          equipmentId: "g-2",
          deviceOrderId: "do-g2",
          alias: "command",
          deviceId: "dev-g2",
          deviceName: "Gate",
          key: "command",
          type: "enum",
          category: "gate_trigger",
          enumValues: ["TRIGGER"],
        },
      ] as EquipmentWithDetails["orderBindings"],
    });
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "g-2" })}
        equipment={gate}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    // No per-enum button row for a single action, one button saying what it does
    // (spec 196: the keyboard had no way in)…
    expect(screen.queryByText("TRIGGER")).toBeNull();
    expect(screen.getByRole("button", { name: "Operate" })).toBeTruthy();
    // …the whole card is the action.
    await userEvent.click(screen.getByText("Garage"));
    expect(onExecuteOrder).toHaveBeenCalledWith("g-2", "command", null);
  });
  // A tile is the control, not just a frame around one: clicking anywhere on a
  // switch/light/valve card runs the same order as the button under the icon,
  // the way the mobile card already behaved.
  it("fires the toggle when the tile itself is clicked", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment()}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    await userEvent.click(screen.getByText("Plug"));
    expect(onExecuteOrder).toHaveBeenCalledWith("eq-1", "state", "ON");
  });

  it("fires the toggle once — not twice — when the button inside the tile is clicked", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment()}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    await userEvent.click(screen.getByRole("button"));
    expect(onExecuteOrder).toHaveBeenCalledTimes(1);
  });

  it("leaves the tile inert in edit mode, where it is a drag and rename target", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment()}
        onExecuteOrder={onExecuteOrder}
        editMode
      />,
    );

    await userEvent.click(screen.getByText("Plug"));
    expect(onExecuteOrder).not.toHaveBeenCalled();
  });

  describe("metering plug (spec 255)", () => {
    function setup(over: { metering?: boolean; editMode?: boolean } = {}) {
      const { metering = true, editMode } = over;
      const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
      const onOpenDetail = vi.fn();
      const plug = makeEquipment();
      if (metering) {
        plug.dataBindings.push({
          alias: "power",
          category: "power",
          type: "number",
          value: 38,
        } as EquipmentWithDetails["dataBindings"][number]);
      }
      render(
        <EquipmentWidget
          widget={makeWidget()}
          equipment={plug}
          onExecuteOrder={onExecuteOrder}
          // As the grid does: no panel while the dashboard is edited.
          onOpenDetail={editMode ? undefined : onOpenDetail}
          editMode={editMode}
        />,
      );
      return { onExecuteOrder, onOpenDetail };
    }

    it("opens its panel on a click on the tile, and sends nothing", async () => {
      const { onExecuteOrder, onOpenDetail } = setup();
      await userEvent.click(screen.getByText("Plug"));
      expect(onOpenDetail).toHaveBeenCalledTimes(1);
      expect(onExecuteOrder).not.toHaveBeenCalled();
    });

    it("switches from its button without opening the panel", async () => {
      const { onExecuteOrder, onOpenDetail } = setup();
      await userEvent.click(screen.getByRole("button", { name: /Turn o/ }));
      expect(onExecuteOrder).toHaveBeenCalledTimes(1);
      expect(onOpenDetail).not.toHaveBeenCalled();
    });

    it("does nothing on a click on the tile in edit mode", async () => {
      const { onExecuteOrder, onOpenDetail } = setup({ editMode: true });
      await userEvent.click(screen.getByText("Plug"));
      expect(onExecuteOrder).not.toHaveBeenCalled();
      expect(onOpenDetail).not.toHaveBeenCalled();
    });

    it("leaves a plain plug switching on a click on the tile", async () => {
      const { onExecuteOrder, onOpenDetail } = setup({ metering: false });
      await userEvent.click(screen.getByText("Plug"));
      expect(onExecuteOrder).toHaveBeenCalledTimes(1);
      expect(onOpenDetail).not.toHaveBeenCalled();
    });
  });

  it.each([
    "home_battery",
    "main_energy_meter",
    "energy_production_meter",
    "energy_meter",
  ] as const)(
    "%s: a click on the tile opens its sheet, except in edit mode (spec 272)",
    async (type) => {
      const onExecuteOrder = vi.fn();
      const onOpenDetail = vi.fn();
      const tile = (open?: () => void) => (
        <EquipmentWidget
          widget={makeWidget()}
          equipment={makeEquipment({ type, dataBindings: [], orderBindings: [] })}
          onExecuteOrder={onExecuteOrder}
          onOpenDetail={open}
          editMode={!open}
        />
      );
      const { rerender } = render(tile(onOpenDetail));
      await userEvent.click(screen.getByText("Plug"));
      expect(onOpenDetail).toHaveBeenCalledTimes(1);
      rerender(tile());
      await userEvent.click(screen.getByText("Plug"));
      expect(onOpenDetail).toHaveBeenCalledTimes(1);
      expect(onExecuteOrder).not.toHaveBeenCalled();
    },
  );

  // A brightness drag released off the slider track lands its click on the card
  // (their common ancestor). Without the pointerdown bookkeeping in WidgetCard,
  // adjusting a dimmable light would switch it off.
  it("does not toggle a dimmable light when a slider drag ends on the tile", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const dimmable = makeEquipment({
      id: "l-1",
      name: "Plafonnier",
      type: "light_dimmable",
      dataBindings: [
        {
          id: "db-l",
          equipmentId: "l-1",
          deviceDataId: "dd-l",
          alias: "state",
          deviceId: "dev-l",
          deviceName: "Lamp",
          key: "state",
          type: "boolean",
          category: "on_off_state",
          value: true,
          lastUpdated: "2026-01-01T00:00:00Z",
          lastChanged: "2026-01-01T00:00:00Z",
          stale: false,
        },
        {
          id: "db-b",
          equipmentId: "l-1",
          deviceDataId: "dd-b",
          alias: "brightness",
          deviceId: "dev-l",
          deviceName: "Lamp",
          key: "brightness",
          type: "number",
          category: "light_brightness",
          value: 127,
          lastUpdated: "2026-01-01T00:00:00Z",
          lastChanged: "2026-01-01T00:00:00Z",
          stale: false,
        },
      ] as EquipmentWithDetails["dataBindings"],
    });
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "l-1" })}
        equipment={dimmable}
        onExecuteOrder={onExecuteOrder}
      />,
    );

    const slider = screen.getByRole("slider");
    const label = screen.getByText("Plafonnier");
    fireEvent.pointerDown(slider);
    fireEvent.click(label); // pointerup landed outside the track
    expect(onExecuteOrder).not.toHaveBeenCalled();

    // A plain click on the tile still toggles.
    await act(async () => {
      fireEvent.pointerDown(label);
      fireEvent.click(label);
    });
    expect(onExecuteOrder).toHaveBeenCalledWith("l-1", "state", "OFF");
  });
});

// ============================================================
// Issue #839 — a stale wattage must not be drawn as a live measurement.
// ============================================================

function agoIso(seconds: number): string {
  return new Date(Date.now() - seconds * 1000).toISOString();
}

function powerBinding(over: Record<string, unknown> = {}) {
  return {
    id: "db-p",
    equipmentId: "eq-1",
    deviceDataId: "dd-p",
    alias: "power",
    deviceId: "dev-1",
    deviceName: "Clamp",
    key: "power",
    type: "number",
    category: "power",
    value: 560,
    unit: "W",
    lastUpdated: agoIso(5),
    lastChanged: agoIso(5),
    stale: false,
    ...over,
  };
}

function waterHeater(over: Partial<EquipmentWithDetails> = {}): EquipmentWithDetails {
  return makeEquipment({
    name: "Chauffe-eau",
    type: "water_heater",
    dataBindings: [
      {
        id: "db-1",
        equipmentId: "eq-1",
        deviceDataId: "dd-1",
        alias: "state",
        deviceId: "dev-1",
        deviceName: "Relay",
        key: "state",
        type: "boolean",
        category: "on_off_state",
        value: true,
        lastUpdated: agoIso(5),
        lastChanged: agoIso(5),
        stale: false,
      },
      powerBinding(),
    ] as EquipmentWithDetails["dataBindings"],
    ...over,
  });
}

describe("EquipmentWidget — stale power readings (#839)", () => {
  it("prints a fresh water heater draw", () => {
    render(
      <EquipmentWidget widget={makeWidget()} equipment={waterHeater()} onExecuteOrder={vi.fn()} />,
    );

    expect(screen.getByText("560")).toBeTruthy();
  });

  it("withholds the water heater draw once past budget, and says how old it is", () => {
    // The #744 production sample: `0 W` displayed while the appliance drew
    // 560 W, because the clamp had gone quiet 944 s earlier. The engine's
    // `stale` flag is false here on purpose — a water_heater is not a
    // metering type — which is exactly why the tile has to judge for itself.
    const eq = waterHeater();
    eq.dataBindings[1] = powerBinding({
      value: 0,
      lastUpdated: agoIso(944),
      stale: false,
    }) as EquipmentWithDetails["dataBindings"][number];

    render(<EquipmentWidget widget={makeWidget()} equipment={eq} onExecuteOrder={vi.fn()} />);

    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByText("\u2013")).toBeTruthy();
    expect(screen.getByText(/15 min/)).toBeTruthy();
    // The tile keeps saying the heater is on: only the measurement is unknown.
    expect(screen.getByText("On")).toBeTruthy();
  });

  it("keeps a 270 s reading from a slow-polling integration", () => {
    const eq = waterHeater();
    eq.dataBindings[1] = powerBinding({
      lastUpdated: agoIso(270),
    }) as EquipmentWithDetails["dataBindings"][number];

    render(<EquipmentWidget widget={makeWidget()} equipment={eq} onExecuteOrder={vi.fn()} />);

    expect(screen.getByText("560")).toBeTruthy();
  });

  it("blanks a stale solar tile and says why, so it does not read as night", () => {
    const eq = makeEquipment({
      name: "Panneaux",
      type: "solar_panel",
      dataBindings: [
        powerBinding({ value: 1240, lastUpdated: agoIso(940) }),
      ] as EquipmentWithDetails["dataBindings"],
    });

    render(<EquipmentWidget widget={makeWidget()} equipment={eq} onExecuteOrder={vi.fn()} />);

    expect(screen.queryByText(/1[.,]2\s?kW/)).toBeNull();
    expect(screen.queryByText("Standby")).toBeNull();
    expect(screen.getByText(/reading outdated/)).toBeTruthy();
  });

  it("still shows standby for a panel that is simply not producing", () => {
    const eq = makeEquipment({
      name: "Panneaux",
      type: "solar_panel",
      dataBindings: [
        powerBinding({ value: 0, lastUpdated: agoIso(5) }),
      ] as EquipmentWithDetails["dataBindings"],
    });

    render(<EquipmentWidget widget={makeWidget()} equipment={eq} onExecuteOrder={vi.fn()} />);

    expect(screen.getByText("Standby")).toBeTruthy();
    expect(screen.queryByText(/reading outdated/)).toBeNull();
  });

  // The desktop vehicle tile opens the same detail sheet as the mobile card.
  it("opens the detail of an electric_vehicle on click, its post drawn while plugged", async () => {
    const onOpenDetail = vi.fn();
    const car = makeEquipment({
      id: "ev-1",
      name: "Rafale",
      type: "electric_vehicle",
      dataBindings: [
        { alias: "battery_level", category: "battery_level", value: 62 },
        { alias: "charging_state", category: "ev_charging_state", value: "charging" },
      ] as unknown as EquipmentWithDetails["dataBindings"],
      orderBindings: [],
    });
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={car}
        onExecuteOrder={vi.fn()}
        onOpenDetail={onOpenDetail}
      />,
    );
    expect(screen.getByTestId("ev-charging-post")).toBeTruthy();
    await userEvent.click(screen.getByText("Rafale"));
    expect(onOpenDetail).toHaveBeenCalledOnce();
  });
});

// Spec 246 — a machine's tile opens its panel and wears the icon chosen for it.
describe("EquipmentWidget — washing machine", () => {
  const machine = (type: "washing_machine" | "appliance") =>
    makeEquipment({
      name: "Lave-linge",
      type,
      dataBindings: [
        { alias: "state", category: "appliance_state", value: "running" },
        { alias: "left", category: "cycle_remaining_time", value: 42 },
      ] as unknown as EquipmentWithDetails["dataBindings"],
      orderBindings: [],
    });

  it.each(["washing_machine", "appliance"] as const)("opens the panel of a %s", async (type) => {
    const onOpenDetail = vi.fn();
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={machine(type)}
        onExecuteOrder={vi.fn()}
        onOpenDetail={onOpenDetail}
      />,
    );
    expect(screen.getByText(/^42\smin$/)).toBeTruthy();
    await userEvent.click(screen.getByText("Lave-linge"));
    expect(onOpenDetail).toHaveBeenCalledOnce();
  });

  it("draws the chosen icon in place of the machine's own", () => {
    const tile = (icon?: string) =>
      render(
        <EquipmentWidget
          widget={{ ...makeWidget(), icon }}
          equipment={machine("washing_machine")}
          onExecuteOrder={vi.fn()}
        />,
      ).container;
    expect(tile().querySelector(".lucide-washing-machine")).toBeTruthy();
    expect(tile("light_bulb").querySelector(".lucide-washing-machine")).toBeNull();
  });
});

// #1129 — decision pr3-degre: a tile writes « 20,5° ». The setpoint used the
// page form (« 10,0 °C ») beside a temperature in the tile form (« 10,5° »).
describe("EquipmentWidget — thermostat tile degrees", () => {
  it("writes the setpoint in the tile form, like the temperature beside it", () => {
    const base = makeEquipment().dataBindings[0];
    const order = makeEquipment().orderBindings[0];
    const equipment = makeEquipment({
      type: "thermostat",
      name: "Thermostat",
      dataBindings: [
        {
          ...base,
          id: "db-t",
          alias: "temperature",
          key: "temperature",
          type: "number",
          category: "temperature",
          value: 10.5,
          unit: "°C",
        },
        {
          ...base,
          id: "db-s",
          alias: "setpoint",
          key: "setpoint",
          type: "number",
          category: "setpoint",
          value: 10,
          unit: "°C",
        },
      ] as EquipmentWithDetails["dataBindings"],
      orderBindings: [
        {
          ...order,
          id: "ob-s",
          alias: "setpoint",
          key: "setpoint",
          type: "number",
          min: 5,
          max: 30,
        },
      ] as EquipmentWithDetails["orderBindings"],
    });
    render(
      <EquipmentWidget widget={makeWidget()} equipment={equipment} onExecuteOrder={vi.fn()} />,
    );
    expect(screen.getByText("10.5°")).toBeTruthy();
    expect(screen.getByText("10.0°")).toBeTruthy();
    expect(screen.queryByText(/°C/)).toBeNull();
  });
});

// Issue #1152 — the pool cover tile, bound like the live « Volet Piscine »:
// a `shutter_position` reading and a `pool_cover_move` OPEN/CLOSE/STOP order.
function poolCover(
  position: number | null,
  orderBindings: EquipmentWithDetails["orderBindings"] = [
    {
      id: "ob-pc",
      equipmentId: "eq-pc",
      deviceOrderId: "do-pc",
      alias: "shutter_state",
      deviceId: "dev-pc",
      deviceName: "Relay",
      key: "shutter_state",
      type: "enum",
      category: "pool_cover_move",
      enumValues: ["OPEN", "CLOSE", "STOP"],
    },
  ] as EquipmentWithDetails["orderBindings"],
): EquipmentWithDetails {
  return makeEquipment({
    id: "eq-pc",
    name: "Pool cover",
    type: "pool_cover",
    dataBindings: [
      {
        id: "db-pc",
        equipmentId: "eq-pc",
        deviceDataId: "dd-pc",
        alias: "shutter_position",
        deviceId: "dev-pc",
        deviceName: "Relay",
        key: "shutter_position",
        type: "number",
        category: "shutter_position",
        value: position,
        unit: "%",
        lastUpdated: "2026-01-01T00:00:00Z",
        lastChanged: "2026-01-01T00:00:00Z",
        stale: false,
      },
    ] as EquipmentWithDetails["dataBindings"],
    orderBindings,
  });
}

describe("EquipmentWidget — pool cover tile (#1152)", () => {
  it("shows a known position as its state word or percentage", () => {
    const widget = makeWidget({ equipmentId: "eq-pc" });
    const { rerender } = render(
      <EquipmentWidget widget={widget} equipment={poolCover(0)} onExecuteOrder={vi.fn()} />,
    );
    expect(screen.getByText("Closed")).toBeTruthy();

    rerender(
      <EquipmentWidget widget={widget} equipment={poolCover(100)} onExecuteOrder={vi.fn()} />,
    );
    // "Open" is also the open button's title; the state is the visible text.
    expect(screen.getByText("Open")).toBeTruthy();

    rerender(
      <EquipmentWidget widget={widget} equipment={poolCover(40)} onExecuteOrder={vi.fn()} />,
    );
    expect(screen.getByText("40")).toBeTruthy();
    expect(screen.getByText("%")).toBeTruthy();
    expect(screen.queryByText("–")).toBeNull();
  });

  it("offers open, stop and close when a move order is bound", async () => {
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "eq-pc" })}
        equipment={poolCover(0)}
        onExecuteOrder={onExecuteOrder}
      />,
    );
    expect(screen.getByTitle("Open")).toBeTruthy();
    expect(screen.getByTitle("Stop")).toBeTruthy();
    await userEvent.click(screen.getByTitle("Close"));
    expect(onExecuteOrder).toHaveBeenCalledWith("eq-pc", "shutter_state", "CLOSE");
  });

  it("shows a dash and no controls when nothing is bound", () => {
    const eq = poolCover(null, []);
    eq.dataBindings = [];
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "eq-pc" })}
        equipment={eq}
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(screen.getByText("–")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

// Spec 217 — six modes have no opposite: a pilot-wire tile opens its sheet, a
// relay tile still toggles.
describe("EquipmentWidget — heater", () => {
  const tile = (dataBindings: unknown[], orderBindings: unknown[]) => {
    const onOpenDetail = vi.fn();
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment({
          name: "Radiateur",
          type: "heater",
          dataBindings: dataBindings as EquipmentWithDetails["dataBindings"],
          orderBindings: orderBindings as EquipmentWithDetails["orderBindings"],
        })}
        onExecuteOrder={onExecuteOrder}
        onOpenDetail={onOpenDetail}
      />,
    );
    return { onOpenDetail, onExecuteOrder };
  };
  const state = { alias: "state", category: "on_off_state", value: false };
  const toggle = { alias: "state", category: "toggle_power", type: "boolean" };

  it("opens the sheet of a pilot-wire heater and sends nothing", async () => {
    const { onOpenDetail, onExecuteOrder } = tile(
      [state, { alias: "wire", category: "pilot_wire_mode", value: "frost_protection" }],
      [toggle, { alias: "wire", category: "set_pilot_wire_mode", type: "enum" }],
    );
    expect(screen.getByText("Frost protection")).toBeTruthy();
    await userEvent.click(screen.getByText("Radiateur"));
    expect(onOpenDetail).toHaveBeenCalledOnce();
    expect(onExecuteOrder).not.toHaveBeenCalled();
  });

  it.each([
    [false, "ON"],
    [true, "OFF"],
  ])("toggles a relay heater: relay %s sends %s", async (value, sent) => {
    const { onOpenDetail, onExecuteOrder } = tile([{ ...state, value }], [toggle]);
    await userEvent.click(screen.getByText("Radiateur"));
    expect(onOpenDetail).not.toHaveBeenCalled();
    expect(onExecuteOrder.mock.calls).toHaveLength(1);
    expect(onExecuteOrder.mock.calls[0].slice(-2)).toEqual(["state", sent]);
  });
});

// #1486: on a computer, a sensor tile opens the panel a phone opens.
describe("EquipmentWidget — sensor tile opens its panel", () => {
  const tile = (type: "sensor" | "button") => {
    const onOpenDetail = vi.fn();
    render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "eq-2" })}
        equipment={{ ...tempSensor(), type }}
        onExecuteOrder={vi.fn()}
        onOpenDetail={onOpenDetail}
      />,
    );
    return onOpenDetail;
  };

  it("opens the panel on a click", async () => {
    const onOpenDetail = tile("sensor");
    await userEvent.click(screen.getByText(/21[.,]5/));
    expect(onOpenDetail).toHaveBeenCalledOnce();
  });

  it("leaves a button tile without a panel, as on a phone", async () => {
    const onOpenDetail = tile("button");
    await userEvent.click(screen.getByText(/21[.,]5/));
    expect(onOpenDetail).not.toHaveBeenCalled();
  });
});

// #1432: on a computer, a thermostat tile opens the panel a phone opens (#1424).
describe("EquipmentWidget — thermostat tile opens its panel", () => {
  const tile = (type: "thermostat" | "pool_heat_pump") => {
    const onOpenDetail = vi.fn();
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const base = makeEquipment().dataBindings[0];
    const order = makeEquipment().orderBindings[0];
    render(
      <EquipmentWidget
        widget={makeWidget()}
        equipment={makeEquipment({
          name: "PAC",
          type,
          dataBindings: [
            {
              ...base,
              id: "db-t",
              alias: "temperature",
              key: "temperature",
              type: "number",
              category: "temperature",
              value: 19,
            },
            {
              ...base,
              id: "db-s",
              alias: "setpoint",
              key: "setpoint",
              type: "number",
              category: "setpoint",
              value: 20,
            },
            {
              ...base,
              id: "db-p",
              alias: "state",
              key: "state",
              type: "boolean",
              category: "appliance_state",
              value: true,
            },
          ] as EquipmentWithDetails["dataBindings"],
          orderBindings: [
            {
              ...order,
              id: "ob-s",
              alias: "setpoint",
              key: "setpoint",
              type: "number",
              min: 16,
              max: 30,
            },
            {
              ...order,
              id: "ob-p",
              alias: "power",
              key: "power",
              type: "boolean",
              category: "toggle_power",
            },
          ] as EquipmentWithDetails["orderBindings"],
        })}
        onExecuteOrder={onExecuteOrder}
        onOpenDetail={onOpenDetail}
      />,
    );
    return { onOpenDetail, onExecuteOrder };
  };

  it("opens the panel on a click outside the controls, and sends nothing", async () => {
    const { onOpenDetail, onExecuteOrder } = tile("thermostat");
    // The temperature, not the title: on a computer the title links to the page.
    await userEvent.click(screen.getByText("19.0°"));
    expect(onOpenDetail).toHaveBeenCalledOnce();
    expect(onExecuteOrder).not.toHaveBeenCalled();
  });

  it("keeps the power button to itself", async () => {
    const { onOpenDetail, onExecuteOrder } = tile("thermostat");
    await userEvent.click(screen.getByTitle("Turn off"));
    expect(onOpenDetail).not.toHaveBeenCalled();
    expect(onExecuteOrder.mock.calls[0].slice(-2)).toEqual(["power", false]);
  });

  it("keeps the setpoint stepper to itself", async () => {
    const { onOpenDetail } = tile("thermostat");
    await userEvent.click(screen.getByRole("button", { name: /Raise the setpoint/ }));
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it("leaves the pool heat pump tile without a panel", async () => {
    const { onOpenDetail } = tile("pool_heat_pump");
    await userEvent.click(screen.getByText("PAC"));
    await userEvent.click(screen.getAllByText(/°/)[0]);
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  describe("media player (spec 256)", () => {
    function setup(editMode = false) {
      const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
      const onOpenDetail = vi.fn();
      const tv = {
        ...makeEquipment(),
        name: "TV",
        type: "media_player",
        dataBindings: [{ alias: "state", category: "on_off_state", type: "boolean", value: false }],
        orderBindings: [
          { alias: "state", category: "toggle_power", type: "boolean" },
          { alias: "input_source", category: "set_input", type: "enum" },
        ],
      } as unknown as EquipmentWithDetails;
      render(
        <EquipmentWidget
          widget={makeWidget()}
          equipment={tv}
          onExecuteOrder={onExecuteOrder}
          onOpenDetail={editMode ? undefined : onOpenDetail}
          editMode={editMode}
        />,
      );
      return { onExecuteOrder, onOpenDetail };
    }

    it("opens the panel on a click, switches from its button, never both", async () => {
      const { onExecuteOrder, onOpenDetail } = setup();
      await userEvent.click(screen.getByText("TV"));
      expect(onOpenDetail).toHaveBeenCalledTimes(1);
      expect(onExecuteOrder).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
      expect(onExecuteOrder.mock.calls.map((c) => c.slice(1))).toEqual([["state", true]]);
      expect(onOpenDetail).toHaveBeenCalledTimes(1);
    });

    it("opens the panel from the keyboard, with a button of its own", async () => {
      const { onExecuteOrder, onOpenDetail } = setup();
      await userEvent.tab();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Open the panel of TV");
      await userEvent.keyboard("{Enter}");
      expect(onOpenDetail).toHaveBeenCalledTimes(1);
      expect(onExecuteOrder).not.toHaveBeenCalled();
    });

    it("does nothing on a click in edit mode", async () => {
      const { onExecuteOrder, onOpenDetail } = setup(true);
      await userEvent.click(screen.getByText("TV"));
      expect(onExecuteOrder).not.toHaveBeenCalled();
      expect(onOpenDetail).not.toHaveBeenCalled();
    });
  });
});

// #1621 — the tile took the first boolean order, in alphabetical order of the alias.
describe("EquipmentWidget — the order a relay tile sends", () => {
  const order = (alias: string, category?: string) => ({
    ...makeEquipment().orderBindings[0],
    id: alias,
    alias,
    key: alias,
    type: "boolean",
    enumValues: undefined,
    category,
  });
  const reading = (alias: string, category: string, value: unknown) => ({
    ...makeEquipment().dataBindings[0],
    id: alias,
    alias,
    key: alias,
    category,
    value,
  });
  async function press(over: Partial<EquipmentWithDetails>) {
    const equipment = makeEquipment(over);
    const onExecuteOrder = vi.fn().mockResolvedValue(undefined);
    const widget = {
      id: "w-1",
      type: "equipment",
      equipmentId: equipment.id,
    } as unknown as DashboardWidget;
    render(
      <EquipmentWidget widget={widget} equipment={equipment} onExecuteOrder={onExecuteOrder} />,
    );
    await userEvent.click(screen.getByText(equipment.name));
    expect(onExecuteOrder).toHaveBeenCalledOnce();
    return onExecuteOrder.mock.calls[0].slice(-2);
  }

  it("a valve switches its water, not its auto-close setting", async () => {
    const sent = await press({
      type: "water_valve",
      orderBindings: [
        order("autoCloseOnShortage"),
        order("state", "toggle_power"),
      ] as EquipmentWithDetails["orderBindings"],
    });
    expect(sent[0]).toBe("state");
  });

  it("a water heater with two relays switches the main one", async () => {
    const sent = await press({
      type: "water_heater",
      orderBindings: [
        order("solar", "solar_toggle"),
        order("state", "toggle_power"),
      ] as EquipmentWithDetails["orderBindings"],
    });
    expect(sent[0]).toBe("state");
  });

  it("a solar-only water heater that is on is turned off", async () => {
    const sent = await press({
      type: "water_heater",
      dataBindings: [
        reading("solar_state", "solar_state", true),
      ] as EquipmentWithDetails["dataBindings"],
      orderBindings: [order("solar", "solar_toggle")] as EquipmentWithDetails["orderBindings"],
    });
    expect(sent).toEqual(["solar", false]);
  });
});

describe("EquipmentWidget — picked icons for audio and energy (spec 260)", () => {
  const binding = (
    equipmentId: string,
    alias: string,
    category: string,
    value: unknown,
    type = "number",
  ) => ({
    id: `db-${alias}`,
    equipmentId,
    deviceDataId: `dd-${alias}`,
    alias,
    deviceId: "dev",
    deviceName: "Device",
    key: alias,
    type,
    category,
    value,
    lastUpdated: "2026-01-01T00:00:00Z",
    lastChanged: "2026-01-01T00:00:00Z",
    stale: false,
  });

  const battery = () =>
    makeEquipment({
      id: "ups-1",
      name: "Batterie maison",
      type: "ups",
      orderBindings: [],
      dataBindings: [
        binding("ups-1", "ups_status", "ups_status", "online", "string"),
        binding("ups-1", "battery", "battery", 40),
        binding("ups-1", "charging", "generic", true, "boolean"),
      ] as EquipmentWithDetails["dataBindings"],
    });

  it("keeps the UPS type icon when nothing is picked", () => {
    const { container } = render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "ups-1" })}
        equipment={battery()}
        onExecuteOrder={vi.fn()}
      />,
    );
    expect(container.querySelector("svg.lucide-battery-charging")).toBeTruthy();
    expect(container.querySelector("svg[data-level]")).toBeNull();
  });

  it("draws the picked house battery with its live level and charge", async () => {
    const { container } = render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "ups-1", icon: "house_battery" })}
        equipment={battery()}
        onExecuteOrder={vi.fn()}
      />,
    );
    await waitFor(() => expect(container.querySelector("svg[data-level]")).toBeTruthy());
    const svg = container.querySelector("svg[data-level]");
    expect(svg?.getAttribute("data-level")).toBe("40");
    expect(svg?.getAttribute("data-state")).toBe("charging");
    // The tile still words the status and its rows beside the drawing.
    expect(screen.getByText(/^40\s?%$/)).toBeTruthy();
  });

  it("hands the battery current down to the drawing", async () => {
    const eq = battery();
    eq.dataBindings.push(
      binding(
        "ups-1",
        "battery_current",
        "current",
        -20,
      ) as EquipmentWithDetails["dataBindings"][number],
    );
    const { container } = render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "ups-1", icon: "house_battery" })}
        equipment={eq}
        onExecuteOrder={vi.fn()}
      />,
    );
    await waitFor(() => expect(container.querySelector("[data-part='flow']")).toBeTruthy());
    const flow = container.querySelector("[data-part='flow']");
    expect(flow?.getAttribute("data-direction")).toBe("down");
    expect(container.querySelector("svg[data-level]")?.getAttribute("data-state")).toBe(
      "discharging",
    );
  });

  it("lights the picked receiver while the player is on", async () => {
    const amp = makeEquipment({
      id: "amp-1",
      name: "Ampli Salon",
      type: "media_player",
      orderBindings: [],
      dataBindings: [
        binding("amp-1", "power", "on_off_state", true, "boolean"),
      ] as EquipmentWithDetails["dataBindings"],
    });
    const { container } = render(
      <EquipmentWidget
        widget={makeWidget({ equipmentId: "amp-1", icon: "av_receiver" })}
        equipment={amp}
        onExecuteOrder={vi.fn()}
      />,
    );
    await waitFor(() => expect(container.querySelector("[data-part='display']")).toBeTruthy());
    expect(container.querySelector("svg.text-active")).toBeTruthy();
  });
});
