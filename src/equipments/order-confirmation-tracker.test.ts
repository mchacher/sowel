import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import {
  OrderConfirmationTracker,
  valuesMatch,
  isConfirmableValue,
  mirrorCanReport,
} from "./order-confirmation-tracker.js";
import { RETRY_CHANNEL } from "./order-repeat.js";
import type { EquipmentManager } from "./equipment-manager.js";
import type { DeviceManager } from "../devices/device-manager.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import type { EngineEvent } from "../shared/types.js";
import { House } from "../test-helpers/safety-net/house.js";

const logger = createLogger("silent").logger;

// ============================================================
// Value helpers
// ============================================================

describe("valuesMatch", () => {
  it("matches boolean-like wire values across representations", () => {
    expect(valuesMatch("ON", "on")).toBe(true);
    expect(valuesMatch("ON", true)).toBe(true);
    expect(valuesMatch("OFF", false)).toBe(true);
    expect(valuesMatch("ON", "OFF")).toBe(false);
  });

  it("matches numbers regardless of representation", () => {
    expect(valuesMatch(25, "25")).toBe(true);
    expect(valuesMatch("25.0", 25)).toBe(true);
    expect(valuesMatch(25, 26)).toBe(false);
  });

  it("compares other strings case-insensitively", () => {
    expect(valuesMatch("SMART", "smart")).toBe(true);
    expect(valuesMatch("SMART", "ECO")).toBe(false);
  });
});

describe("isConfirmableValue", () => {
  it("accepts boolean-like and numeric values", () => {
    expect(isConfirmableValue("ON")).toBe(true);
    expect(isConfirmableValue(false)).toBe(true);
    expect(isConfirmableValue(25)).toBe(true);
    expect(isConfirmableValue("25")).toBe(true);
  });

  it("accepts enum members and rejects cross-vocabulary enums", () => {
    expect(isConfirmableValue("SMART", ["OFF", "SMART", "BOOST", "ECO"])).toBe(true);
    // Cover order CLOSE vs state vocabulary OPEN/CLOSED — exempt.
    expect(isConfirmableValue("CLOSE", ["OPEN", "CLOSED"])).toBe(false);
    expect(isConfirmableValue("STOP", ["OPEN", "CLOSED"])).toBe(false);
    expect(isConfirmableValue("SMART", undefined)).toBe(false);
  });
});

describe("mirrorCanReport", () => {
  it("refuses a wattage as the mirror of a boolean order, and the reverse", () => {
    expect(mirrorCanReport(true, "number")).toBe(false);
    expect(mirrorCanReport("OFF", "number")).toBe(false);
    expect(mirrorCanReport(25, "boolean")).toBe(false);
  });

  it("keeps every mirror that could actually report the value", () => {
    expect(mirrorCanReport(true, "boolean")).toBe(true);
    // An ON/OFF enum is a real mirror for a boolean order, and stays one.
    expect(mirrorCanReport(true, "enum")).toBe(true);
    expect(mirrorCanReport(25, "number")).toBe(true);
    expect(mirrorCanReport("SMART", "enum")).toBe(true);
    expect(mirrorCanReport(true, undefined)).toBe(true);
  });
});

// ============================================================
// Tracker behavior
// ============================================================

