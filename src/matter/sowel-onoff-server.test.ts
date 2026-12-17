import pino from "pino";
import { Writable } from "node:stream";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import {
  createMatterHarness,
  loose,
  startTestNode,
  waitFor,
  type MatterHarness,
  type TestNode,
} from "../test-helpers/matter.js";

// Spec 236 FR5 — the On/Off commands against a real matter.js endpoint, with
// MQTT simulated: what leaves is what the zigbee2mqtt plugin would publish.

let nodeBox: TestNode;
let h: MatterHarness;
let id: string;
let bridged: Awaited<ReturnType<TestNode["addEndpoint"]>>;

beforeAll(async () => {
  nodeBox = await startTestNode();
});
afterAll(async () => {
  await nodeBox.close();
});

async function setup(opts: { state?: boolean | null } = {}) {
  h = createMatterHarness();
  const light = h.seedLight("Lampe", opts);
  id = light.equipmentId;
  bridged = await nodeBox.addEndpoint(h, {
    equipmentId: id,
    type: "light_onoff",
    label: "Lampe",
    positionAware: false,
    state: { kind: "onoff", on: opts.state ?? false },
  });
}

beforeEach(async () => {
  await setup();
});
afterEach(async () => {
  await bridged.endpoint.close();
  h.close();
});

const onOff = () => loose(bridged.endpoint).state.onOff.onOff;
const sent = () => h.mqtt.map((m) => m.payload);

