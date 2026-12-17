import pino from "pino";
import { Writable } from "node:stream";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { createSocket, type Socket } from "node:dgram";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MatterBridgeManager, MATTER_ENABLED_SETTING } from "./matter-bridge-manager.js";
import {
  createMatterHarness,
  loose,
  silentLogger,
  waitFor,
  type MatterHarness,
} from "../test-helpers/matter.js";

// Spec 236 — the bridge against a real matter.js ServerNode (temporary storage,
// ephemeral port) and the real equipment manager, MQTT simulated.

let h: MatterHarness;
let dir: string;
let shadow: boolean;
let managers: MatterBridgeManager[];
const instanceId = randomUUID();

function newManager(
  overrides: { port?: number; logger?: typeof silentLogger } = {},
): MatterBridgeManager {
  const manager = new MatterBridgeManager({
    eventBus: h.bus,
    settingsManager: h.settings,
    equipmentManager: h.equipments,
    store: h.store,
    logger: overrides.logger ?? silentLogger,
    instanceId,
    port: overrides.port ?? 0,
    storageDir: dir,
    isShadow: () => shadow,
  });
  managers.push(manager);
  return manager;
}

async function startedBridge(): Promise<MatterBridgeManager> {
  h.settings.set(MATTER_ENABLED_SETTING, "true");
  const manager = newManager();
  await manager.init();
  await manager.whenIdle(); // the start is not awaited by init()
  return manager;
}

const expose = (id: string, voiceName: string | null = null) =>
  h.store.set(id, { exposed: true, voiceName });
const attributes = (manager: MatterBridgeManager, id: string) => {
  const endpoint = manager.getEndpoint(id);
  if (!endpoint) throw new Error("no endpoint");
  return endpoint.state as unknown as {
    onOff: { onOff: boolean };
    windowCovering: { currentPositionLiftPercent100ths: number | null };
    bridgedDeviceBasicInformation: { nodeLabel: string; reachable: boolean };
  };
};

