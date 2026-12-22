import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pbkdf2Sync } from "node:crypto";
import { buildContainerSpec, buildFiles, resolveInputs, templateValues } from "./container-spec.js";
import { buildManualInstall } from "./manual-install.js";
import { imageRef } from "./manifest.js";
import { generateSecrets, mosquittoHash } from "./secrets.js";
import { parseSerialDevices } from "./serial-devices.js";
import type { ServiceCatalogEntry, ServiceInstance } from "../shared/types.js";

const catalog = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../services/registry.json"), "utf-8"),
) as ServiceCatalogEntry[];
const entryOf = (id: string) => structuredClone(catalog.find((e) => e.id === id)!);
const DONGLE = "/dev/serial/by-id/usb-1a86_USB_Serial-if00-port0";
const BROKER = { "mqtt-broker": { url: "mqtt://b:1883", username: "u", password: "p$1" } };

function spec(id: string, inputs: Record<string, unknown>, over: Partial<ServiceInstance> = {}) {
  const entry = over.entry ?? entryOf(id);
  const instance = {
    id: "i-1",
    serviceId: id,
    name: "Maison",
    containerName: `sowel-${id}`,
    entry,
    inputs: resolveInputs(entry.manifest, inputs),
    secrets: generateSecrets(entry.manifest),
    hostPorts: {},
    ...over,
  } as ServiceInstance;
  const values = templateValues(instance, BROKER, (p) => `sowel-${id}:${p}`, entry.manifest);
  const build = (loopbackPorts = false, image = imageRef(entry, entry.digest)) =>
    buildContainerSpec({
      manifest: entry.manifest,
      image,
      instance,
      sowelId: "me",
      values,
      placement: { network: "sowel_default", loopbackPorts },
    });
  return { build, instance, entry, values };
}
const Z2M = { coordinator: DONGLE, adapter: "zstack" };

describe("buildContainerSpec: what never leaves it", () => {
  it.each([
    ["mosquitto", {}],
    ["zigbee2mqtt", Z2M],
  ])("%s runs with no privilege, by digest, on named volumes", (id, inputs) => {
    const s = spec(id, inputs).build();
    expect(s.Image).toMatch(/@sha256:[a-f0-9]{64}$/);
    expect(s.HostConfig).toMatchObject({
      Privileged: false,
      CapDrop: ["ALL"],
      CapAdd: [],
      SecurityOpt: ["no-new-privileges"],
      RestartPolicy: { Name: "unless-stopped" },
    });
    expect(s.HostConfig!.Memory).toBeGreaterThan(0);
    expect(s.HostConfig!.Binds).toBeUndefined();
    for (const mount of s.HostConfig!.Mounts!) {
      expect(mount.Type).toBe("volume");
      expect(mount.Source).toMatch(/^sowel-/);
    }
    expect(Object.keys(s.Labels!).some((l) => l.startsWith("com.docker.compose"))).toBe(false);
    expect(s.Labels).toMatchObject({ "org.sowel.managed": "true", "org.sowel.id": "me" });
  });

  it("refuses a manifest outside the allowlist, even one already installed", () => {
    const entry = entryOf("mosquitto") as any;
    entry.manifest.privileged = true;
    expect(() => spec("mosquitto", {}, { entry }).build()).toThrow(/Service refused/);
  });

  it("refuses an image without a digest", () => {
    expect(() => spec("mosquitto", {}).build(false, "eclipse-mosquitto:latest")).toThrow(/digest/);
  });

  it("maps a serial device only, whatever the stored inputs say", () => {
    expect(spec("zigbee2mqtt", Z2M).build().HostConfig!.Devices).toEqual([
      { PathOnHost: DONGLE, PathInContainer: DONGLE, CgroupPermissions: "rw" },
    ]);
    const tampered = spec("zigbee2mqtt", Z2M, {
      inputs: { base_topic: "z", channel: "11", adapter: "zstack", coordinator: "/dev/sda" },
    });
    expect(tampered.build().HostConfig!.Devices).toEqual([]);
    const network = spec("zigbee2mqtt", { ...Z2M, coordinator: "tcp://10.0.0.5:6638" });
    expect(network.build().HostConfig!.Devices).toEqual([]);
  });

  it("publishes a port only when the admin turned it on", () => {
    expect(spec("mosquitto", {}).build().HostConfig!.PortBindings).toEqual({});
    expect(spec("mosquitto", { lan: true }).build().HostConfig!.PortBindings).toEqual({
      "1883/tcp": [{ HostPort: "1883" }],
    });
    expect(spec("zigbee2mqtt", Z2M).build().HostConfig!.PortBindings).toEqual({});
  });

  it("binds on 127.0.0.1 only when Sowel is not on the network", () => {
    const hostPorts = { "1883": 40001 };
    const off = spec("mosquitto", {}, { hostPorts }).build(true);
    expect(off.HostConfig!.PortBindings).toEqual({
      "1883/tcp": [{ HostIp: "127.0.0.1", HostPort: "40001" }],
    });
  });
});

