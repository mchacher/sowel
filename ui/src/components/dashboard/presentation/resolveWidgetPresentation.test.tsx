import { describe, it, expect } from "vitest";
import i18n from "../../../i18n";
import { resolveWidgetPresentation } from "./resolveWidgetPresentation";
import { formatRuntime } from "./resolve-helpers";
import { CUSTOM_ICON_REGISTRY } from "../widget-icons";
import type {
  DashboardWidget,
  DataBindingWithValue,
  EquipmentWithDetails,
  OrderBindingWithDetails,
} from "../../../types";

// Spec 149 (issue #325) — the resolver is the single source of truth for a
// migrated type's icon/state/controls. These tests pin the descriptor
// contract every surface (desktop, mobile card, mobile tap) renders from.

const t = i18n.t.bind(i18n);

function dataBinding(over: Partial<DataBindingWithValue>): DataBindingWithValue {
  return {
    id: "db-1",
    equipmentId: "eq-1",
    deviceDataId: "dd-1",
    alias: "state",
    deviceId: "dev-1",
    deviceName: "Device",
    key: "state",
    type: "boolean",
    category: "on_off_state",
    value: false,
    lastUpdated: "2026-01-01T00:00:00Z",
    lastChanged: "2026-01-01T00:00:00Z",
    stale: false,
    ...over,
  } as DataBindingWithValue;
}

function orderBinding(over: Partial<OrderBindingWithDetails>): OrderBindingWithDetails {
  return {
    id: "ob-1",
    equipmentId: "eq-1",
    deviceOrderId: "do-1",
    alias: "state",
    deviceId: "dev-1",
    deviceName: "Device",
    key: "state",
    type: "enum",
    enumValues: ["ON", "OFF"],
    ...over,
  } as OrderBindingWithDetails;
}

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
    dataBindings: [dataBinding({})],
    orderBindings: [orderBinding({})],
    ...over,
  } as EquipmentWithDetails;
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

function toggleOf(p: ReturnType<typeof resolveWidgetPresentation>) {
  const control = p?.controls.find((c) => c.kind === "toggle");
  if (!control || control.kind !== "toggle") throw new Error("no toggle control");
  return control;
}

