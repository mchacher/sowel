import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type Database from "better-sqlite3";
import { EquipmentManager, type OrderResult } from "./equipment-manager.js";
import { TimedActionManager, TimedActionError } from "./timed-action-manager.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { DeviceManager } from "../devices/device-manager.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { IntegrationPlugin } from "../integrations/integration-registry.js";
import type { EngineEvent, IntegrationStatus } from "../shared/types.js";

const logger = createLogger("silent").logger;

interface Dispatch {
  equipmentId: string;
  alias: string;
  value: unknown;
  source?: { kind: string; channel?: string; userId?: string };
}

/**
 * A real database and a real equipment (the timed_actions row has a foreign
 * key into it), with executeOrder replaced: what this manager owes is the
 * deadline, and every test here is about when it fires and when it does not.
 */
function buildHarness() {
  const db: Database.Database = createMigratedTestDb();
  const eventBus = new EventBus(logger);
  const zoneManager = new ZoneManager(db, eventBus, logger);
  const deviceManager = new DeviceManager(db, eventBus, logger);
  /** What the only integration says of itself (#1698). */
  let status: IntegrationStatus = "connected";
  const registry = {
    getById: () => ({ getStatus: () => status }) as IntegrationPlugin,
    dispatchOrder: async () => {},
  };
  const realEquipments = new EquipmentManager(
    db,
    eventBus,
    registry as never,
    deviceManager,
    logger,
  );

  const dispatches: Dispatch[] = [];
  const events: EngineEvent[] = [];
  eventBus.on((event) => events.push(event));

  let outcome: OrderResult = { success: true };
  /** #1713 — runs while the order waits for its answer. */
  let whileWaiting: (() => Promise<void>) | null = null;
  let throws: Error | null = null;

  const equipmentManager = {
    getById: (id: string) => realEquipments.getById(id),
    // FR-11 asks the real bindings: eligibility is the guard that replaced the
    // identical-value refusal, so it has to see the gate's contact.
    getByIdWithDetails: (id: string) => realEquipments.getByIdWithDetails(id),
    // Issue #1310 — the real shape check, against the real bindings.
    validateOrderValue: (id: string, alias: string, value: unknown) =>
      realEquipments.validateOrderValue(id, alias, value),
    isDeviceReachable: (id: string) => realEquipments.isDeviceReachable(id),
    executeOrder: async (equipmentId: string, alias: string, value: unknown, source?: never) => {
      dispatches.push({ equipmentId, alias, value, source });
      if (throws) throw throws;
      const answer = outcome;
      const wait = whileWaiting;
      whileWaiting = null;
      await wait?.();
      return answer;
    },
  } as unknown as EquipmentManager;

  const zone = zoneManager.create({ name: "Entrée" });
  const gate = realEquipments.create({ name: "Portail", type: "gate", zoneId: zone.id });

  // A sliding gate as it really is: ONE impulse order carrying no value, and a
  // reed contact reading `gate_state`. That contact is what makes the equipment
  // eligible (FR-11) and what a hand-revert would speak through (FR-4).
  const deviceId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO devices (id, mqtt_base_topic, mqtt_name, name, source, status, integration_id, source_device_id)
     VALUES (?, 'z2m/portail', 'portail', 'Portail', 'zigbee2mqtt', 'online', 'zigbee2mqtt', 'portail')`,
  ).run(deviceId);
  const stateDataId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO device_data (id, device_id, key, type, category, value)
     VALUES (?, ?, 'state', 'string', 'gate_state', 'closed')`,
  ).run(stateDataId, deviceId);
  const commandOrderId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO device_orders (id, device_id, key, type) VALUES (?, ?, 'command', 'string')`,
  ).run(commandOrderId, deviceId);
  realEquipments.addDataBinding(gate.id, stateDataId, "state");
  realEquipments.addOrderBinding(gate.id, commandOrderId, "command");

  // The counter-example FR-11 exists for: it takes the order and reads nothing.
  const blindRelay = realEquipments.create({ name: "Relais", type: "switch", zoneId: zone.id });
  realEquipments.addOrderBinding(blindRelay.id, commandOrderId, "command");

  // #1698 — an ordinary switch: an absolute OFF, and its state on the same alias.
  const plug = realEquipments.create({ name: "Prise", type: "switch", zoneId: zone.id });
  const plugDataId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO device_data (id, device_id, key, type, category, value)
     VALUES (?, ?, 'plug', 'boolean', 'on_off_state', 'true')`,
  ).run(plugDataId, deviceId);
  const plugOrderId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO device_orders (id, device_id, key, type) VALUES (?, ?, 'plug', 'boolean')`,
  ).run(plugOrderId, deviceId);
  realEquipments.addDataBinding(plug.id, plugDataId, "state");
  realEquipments.addOrderBinding(plug.id, plugOrderId, "state");

  const newManager = () =>
    new TimedActionManager(db, eventBus, equipmentManager, deviceManager, registry, logger);
  const manager = newManager();

  /** The gate's contact, and its report `closed` received now. */
  const contactId = crypto.randomUUID();
  const contactReports = (closed: boolean) => {
    db.prepare(
      `INSERT INTO device_data (id, device_id, key, type, category, value, last_updated)
       VALUES (?, ?, 'contact', 'boolean', 'contact_door', ?, datetime(?, 'unixepoch'))
       ON CONFLICT(id) DO UPDATE SET value = excluded.value, last_updated = excluded.last_updated`,
    ).run(contactId, deviceId, String(closed), Math.floor(Date.now() / 1000));
    if (
      !realEquipments.getByIdWithDetails(gate.id)?.dataBindings.some((b) => b.alias === "contact")
    )
      realEquipments.addDataBinding(gate.id, contactId, "contact");
  };

  return {
    db,
    eventBus,
    manager,
    newManager,
    contactReports,
    setStatus: (next: IntegrationStatus) => {
      status = next;
    },
    plugId: plug.id,
    dispatches,
    events,
    gateId: gate.id,
    blindRelayId: blindRelay.id,
    stateDataId,
    realEquipments,
    rows: () => db.prepare("SELECT * FROM timed_actions").all() as { equipment_id: string }[],
    failDispatch: (error: string, during?: () => Promise<void>) => {
      outcome = { success: false, error };
      whileWaiting = during ?? null;
    },
    noAnswer: (during?: () => Promise<void>) => {
      outcome = { success: false, error: "No answer from zigbee2mqtt within 65 s", noAnswer: true };
      whileWaiting = during ?? null;
    },
    throwDispatch: (error: Error) => {
      throws = error;
    },
    heal: () => {
      outcome = { success: true };
      throws = null;
    },
    of: <T extends EngineEvent["type"]>(type: T) => events.filter((e) => e.type === type),
  };
}

const ARM = { alias: "command", value: "OPEN", revertValue: "CLOSE", durationMs: 15 * 60_000 };

describe("TimedActionManager", () => {
  let h: ReturnType<typeof buildHarness>;

  beforeEach(() => {
    h = buildHarness();
  });

  afterEach(() => {
    h.manager.stop();
    h.db.close();
    vi.useRealTimers();
  });

  // ── Arming ───────────────────────────────────────────────────

  describe("arming", () => {
    it("dispatches the action and persists the revert it owes", async () => {
      const armed = await h.manager.arm(h.gateId, ARM, { kind: "manual", userId: "u1" });

      expect(h.dispatches).toEqual([
        {
          equipmentId: h.gateId,
          alias: "command",
          value: "OPEN",
          source: { kind: "manual", userId: "u1" },
        },
      ]);
      expect(armed!.revertValue).toBe("CLOSE");
      expect(h.rows()).toHaveLength(1);
      expect(new Date(armed!.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
      expect(h.of("equipment.timed_action.armed")).toHaveLength(1);
    });

    it("persists nothing when the action could not be sent", async () => {
      // A window on an action that never happened is worse than no window: the
      // deadline would fire a revert on an equipment nobody moved.
      h.failDispatch("integration unreachable");
      await expect(h.manager.arm(h.gateId, ARM)).rejects.toThrow(/could not be sent/);
      expect(h.rows()).toHaveLength(0);
      expect(h.manager.getFor(h.gateId)).toBeNull();
    });

    it("refuses an unknown equipment and an out-of-range window", async () => {
      await expect(h.manager.arm("nope", ARM)).rejects.toThrow(TimedActionError);
      await expect(h.manager.arm(h.gateId, { ...ARM, durationMs: 500 })).rejects.toThrow(
        /Duration must be/,
      );
      await expect(h.manager.arm(h.gateId, { ...ARM, durationMs: 48 * 3_600_000 })).rejects.toThrow(
        /Duration must be/,
      );
      expect(h.dispatches).toHaveLength(0);
    });

    // Issue #1310 — the revert is only sent at the deadline. Refusing it then
    // would leave the gate open; it is refused now, before anything moves.
    it("refuses a value or a revert the order would refuse, before sending anything", async () => {
      await expect(
        h.manager.arm(h.gateId, { ...ARM, revertValue: { child_lock: "LOCK" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        h.manager.arm(h.gateId, { ...ARM, value: { overload_protection: 0 } }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
    });

    // FR-9b + FR-11 — what replaced the identical-value refusal.
    it("arms an impulse, whose action and revert are the same command", async () => {
      const impulse = { alias: "command", value: null, revertValue: null, durationMs: 900_000 };
      const armed = await h.manager.arm(h.gateId, impulse);

      expect(armed!.expiresAt).toBeTruthy();
      expect(h.dispatches).toEqual([
        { equipmentId: h.gateId, alias: "command", value: null, source: undefined },
      ]);
      expect(h.rows()).toHaveLength(1);
    });

    it("refuses an equipment with no state reading tied to the order", async () => {
      // A blind relay: it takes the command and reports nothing back. Nothing
      // could tell the engine the user reverted by hand (FR-4), so the deadline
      // would act on an equipment that has moved since — on a sequential
      // impulse, by re-opening what was just closed.
      const blind = h.blindRelayId;

      await expect(h.manager.arm(blind, ARM)).rejects.toThrow(/state reading/);
      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
    });

    // FR-13 — a surface arms what the equipment's own configuration says.
    it("arms from the stored configuration, and says when there is none", async () => {
      await expect(h.manager.armConfigured(h.gateId)).rejects.toThrow(/No timed command/);

      h.realEquipments.update(h.gateId, {
        timedCommand: { alias: "command", value: null, revertValue: null, durationMs: 900_000 },
      });
      const armed = await h.manager.armConfigured(h.gateId);

      expect(armed!.alias).toBe("command");
      expect(h.dispatches).toHaveLength(1);
      expect(h.manager.getFor(h.gateId)?.expiresAt).toBe(armed!.expiresAt);
    });

    it("rule 3 — re-arming the same action moves the deadline and sends nothing", async () => {
      vi.useFakeTimers();
      const first = await h.manager.arm(h.gateId, ARM);
      await vi.advanceTimersByTimeAsync(60_000);
      const second = await h.manager.arm(h.gateId, { ...ARM, durationMs: 30 * 60_000 });

      expect(h.dispatches).toHaveLength(1); // "open again" is "give me more time"
      expect(new Date(second!.expiresAt).getTime()).toBeGreaterThan(
        new Date(first!.expiresAt).getTime(),
      );
      // The window is one window: it still says when it was opened.
      expect(second!.armedAt).toBe(first!.armedAt);
      expect(h.of("equipment.timed_action.armed")).toHaveLength(2);
      expect(
        h
          .of("equipment.timed_action.armed")
          .map((e) => (e.type === "equipment.timed_action.armed" ? e.extended : null)),
      ).toEqual([false, true]);
    });

    it("a different action replaces the window and is dispatched", async () => {
      await h.manager.arm(h.gateId, ARM);
      await h.manager.arm(h.gateId, { ...ARM, value: "HALF" });

      expect(h.dispatches.map((d) => d.value)).toEqual(["OPEN", "HALF"]);
      expect(h.rows()).toHaveLength(1);
      expect(h.manager.getFor(h.gateId)?.value).toBe("HALF");
    });
  });

  // ── Firing ───────────────────────────────────────────────────

  describe("the deadline", () => {
    it("dispatches the revert, once, and forgets the window", async () => {
      vi.useFakeTimers();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);

      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(h.dispatches.map((d) => d.value)).toEqual(["OPEN", "CLOSE"]);
      expect(h.dispatches[1].source).toEqual({ kind: "external", channel: "timed-action" });
      expect(h.rows()).toHaveLength(0);
      expect(h.of("equipment.timed_action.reverted")).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(h.dispatches).toHaveLength(2); // nothing fires twice
    });

    it("rule 4 — a revert that could not be sent alarms instead of retrying", async () => {
      vi.useFakeTimers();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);
      h.throwDispatch(new Error("integration unreachable"));

      await vi.advanceTimersByTimeAsync(15 * 60_000);
      // No replay: the engine cannot know whether a second send would put the
      // gate back or open it again. A human decides.
      expect(h.dispatches).toHaveLength(2);
      expect(h.of("equipment.timed_action.failed")).toHaveLength(1);
      const alarms = h.of("system.alarm.raised");
      expect(alarms).toHaveLength(1);
      expect(alarms[0].type === "system.alarm.raised" && alarms[0].message).toContain("Portail");
      expect(h.rows()).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(h.dispatches).toHaveLength(2);
    });

    it("the revert alarm ends on the next successful arm, and on equipment removal", async () => {
      vi.useFakeTimers();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);
      h.throwDispatch(new Error("integration unreachable"));
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      const resolved = () =>
        h.of("system.alarm.resolved").map((e) => e.type === "system.alarm.resolved" && e.alarmId);
      expect(resolved()).toEqual([]);

      h.heal();
      await h.manager.arm(h.gateId, ARM);
      expect(resolved()).toEqual([`timed-action-failed:${h.gateId}:command`]);

      // A new failure, then the equipment goes away.
      h.throwDispatch(new Error("again"));
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(h.of("system.alarm.raised")).toHaveLength(2);
      h.eventBus.emit({ type: "equipment.removed", equipmentId: h.gateId } as never);
      expect(resolved()).toHaveLength(2);
    });

    it("revertNow() sends it early, disarm() sends nothing", async () => {
      await h.manager.arm(h.gateId, ARM);
      expect(h.manager.disarm(h.gateId, "test")).toBe(true);
      expect(h.dispatches).toHaveLength(1);
      expect(h.of("equipment.timed_action.disarmed")).toHaveLength(1);

      await h.manager.arm(h.gateId, ARM);
      expect(await h.manager.revertNow(h.gateId, "test")).toBe(true);
      expect(h.dispatches.map((d) => d.value)).toEqual(["OPEN", "OPEN", "CLOSE"]);
      expect(h.rows()).toHaveLength(0);
    });

    it("says so when there was nothing armed", async () => {
      expect(h.manager.disarm(h.gateId, "test")).toBe(false);
      expect(await h.manager.revertNow(h.gateId, "test")).toBe(false);
    });
  });

  // ── Rule 2 ───────────────────────────────────────────────────

  describe("rule 2 — a hand-revert ends the window", () => {
    it("disarms when the mirror binding reports the revert value", async () => {
      vi.useFakeTimers();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);

      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: h.gateId,
        alias: "command",
        value: "CLOSE",
        previous: "OPEN",
      });

      expect(h.manager.getFor(h.gateId)).toBeNull();
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      // The one that matters: no revert at the deadline. On a toggling command
      // that revert would re-open a gate somebody just closed.
      expect(h.dispatches).toHaveLength(1);
    });

    it("ignores another alias, another value, and another equipment", async () => {
      vi.useFakeTimers();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);

      for (const event of [
        { alias: "position", value: "CLOSE" },
        { alias: "command", value: "OPEN" },
      ]) {
        h.eventBus.emit({
          type: "equipment.data.changed",
          equipmentId: h.gateId,
          alias: event.alias,
          value: event.value,
          previous: null,
        });
      }
      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: "someone-else",
        alias: "command",
        value: "CLOSE",
        previous: null,
      });

      expect(h.manager.getFor(h.gateId)).not.toBeNull();
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(h.dispatches).toHaveLength(2); // the deadline still fired
    });

    it("does not read the engine's own revert as a hand-revert", async () => {
      // The row is dropped before the order goes out, so the mirror reporting
      // CLOSE a moment later finds nothing to disarm and logs nothing.
      vi.useFakeTimers();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);
      await vi.advanceTimersByTimeAsync(15 * 60_000);

      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: h.gateId,
        alias: "command",
        value: "CLOSE",
        previous: "OPEN",
      });
      expect(h.of("equipment.timed_action.disarmed")).toHaveLength(0);
    });
  });

  // ── Rule 1 ───────────────────────────────────────────────────

  describe("rule 1 — the deadline survives a restart", () => {
    it("re-schedules a window that is still ahead, on its remainder", async () => {
      vi.useFakeTimers();
      await h.manager.arm(h.gateId, ARM);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      h.manager.stop(); // the engine goes down with the gate open

      const revived = h.newManager();
      revived.start();
      expect(h.dispatches).toHaveLength(1); // nothing fired on the way up

      await vi.advanceTimersByTimeAsync(4 * 60_000);
      expect(h.dispatches).toHaveLength(1); // still inside the window
      await vi.advanceTimersByTimeAsync(60_000 + 1);
      expect(h.dispatches.map((d) => d.value)).toEqual(["OPEN", "CLOSE"]);
      revived.stop();
    });

    it("honours a deadline that passed while the engine was down", async () => {
      vi.useFakeTimers();
      // A gate that tells its commands apart: CLOSE can only close it.
      h.db
        .prepare(`UPDATE device_orders SET enum_values = '["OPEN","CLOSE"]' WHERE key = 'command'`)
        .run();
      await h.manager.arm(h.gateId, ARM);
      h.manager.stop();
      await vi.advanceTimersByTimeAsync(60 * 60_000); // a long outage

      const revived = h.newManager();
      revived.start();
      await vi.advanceTimersByTimeAsync(0);

      expect(h.dispatches.map((d) => d.value)).toEqual(["OPEN", "CLOSE"]);
      expect(h.rows()).toHaveLength(0);
      revived.stop();
    });

    it("a CLOSE owed to a gate with a single command is an impulse: not sent blindly", async () => {
      vi.useFakeTimers();
      await h.manager.arm(h.gateId, ARM);
      h.manager.stop();
      await vi.advanceTimersByTimeAsync(60 * 60_000);

      const revived = h.newManager();
      revived.start();
      await vi.advanceTimersByTimeAsync(0);

      expect(h.dispatches.map((d) => d.value)).toEqual(["OPEN"]);
      expect(h.rows()).toHaveLength(0); // no contact will ever say where it is: alarm
      revived.stop();
    });

    it("deleting the equipment takes its deadline with it", async () => {
      await h.manager.arm(h.gateId, ARM);
      h.db.prepare("DELETE FROM equipments WHERE id = ?").run(h.gateId);
      expect(h.rows()).toHaveLength(0); // ON DELETE CASCADE
    });

    it("drops a row whose equipment is gone, without dispatching", () => {
      // The cascade covers the ordinary path; this row is what a restore or a
      // hand-edited database can leave behind, and reverting an equipment that
      // no longer exists would throw on the way up.
      h.db.pragma("foreign_keys = OFF");
      h.db
        .prepare(
          `INSERT INTO timed_actions
             (equipment_id, alias, action_value, revert_value, expires_at, armed_at, armed_by)
           VALUES ('ghost', 'command', '"OPEN"', '"CLOSE"', ?, ?, NULL)`,
        )
        .run(Date.now() - 1000, Date.now() - 2000);
      h.db.pragma("foreign_keys = ON");

      h.manager.start();
      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
    });

    it("start() is idempotent and stop() takes the timers with it", async () => {
      vi.useFakeTimers();
      h.manager.start();
      h.manager.start();
      await h.manager.arm(h.gateId, ARM);
      h.manager.stop();

      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(h.dispatches).toHaveLength(1); // the window is still owed, not fired
      expect(h.rows()).toHaveLength(1); // and still remembered for the next start
    });
  });

  // ── #1698: the deadline the engine could not honour on time ──

  describe("#1698 — a revert that certainly was not sent is still owed", () => {
    const PULSE = { alias: "command", value: null, revertValue: null, durationMs: 10 * 60_000 };
    const PLUG = { alias: "state", value: true, revertValue: false, durationMs: 10 * 60_000 };
    const MIN = 60_000;
    let revived: TimedActionManager | null = null;

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => revived?.stop());

    const raised = () =>
      h.of("system.alarm.raised").map((e) => (e.type === "system.alarm.raised" ? e.message : ""));
    const resolved = () => h.of("system.alarm.resolved");

    /** Arm, then an outage that outlasts the deadline; the integration is still down. */
    async function outage(id: string, input: typeof PULSE | typeof PLUG) {
      await h.manager.arm(id, input);
      h.dispatches.length = 0;
      h.manager.stop();
      h.setStatus("disconnected");
      await vi.advanceTimersByTimeAsync(30 * MIN);
      revived = h.newManager();
      revived.start();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(1);
    }

    it("a switch goes off once its integration connects, without an alarm", async () => {
      await outage(h.plugId, PLUG);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);

      expect(h.dispatches.map((d) => d.value)).toEqual([false]);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
      await vi.advanceTimersByTimeAsync(60 * MIN);
      expect(h.dispatches).toHaveLength(1);
    });

    it("a gate that still reports open gets one impulse", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      // The first report may be Zigbee2MQTT repeating what it had in cache.
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(65_000);
      expect(h.dispatches).toHaveLength(0);
      // The next one may be the gate starting to move: one travel, then read it.
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(55_000);
      expect(h.dispatches).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(h.dispatches.map((d) => d.value)).toEqual([null]);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
      await vi.advanceTimersByTimeAsync(60 * MIN);
      expect(h.dispatches).toHaveLength(1);
    });

    it("a gate closed by hand during the outage gets no impulse", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      h.contactReports(false); // the cached state, from before the outage
      await vi.advanceTimersByTimeAsync(65_000);
      h.contactReports(true);
      await vi.advanceTimersByTimeAsync(10 * MIN);

      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
    });

    it("what the contact said before the outage is not enough: alarm, then wait", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(5 * MIN);

      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(1);
      expect(raised()).toEqual([expect.stringContaining("position is not confirmed")]);

      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(65_000);
      expect(h.dispatches).toHaveLength(0);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(65_000);
      expect(h.dispatches).toHaveLength(1);
      expect(resolved()).toHaveLength(1);
    });

    it("an impulse sent by somebody else meanwhile makes older readings void", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(40_000);
      h.eventBus.emit({
        type: "equipment.order.started",
        equipmentId: h.gateId,
        orderAlias: "command",
      });
      await vi.advanceTimersByTimeAsync(34_000);
      h.contactReports(false); // still travelling
      await vi.advanceTimersByTimeAsync(30_000);
      expect(h.dispatches).toHaveLength(0);
      h.contactReports(true); // that impulse closed it
      await vi.advanceTimersByTimeAsync(65_000);
      h.contactReports(true);
      await vi.advanceTimersByTimeAsync(5 * MIN);

      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
    });

    it("a gate without a position sensor alarms and disarms, no blind impulse", async () => {
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);

      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([expect.stringContaining("nothing tells its position")]);
      expect(h.of("equipment.timed_action.failed")).toHaveLength(1);
    });

    it("alarms when the integration stays down, survives a second restart, then ends", async () => {
      await outage(h.plugId, PLUG);
      expect(raised()).toEqual([]); // an ordinary restart takes less than a minute
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(raised()).toEqual([expect.stringContaining("not connected")]);
      expect(h.rows()).toHaveLength(1);

      revived!.stop();
      revived = h.newManager();
      revived.start();
      await vi.advanceTimersByTimeAsync(2 * MIN);
      expect(raised()).toHaveLength(2);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      expect(h.dispatches.map((d) => d.value)).toEqual([false]);
      expect(resolved()).toHaveLength(1);
    });

    it("holds a deadline that falls while the integration is down, without a restart", async () => {
      h.manager.start();
      await h.manager.arm(h.plugId, PLUG);
      h.setStatus("disconnected");
      await vi.advanceTimersByTimeAsync(10 * MIN + 5_000);
      expect(h.dispatches).toHaveLength(1);
      expect(h.manager.getFor(h.plugId)).not.toBeNull();

      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      expect(h.dispatches.map((d) => d.value)).toEqual([true, false]);
      expect(raised()).toEqual([]);
    });

    it("a held revert ends when the state comes back reverted, and its alarm with it", async () => {
      h.manager.start();
      await h.manager.arm(h.plugId, PLUG);
      h.setStatus("disconnected");
      await vi.advanceTimersByTimeAsync(20 * MIN);
      expect(raised()).toHaveLength(1);
      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: h.plugId,
        alias: "state",
        value: false,
        previous: true,
      });
      expect(h.rows()).toHaveLength(0);
      expect(resolved()).toHaveLength(1);
    });

    it("an order that left and failed is never sent again, even held before", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.throwDispatch(new Error("timeout"));
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(65_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(60 * MIN);

      expect(h.dispatches).toHaveLength(1);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([expect.stringContaining("timeout")]);
    });

    it("the row is gone before the order leaves: a crash there sends nothing twice", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      const left: number[] = [];
      const manager = revived!["equipmentManager"] as unknown as { executeOrder: unknown };
      manager.executeOrder = async () => {
        left.push(h.rows().length);
        return { success: true };
      };
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(65_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(2 * MIN);
      expect(left).toEqual([0]);
    });

    it("on time too, a gate that reports closed gets no impulse, one that says nothing does", async () => {
      h.manager.start();
      await h.manager.arm(h.gateId, PULSE);
      h.contactReports(true);
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(h.dispatches).toHaveLength(1);
      expect(h.rows()).toHaveLength(0);

      h.db.prepare("UPDATE device_data SET value = NULL WHERE key = 'contact'").run();
      await h.manager.arm(h.gateId, PULSE);
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(h.dispatches).toHaveLength(3);
    });

    it("a bridge that restarts repeats its cache: that is never the second report", async () => {
      const deviceStatus = (value: string) =>
        h.db.prepare("UPDATE devices SET status = ?").run(value);
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(30 * MIN);
      deviceStatus("offline");
      await vi.advanceTimersByTimeAsync(10_000);
      deviceStatus("online");
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(30 * MIN);

      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(1);
      expect(raised()).toHaveLength(1);
    });

    it("a gate seen closing ends the window at once", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3_000);
      h.contactReports(false);
      await vi.advanceTimersByTimeAsync(10_000);
      h.contactReports(true);
      await vi.advanceTimersByTimeAsync(3_000);

      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
    });

    it("says that the position is missing once the connection is back, and only once", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      await vi.advanceTimersByTimeAsync(3 * MIN);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(10 * MIN);
      h.setStatus("disconnected");
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(raised()).toEqual([
        expect.stringContaining("not connected"),
        expect.stringContaining("position is not confirmed"),
      ]);
    });

    it("more time on a held revert still asks the contact at the new deadline", async () => {
      h.contactReports(false);
      await outage(h.gateId, PULSE);
      h.setStatus("connected");
      await vi.advanceTimersByTimeAsync(3 * MIN);
      expect(raised()).toHaveLength(1);

      await revived!.arm(h.gateId, PULSE);
      expect(resolved()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(15 * MIN);
      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(1);
      expect(raised()).toHaveLength(2);
    });

    it("another command armed over a held revert ends its alarm", async () => {
      await outage(h.gateId, { ...PULSE, revertValue: "CLOSE" as never });
      await vi.advanceTimersByTimeAsync(3 * MIN);
      expect(raised()).toHaveLength(1);
      const orderId = h.db.prepare("SELECT id FROM device_orders WHERE key = 'command'").get() as {
        id: string;
      };
      h.realEquipments.addOrderBinding(h.gateId, orderId.id, "walk");
      await revived!.arm(h.gateId, { ...PULSE, alias: "walk" });
      expect(resolved()).toHaveLength(1);
    });

    it("revertNow() is refused while disconnected, and keeps the deadline", async () => {
      await h.manager.arm(h.plugId, PLUG);
      h.setStatus("disconnected");
      await expect(h.manager.revertNow(h.plugId, "test")).rejects.toMatchObject({
        statusCode: 503,
      });
      expect(h.dispatches).toHaveLength(1);
      expect(h.rows()).toHaveLength(1);
    });
  });

  // ── Spec 178: the ladder ─────────────────────────────────────
  //
  // The gesture the reference installation asked for, in one place: press to
  // open for a quarter of an hour, press again for half, again for a full one,
  // and once more to stop counting altogether — with the gate left where it is.

  // ── #1713: the action itself got no answer ───────────────────

  describe("#1713 — an action that got no answer is still put back", () => {
    const PULSE = { alias: "command", value: null, revertValue: null, durationMs: 10 * 60_000 };
    const PLUG = { alias: "state", value: true, revertValue: false, durationMs: 10 * 60_000 };
    const MIN = 60_000;
    let revived: TimedActionManager | null = null;

    beforeEach(() => {
      vi.useFakeTimers();
      h.manager.start();
    });
    afterEach(() => {
      revived?.stop();
      revived = null;
    });

    const values = () => h.dispatches.map((d) => d.value);
    const raised = () =>
      h.of("system.alarm.raised").map((e) => (e.type === "system.alarm.raised" ? e.message : ""));

    const alarms = () => h.of("system.alarm.raised").length - h.of("system.alarm.resolved").length;

    /** Arm without an answer, then the integration answers again. */
    async function unanswered(id: string, input: typeof PULSE | typeof PLUG, says: RegExp) {
      h.noAnswer();
      await expect(h.manager.arm(id, input)).rejects.toMatchObject({
        statusCode: 502,
        message: expect.stringMatching(says),
      });
      h.heal();
      h.dispatches.length = 0;
    }
    const PUT_BACK = /^No answer .* It will be put back at the deadline$/;

    it("a switch goes off at the deadline, across a restart too", async () => {
      await unanswered(h.plugId, PLUG, PUT_BACK);
      expect(h.of("equipment.timed_action.armed")).toHaveLength(1);
      h.manager.stop();
      revived = h.newManager();
      revived.start();
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(values()).toEqual([false]);
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
    });

    it("an order that certainly failed arms nothing", async () => {
      h.failDispatch("refused");
      await expect(h.manager.arm(h.plugId, PLUG)).rejects.toThrow("could not be sent");
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
    });

    it.each(["open", "closed"])(
      "an impulse is never followed by another, a contact says %s: an alarm asks to check",
      async (contact) => {
        h.contactReports(contact === "closed");
        await unanswered(h.gateId, PULSE, /It will not be put back, check it$/);
        expect(h.rows()).toHaveLength(0);
        expect(raised()).toEqual([expect.stringContaining("got no answer from Portail")]);
        await vi.advanceTimersByTimeAsync(60 * MIN);
        expect(values()).toEqual([]);

        // Pressed again and answered: the alarm ends.
        await h.manager.arm(h.gateId, PULSE);
        expect(alarms()).toBe(0);
      },
    );

    it("pressing again sends the action again, and the answer makes it ordinary", async () => {
      await unanswered(h.plugId, PLUG, PUT_BACK);
      await h.manager.arm(h.plugId, PLUG);
      expect(values()).toEqual([true]);
      // Answered now: the next press is a request for more time (rule 3).
      await h.manager.arm(h.plugId, PLUG);
      expect(values()).toEqual([true]);
    });

    it("a guarded equipment is not moved again by a press that asked no confirmation", async () => {
      h.realEquipments.update(h.plugId, { requireConfirmation: true });
      await unanswered(h.plugId, PLUG, PUT_BACK);
      await h.manager.arm(h.plugId, PLUG);
      expect(values()).toEqual([]);
    });

    it("a plug that repeats 'off' keeps its deadline until it was seen on", async () => {
      const reports = (value: boolean) =>
        h.eventBus.emit({
          type: "equipment.data.changed",
          equipmentId: h.plugId,
          alias: "state",
          value,
          previous: null,
        } as never);
      await unanswered(h.plugId, PLUG, PUT_BACK);
      reports(false);
      expect(h.rows()).toHaveLength(1);
      reports(true);
      expect(h.rows()).toHaveLength(1);
      // Seen on: "off" is now somebody's hand (rule 2).
      reports(false);
      expect(h.rows()).toHaveLength(0);
      expect(values()).toEqual([]);
    });

    it("a press or a cancel while a revert or a retry waits sends nothing", async () => {
      await h.manager.arm(h.gateId, PULSE);
      h.dispatches.length = 0;
      let press: Promise<unknown> | undefined;
      h.noAnswer(async () => {
        press = expect(h.manager.arm(h.gateId, PULSE)).rejects.toMatchObject({ statusCode: 409 });
        await press;
      });
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(press).toBeDefined();
      await press;
      expect(h.dispatches).toHaveLength(1);

      h.heal();
      await unanswered(h.plugId, PLUG, PUT_BACK);
      h.noAnswer(async () => {
        await expect(h.manager.revertNow(h.plugId, "cancel")).rejects.toMatchObject({
          statusCode: 409,
        });
      });
      await expect(h.manager.arm(h.plugId, PLUG)).rejects.toThrow(PUT_BACK);
      expect(values()).toEqual([true]);
    });

    it("a second press during the wait sends nothing", async () => {
      h.noAnswer(async () => {
        await expect(h.manager.arm(h.gateId, PULSE)).rejects.toMatchObject({ statusCode: 409 });
      });
      await expect(h.manager.arm(h.gateId, PULSE)).rejects.toThrow("No answer");
      expect(h.dispatches).toHaveLength(1);
    });

    it("a deadline that falls while a new action is on its way waits for it", async () => {
      await h.manager.arm(h.plugId, PLUG);
      await vi.advanceTimersByTimeAsync(9.5 * MIN);
      h.dispatches.length = 0;
      const BRIEF = { ...PLUG, value: false, revertValue: true };
      h.noAnswer(() => vi.advanceTimersByTimeAsync(MIN).then(() => {}));
      await expect(h.manager.arm(h.plugId, BRIEF)).rejects.toThrow(PUT_BACK);
      expect(values()).toEqual([false]);
      h.heal();
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(values()).toEqual([false, true]);

      // The new action certainly failed: the older window still ends.
      await h.manager.arm(h.plugId, PLUG);
      await vi.advanceTimersByTimeAsync(9.5 * MIN);
      h.dispatches.length = 0;
      h.failDispatch("refused", () => vi.advanceTimersByTimeAsync(MIN).then(() => {}));
      await expect(h.manager.arm(h.plugId, BRIEF)).rejects.toThrow("could not be sent");
      h.heal();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(values()).toEqual([false, false]);
      expect(h.rows()).toHaveLength(0);
    });

    it("an equipment removed during the wait has nothing to put back", async () => {
      h.noAnswer(async () => {
        h.realEquipments.delete(h.plugId);
      });
      await expect(h.manager.arm(h.plugId, PLUG)).rejects.toMatchObject({ statusCode: 502 });
      expect(h.rows()).toHaveLength(0);
      expect(raised()).toEqual([]);
    });
  });

  describe("spec 178 — pressing again asks for longer, then gives up", () => {
    const LADDER = [15 * 60_000, 30 * 60_000, 60 * 60_000];

    /** Put the ladder on the equipment, which is where the view reads it. */
    const configure = (h: ReturnType<typeof buildHarness>, steps = LADDER) => {
      h.realEquipments.update(h.gateId, {
        timedCommand: {
          alias: "command",
          value: "OPEN",
          revertValue: "CLOSE",
          durationMs: steps[0],
          durationStepsMs: steps,
        },
      });
    };

    it("first press acts and arms the first rung", async () => {
      configure(h);
      const armed = await h.manager.armConfigured(h.gateId, { kind: "manual", userId: "u1" });

      expect(h.dispatches).toHaveLength(1);
      expect(armed!.stepIndex).toBe(0);
      expect(armed!.nextDurationMs).toBe(30 * 60_000);
      const left = new Date(armed!.expiresAt).getTime() - Date.now();
      expect(left).toBeGreaterThan(14 * 60_000);
      expect(left).toBeLessThanOrEqual(15 * 60_000);
    });

    it("climbs to the rung above, dispatching nothing", async () => {
      configure(h);
      const first = await h.manager.armConfigured(h.gateId);
      const second = await h.manager.armConfigured(h.gateId);

      expect(h.dispatches).toHaveLength(1); // still just the opening
      expect(second!.stepIndex).toBe(1);
      expect(second!.nextDurationMs).toBe(60 * 60_000);
      // FR-3 — counted from now, and it is still ONE window.
      const left = new Date(second!.expiresAt).getTime() - Date.now();
      expect(left).toBeGreaterThan(29 * 60_000);
      expect(left).toBeLessThanOrEqual(30 * 60_000);
      expect(second!.armedAt).toBe(first!.armedAt);

      const third = await h.manager.armConfigured(h.gateId);
      expect(third!.stepIndex).toBe(2);
      expect(third!.nextDurationMs).toBeNull(); // the next press is the way out
      expect(h.dispatches).toHaveLength(1);
    });

    it("gives the deadline up past the top rung, leaving the gate open", async () => {
      configure(h);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId);
      const off = await h.manager.armConfigured(h.gateId);

      // FR-4 — the whole point: no revert goes out. A gate that closed itself
      // here would be the opposite of what the press asked for.
      expect(off).toBeNull();
      expect(h.dispatches).toHaveLength(1);
      expect(h.rows()).toHaveLength(0);
      expect(h.manager.getFor(h.gateId)).toBeNull();
      expect(h.of("equipment.timed_action.disarmed")).toHaveLength(1);
      expect(h.of("equipment.timed_action.reverted")).toHaveLength(0);
    });

    it("keeps extending for ever without a ladder (spec 174 rule 3)", async () => {
      // The retro-compat pin: every installation that never declares a ladder.
      const a = await h.manager.arm(h.gateId, ARM);
      const b = await h.manager.arm(h.gateId, ARM);
      const c = await h.manager.arm(h.gateId, ARM);

      expect(h.dispatches).toHaveLength(1);
      expect([a, b, c].every((x) => x !== null)).toBe(true);
      expect(b!.stepIndex).toBe(0);
      expect(c!.armedAt).toBe(a!.armedAt);
      expect(new Date(c!.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    });

    it("remembers the rung across a restart", async () => {
      configure(h);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId); // top rung

      h.manager.stop();
      h.manager.start();

      // Read the rung straight from the row, and blank the length the fallback
      // could otherwise reconstruct it from: without the persisted index this
      // assertion is the only thing standing between a give-up press and
      // another hour of open gate.
      const row = h.db
        .prepare("SELECT step_index FROM timed_actions WHERE equipment_id = ?")
        .get(h.gateId) as { step_index: number };
      expect(row.step_index).toBe(2);

      expect(h.manager.getFor(h.gateId)?.stepIndex).toBe(2);
      expect(await h.manager.armConfigured(h.gateId)).toBeNull();
      expect(h.dispatches).toHaveLength(1);
    });

    it("refuses a ladder whose rungs are out of range, wherever it came from", async () => {
      // The PUT route validates a ladder it is handed, but a row can reach the
      // database another way: a backup restored from another instance, a
      // hand-edited column. A [500 ms, 1 s] ladder armed a window that expired
      // half a second later — the gate opening and closing itself, silently.
      await expect(
        h.manager.arm(h.gateId, { ...ARM, durationStepsMs: [500, 1_000] }),
      ).rejects.toThrow(/Duration must be/);
      expect(h.dispatches).toHaveLength(0);
      expect(h.rows()).toHaveLength(0);
    });

    it("keeps the published rung inside the ladder it belongs to", async () => {
      // `resolveStep` answers `steps.length` past the top, which `nextStep`
      // needs; publishing it would tell a client "step 3 of 2".
      configure(h);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId); // 30 min

      configure(h, [5 * 60_000, 10 * 60_000]); // both rungs shorter than the window
      const view = h.manager.getFor(h.gateId);
      expect(view?.stepIndex).toBe(1);
      expect(view?.nextDurationMs).toBeNull();
    });

    it("re-places a window when the ladder changed under it (FR-6)", async () => {
      configure(h);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId); // 30 min, rung 2 of 3

      configure(h, [10 * 60_000, 20 * 60_000, 40 * 60_000]);
      // The 30-minute window is no rung of the new ladder; it sits on the
      // shortest one that is not shorter than itself.
      expect(h.manager.getFor(h.gateId)?.stepIndex).toBe(2);
      expect(h.manager.getFor(h.gateId)?.nextDurationMs).toBeNull();
    });

    it("falls back to extending when the ladder is cleared under a window", async () => {
      configure(h);
      await h.manager.armConfigured(h.gateId);
      h.realEquipments.update(h.gateId, {
        timedCommand: {
          alias: "command",
          value: "OPEN",
          revertValue: "CLOSE",
          durationMs: 15 * 60_000,
        },
      });

      const again = await h.manager.armConfigured(h.gateId);
      expect(again).not.toBeNull();
      expect(again!.nextDurationMs).toBe(15 * 60_000);
      expect(h.dispatches).toHaveLength(1);
    });

    it("still reverts at the deadline, whatever rung it is on", async () => {
      vi.useFakeTimers();
      configure(h);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId); // 30 min

      await vi.advanceTimersByTimeAsync(30 * 60_000 + 100);
      expect(h.dispatches).toHaveLength(2);
      expect(h.dispatches[1].value).toBe("CLOSE");
      expect(h.of("equipment.timed_action.reverted")).toHaveLength(1);
    });

    it("still disarms on a hand-revert mid-ladder (spec 174 rule 2)", async () => {
      h.manager.start(); // rule 2 listens on the bus, which start() subscribes to
      configure(h);
      await h.manager.armConfigured(h.gateId);
      await h.manager.armConfigured(h.gateId);

      h.eventBus.emit({
        type: "equipment.data.changed",
        equipmentId: h.gateId,
        alias: "command",
        value: "CLOSE",
      } as never);

      expect(h.manager.getFor(h.gateId)).toBeNull();
      expect(h.dispatches).toHaveLength(1);
    });
  });

  // ── The payload ──────────────────────────────────────────────

  describe("the equipment payload", () => {
    it("carries the deadline standing on it, and nothing when none does", async () => {
      h.realEquipments.registerTimedActionProvider((id) => h.manager.getFor(id));

      expect(h.realEquipments.getByIdWithDetails(h.gateId)?.timedAction).toBeUndefined();
      await h.manager.arm(h.gateId, ARM);

      const detailed = h.realEquipments.getByIdWithDetails(h.gateId);
      expect(detailed?.timedAction?.revertValue).toBe("CLOSE");
      expect(typeof detailed?.timedAction?.expiresAt).toBe("string");
      expect(h.realEquipments.getAllWithDetails()[0].timedAction?.alias).toBe("command");
    });

    it("survives a provider that throws", () => {
      h.realEquipments.registerTimedActionProvider(() => {
        throw new Error("boom");
      });
      expect(() => h.realEquipments.getAllWithDetails()).not.toThrow();
    });
  });
});