describe("sowel-onoff-server", () => {
  it("Matter On sends one explicit ON order and sets the attribute", async () => {
    await loose(bridged.endpoint).act((agent) => agent.onOff.on());
    expect(h.mqtt).toEqual([{ topic: "zigbee2mqtt/Lampe/set", payload: { state: "ON" } }]);
    expect(onOff()).toBe(true);
  });

  it("Matter Off sends one explicit OFF order", async () => {
    await loose(bridged.endpoint).act((agent) => agent.onOff.on());
    h.mqtt.length = 0;
    await loose(bridged.endpoint).act((agent) => agent.onOff.off());
    expect(sent()).toEqual([{ state: "OFF" }]);
    expect(onOff()).toBe(false);
  });

  it("Double On sends two ON, no OFF, no TOGGLE, and the lamp stays on", async () => {
    await loose(bridged.endpoint).act((agent) => agent.onOff.on());
    await loose(bridged.endpoint).act((agent) => agent.onOff.on());
    expect(sent()).toEqual([{ state: "ON" }, { state: "ON" }]);
    expect(JSON.stringify(h.mqtt)).not.toMatch(/OFF|TOGGLE/i);
    expect(onOff()).toBe(true);
  });

  it("Matter Toggle on a lit lamp sends one explicit OFF, never the string TOGGLE", async () => {
    h.pushData("Lampe", { state: true });
    await loose(bridged.endpoint).act((agent) => agent.onOff.toggle());
    expect(sent()).toEqual([{ state: "OFF" }]);
    expect(JSON.stringify(h.mqtt)).not.toMatch(/TOGGLE/i);
    expect(onOff()).toBe(false);
  });

  it("Matter Toggle on an unlit lamp sends one explicit ON", async () => {
    h.pushData("Lampe", { state: false });
    await loose(bridged.endpoint).act((agent) => agent.onOff.toggle());
    expect(sent()).toEqual([{ state: "ON" }]);
    expect(onOff()).toBe(true);
  });

  it("Matter Toggle reads Sowel's state, not Matter's: a lamp lit by its wall button is turned off", async () => {
    // Matter still believes the lamp is off (no mirror here), Sowel knows it is on.
    expect(onOff()).toBe(false);
    h.pushData("Lampe", { state: true });
    await loose(bridged.endpoint).act((agent) => agent.onOff.toggle());
    expect(sent()).toEqual([{ state: "OFF" }]);
  });

  it("Matter Toggle with an unknown state sends ON", async () => {
    h.close();
    await bridged.endpoint.close();
    await setup({ state: null });
    await loose(bridged.endpoint).act((agent) => agent.onOff.toggle());
    expect(sent()).toEqual([{ state: "ON" }]);
  });

  it("a failed order answers a failure and leaves the attribute alone", async () => {
    h.failMqtt.on = true;
    await expect(loose(bridged.endpoint).act((agent) => agent.onOff.on())).rejects.toMatchObject({
      code: 1, // Matter's Failure status
    });
    expect(h.mqtt).toEqual([]);
    expect(onOff()).toBe(false);
  });

  it("the Activity feed sees the order with the source Matter", async () => {
    await loose(bridged.endpoint).act((agent) => agent.onOff.on());
    const executed = h.events.find((e) => e.type === "equipment.order.executed");
    expect(executed).toMatchObject({ source: { kind: "external", channel: "matter" } });
  });

  it("a Matter Off that Sowel never confirms is put back on by the next report of the lamp (still on)", async () => {
    await bridged.mirror({ kind: "onoff", on: true });
    // Matter Off accepted (the order left), but no state report follows.
    await loose(bridged.endpoint).act((agent) => agent.onOff.off());
    expect(onOff()).toBe(false);
    h.mqtt.length = 0;
    // The lamp did not obey: the next Sowel report still says on.
    h.pushData("Lampe", { state: true });
    await bridged.mirror({ kind: "onoff", on: true });
    expect(onOff()).toBe(true);
    expect(h.mqtt).toEqual([]);
  });

  it("writing the attribute from Sowel's side sends nothing", async () => {
    await bridged.mirror({ kind: "onoff", on: true });
    expect(onOff()).toBe(true);
    expect(h.mqtt).toEqual([]);
  });

  it.each([
    ["a light", "light_onoff"],
    ["a plug", "switch"],
  ] as const)("%s is a conformant device: Lighting feature on, no violation", async (_n, type) => {
    await bridged.endpoint.close();
    h.close();
    h = createMatterHarness();
    const eq = h.seedLight("Prise", { type });
    const other = await nodeBox.addEndpoint(h, {
      equipmentId: eq.equipmentId,
      type,
      label: "Prise",
      positionAware: false,
      state: { kind: "onoff", on: false },
    });
    bridged = other;
    expect(loose(other.endpoint).state.onOff.featureMap.lighting).toBe(true);
    // Loaded now: matter.js fixes its Node.js settings the first time it is imported.
    const { DeviceTypeConformanceService } = await import("@matter/main/node");
    const service = nodeBox.node.env.get(DeviceTypeConformanceService);
    expect(service.violationsOf(other.endpoint)).toEqual([]);
  });

  it("a timed-off timer whose order is refused is logged with its error and rejects nothing unhandled", async () => {
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: "debug" },
      new Writable({
        write(chunk, _enc, cb) {
          lines.push(JSON.parse(String(chunk)) as Record<string, unknown>);
          cb();
        },
      }),
    );
    await bridged.endpoint.close();
    bridged = await nodeBox.addEndpoint(h, {
      equipmentId: id,
      type: "light_onoff",
      label: "Lampe",
      positionAware: false,
      state: { kind: "onoff", on: false },
      logger,
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      // Lighting OnWithTimedOff: on now, and the timer turns it off after 0.1 s.
      await loose(bridged.endpoint).act((agent) =>
        agent.onOff.onWithTimedOff({
          onOffControl: { acceptOnlyWhenOn: false },
          onTime: 1,
          offWaitTime: 0,
        }),
      );
      expect(sent()).toEqual([{ state: "ON" }]);
      h.failMqtt.on = true;
      await waitFor(() => lines.some((l) => l.err !== undefined), 3000);
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(lines.find((l) => l.err !== undefined)).toMatchObject({
      equipmentId: id,
      on: false,
      err: { message: expect.stringContaining("MQTT broker unreachable") },
    });
    expect(unhandled).toEqual([]);
  });
});