describe("resolveWidgetPresentation", () => {
  it("returns null for a type that has not been migrated", () => {
    const eq = makeEquipment({ type: "light_onoff" });
    expect(resolveWidgetPresentation(makeWidget(), eq, t)).toBeNull();
  });

  describe("switch", () => {
    it("resolves OFF state and an ON/OFF enum toggle", () => {
      const p = resolveWidgetPresentation(makeWidget(), makeEquipment(), t);
      expect(p).not.toBeNull();
      expect(p!.isActive).toBe(false);
      expect(p!.state.primary).toBe("Off");
      expect(toggleOf(p)).toMatchObject({
        alias: "state",
        on: false,
        onValue: "ON",
        offValue: "OFF",
      });
    });

    it("resolves ON state (string 'ON' value) and preserves lowercase enum values", () => {
      const eq = makeEquipment({
        dataBindings: [dataBinding({ value: "ON", type: "enum" })],
        orderBindings: [orderBinding({ enumValues: ["on", "off"] })],
      });
      const p = resolveWidgetPresentation(makeWidget(), eq, t);
      expect(p!.isActive).toBe(true);
      expect(p!.state.primary).toBe("On");
      expect(toggleOf(p)).toMatchObject({ on: true, onValue: "on", offValue: "off" });
    });

    it("keeps the ON/OFF string contract for a boolean order aliased 'state' (legacy relay)", () => {
      const eq = makeEquipment({
        orderBindings: [orderBinding({ type: "boolean", enumValues: undefined })],
      });
      expect(toggleOf(resolveWidgetPresentation(makeWidget(), eq, t))).toMatchObject({
        alias: "state",
        onValue: "ON",
        offValue: "OFF",
      });
    });

    it("maps a boolean order binding (non-state alias) to true/false values", () => {
      const eq = makeEquipment({
        orderBindings: [
          orderBinding({
            alias: "power_switch",
            key: "power_switch",
            type: "boolean",
            enumValues: undefined,
          }),
        ],
      });
      expect(toggleOf(resolveWidgetPresentation(makeWidget(), eq, t))).toMatchObject({
        alias: "power_switch",
        onValue: true,
        offValue: false,
      });
    });

    it("has no control when the equipment exposes no togglable order", () => {
      const eq = makeEquipment({ orderBindings: [] });
      expect(resolveWidgetPresentation(makeWidget(), eq, t)!.controls).toEqual([]);
    });

    it("prefers the category-bound toggle (toggle_power) over an earlier generic boolean order", () => {
      const eq = makeEquipment({
        orderBindings: [
          orderBinding({
            id: "ob-x",
            alias: "child_lock",
            key: "child_lock",
            type: "boolean",
            enumValues: undefined,
          }),
          orderBinding({ id: "ob-y", alias: "relay", key: "relay", category: "toggle_power" }),
        ],
      });
      expect(toggleOf(resolveWidgetPresentation(makeWidget(), eq, t)).alias).toBe("relay");
    });
  });

  describe("media_player", () => {
    function makeTv(over: Partial<EquipmentWithDetails> = {}): EquipmentWithDetails {
      return makeEquipment({
        type: "media_player",
        dataBindings: [
          dataBinding({
            id: "db-p",
            alias: "power",
            key: "power",
            category: "on_off_state",
            value: true,
          }),
          dataBinding({
            id: "db-s",
            alias: "input_source",
            key: "input_source",
            type: "enum",
            category: "generic",
            value: "HDMI 1",
          }),
        ],
        orderBindings: [
          orderBinding({ alias: "power", key: "power", type: "boolean", enumValues: undefined }),
        ],
        ...over,
      });
    }

    it("shows the input source when ON and toggles power with booleans", () => {
      const p = resolveWidgetPresentation(makeWidget(), makeTv(), t);
      expect(p!.isActive).toBe(true);
      expect(p!.state.primary).toBe("HDMI 1");
      expect(toggleOf(p)).toMatchObject({
        alias: "power",
        on: true,
        onValue: true,
        offValue: false,
      });
    });

    it("reads `state` when `power` is the watts of its plug (spec 256)", () => {
      const watts = dataBinding({
        id: "db-w",
        alias: "power",
        key: "w",
        type: "number",
        category: "power",
        value: 80,
      });
      const on = dataBinding({
        id: "db-o",
        alias: "state",
        key: "onoff",
        category: "on_off_state",
        value: false,
      });
      const metered = makeTv({ dataBindings: [watts, on] });
      expect(resolveWidgetPresentation(makeWidget(), metered, t)!.isActive).toBe(false);
      on.value = true;
      expect(resolveWidgetPresentation(makeWidget(), metered, t)!.isActive).toBe(true);
    });

    it("finds the source by category, and says On when it is empty (spec 256)", () => {
      const tv = makeTv();
      Object.assign(tv.dataBindings[1], { alias: "source", category: "media_input" });
      const primary = () => resolveWidgetPresentation(makeWidget(), tv, t)!.state.primary;
      expect(primary()).toBe("HDMI 1");
      tv.dataBindings[1].value = "";
      expect(primary()).toBe("On");
    });

    it("adds the channel after the source, and drops both once off (spec 256)", () => {
      const live = makeTv();
      live.dataBindings.push(
        dataBinding({
          id: "db-c",
          alias: "channel",
          key: "channel",
          type: "text",
          category: "media_channel",
          value: "5 Channel 5",
        }),
      );
      const state = () => resolveWidgetPresentation(makeWidget(), live, t)!.state;
      expect(state()).toEqual({ primary: "HDMI 1", secondary: ["5 Channel 5"] });
      live.dataBindings[2].value = "";
      expect(state().secondary).toBeUndefined();
      live.dataBindings[2].value = "5 Channel 5";
      live.dataBindings[0].value = false;
      expect(state()).toEqual({ primary: "Off", secondary: undefined });
    });

    it("falls back to ON when powered without a source, OFF otherwise", () => {
      const noSource = makeTv();
      noSource.dataBindings = noSource.dataBindings.filter((b) => b.alias !== "input_source");
      expect(resolveWidgetPresentation(makeWidget(), noSource, t)!.state.primary).toBe("On");

      const off = makeTv();
      off.dataBindings[0].value = false;
      expect(resolveWidgetPresentation(makeWidget(), off, t)!.state.primary).toBe("Off");
    });

    it("finds the power order by category, so a TV bound under alias `state` keeps its toggle (#932)", () => {
      const tv = makeTv({
        orderBindings: [
          orderBinding({
            alias: "state",
            key: "power",
            type: "boolean",
            category: "toggle_power",
            enumValues: undefined,
          }),
        ],
      });
      expect(toggleOf(resolveWidgetPresentation(makeWidget(), tv, t))).toMatchObject({
        alias: "state",
      });
    });
  });

  describe("pool_pump", () => {
    it("adds the daily runtime as a secondary state line", () => {
      const eq = makeEquipment({
        type: "pool_pump",
        computedData: [
          { alias: "runtime_daily", value: 5400, lastUpdated: "2026-01-01T00:00:00Z" },
        ],
      });
      const p = resolveWidgetPresentation(makeWidget(), eq, t);
      expect(p!.state.secondary?.map((s) => s.replace(/[\u00A0\u202F]/g, " "))).toEqual(["1 h 30"]);
    });

    it("omits the runtime line when runtime_daily is absent", () => {
      const eq = makeEquipment({ type: "pool_pump" });
      expect(resolveWidgetPresentation(makeWidget(), eq, t)!.state.secondary).toBeUndefined();
    });

    it("prefers the toggle_power category over an unrelated boolean order (auto_mode)", () => {
      const eq = makeEquipment({
        type: "pool_pump",
        orderBindings: [
          orderBinding({
            id: "ob-a",
            alias: "auto_mode",
            key: "auto_mode",
            type: "boolean",
            enumValues: undefined,
          }),
          orderBinding({ id: "ob-t", alias: "relay", key: "relay", category: "toggle_power" }),
        ],
      });
      expect(toggleOf(resolveWidgetPresentation(makeWidget(), eq, t)).alias).toBe("relay");
    });
  });

  describe("custom widget icon (#318)", () => {
    function iconOf(widget: DashboardWidget, equipment: EquipmentWithDetails) {
      const p = resolveWidgetPresentation(widget, equipment, t);
      return p!.icon({ surface: "desktop" }) as { type: unknown; props: Record<string, unknown> };
    }

    it("renders the custom widget icon override instead of the type default", () => {
      const node = iconOf(makeWidget({ icon: "light_bulb" }), makeEquipment());
      expect(node.type).toBe(CUSTOM_ICON_REGISTRY.light_bulb.component);
    });

    it("sets the receiver smaller on a computer, beside its source, and no other drawing", () => {
      const of = (icon: string, surface: "desktop" | "mobile-card") =>
        resolveWidgetPresentation(makeWidget({ icon }), makeEquipment(), t)!.icon({
          surface,
        }) as { type: unknown };
      expect(of("av_receiver", "desktop").type).toBe("div");
      const receiver = CUSTOM_ICON_REGISTRY.av_receiver.component;
      expect(of("av_receiver", "mobile-card").type).toBe(receiver);
      expect(of("plug", "desktop").type).toBe(CUSTOM_ICON_REGISTRY.plug.component);
    });

    it("draws it from the equipment's state, not from the picker's preview", () => {
      // The compressor's previewProps are `{ on: false }` and the plug's are
      // `{ on: true }`: rendering those froze the drawing on every tile, which
      // is exactly what a user switching the compressor on could not see.
      const off = iconOf(makeWidget({ icon: "air_compressor" }), makeEquipment());
      expect(off.props.on).toBe(false);

      const running = makeEquipment({ dataBindings: [dataBinding({ value: true })] });
      expect(iconOf(makeWidget({ icon: "air_compressor" }), running).props.on).toBe(true);
      expect(iconOf(makeWidget({ icon: "plug" }), makeEquipment()).props.on).toBe(false);
    });

    it("speaks the printer's own state vocabulary", () => {
      const running = makeEquipment({ dataBindings: [dataBinding({ value: true })] });
      expect(iconOf(makeWidget({ icon: "printer_3d" }), running).props.state).toBe("on");
      expect(iconOf(makeWidget({ icon: "printer_3d" }), makeEquipment()).props.state).toBe("off");
    });

    it("agrees with the state pill beside it on every migrated type", () => {
      // One rule per type: the drawing reads the descriptor's own isActive, so
      // an icon saying OFF next to a pill saying ON is not representable.
      for (const type of ["switch", "pool_pump"] as const) {
        const eq = makeEquipment({ type, dataBindings: [dataBinding({ value: true })] });
        const p = resolveWidgetPresentation(makeWidget({ icon: "light_bulb" }), eq, t);
        const node = p!.icon({ surface: "desktop" }) as { props: Record<string, unknown> };
        expect(node.props.on, type).toBe(p!.isActive);
      }
    });
  });
});

describe("formatRuntime", () => {
  it("formats seconds, minutes and hours compactly", () => {
    const runtime = (v: number) => formatRuntime(v).replace(/[\u00A0\u202F]/g, " ");
    expect(runtime(45)).toBe("45 s");
    expect(runtime(720)).toBe("12 min");
    expect(runtime(5400)).toBe("1 h 30");
  });
});