beforeEach(() => {
  h = createMatterHarness();
  dir = mkdtempSync(join(tmpdir(), "sowel-matter-mgr-"));
  shadow = false;
  managers = [];
});
afterEach(async () => {
  for (const m of managers) await m.stop();
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("matter-bridge-manager: lifecycle", () => {
  // matter.js is built for stand-alone programs: left alone it traps the signals Sowel's
  // shutdown depends on and the errors Sowel handles itself. First in the file, so the
  // library is loaded here and not by an earlier test.
  it("loading and starting matter.js adds no process signal or error listener", async () => {
    const events = ["SIGINT", "SIGTERM", "uncaughtExceptionMonitor", "unhandledRejection"] as const;
    const counts = () => events.map((e) => process.listenerCount(e));
    const before = counts();
    const manager = await startedBridge();
    expect(manager.getStatus().state).toBe("waiting_pairing");
    expect(counts()).toEqual(before);
  });

  it("is off by default: no node, state disabled, nothing listening", async () => {
    const manager = newManager();
    await manager.init();
    expect(manager.getStatus()).toMatchObject({
      enabled: false,
      state: "disabled",
      exposedCount: 0,
    });
    expect(manager.getStatus().pairing).toBeUndefined();
  });

  it("counts the exposed equipments while the bridge is off, and says so when one is added", async () => {
    const light = h.seedLight("Lampe");
    const manager = newManager();
    await manager.init();
    expect(manager.getStatus()).toMatchObject({ state: "disabled", exposedCount: 0 });
    expose(light.equipmentId);
    await manager.whenIdle();
    expect(manager.getStatus()).toMatchObject({ state: "disabled", exposedCount: 1 });
    const published = h.events.filter((e) => e.type === "matter.status.changed");
    expect(published.at(-1)).toMatchObject({ status: { exposedCount: 1 } });
  });

  it("never puts the pairing codes on the event bus", async () => {
    const manager = newManager();
    await manager.init();
    const status = await manager.setEnabled(true);
    const pairing = status.pairing!;
    const published = h.events.filter((e) => e.type === "matter.status.changed");
    expect(published.length).toBeGreaterThan(0);
    const wire = JSON.stringify(h.events);
    expect(wire).not.toContain(pairing.manualPairingCode);
    expect(wire).not.toContain(pairing.qrPairingCode);
    expect(wire).not.toContain("<svg");
    for (const e of published) expect(e).not.toHaveProperty("status.pairing");
    await manager.setEnabled(false);
  });

  it("init() does not wait for the node: the status reads starting, then the result", async () => {
    h.settings.set(MATTER_ENABLED_SETTING, "true");
    const manager = newManager();
    await manager.init();
    expect(manager.getStatus().state).toBe("starting");
    await manager.whenIdle();
    expect(manager.getStatus().state).toBe("waiting_pairing");
  });

  it("turning it on starts the node and shows the pairing codes and a QR", async () => {
    const manager = newManager();
    await manager.init();
    const status = await manager.setEnabled(true);
    expect(status.state).toBe("waiting_pairing");
    expect(status.pairing?.manualPairingCode).toMatch(/^\d{11}$/);
    expect(status.pairing?.qrPairingCode.startsWith("MT:")).toBe(true);
    expect(status.pairing?.qrSvg.startsWith("<svg")).toBe(true);
    expect(h.settings.get(MATTER_ENABLED_SETTING)).toBe("true");
    expect(h.events.some((e) => e.type === "matter.status.changed")).toBe(true);
    const off = await manager.setEnabled(false);
    expect(off.state).toBe("disabled");
    expect(h.settings.get(MATTER_ENABLED_SETTING)).toBe("false");
  });

  it("never writes the pairing codes to the log, at start or on the window refresh", async () => {
    let output = "";
    const logger = pino(
      { level: "debug" },
      new Writable({
        write(chunk, _enc, cb) {
          output += String(chunk);
          cb();
        },
      }),
    );
    const manager = newManager({ logger });
    await manager.init();
    const status = await manager.setEnabled(true);
    const node = (
      manager as unknown as {
        node: {
          state: { commissioning: { passcode: number } };
          act(
            fn: (agent: { commissioning: { enterCommissionableMode(): unknown } }) => unknown,
          ): Promise<unknown>;
        };
      }
    ).node;
    const secrets = [
      status.pairing?.manualPairingCode,
      status.pairing?.qrPairingCode,
      String(node.state.commissioning.passcode),
    ];
    expect(secrets.every((v) => typeof v === "string" && v.length > 5)).toBe(true);
    // The refresh that runs every 12 hours while nobody has paired.
    await node.act((agent) => agent.commissioning.enterCommissionableMode());
    expect(output).toContain("Matter bridge started");
    for (const secret of secrets) expect(output).not.toContain(secret);
    expect(output).not.toMatch(/uncommissioned|manual pairing code|QR code/i);
  });

  it("shadow mode never creates a node, whatever the setting", async () => {
    shadow = true;
    h.settings.set(MATTER_ENABLED_SETTING, "true");
    const manager = newManager();
    await manager.init();
    expect(manager.getStatus()).toMatchObject({
      enabled: true,
      state: "disabled",
      shadowMode: true,
    });
    await manager.setEnabled(true);
    expect((manager as unknown as { node?: unknown }).node).toBeUndefined();
  });

  it("a port already in use gives state error naming the port, and nothing throws", async () => {
    const taken: Socket = createSocket("udp6");
    await new Promise<void>((resolve) => taken.bind(45540, "::", resolve));
    try {
      h.settings.set(MATTER_ENABLED_SETTING, "true");
      const manager = newManager({ port: 45540 });
      await expect(manager.init()).resolves.toBeUndefined();
      await manager.whenIdle();
      const status = manager.getStatus();
      expect(status.state).toBe("error");
      expect(status.error).toContain("45540");
    } finally {
      taken.close();
    }
  });

  it("restarting on the same storage keeps the endpoint number and the passcode", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const first = await startedBridge();
    const number = first.endpointNumber(light.equipmentId);
    const codes = first.getStatus().pairing?.manualPairingCode;
    expect(number).toBeGreaterThan(0);
    await first.stop();

    const second = newManager();
    await second.init();
    await second.whenIdle();
    expect(second.endpointNumber(light.equipmentId)).toBe(number);
    expect(second.getStatus().pairing?.manualPairingCode).toBe(codes);
  });

  it("a reset erases the node, draws new codes, keeps the exposures and waits for pairing", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId, "Chambre");
    const manager = await startedBridge();
    const before = manager.getStatus().pairing?.manualPairingCode;
    const node = (
      manager as unknown as {
        node: { erase: () => Promise<void>; lifecycle: { isOnline: boolean } };
      }
    ).node;
    // erase() restarts a node that is online: the old code must not be advertised again.
    const onlineAtErase: boolean[] = [];
    const realErase = node.erase.bind(node);
    const erase = vi.spyOn(node, "erase").mockImplementation(async () => {
      onlineAtErase.push(node.lifecycle.isOnline);
      await realErase();
    });

    const status = await manager.reset();
    expect(erase).toHaveBeenCalledTimes(1);
    expect(onlineAtErase).toEqual([false]);
    expect(status.state).toBe("waiting_pairing");
    expect(status.pairing?.manualPairingCode).not.toBe(before);
    expect(status.exposedCount).toBe(1);
    expect(h.store.view(light.equipmentId)).toMatchObject({ exposed: true, voiceName: "Chambre" });
  });
});

