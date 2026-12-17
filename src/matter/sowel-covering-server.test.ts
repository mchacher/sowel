import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import {
  createMatterHarness,
  loose,
  startTestNode,
  type MatterHarness,
  type SeededEquipment,
  type TestNode,
} from "../test-helpers/matter.js";

// Spec 236 FR6/FR7 — shutters, awnings and the gate against real matter.js
// endpoints, MQTT simulated. A gate impulse is a message on `<device>/set`.

let nodeBox: TestNode;
let h: MatterHarness;
let bridged: Awaited<ReturnType<TestNode["addEndpoint"]>> | undefined;

beforeAll(async () => {
  nodeBox = await startTestNode();
});
afterAll(async () => {
  await nodeBox.close();
});
afterEach(async () => {
  await bridged?.endpoint.close();
  bridged = undefined;
  h?.close();
});

async function shutter(opts: Parameters<MatterHarness["seedShutter"]>[1] = {}) {
  h = createMatterHarness();
  const eq = h.seedShutter("Volet", opts);
  const positionAware = opts.position !== "none" || !!opts.positionOrder;
  bridged = await nodeBox.addEndpoint(h, {
    equipmentId: eq.equipmentId,
    type: opts.type ?? "shutter",
    label: "Volet",
    positionAware,
    state: { kind: "lift", percent100ths: null },
  });
  return eq;
}

async function gate(
  opts: Parameters<MatterHarness["seedGate"]>[1] = {},
  confirm = false,
): Promise<SeededEquipment> {
  h = createMatterHarness();
  const eq = h.seedGate("Portail", opts);
  if (confirm) h.equipments.update(eq.equipmentId, { requireConfirmation: true });
  bridged = await nodeBox.addEndpoint(h, {
    equipmentId: eq.equipmentId,
    type: "gate",
    label: "Portail",
    positionAware: true,
    state: { kind: "lift", percent100ths: null },
  });
  return eq;
}

// Matter's "Failure" status code: a refusal must answer it, not just reject.
const FAILURE = 1;
const act = (fn: (agent: any) => unknown) => loose(bridged!.endpoint).act(fn);
const open = () => act((a) => a.windowCovering.upOrOpen());
const close = () => act((a) => a.windowCovering.downOrClose());
const stop = () => act((a) => a.windowCovering.stopMotion());
const goTo = (p: number) =>
  act((a) => a.windowCovering.goToLiftPercentage({ liftPercent100thsValue: p }));
const sent = () => h.mqtt.map((m) => m.payload);
const attr = () => loose(bridged!.endpoint).state.windowCovering as Record<string, unknown>;

describe("sowel-covering-server: shutter and awning", () => {
  it("Open, Close and Stop each send one order", async () => {
    await shutter({ position: 40 });
    await open();
    await close();
    await stop();
    expect(sent()).toEqual([{ state: "OPEN" }, { state: "CLOSE" }, { state: "STOP" }]);
  });

  it("go to 50 % with a position order sends position 50 and does not move the current position", async () => {
    await shutter({ position: 20, positionOrder: true });
    await bridged!.mirror({ kind: "lift", percent100ths: 8000 });
    await goTo(5000);
    expect(sent()).toEqual([{ position: 50 }]);
    // Only a report from Sowel moves the current position; the target is what was asked.
    expect(attr().currentPositionLiftPercent100ths).toBe(8000);
    expect(attr().targetPositionLiftPercent100ths).toBe(5000);
  });

  it("go to 50 % without a position order is refused; 0 % opens and 100 % closes", async () => {
    await shutter({ position: 20 });
    await expect(goTo(5000)).rejects.toMatchObject({ code: FAILURE });
    expect(h.mqtt).toEqual([]);
    await goTo(0);
    await goTo(10000);
    expect(sent()).toEqual([{ state: "OPEN" }, { state: "CLOSE" }]);
  });

  it("Stop is refused when the move order offers no STOP", async () => {
    await shutter({ position: 20, moveValues: ["OPEN", "CLOSE"] });
    await expect(stop()).rejects.toMatchObject({ code: FAILURE });
    expect(h.mqtt).toEqual([]);
  });

  it("the default handler is never used: the current position does not jump to the target", async () => {
    await shutter({ position: 20 });
    await bridged!.mirror({ kind: "lift", percent100ths: 8000 });
    await close();
    expect(attr().currentPositionLiftPercent100ths).toBe(8000);
    expect(attr().targetPositionLiftPercent100ths).toBe(10000);
  });

  it("a shutter without any position keeps an unknown (null) current position", async () => {
    await shutter({ position: "none" });
    await open();
    expect(sent()).toEqual([{ state: "OPEN" }]);
    expect(attr().currentPositionLiftPercent100ths ?? null).toBeNull();
  });

  it("an awning is driven like a shutter", async () => {
    await shutter({ type: "awning", position: 0 });
    await open();
    expect(sent()).toEqual([{ state: "OPEN" }]);
  });

  it("a failed order answers a failure", async () => {
    await shutter({ position: 20 });
    h.failMqtt.on = true;
    await expect(open()).rejects.toMatchObject({ code: FAILURE });
  });

  it("mirroring Sowel's position sends nothing", async () => {
    await shutter({ position: 20 });
    await bridged!.mirror({ kind: "lift", percent100ths: 2500 });
    expect(attr().currentPositionLiftPercent100ths).toBe(2500);
    expect(h.mqtt).toEqual([]);
  });
});

