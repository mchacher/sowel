import { describe, expect, it } from "vitest";
import {
  defaultSource,
  freeName,
  initialValues,
  inputProblem,
  newQuestions,
  withDevice,
} from "./service-form";
import { catalog, instanceOf, mosquitto, zigbee2mqtt } from "../components/services/fixtures";

const inputs = zigbee2mqtt.manifest.inputs;
const input = (key: string) => inputs.find((i) => i.key === key)!;
const broker = zigbee2mqtt.manifest.requires[0];

describe("a service's form (spec 238)", () => {
  it("proposes a name and a base topic nobody uses", () => {
    const first = instanceOf(zigbee2mqtt, { inputs: { base_topic: "zigbee2mqtt" } });
    expect(freeName("Zigbee2MQTT", [])).toBe("Zigbee2MQTT");
    expect(freeName("Zigbee2MQTT", [first])).toBe("Zigbee2MQTT 2");
    expect(initialValues("zigbee2mqtt", inputs, {}, [first])).toMatchObject({
      base_topic: "zigbee2mqtt_2",
      channel: "11",
      coordinator: "",
    });
  });

  it("starts an edit from what is set", () => {
    const values = initialValues("zigbee2mqtt", inputs, { channel: "20" }, []);
    expect(values.channel).toBe("20");
  });

  it.each([
    ["channel", "11", null],
    ["channel", "27", "invalid"],
    ["channel", "", "required"],
    ["base_topic", "a b", "invalid"],
    ["coordinator", "/dev/serial/by-id/usb-dongle-if00", null],
    ["coordinator", "tcp://192.0.2.4:6638", null],
    ["coordinator", "/dev/ttyUSB0", "invalid"],
  ])("checks %s = %s", (key, value, problem) => {
    expect(inputProblem(input(key), value)).toBe(problem);
  });

  it("fills the adapter type a known dongle tells, and leaves it for another", () => {
    const device = { path: "p", name: "n", usbId: null, usedBy: null };
    expect(withDevice(inputs, {}, { ...device, adapter: "zstack" })).toEqual({ adapter: "zstack" });
    expect(withDevice(inputs, { adapter: "ember" }, { ...device, adapter: null })).toEqual({
      adapter: "ember",
    });
  });

  it("takes an installed broker, else a new one, else one typed by hand", () => {
    expect(defaultSource(broker, [instanceOf(mosquitto)], catalog)).toEqual({
      kind: "instance",
      instanceId: "mosquitto-1",
    });
    expect(defaultSource(broker, [], catalog)).toEqual({ kind: "new", serviceId: "mosquitto" });
    expect(defaultSource(broker, [], [])).toEqual({ kind: "external", values: {} });
  });

  it("asks before an update only what has no answer yet", () => {
    const known = { coordinator: "x", adapter: "zstack" };
    expect(newQuestions(zigbee2mqtt, instanceOf(zigbee2mqtt, { inputs: known }))).toEqual({
      inputs: [],
      requires: [],
    });
    const old = instanceOf(zigbee2mqtt, { inputs: { coordinator: "x" }, requires: {} });
    expect(newQuestions(zigbee2mqtt, old)).toEqual({
      inputs: [input("adapter")],
      requires: [broker],
    });
  });
});