describe("the first catalog, filled", () => {
  it("gives Zigbee2MQTT its broker, its port and its interface", () => {
    const { build, instance } = spec("zigbee2mqtt", Z2M);
    const env = build().Env!;
    expect(env).toContain("ZIGBEE2MQTT_CONFIG_MQTT_SERVER=mqtt://b:1883");
    expect(env).toContain("ZIGBEE2MQTT_CONFIG_MQTT_PASSWORD=p$1");
    expect(env).toContain(`ZIGBEE2MQTT_CONFIG_SERIAL_PORT=${DONGLE}`);
    expect(env).toContain("ZIGBEE2MQTT_CONFIG_MQTT_BASE_TOPIC=zigbee2mqtt");
    expect(env).toContain("ZIGBEE2MQTT_CONFIG_FRONTEND_BASE_URL=/services/i-1/ui");
    expect(env).toContain(`ZIGBEE2MQTT_CONFIG_FRONTEND_AUTH_TOKEN=${instance.secrets.frontend}`);
  });

  it("writes Mosquitto's files for its own user, with hashes and no password", () => {
    const { entry, values, instance } = spec("mosquitto", {});
    const files = buildFiles(entry.manifest, values);
    expect(files.map((f) => f.path)).toEqual([
      "/mosquitto/config/mosquitto.conf",
      "/mosquitto/config/passwd",
    ]);
    expect(files.every((f) => f.uid === 1883 && f.gid === 1883 && f.mode === 0o600)).toBe(true);
    expect(String(files[0].content)).toContain("allow_anonymous false");
    expect(String(files[1].content)).toMatch(/^sowel:\$7\$101\$.+\ndevices:\$7\$101\$.+\n$/);
    expect(String(files[1].content)).not.toContain(instance.secrets.sowel);
  });

  it("checks no password at all once the admin lets devices in without one", () => {
    const files = (inputs: Record<string, unknown>) => {
      const { entry, values } = spec("mosquitto", inputs);
      return buildFiles(entry.manifest, values);
    };
    expect(files({ lan: true })).toHaveLength(2);
    expect(String(files({ lan: true })[0].content)).toContain("allow_anonymous false\n");

    // A password file would still refuse a device that sends an old login.
    const open = files({ lan: true, anonymous: true });
    expect(open.map((f) => f.path)).toEqual(["/mosquitto/config/mosquitto.conf"]);
    expect(String(open[0].content)).toContain("allow_anonymous true\n");
    expect(String(open[0].content)).not.toContain("password_file");
  });
});