describe("sowel-covering-server: gate", () => {
  it("closed gate + Open: exactly one impulse", async () => {
    await gate({ contact: true });
    await open();
    expect(h.mqtt).toEqual([{ topic: "zigbee2mqtt/Portail/set", payload: { command: "pulse" } }]);
  });

  it("open gate + Open, twice: zero impulses and the command succeeds", async () => {
    await gate({ contact: false });
    await open();
    await open();
    expect(h.mqtt).toEqual([]);
  });

  it("two Open in a row on a closed gate send at most one impulse (the second sees the gate moving)", async () => {
    await gate({ contact: true });
    await open();
    await expect(open()).rejects.toMatchObject({ code: FAILURE });
    expect(h.mqtt).toHaveLength(1);
  });

  it("two concurrent Open on a closed gate send exactly one impulse", async () => {
    await gate({ contact: true });
    const results = await Promise.allSettled([open(), open()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(h.mqtt).toHaveLength(1);
  });

  describe("in-flight guard", () => {
    afterEach(() => vi.useRealTimers());

    it("a second Open after a data change that is not the reed moving is refused with a Failure", async () => {
      await gate({ contact: true });
      await open();
      // The core's pending "unknown" is cleared by any binding update; the reed has not moved.
      h.pushData("Portail", { contact: true });
      await expect(open()).rejects.toMatchObject({ code: FAILURE });
      expect(h.mqtt).toHaveLength(1);
    });

    it("a Close 5 s after an Open is refused although the reed already reports open", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      await gate({ contact: true });
      await open();
      // The gate left its stop: the reed flips, but the travel has just begun.
      vi.setSystemTime(Date.now() + 1_000);
      h.pushData("Portail", { contact: false });
      vi.setSystemTime(Date.now() + 4_000);
      await expect(close()).rejects.toMatchObject({ code: FAILURE });
      expect(h.mqtt).toHaveLength(1);
    });

    it("an impulse sent from another source locks the gate for Matter too", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const eq = await gate({ contact: true });
      await h.equipments.executeOrder(eq.equipmentId, "command", null, {
        kind: "external",
        channel: "dashboard",
      });
      expect(h.mqtt).toHaveLength(1);
      h.pushData("Portail", { contact: false });
      vi.setSystemTime(Date.now() + 10_000);
      await expect(close()).rejects.toMatchObject({ code: FAILURE });
      expect(h.mqtt).toHaveLength(1);
    });

    it("after 60 seconds another impulse is allowed, whatever the state did", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      await gate({ contact: true });
      await open();
      h.pushData("Portail", { contact: false });
      vi.setSystemTime(Date.now() + 59_000);
      await expect(close()).rejects.toMatchObject({ code: FAILURE });
      vi.setSystemTime(Date.now() + 2_000);
      await close();
      expect(h.mqtt).toHaveLength(2);
    });
  });

  it("unknown state + Open / Close: zero impulses and a failure status", async () => {
    await gate({ contact: null });
    await expect(open()).rejects.toMatchObject({ code: FAILURE });
    await expect(close()).rejects.toMatchObject({ code: FAILURE });
    expect(h.mqtt).toEqual([]);
  });

  it("go to 50 % and Stop are refused, zero impulses", async () => {
    await gate({ contact: true });
    await expect(goTo(5000)).rejects.toMatchObject({ code: FAILURE });
    await expect(stop()).rejects.toMatchObject({ code: FAILURE });
    expect(h.mqtt).toEqual([]);
  });

  it("with confirmation required, Open is refused with no impulse and Close sends one when open", async () => {
    await gate({ contact: true }, true);
    await expect(open()).rejects.toMatchObject({ code: FAILURE });
    expect(h.mqtt).toEqual([]);
    h.pushData("Portail", { contact: false });
    await close();
    expect(h.mqtt).toHaveLength(1);
  });

  it("a gate with OPEN / CLOSE values is handled as a shutter without position", async () => {
    await gate({ triggerValues: ["Open", "Close", "Stop"], contact: null });
    await open();
    await close();
    await stop();
    await expect(goTo(5000)).rejects.toMatchObject({ code: FAILURE });
    expect(sent()).toEqual([{ command: "Open" }, { command: "Close" }, { command: "Stop" }]);
  });

  it("Matter's position follows the gate: open is 0, closed is 10000, unknown is null; no order sent", async () => {
    await gate({ contact: true });
    await bridged!.mirror({ kind: "lift", percent100ths: 10000 });
    expect(attr().currentPositionLiftPercent100ths).toBe(10000);
    await bridged!.mirror({ kind: "lift", percent100ths: 0 });
    expect(attr().currentPositionLiftPercent100ths).toBe(0);
    await bridged!.mirror({ kind: "lift", percent100ths: null });
    expect(attr().currentPositionLiftPercent100ths).toBeNull();
    expect(h.mqtt).toEqual([]);
  });
});