describe("OrderConfirmationTracker", () => {
  let eventBus: EventBus;
  let tracker: OrderConfirmationTracker;
  let emitted: EngineEvent[];
  let deviceStatus: Record<string, "online" | "offline">;
  let bindingValue: unknown;
  let executeOrderCalls: Array<{ equipmentId: string; alias: string; value: unknown }>;

  /** Spec 230 — the equipment is an annex's (its orders go to the box). */
  let annexEquipment = false;
  let equipmentType = "switch";
  /** #1522 — the `vehicle` reading of an EV charger; undefined: not bound. */
  let vehicle: unknown;

  const equipmentManager = {
    getById: (id: string) => ({
      id,
      name: "Pompe Piscine",
      type: equipmentType,
      ...(annexEquipment ? { annexId: "annex-1" } : {}),
    }),
    getDataBindingsWithValues: vi.fn(() => [
      { alias: "state", value: bindingValue, enumValues: ["ON", "OFF"], deviceId: "dev-1" },
      ...(vehicle === undefined ? [] : [{ alias: "vehicle", value: vehicle, deviceId: "dev-1" }]),
    ]),
    getOrderBindingsWithDetails: vi.fn(() => [{ alias: "state", deviceId: "dev-1" }]),
    executeOrder: vi.fn(async (equipmentId: string, alias: string, value: unknown) => {
      executeOrderCalls.push({ equipmentId, alias, value });
      return { success: true };
    }),
  } as unknown as EquipmentManager;

  const deviceManager = {
    getById: (id: string) => ({
      id,
      status: deviceStatus[id] ?? "online",
      integrationId: "int-1",
    }),
    getDeviceDataValue: () => null,
  } as unknown as DeviceManager;

  let pollingIntervalMs: number | null = null;
  let integrationStatus: "connected" | "disconnected" = "connected";
  let noteUnreachableCalls: string[] = [];
  const integrationRegistry = {
    noteUnreachable: (id: string) => {
      noteUnreachableCalls.push(id);
    },
    getById: () => ({
      getStatus: () => integrationStatus,
      getPollingInfo: () =>
        pollingIntervalMs === null
          ? null
          : { lastPollAt: "2026-08-11T00:00:00Z", intervalMs: pollingIntervalMs },
    }),
  } as unknown as IntegrationRegistry;

  function emitOrder(value: unknown, source?: unknown): void {
    eventBus.emit({
      type: "equipment.order.executed",
      equipmentId: "eq-1",
      orderAlias: "state",
      value,
      ...(source !== undefined ? { source } : {}),
    } as EngineEvent);
  }

  function emitData(value: unknown): void {
    eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: "eq-1",
      alias: "state",
      value,
      previous: null,
    });
  }

  /** Move a device's status the way an integration would, and let the bus see it. */
  function emitDeviceStatus(status: "online" | "offline"): void {
    deviceStatus["dev-1"] = status;
    eventBus.emit({
      type: "device.status_changed",
      deviceId: "dev-1",
      deviceName: "SONOFF",
      status,
    });
  }

  function alarmsRaised(): EngineEvent[] {
    return emitted.filter((e) => e.type === "system.alarm.raised");
  }
  function alarmsResolved(): EngineEvent[] {
    return emitted.filter((e) => e.type === "system.alarm.resolved");
  }
  function unconfirmedEvents(): EngineEvent[] {
    return emitted.filter((e) => e.type === "equipment.order.unconfirmed");
  }

  beforeEach(() => {
    vi.useFakeTimers();
    eventBus = new EventBus(logger);
    emitted = [];
    deviceStatus = {};
    bindingValue = "OFF";
    executeOrderCalls = [];
    annexEquipment = false;
    equipmentType = "switch";
    vehicle = undefined;
    pollingIntervalMs = null;
    integrationStatus = "connected";
    noteUnreachableCalls = [];
    eventBus.on((event) => {
      emitted.push(event);
    });
    tracker = new OrderConfirmationTracker(
      eventBus,
      equipmentManager,
      deviceManager,
      integrationRegistry,
      logger,
    );
    tracker.init();
  });

  afterEach(() => {
    tracker.destroy();
    vi.useRealTimers();
  });

  it("confirms silently when the state reports the ordered value in time", () => {
    emitOrder("ON");
    vi.advanceTimersByTime(5_000);
    emitData("ON");
    vi.advanceTimersByTime(60_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("ignores a composite order: its steps are what gets confirmed (#1122)", () => {
    eventBus.emit({
      type: "equipment.order.executed",
      equipmentId: "eq-1",
      orderAlias: "state",
      value: "ON",
      composite: true,
    });
    vi.advanceTimersByTime(60_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("confirms immediately when the state already holds the ordered value", () => {
    bindingValue = "OFF";
    emitOrder("OFF");
    vi.advanceTimersByTime(60_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("raises a warning alarm on timeout and resolves on late confirmation", () => {
    emitOrder("ON");
    vi.advanceTimersByTime(31_000);

    const unconfirmed = unconfirmedEvents();
    expect(unconfirmed.length).toBe(1);
    expect(unconfirmed[0]).toMatchObject({ reason: "timeout", value: "ON" });

    const raised = alarmsRaised();
    expect(raised.length).toBe(1);
    expect(raised[0]).toMatchObject({
      alarmId: "order-unconfirmed:eq-1:state",
      level: "warning",
      source: "order-confirmation",
    });
    expect((raised[0] as { message: string }).message).toContain("Pompe Piscine");

    emitData("ON");
    expect(alarmsResolved().length).toBe(1);
  });

  // #1151 — the generic alarm carries a key, so the UI and the push word it in
  // the viewer's language; its English `message` is unchanged.
  it("keys the generic not-confirmed alarm and its recovery", () => {
    emitOrder("ON");
    vi.advanceTimersByTime(31_000);

    const raised = alarmsRaised()[0] as {
      message: string;
      messageKey?: string;
      messageParams?: Record<string, string>;
    };
    expect(raised.message).toMatch(/^Order not confirmed: Pompe Piscine state → ON \(/);
    expect(raised.messageKey).toBe("alarms.orderOutcome.notConfirmedTimeout");
    expect(raised.messageParams).toMatchObject({
      equipment: "Pompe Piscine",
      alias: "state",
      value: "ON",
    });
    expect(raised.messageParams?.seconds).toMatch(/^\d+$/);

    emitData("ON");
    const resolved = alarmsResolved()[0] as { message: string; messageKey?: string };
    expect(resolved.message).toMatch(/^Order confirmation recovered: Pompe Piscine state/);
    expect(resolved.messageKey).toBe("alarms.orderOutcome.recovered");
  });

  describe("an EV charger's start the car declines (#1522)", () => {
    const wordingKey = (): string | undefined =>
      (alarmsRaised()[0] as { messageKey?: string } | undefined)?.messageKey;

    it("says that the vehicle is not asking for current, and clears once it draws", () => {
      equipmentType = "ev_charger";
      vehicle = "connected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      expect(alarmsRaised()).toHaveLength(1);
      expect(alarmsRaised()[0]).toMatchObject({
        alarmId: "order-unconfirmed:eq-1:state",
        messageKey: "alarms.orderOutcome.vehicleNotAsking",
        messageParams: { equipment: "Pompe Piscine" },
      });
      expect((alarmsRaised()[0] as { message: string }).message).toMatch(
        /^Pompe Piscine: start order sent, but the vehicle is not asking for current/,
      );

      emitData("ON");
      expect(alarmsResolved()).toHaveLength(1);
    });

    const wordingKeys = (): Array<string | undefined> =>
      alarmsRaised().map((a) => (a as { messageKey?: string }).messageKey);

    it("raises once for repeated declined starts", () => {
      equipmentType = "ev_charger";
      vehicle = "connected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      expect(wordingKeys()).toEqual(["alarms.orderOutcome.vehicleNotAsking"]);
    });

    it("does not keep that cause for a later start that fails for another reason", () => {
      equipmentType = "ev_charger";
      vehicle = "connected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      vehicle = "disconnected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      // The generic alarm is then carried over in silence, as spec 141 wants.
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      vehicle = "connected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      expect(wordingKeys()).toEqual([
        "alarms.orderOutcome.vehicleNotAsking",
        "alarms.orderOutcome.notConfirmedTimeout",
        "alarms.orderOutcome.vehicleNotAsking",
      ]);
    });

    it("words a start the integration could not take, over a standing alarm", () => {
      equipmentType = "ev_charger";
      vehicle = "connected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      integrationStatus = "disconnected";
      eventBus.emit({
        type: "equipment.order.failed",
        equipmentId: "eq-1",
        orderAlias: "state",
        value: true,
        error: "not connected",
      });
      // A held order alarms only once the integration has stayed away a while.
      vi.advanceTimersByTime(10 * 60_000);
      expect(wordingKeys()).toEqual([
        "alarms.orderOutcome.vehicleNotAsking",
        "alarms.orderOutcome.notConfirmedUnreachable",
      ]);
    });

    it("keeps the generic wording for a stop order", () => {
      equipmentType = "ev_charger";
      vehicle = "connected";
      bindingValue = "ON";
      emitOrder(false);
      vi.advanceTimersByTime(31_000);
      expect(wordingKey()).toBe("alarms.orderOutcome.notConfirmedTimeout");
    });

    it.each(["disconnected", "charging", null, undefined])(
      "keeps the generic wording when the vehicle reads %s",
      (reading) => {
        equipmentType = "ev_charger";
        vehicle = reading;
        emitOrder(true);
        vi.advanceTimersByTime(31_000);
        expect(wordingKey()).toBe("alarms.orderOutcome.notConfirmedTimeout");
      },
    );

    it("keeps the generic wording for another equipment type", () => {
      vehicle = "connected";
      emitOrder(true);
      vi.advanceTimersByTime(31_000);
      expect(wordingKey()).toBe("alarms.orderOutcome.notConfirmedTimeout");
    });

    it("keeps the offline wording for an offline charger", () => {
      equipmentType = "ev_charger";
      vehicle = "connected";
      emitDeviceStatus("offline");
      emitOrder(true);
      expect(wordingKey()).toBe("alarms.orderOutcome.notConfirmedOffline");
    });
  });

  it("keys an offline device's not-confirmed alarm", () => {
    bindingValue = "ON";
    emitDeviceStatus("offline");
    emitOrder("OFF");
    expect(alarmsRaised()[0]).toMatchObject({
      messageKey: "alarms.orderOutcome.notConfirmedOffline",
      messageParams: { equipment: "Pompe Piscine", alias: "state", value: "OFF" },
    });
  });

  it("marks unconfirmed immediately when every target device is offline", () => {
    bindingValue = "ON";
    emitDeviceStatus("offline");
    emitOrder("OFF");

    const unconfirmed = unconfirmedEvents();
    expect(unconfirmed.length).toBe(1);
    expect(unconfirmed[0]).toMatchObject({ reason: "device_offline" });
    expect(alarmsRaised().length).toBe(1);
  });

  it("re-dispatches once when the device comes back online (incident case)", () => {
    bindingValue = "ON";
    emitDeviceStatus("offline");
    emitOrder("OFF");
    expect(unconfirmedEvents().length).toBe(1);

    emitDeviceStatus("online");

    expect(executeOrderCalls).toEqual([{ equipmentId: "eq-1", alias: "state", value: "OFF" }]);

    // A second reconnect must not re-dispatch again.
    emitDeviceStatus("online");
    expect(executeOrderCalls.length).toBe(1);

    // The device acts after the retry: alarm resolves.
    emitData("OFF");
    expect(alarmsResolved().length).toBe(1);
  });

  it("the retry's own order.executed event re-arms the entry without creating a new one", () => {
    bindingValue = "ON";
    emitDeviceStatus("offline");
    emitOrder("OFF");

    // Echo of the tracker's re-dispatch coming back through the bus.
    emitOrder("OFF", { kind: "external", channel: RETRY_CHANNEL });
    vi.advanceTimersByTime(31_000);

    // One initial device_offline + one timeout after the re-armed retry window,
    // but only ONE alarm (already raised).
    expect(alarmsRaised().length).toBe(1);
  });

  it("carries a raised alarm over to the order that supersedes it", () => {
    bindingValue = "ON";
    emitOrder("OFF");
    vi.advanceTimersByTime(31_000);
    expect(alarmsRaised().length).toBe(1);

    // The recipe re-asserts its intent: the new order gets its own watchdog,
    // but no fake recovery and no duplicate warning are pushed meanwhile.
    emitOrder("OFF");
    vi.advanceTimersByTime(31_000);
    expect(unconfirmedEvents().length).toBe(2);
    expect(alarmsResolved().length).toBe(0);
    expect(alarmsRaised().length).toBe(1);

    // Only the equipment reporting the ordered value resolves it.
    emitData("OFF");
    expect(alarmsResolved().length).toBe(1);
  });

  it("resolves a carried-over alarm when the state already holds the new order", () => {
    bindingValue = "ON";
    emitOrder("OFF");
    vi.advanceTimersByTime(31_000);
    expect(alarmsRaised().length).toBe(1);

    bindingValue = "OFF";
    emitOrder("OFF");
    expect(alarmsResolved().length).toBe(1);
  });

  it("ignores an offline status left behind by the last shutdown", () => {
    // Boot: the database still holds what the previous shutdown persisted and
    // the integration has not replayed its availability topics yet.
    deviceStatus["dev-1"] = "offline";
    emitOrder("ON");

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);

    // Availability lands a second later, the state follows: silent confirmation.
    emitDeviceStatus("online");
    vi.advanceTimersByTime(1_000);
    emitData("ON");
    vi.advanceTimersByTime(60_000);

    expect(alarmsRaised().length).toBe(0);
  });

  it("re-dispatches on reconnect for an order sent at a device believed offline", () => {
    deviceStatus["dev-1"] = "offline";
    emitOrder("ON");
    expect(alarmsRaised().length).toBe(0);

    emitDeviceStatus("online");
    expect(executeOrderCalls).toEqual([{ equipmentId: "eq-1", alias: "state", value: "ON" }]);
  });

  it("falls back to the watchdog when a boot-time offline status turns out true", () => {
    deviceStatus["dev-1"] = "offline";
    emitOrder("ON");
    vi.advanceTimersByTime(31_000);

    // Delayed by the watchdog, but named for what the status says by then.
    expect(unconfirmedEvents()[0]).toMatchObject({ reason: "device_offline" });
    expect(alarmsRaised().length).toBe(1);
  });

  it("trusts a persisted offline status once the settle window has passed", () => {
    vi.advanceTimersByTime(61_000);
    deviceStatus["dev-1"] = "offline";
    emitOrder("ON");

    expect(unconfirmedEvents()[0]).toMatchObject({ reason: "device_offline" });
    expect(alarmsRaised().length).toBe(1);
  });

  it("exempts orders without a mirror data binding", () => {
    (equipmentManager.getDataBindingsWithValues as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      [],
    );
    emitOrder("ON");
    vi.advanceTimersByTime(60_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("never follows a motion sensor's sensitivity setting (spec 234)", () => {
    const sensitivity = [{ alias: "state", deviceId: "dev-1", category: "set_motion_sensitivity" }];
    const orders = equipmentManager.getOrderBindingsWithDetails as ReturnType<typeof vi.fn>;
    orders.mockReturnValueOnce(sensitivity).mockReturnValueOnce(sensitivity);
    bindingValue = "medium";
    emitOrder("ON");
    vi.advanceTimersByTime(600_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("exempts cross-vocabulary enum orders", () => {
    (equipmentManager.getDataBindingsWithValues as ReturnType<typeof vi.fn>).mockReturnValueOnce([
      { alias: "state", value: "CLOSED", enumValues: ["OPEN", "CLOSED"], deviceId: "dev-1" },
    ]);
    emitOrder("CLOSE");
    vi.advanceTimersByTime(60_000);

    expect(alarmsRaised().length).toBe(0);
  });

  it("does not re-dispatch entries older than the TTL", () => {
    bindingValue = "ON";
    emitDeviceStatus("offline");
    emitOrder("OFF");

    vi.advanceTimersByTime(3_700_000); // beyond the 1h TTL
    emitDeviceStatus("online");

    expect(executeOrderCalls.length).toBe(0);
  });

  it("stretches the watchdog to twice the poll interval for polling integrations", () => {
    pollingIntervalMs = 60_000; // cloud integration polling every minute
    emitOrder("ON");

    // A fixed 30 s watchdog would have false-alarmed here.
    vi.advanceTimersByTime(31_000);
    expect(alarmsRaised().length).toBe(0);

    // Still pending at 2 x interval minus a margin.
    vi.advanceTimersByTime(85_000); // t = 116 s
    expect(alarmsRaised().length).toBe(0);

    // Past 2 x interval (120 s) the alarm fires.
    vi.advanceTimersByTime(10_000); // t = 126 s
    expect(alarmsRaised().length).toBe(1);
  });

  it("numeric orders confirm numerically", () => {
    (equipmentManager.getDataBindingsWithValues as ReturnType<typeof vi.fn>).mockReturnValueOnce([
      { alias: "state", value: 24, deviceId: "dev-1" },
    ]);
    emitOrder(25);
    emitData("25");
    vi.advanceTimersByTime(60_000);

    expect(alarmsRaised().length).toBe(0);
  });

  // ============================================================
  // Spec 230 (FR11, open point 2) — an annex's orders are left alone
  // ============================================================

  describe("orders on an annex's equipment (spec 230)", () => {
    beforeEach(() => {
      annexEquipment = true;
    });

    it("never holds a failed one, so nothing is sent when the link comes back", () => {
      integrationStatus = "disconnected";
      eventBus.emit({
        type: "equipment.order.failed",
        equipmentId: "eq-1",
        orderAlias: "state",
        value: "ON",
        error: "Annex unreachable",
      });
      integrationStatus = "connected";
      eventBus.emit({ type: "system.integration.connected", integrationId: "int-1" });
      emitDeviceStatus("online");
      vi.advanceTimersByTime(120_000);

      expect(executeOrderCalls).toHaveLength(0);
      expect(noteUnreachableCalls).toHaveLength(0);
      expect(unconfirmedEvents()).toHaveLength(0);
      expect(alarmsRaised()).toHaveLength(0);
    });

    it("never replays an executed one when its device comes back online", () => {
      bindingValue = "ON";
      emitDeviceStatus("offline");
      emitOrder("OFF");
      emitDeviceStatus("online");
      vi.advanceTimersByTime(120_000);

      expect(executeOrderCalls).toHaveLength(0);
      expect(unconfirmedEvents()).toHaveLength(0);
      expect(alarmsRaised()).toHaveLength(0);
    });
  });

  // ============================================================
  // Issue #702 — orders that never reached the wire
  // ============================================================

  describe("orders lost to a disconnected integration (#702)", () => {
    function emitOrderFailed(value: unknown, source?: unknown): void {
      eventBus.emit({
        type: "equipment.order.failed",
        equipmentId: "eq-1",
        orderAlias: "state",
        value,
        error: "Integration int-1 not connected",
        ...(source !== undefined ? { source } : {}),
      } as EngineEvent);
    }

    function emitIntegrationConnected(integrationId = "int-1"): void {
      integrationStatus = "connected";
      eventBus.emit({ type: "system.integration.connected", integrationId });
    }

    it("holds an order its integration could not carry, and replays it on connect", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      expect(executeOrderCalls).toHaveLength(0);

      emitIntegrationConnected();

      expect(executeOrderCalls).toEqual([{ equipmentId: "eq-1", alias: "state", value: "ON" }]);
    });

    it("heals a boot-window loss silently, with no alarm and no push", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      // The integration is back within the grace window, which is the ordinary
      // restart. Alarming on the failure itself would push a failure and a
      // recovery notification per held order on every reboot.
      vi.advanceTimersByTime(5_000);
      expect(alarmsRaised()).toHaveLength(0);
      expect(unconfirmedEvents()).toHaveLength(0);

      emitIntegrationConnected();
      emitData("ON");
      vi.advanceTimersByTime(120_000);

      expect(executeOrderCalls).toHaveLength(1);
      expect(alarmsRaised()).toHaveLength(0);
    });

    it("surfaces the loss once the integration stays away", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      vi.advanceTimersByTime(60_001);

      expect(unconfirmedEvents()).toHaveLength(1);
      expect(unconfirmedEvents()[0]).toMatchObject({ reason: "integration_disconnected" });
      expect(alarmsRaised()).toHaveLength(1);
    });

    it("replays once only, however many times the integration reconnects", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      emitIntegrationConnected();
      emitIntegrationConnected();
      emitIntegrationConnected();

      expect(executeOrderCalls).toHaveLength(1);
    });

    it("does not replay an order when a different integration connects", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      emitIntegrationConnected("some-other-integration");

      expect(executeOrderCalls).toHaveLength(0);
    });

    it("does not replay a command whose window has passed", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      // A schedule-driven OFF replayed long after its slot would be worse than
      // the command that was lost, so the replay window is short.
      vi.advanceTimersByTime(300_001);
      emitIntegrationConnected();

      expect(executeOrderCalls).toHaveLength(0);
      // The alarm stays raised: the order genuinely never landed.
      expect(alarmsResolved()).toHaveLength(0);
    });

    it("applies the same short window to the device-online trigger", () => {
      // Both triggers must agree on the window. The device path used to carry
      // a one hour TTL, which silently overrode this one: an integration
      // reconnect correctly declined the replay, and the device coming online
      // a moment later did it anyway.
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      vi.advanceTimersByTime(300_001);
      emitDeviceStatus("online");

      expect(executeOrderCalls).toHaveLength(0);
    });

    it("still replays on device-online when the connect event was missed", () => {
      // A plugin that drops and recovers between two status sweeps emits no
      // connected event, so the device path is the remaining way out.
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      integrationStatus = "connected";
      emitDeviceStatus("online");

      expect(executeOrderCalls).toHaveLength(1);
    });

    it("resolves an unconfirmed-order alarm when its equipment is removed", () => {
      emitOrder("ON");
      vi.advanceTimersByTime(60_000);
      expect(alarmsRaised()).toHaveLength(1);

      eventBus.emit({
        type: "equipment.removed",
        equipmentId: "eq-1",
        equipmentName: "Lampe",
        zoneId: "z",
      });
      expect(alarmsResolved()).toHaveLength(1);
      expect(alarmsResolved()[0]).toMatchObject({ alarmId: "order-unconfirmed:eq-1:state" });
    });

    it("raises nothing for an order that lands after its equipment was removed", () => {
      vi.spyOn(equipmentManager, "getById").mockReturnValueOnce(null);
      emitOrder("ON");
      vi.advanceTimersByTime(60_000);
      expect(alarmsRaised()).toHaveLength(0);
    });

    it("releases a stateless order's inherited alarm instead of orphaning it", () => {
      // An alarmed order superseded by one nothing can confirm: the entry is
      // dropped after its replay, so the alarm has to be resolved here or it
      // stands until the next restart.
      emitOrder("ON");
      vi.advanceTimersByTime(60_000);
      expect(alarmsRaised()).toHaveLength(1);

      (equipmentManager.getDataBindingsWithValues as ReturnType<typeof vi.fn>).mockReturnValueOnce(
        [],
      );
      integrationStatus = "disconnected";
      emitOrderFailed("WAKE");

      expect(alarmsResolved()).toHaveLength(1);
      // #1151 — worded for the UI too, the English line unchanged.
      expect(alarmsResolved()[0]).toMatchObject({
        messageKey: "alarms.orderOutcome.superseded",
        message: expect.stringContaining("superseded by an exempt order"),
      });
    });

    it("marks the integration unreachable so a flap still produces a transition", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      expect(noteUnreachableCalls).toEqual(["int-1"]);
    });

    it("resolves the alarm when the replayed order is finally observed", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");
      vi.advanceTimersByTime(60_001);
      expect(alarmsRaised()).toHaveLength(1);

      emitIntegrationConnected();
      emitData("ON");

      expect(alarmsResolved()).toHaveLength(1);
    });

    it("does not enrol its own replay when that fails again", () => {
      integrationStatus = "disconnected";
      emitOrderFailed("ON");
      emitIntegrationConnected();
      expect(executeOrderCalls).toHaveLength(1);

      // The replay lands while the integration has dropped again.
      integrationStatus = "disconnected";
      emitOrderFailed("ON", { kind: "external", channel: RETRY_CHANNEL });
      emitIntegrationConnected();

      // Still one: a replay that fails must not start the cycle over.
      expect(executeOrderCalls).toHaveLength(1);
    });

    it("ignores a failure raised by an integration that was connected", () => {
      // A plugin that threw while reachable is a different problem, with no
      // reconnect signal to hang a replay on.
      integrationStatus = "connected";
      emitOrderFailed("ON");

      expect(unconfirmedEvents()).toHaveLength(0);
      expect(alarmsRaised()).toHaveLength(0);
    });

    it("ignores an order the equipment already satisfies", () => {
      bindingValue = "ON";
      integrationStatus = "disconnected";
      emitOrderFailed("ON");

      expect(alarmsRaised()).toHaveLength(0);
      expect(unconfirmedEvents()).toHaveLength(0);
    });

    it("replays a stateless order without raising an alarm nothing could resolve", () => {
      (equipmentManager.getDataBindingsWithValues as ReturnType<typeof vi.fn>).mockReturnValueOnce(
        [],
      );
      integrationStatus = "disconnected";
      emitOrderFailed("WAKE");

      expect(alarmsRaised()).toHaveLength(0);

      emitIntegrationConnected();

      expect(executeOrderCalls).toEqual([{ equipmentId: "eq-1", alias: "state", value: "WAKE" }]);
    });
  });
});

// ============================================================
// Issue #901 — the alias is not a vocabulary
//
// A submetered thermostat: the `power` order is a boolean sent to the cloud
// device, while the `power` data binding is the wattage read from a clamp on
// the same appliance. Measured on production before this fix: 15 power orders,
// 15 alarms, and every one of them a false positive.
// ============================================================

describe("OrderConfirmationTracker — submetered thermostat (issue #901)", () => {
  let eventBus: EventBus;
  let tracker: OrderConfirmationTracker;
  let emitted: EngineEvent[];
  /** What the Panasonic device itself publishes under `power`, or null. */
  let devicePower: boolean | null;
  let connected: boolean;
  /** Bindings of the equipment: the clamp wattage, plus optionally the device state. */
  let bindings: Record<string, unknown>[];

  const equipmentManager = {
    getById: (id: string) => ({ id, name: "PAC" }),
    getDataBindingsWithValues: vi.fn(() => bindings),
    getOrderBindingsWithDetails: vi.fn(() => [
      { alias: "power", deviceId: "dev-pac", key: "power" },
    ]),
    executeOrder: vi.fn(async () => ({ success: true })),
  } as unknown as EquipmentManager;

  const deviceManager = {
    getById: (id: string) => ({
      id,
      status: "online",
      integrationId: "panasonic_cc",
      sourceDeviceId: `src-${id}`,
    }),
    getDeviceDataValue: (_integrationId: string, sourceDeviceId: string, key: string) =>
      sourceDeviceId === "src-dev-pac" && key === "power" ? devicePower : null,
  } as unknown as DeviceManager;

  const integrationRegistry = {
    noteUnreachable: () => {},
    getById: () => ({
      getStatus: () => (connected ? "connected" : "disconnected"),
      // The real plugin polls every 300 s, so the watchdog is 600 s.
      getPollingInfo: () => ({ lastPollAt: "2026-09-04T00:00:00Z", intervalMs: 300_000 }),
    }),
  } as unknown as IntegrationRegistry;

  function emitOrder(value: unknown): void {
    eventBus.emit({
      type: "equipment.order.executed",
      equipmentId: "eq-pac",
      orderAlias: "power",
      value,
    } as EngineEvent);
  }

  /** The Panasonic device reporting its own state, one poll later. */
  function emitDevicePower(value: boolean): void {
    devicePower = value;
    eventBus.emit({
      type: "device.data.updated",
      deviceId: "dev-pac",
      deviceName: "PAC",
      dataId: "dd-1",
      key: "power",
      value,
      previous: !value,
      timestamp: "2026-09-04T10:36:00Z",
    } as EngineEvent);
  }

  function alarmsRaised(): EngineEvent[] {
    return emitted.filter((e) => e.type === "system.alarm.raised");
  }
  function unconfirmedEvents(): EngineEvent[] {
    return emitted.filter((e) => e.type === "equipment.order.unconfirmed");
  }

  beforeEach(() => {
    vi.useFakeTimers();
    eventBus = new EventBus(logger);
    emitted = [];
    devicePower = false;
    connected = true;
    bindings = [{ alias: "power", value: 646, type: "number", deviceId: "dev-clamp" }];
    eventBus.on((event) => {
      emitted.push(event);
    });
    tracker = new OrderConfirmationTracker(
      eventBus,
      equipmentManager,
      deviceManager,
      integrationRegistry,
      logger,
    );
    tracker.init();
  });

  afterEach(() => {
    tracker.destroy();
    vi.useRealTimers();
  });

  it("confirms from the ordered device's own state when a wattage holds the alias", () => {
    emitOrder(true);
    vi.advanceTimersByTime(120_000);
    emitDevicePower(true);
    vi.advanceTimersByTime(600_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("still alarms when the ordered device reports the opposite state", () => {
    emitOrder(true);
    // The device answers, and says it did not switch: that is a real failure.
    emitDevicePower(false);
    vi.advanceTimersByTime(601_000);

    expect(unconfirmedEvents().length).toBe(1);
    expect(alarmsRaised().length).toBe(1);
  });

  it("stays out of the alarm surface when nothing could report the value", () => {
    // The cloud device publishes no state under the order key either.
    devicePower = null;
    emitOrder(true);
    vi.advanceTimersByTime(601_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });

  it("confirms an order held while the integration was away, not against the watts", () => {
    connected = false;
    eventBus.emit({
      type: "equipment.order.failed",
      equipmentId: "eq-pac",
      orderAlias: "power",
      value: true,
      error: "not connected",
    } as EngineEvent);
    connected = true;
    eventBus.emit({ type: "system.integration.connected", integrationId: "panasonic_cc" });
    eventBus.emit({
      type: "equipment.order.executed",
      equipmentId: "eq-pac",
      orderAlias: "power",
      value: true,
      source: { kind: "external", channel: RETRY_CHANNEL },
    } as EngineEvent);
    emitDevicePower(true);
    vi.advanceTimersByTime(601_000);

    expect(alarmsRaised().length).toBe(0);
  });

  it("prefers a binding on the ordered device over one on another device", () => {
    bindings = [
      { alias: "power", value: 646, type: "number", deviceId: "dev-clamp" },
      { alias: "power", value: true, type: "boolean", deviceId: "dev-pac" },
    ];

    // Already in the ordered state, seen through the right binding: nothing to
    // watch. Against the clamp, `true` versus `646` would have armed a
    // watchdog that could only expire.
    emitOrder(true);
    vi.advanceTimersByTime(601_000);

    expect(unconfirmedEvents().length).toBe(0);
    expect(alarmsRaised().length).toBe(0);
  });
});

describe("OrderConfirmationTracker — media player (spec 256)", () => {
  let eventBus: EventBus;
  let tracker: OrderConfirmationTracker;
  let emitted: EngineEvent[];
  let deviceStatus: "online" | "offline";
  let integrationStatus: "connected" | "disconnected";
  let executed: [string, unknown][];
  /** Whether the TV says it is on, under its key `onoff`. */
  let tvPower: boolean;
  /** The device whose watts are bound as `power`: a plug, or the TV itself. */
  let wattsFrom: "plug" | "tv";
  /** The key of the TV's on/off order. */
  let orderKey: string;

  const equipmentManager = {
    getById: (id: string) => ({ id, name: "TV", type: "media_player" }),
    getDataBindingsWithValues: () => [
      { alias: "state", key: "onoff", value: tvPower, type: "boolean", deviceId: "tv" },
      { alias: "power", value: 80, type: "number", deviceId: wattsFrom },
      { alias: "volume", value: 10, type: "number", deviceId: "tv" },
    ],
    getOrderBindingsWithDetails: () => [
      { alias: "state", key: orderKey, category: "toggle_power", deviceId: "tv" },
      { alias: "volume", key: "volume", category: "set_volume", deviceId: "tv" },
      { alias: "key", key: "key", category: "media_key", deviceId: "tv" },
    ],
    executeOrder: async (_id: string, alias: string, value: unknown) => {
      executed.push([alias, value]);
      return { success: true };
    },
  } as unknown as EquipmentManager;

  const deviceManager = {
    getById: (id: string) => ({
      id,
      status: deviceStatus,
      integrationId: "int-1",
      sourceDeviceId: id,
    }),
    getDeviceDataValue: (_integration: string, id: string, key: string) =>
      id === "tv" && key === "onoff" ? tvPower : null,
  } as unknown as DeviceManager;

  const integrationRegistry = {
    noteUnreachable: () => {},
    getById: () => ({ getStatus: () => integrationStatus, getPollingInfo: () => null }),
  } as unknown as IntegrationRegistry;

  const order = (type: "executed" | "failed", orderAlias: string, value: unknown) =>
    eventBus.emit({
      type: `equipment.order.${type}`,
      equipmentId: "eq-tv",
      orderAlias,
      value,
      error: "not connected",
    } as EngineEvent);
  const comeBack = () => {
    integrationStatus = "connected";
    eventBus.emit({ type: "system.integration.connected", integrationId: "int-1" });
    deviceStatus = "online";
    eventBus.emit({
      type: "device.status_changed",
      deviceId: "tv",
      deviceName: "TV",
      status: "online",
    });
  };
  /** What `executeOrder` emits once the tracker's own replay has left. */
  const replayed = (orderAlias: string, value: unknown) =>
    eventBus.emit({
      type: "equipment.order.executed",
      equipmentId: "eq-tv",
      orderAlias,
      value,
      source: { kind: "external", channel: RETRY_CHANNEL },
    } as EngineEvent);
  const alarms = () => emitted.filter((e) => e.type === "system.alarm.raised");

  beforeEach(() => {
    vi.useFakeTimers();
    eventBus = new EventBus(logger);
    emitted = [];
    executed = [];
    deviceStatus = "online";
    integrationStatus = "connected";
    tvPower = false;
    wattsFrom = "plug";
    orderKey = "onoff";
    eventBus.on((event) => {
      emitted.push(event);
    });
    tracker = new OrderConfirmationTracker(
      eventBus,
      equipmentManager,
      deviceManager,
      integrationRegistry,
      logger,
    );
    tracker.init();
  });

  afterEach(() => {
    tracker.destroy();
    vi.useRealTimers();
  });

  it("never follows a key", () => {
    order("executed", "key", "digit_5");
    vi.advanceTimersByTime(120_000);
    expect(alarms()).toHaveLength(0);
  });

  it("sends neither a key nor a volume again when the integration connects, only power", () => {
    integrationStatus = "disconnected";
    order("failed", "key", "digit_5");
    order("failed", "volume", 15);
    order("failed", "state", true);
    vi.advanceTimersByTime(5_000);
    comeBack();
    expect(executed).toEqual([["state", true]]);
  });

  it("sends neither a key nor a volume again when the TV comes back, only power", () => {
    deviceStatus = "offline";
    order("executed", "key", "digit_5");
    order("executed", "volume", 15);
    order("executed", "state", true);
    vi.advanceTimersByTime(600_000);
    comeBack();
    expect(executed).toEqual([["state", true]]);
  });

  it("still confirms a volume, and alarms when it never shows", () => {
    order("executed", "volume", 15);
    eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: "eq-tv",
      alias: "volume",
      value: 15,
      previous: 10,
    });
    vi.advanceTimersByTime(120_000);
    expect(alarms()).toHaveLength(0);

    order("executed", "volume", 20);
    vi.advanceTimersByTime(120_000);
    expect(alarms()).toHaveLength(1);
  });

  /** The TV reporting whether it is on. */
  const report = (value: boolean) => {
    tvPower = value;
    eventBus.emit({
      type: "equipment.data.changed",
      equipmentId: "eq-tv",
      alias: "state",
      value,
      previous: !value,
    });
  };

  describe.each([
    ["onoff", "plug"],
    ["onoff", "tv"],
    ["switch", "plug"],
    ["switch", "tv"],
  ] as const)("order key `%s`, watts from the %s", (key, source) => {
    beforeEach(() => {
      orderKey = key;
      wattsFrom = source;
    });

    it("confirms power from the TV's on/off state, and alarms without it", () => {
      for (const value of [true, false]) {
        order("executed", "state", value);
        report(value);
        vi.advanceTimersByTime(120_000);
        expect(alarms()).toHaveLength(0);
      }
      order("executed", "state", true);
      vi.advanceTimersByTime(120_000);
      expect(alarms()).toHaveLength(1);
    });

    it("sends power again when the TV comes back", () => {
      deviceStatus = "offline";
      order("executed", "state", true);
      vi.advanceTimersByTime(600_000);
      comeBack();
      expect(executed).toEqual([["state", true]]);
    });

    it("confirms a held power order once replayed", async () => {
      integrationStatus = "disconnected";
      order("failed", "state", true);
      vi.advanceTimersByTime(5_000);
      comeBack();
      expect(executed).toEqual([["state", true]]);
      replayed("state", true);
      report(true);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(alarms()).toHaveLength(0);
    });

    it("alarms on a held power order while the integration stays away", () => {
      integrationStatus = "disconnected";
      order("failed", "state", true);
      vi.advanceTimersByTime(120_000);
      expect(alarms()).toHaveLength(1);
      report(true);
      expect(emitted.filter((e) => e.type === "system.alarm.resolved")).toHaveLength(1);
    });
  });
});

describe("OrderConfirmationTracker, a light on two modules (spec 266)", () => {
  it.each([
    ["its own order alone is replayed", ["ON"], [["l", "state_2", "ON"]]],
    ["a second press replaces the first: nothing late goes out", ["ON", "OFF"], []],
  ])("one silent module, one alarm; when it is back, %s", async (_, presses, replayed) => {
    vi.useFakeTimers();
    const status: Record<string, string> = { d2: "offline" };
    const readings: Record<string, string> = { state: "OFF", state_2: "OFF" };
    const points = [
      { alias: "state", deviceId: "d1", key: "state" },
      { alias: "state_2", deviceId: "d2", key: "state" },
    ];
    const executeOrder = vi.fn(async () => ({ success: true }));
    const bus = new EventBus(logger);
    const alarms: EngineEvent[] = [];
    bus.on((e) => {
      if (e.type === "system.alarm.raised") alarms.push(e);
    });
    const tracker = new OrderConfirmationTracker(
      bus,
      {
        getById: () => ({ id: "l", name: "Salon", type: "light_onoff" }),
        getDataBindingsWithValues: () =>
          points.map((p) => ({ ...p, value: readings[p.alias], enumValues: ["ON", "OFF"] })),
        getOrderBindingsWithDetails: () => points,
        executeOrder,
      } as unknown as EquipmentManager,
      {
        getById: (id: string) => ({ id, status: status[id] ?? "online", integrationId: "i" }),
        getDeviceDataValue: () => null,
      } as unknown as DeviceManager,
      {
        noteUnreachable: () => {},
        getById: () => ({ getStatus: () => "connected", getPollingInfo: () => null }),
      } as unknown as IntegrationRegistry,
      logger,
    );
    const press = (value: string) => {
      for (const { alias } of points) {
        bus.emit({ type: "equipment.order.executed", equipmentId: "l", orderAlias: alias, value });
      }
      readings.state = value;
      bus.emit({
        type: "equipment.data.changed",
        equipmentId: "l",
        alias: "state",
        value,
        previous: null,
      });
      vi.advanceTimersByTime(90_000);
    };
    try {
      tracker.init();
      vi.advanceTimersByTime(61_000); // a status read at start is not trusted yet
      presses.forEach(press);
      expect(alarms.map((a) => "alarmId" in a && a.alarmId)).toEqual([
        "order-unconfirmed:l:state_2",
      ]);
      status.d2 = "online";
      bus.emit({
        type: "device.status_changed",
        deviceId: "d2",
        deviceName: "M",
        status: "online",
      });
      await vi.runOnlyPendingTimersAsync();
      expect(executeOrder.mock.calls.map((call: unknown[]) => call.slice(0, 3))).toEqual(replayed);
    } finally {
      tracker.destroy();
      vi.useRealTimers();
    }
  });
});

describe("OrderConfirmationTracker, a bulb behind a plug in measures only (spec 266)", () => {
  // Created with the plug first: the bulb's order and the plug's reading are both named `state`.
  it("asks the bulb whether it obeyed, never the plug", () => {
    vi.useFakeTimers();
    const house = House.of(["z2mPlugAlwaysOn", "z2mDimmer"]);
    const tracker = new OrderConfirmationTracker(
      house.bus,
      house.equipments,
      house.devices,
      {
        noteUnreachable: () => {},
        getById: () => ({ getStatus: () => "connected", getPollingInfo: () => null }),
      } as unknown as IntegrationRegistry,
      logger,
    );
    const alarms: string[] = [];
    house.bus.on((e) => {
      if (e.type.startsWith("system.alarm.")) alarms.push(e.type);
    });
    try {
      house.equipments.setDeviceMeasuresOnly(house.deviceId("z2mPlugAlwaysOn"), true);
      const { id } = house.equipments.createWithAutoBindings({
        name: "Lamp",
        type: "light_dimmable",
        zoneId: house.zoneId,
        deviceIds: ["z2mPlugAlwaysOn", "z2mDimmer"].map((name) => house.deviceId(name)),
      });
      house.play("on");
      tracker.init();
      const turnOff = () =>
        house.bus.emit({
          type: "equipment.order.executed",
          equipmentId: id,
          orderAlias: "state",
          value: "OFF",
        });
      turnOff();
      house.play("off");
      vi.advanceTimersByTime(300_000);
      expect(alarms).toEqual([]);

      house.play("on");
      turnOff();
      vi.advanceTimersByTime(300_000);
      expect(alarms).toEqual(["system.alarm.raised"]);
    } finally {
      tracker.destroy();
      house.close();
      vi.useRealTimers();
    }
  });
});