describe("matter-bridge-manager: endpoints and state", () => {
  it("exposes only the equipments the admin chose, under their effective name", async () => {
    const shown = h.seedLight("Lampe");
    const hidden = h.seedLight("Cachée");
    expose(shown.equipmentId, "Ma chambre");
    const manager = await startedBridge();
    expect(manager.getEndpoint(shown.equipmentId)).toBeDefined();
    expect(manager.getEndpoint(hidden.equipmentId)).toBeUndefined();
    expect(attributes(manager, shown.equipmentId).bridgedDeviceBasicInformation.nodeLabel).toBe(
      "Ma chambre",
    );
  });

  it("starts from the equipment's current state without sending any order", async () => {
    const light = h.seedLight("Lampe", { state: true });
    expose(light.equipmentId);
    const manager = await startedBridge();
    expect(attributes(manager, light.equipmentId).onOff.onOff).toBe(true);
    expect(h.mqtt).toEqual([]);
  });

  it("follows a state report (the wall button) and sends zero orders", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    h.pushData("Lampe", { state: true });
    await waitFor(() => attributes(manager, light.equipmentId).onOff.onOff === true);
    h.pushData("Lampe", { state: false });
    await waitFor(() => attributes(manager, light.equipmentId).onOff.onOff === false);
    expect(h.mqtt).toEqual([]);
  });

  it("puts the attribute back when Matter Off was accepted but Sowel still reports the lamp on", async () => {
    const light = h.seedLight("Lampe", { state: true });
    expose(light.equipmentId);
    const manager = await startedBridge();
    expect(attributes(manager, light.equipmentId).onOff.onOff).toBe(true);
    await loose(manager.getEndpoint(light.equipmentId)).act((agent) => agent.onOff.off());
    expect(attributes(manager, light.equipmentId).onOff.onOff).toBe(false);
    // No state report came: the lamp is still on in Sowel, and an event says so again.
    h.bus.emit({
      type: "equipment.data.changed",
      equipmentId: light.equipmentId,
      alias: "state",
      value: true,
      previous: true,
    });
    await waitFor(() => attributes(manager, light.equipmentId).onOff.onOff === true);
  });

  it("ignores reports of readings Matter does not show, without reading the equipment", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    const read = vi.spyOn(h.equipments, "getByIdWithDetails");
    h.bus.emit({
      type: "equipment.data.changed",
      equipmentId: light.equipmentId,
      alias: "linkquality",
      value: 80,
      previous: 90,
    });
    await manager.whenIdle();
    expect(read).not.toHaveBeenCalled();
    h.bus.emit({
      type: "equipment.data.changed",
      equipmentId: light.equipmentId,
      alias: "state",
      value: true,
      previous: false,
    });
    await manager.whenIdle();
    expect(read).toHaveBeenCalled();
  });

  it("does not write the attribute again when the same value is reported twice", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    const endpoint = manager.getEndpoint(light.equipmentId)!;
    const set = vi.spyOn(endpoint, "set");
    h.pushData("Lampe", { state: true });
    await waitFor(() => set.mock.calls.length >= 1);
    await manager.whenIdle();
    const writes = set.mock.calls.length;
    h.pushData("Lampe", { state: true });
    await manager.whenIdle();
    await new Promise((r) => setTimeout(r, 50));
    await manager.whenIdle();
    expect(set.mock.calls.length).toBe(writes);
  });

  it("a Solite light On sends the same alias and value as the tile, untouched, to the box", async () => {
    const light = h.seedLight("Lampe du garage");
    h.makeAnnex(light.equipmentId);
    expose(light.equipmentId);
    const manager = await startedBridge();
    await loose(manager.getEndpoint(light.equipmentId)).act((agent) => agent.onOff.on());
    // The UI's toggle sends alias `state` and the string "ON" for a boolean `state` order.
    expect(h.annexOrders).toEqual([
      { equipmentId: light.equipmentId, alias: "state", value: "ON" },
    ]);
    expect(h.mqtt).toEqual([]);
  });

  it("follows a shutter position and a gate state, zero orders", async () => {
    const shutter = h.seedShutter("Volet", { position: 100 });
    const portail = h.seedGate("Portail", { contact: true });
    expose(shutter.equipmentId);
    expose(portail.equipmentId);
    const manager = await startedBridge();
    expect(
      attributes(manager, shutter.equipmentId).windowCovering.currentPositionLiftPercent100ths,
    ).toBe(0);
    expect(
      attributes(manager, portail.equipmentId).windowCovering.currentPositionLiftPercent100ths,
    ).toBe(10000);

    h.pushData("Volet", { position: 25 });
    await waitFor(
      () =>
        attributes(manager, shutter.equipmentId).windowCovering.currentPositionLiftPercent100ths ===
        7500,
    );
    h.pushData("Portail", { contact: false });
    await waitFor(
      () =>
        attributes(manager, portail.equipmentId).windowCovering.currentPositionLiftPercent100ths ===
        0,
    );
    expect(h.mqtt).toEqual([]);
  });

  it("a gate that has just been commanded reads unknown (null) until its sensor answers", async () => {
    const portail = h.seedGate("Portail", { contact: true });
    expose(portail.equipmentId);
    const manager = await startedBridge();
    await loose(manager.getEndpoint(portail.equipmentId)).act((agent) =>
      agent.windowCovering.upOrOpen(),
    );
    await waitFor(
      () =>
        attributes(manager, portail.equipmentId).windowCovering.currentPositionLiftPercent100ths ===
        null,
    );
    expect(h.mqtt).toHaveLength(1);
  });

  it("marks the device unreachable when it goes offline, and reachable when it is back; zero orders", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    expect(attributes(manager, light.equipmentId).bridgedDeviceBasicInformation.reachable).toBe(
      true,
    );
    h.setAvailability("Lampe", false);
    await waitFor(
      () =>
        attributes(manager, light.equipmentId).bridgedDeviceBasicInformation.reachable === false,
    );
    h.setAvailability("Lampe", true);
    await waitFor(
      () => attributes(manager, light.equipmentId).bridgedDeviceBasicInformation.reachable === true,
    );
    expect(h.mqtt).toEqual([]);
  });

  it("renaming the equipment or its voice name updates the label on the same endpoint", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    const endpoint = manager.getEndpoint(light.equipmentId);
    const number = manager.endpointNumber(light.equipmentId);

    h.equipments.update(light.equipmentId, { name: "Lampe du salon" });
    await waitFor(
      () =>
        attributes(manager, light.equipmentId).bridgedDeviceBasicInformation.nodeLabel ===
        "Lampe du salon",
    );
    h.store.set(light.equipmentId, { exposed: true, voiceName: "Salon" });
    await waitFor(
      () =>
        attributes(manager, light.equipmentId).bridgedDeviceBasicInformation.nodeLabel === "Salon",
    );
    expect(manager.getEndpoint(light.equipmentId)).toBe(endpoint);
    expect(manager.endpointNumber(light.equipmentId)).toBe(number);
    expect(manager.getStatus().exposedCount).toBe(1);
  });

  it("hiding an equipment closes its endpoint at once; exposing it again brings the same number back", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    const number = manager.endpointNumber(light.equipmentId);
    h.store.set(light.equipmentId, { exposed: false, voiceName: null });
    await manager.whenIdle();
    expect(manager.getEndpoint(light.equipmentId)).toBeUndefined();
    expect(manager.getStatus().exposedCount).toBe(0);
    expose(light.equipmentId);
    await manager.whenIdle();
    expect(manager.endpointNumber(light.equipmentId)).toBe(number);
  });

  it("deleting the equipment closes the endpoint and the row goes with it", async () => {
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    const manager = await startedBridge();
    h.equipments.delete(light.equipmentId);
    await manager.whenIdle();
    expect(manager.getEndpoint(light.equipmentId)).toBeUndefined();
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM matter_exposures").get()).toEqual({ n: 0 });
  });

  it("an equipment whose Solite box is detached disappears from the bridge, and its row with it", async () => {
    const light = h.seedLight("Lampe du garage");
    h.makeAnnex(light.equipmentId);
    expose(light.equipmentId);
    const manager = await startedBridge();
    expect(manager.getEndpoint(light.equipmentId)).toBeDefined();
    // What the annex mirror does on a detach: the row goes, then the event.
    h.db.prepare("DELETE FROM equipments WHERE id = ?").run(light.equipmentId);
    h.bus.emit({
      type: "equipment.removed",
      equipmentId: light.equipmentId,
      equipmentName: "Lampe du garage",
      zoneId: h.zoneId,
    });
    await manager.whenIdle();
    expect(manager.getEndpoint(light.equipmentId)).toBeUndefined();
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM matter_exposures").get()).toEqual({ n: 0 });
  });

  it("an equipment disabled or turned into an ineligible type loses its endpoint but keeps its row", async () => {
    const light = h.seedLight("Lampe");
    const plug = h.seedLight("Prise", { type: "switch" });
    expose(light.equipmentId);
    expose(plug.equipmentId);
    const manager = await startedBridge();

    h.equipments.update(light.equipmentId, { enabled: false });
    await manager.whenIdle();
    expect(manager.getEndpoint(light.equipmentId)).toBeUndefined();
    h.equipments.update(plug.equipmentId, { type: "sensor" });
    await manager.whenIdle();
    expect(manager.getEndpoint(plug.equipmentId)).toBeUndefined();
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM matter_exposures").get()).toEqual({ n: 2 });

    h.equipments.update(light.equipmentId, { enabled: true });
    await manager.whenIdle();
    expect(manager.getEndpoint(light.equipmentId)).toBeDefined();
  });

  it("exposing an equipment at runtime adds its endpoint without restarting the bridge", async () => {
    const manager = await startedBridge();
    const light = h.seedLight("Lampe");
    expose(light.equipmentId);
    await manager.whenIdle();
    expect(manager.getEndpoint(light.equipmentId)).toBeDefined();
    expect(manager.getStatus().exposedCount).toBe(1);
  });
});
