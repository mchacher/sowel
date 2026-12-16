import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import {
  createMatterHarness,
  loose,
  startTestNode,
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
      code: expect.anything(),
    });
    expect(h.mqtt).toEqual([]);
    expect(onOff()).toBe(false);
  });

  it("the Activity feed sees the order with the source Matter", async () => {
    await loose(bridged.endpoint).act((agent) => agent.onOff.on());
    const executed = h.events.find((e) => e.type === "equipment.order.executed");
    expect(executed).toMatchObject({ source: { kind: "external", channel: "matter" } });
  });

  it("writing the attribute from Sowel's side sends nothing", async () => {
    await bridged.mirror({ kind: "onoff", on: true });
    expect(onOff()).toBe(true);
    expect(h.mqtt).toEqual([]);
  });
});