describe("resolveInputs", () => {
  const { manifest } = entryOf("zigbee2mqtt");
  it("completes with the defaults", () => {
    expect(resolveInputs(manifest, Z2M)).toEqual({
      ...Z2M,
      base_topic: "zigbee2mqtt",
      channel: "11",
    });
  });
  it.each([
    ["a missing one", { adapter: "zstack" }],
    ["an unknown one", { ...Z2M, privileged: true }],
    ["a device that is not a serial one", { ...Z2M, coordinator: "/dev/sda" }],
    ["a path that climbs", { ...Z2M, coordinator: "/dev/serial/by-id/../../sda" }],
    ["a line break", { ...Z2M, base_topic: "a\nb" }],
    ["a value outside the choices", { ...Z2M, adapter: "other" }],
    ["a value that only starts well", { ...Z2M, channel: "11; x" }],
    ["a type that is not the declared one", { ...Z2M, channel: true }],
  ])("refuses %s", (_, given) => {
    expect(() => resolveInputs(manifest, given)).toThrow();
  });
});

describe("secrets", () => {
  it("keeps those already there, and hashes what Mosquitto reads", () => {
    const { manifest } = entryOf("mosquitto");
    const first = generateSecrets(manifest);
    expect(generateSecrets(manifest, first)).toEqual(first);
    const [, format, iterations, salt, hash] = mosquittoHash("pw").split("$");
    expect([format, iterations]).toEqual(["7", "101"]);
    expect(
      pbkdf2Sync("pw", Buffer.from(salt, "base64"), 101, 64, "sha512").toString("base64"),
    ).toBe(hash);
  });
});

describe("parseSerialDevices", () => {
  it("recognises a coordinator, and does not guess from a bare chip", () => {
    const devices = parseSerialDevices(
      [
        "usb-ITead_Sonoff_Zigbee_3.0_USB_Dongle_Plus_V2_abc-if00-port0|1a86:55d4",
        "usb-ITead_Sonoff_Zigbee_3.0_USB_Dongle_Plus_abc-if00-port0|10c4:ea60",
        "usb-1a86_USB_Serial-if00-port0|",
        "../../sda|x",
        "",
      ].join("\n"),
    );
    expect(devices.map((d) => [d.adapter, d.usbId])).toEqual([
      ["ember", "1a86:55d4"],
      ["zstack", "10c4:ea60"],
      [null, null],
    ]);
    expect(devices[2]).toMatchObject({ path: DONGLE, name: "1a86 USB Serial" });
  });
});

describe("buildManualInstall", () => {
  it("writes the same service as a compose file", () => {
    const { compose, files, provides } = buildManualInstall(
      entryOf("mosquitto"),
      { lan: true },
      {},
    );
    expect(compose).toContain('ports:\n      - "1883:1883/tcp"');
    expect(compose).toContain('cap_drop: ["ALL"]');
    expect(files.map((f) => f.path)).toEqual(["./mosquitto/mosquitto.conf", "./mosquitto/passwd"]);
    expect(provides[0].values).toMatchObject({ url: "mqtt://sowel-mosquitto:1883" });
  });
  it("escapes $ so compose does not read a variable", () => {
    const { compose } = buildManualInstall(entryOf("zigbee2mqtt"), Z2M, BROKER);
    expect(compose).toContain('"ZIGBEE2MQTT_CONFIG_MQTT_PASSWORD=p$$1"');
    expect(compose).toContain(`"${DONGLE}:${DONGLE}"`);
  });

  describe("an entry that asks for Sowel's API (spec 240)", () => {
    const sowelEntry = () => {
      const entry = entryOf("mosquitto");
      entry.manifest.sowelApi = true;
      entry.manifest.env = { SOWEL_URL: "{{sowel.url}}" };
      return entry;
    };
    it("is filled with the address the admin reached Sowel by", () => {
      const { compose } = buildManualInstall(
        sowelEntry(),
        { lan: true },
        {},
        "http://sowel.lan:3000",
      );
      expect(compose).toContain('"SOWEL_URL=http://sowel.lan:3000"');
    });
    it("leaves a marker to fill by hand when nobody knows it", () => {
      const { compose } = buildManualInstall(sowelEntry(), { lan: true }, {});
      expect(compose).toContain('"SOWEL_URL=<sowel-url>"');
    });
  });
});
