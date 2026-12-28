import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateCatalogEntry, validateManifest, imageRef } from "./manifest.js";
import type { ServiceCatalogEntry, ServiceManifest } from "../shared/types.js";

const catalog = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../services/registry.json"), "utf-8"),
) as ServiceCatalogEntry[];

const entry = (id: string): ServiceCatalogEntry =>
  structuredClone(catalog.find((e) => e.id === id)!);

/** The Zigbee2MQTT manifest with something changed. */
function changed(change: (m: any) => void): ServiceManifest {
  const { manifest } = entry("zigbee2mqtt");
  change(manifest);
  return manifest;
}

describe("validateCatalogEntry", () => {
  it("accepts every entry of the shipped catalog", () => {
    expect(catalog.map((e) => e.id)).toEqual(["mosquitto", "zigbee2mqtt"]);
    for (const e of catalog) expect(validateCatalogEntry(e)).toEqual([]);
  });

  it.each([
    ["an owner that is not official", { owner: "someone" }, /owner/],
    ["a tag instead of a digest", { digest: "latest" }, /digest/],
    ["a missing architecture", { architectures: ["amd64"] }, /arm64/],
    ["a field nobody knows", { hostConfig: {} }, /"hostConfig" is not allowed/],
    ["a link that is not https", { changelog: "javascript:alert(1)" }, /changelog/],
  ])("refuses %s", (_, patch, message) => {
    const errors = validateCatalogEntry({ ...entry("mosquitto"), ...patch });
    expect(errors.join("\n")).toMatch(message);
  });

  it.each([null, "text", [], 3])("refuses %j without throwing", (value) => {
    expect(validateCatalogEntry(value).length).toBeGreaterThan(0);
  });
});

describe("validateManifest: the allowlist", () => {
  it.each<[string, (m: any) => void, RegExp]>([
    ["privileged", (m) => (m.privileged = true), /"privileged" is not allowed/],
    ["raw Docker options", (m) => (m.hostConfig = {}), /"hostConfig" is not allowed/],
    ["the host's PID namespace", (m) => (m.pidMode = "host"), /"pidMode" is not allowed/],
    ["a device of its own choice", (m) => (m.devices = ["/dev/sda"]), /"devices"/],
    ["a capability outside the list", (m) => (m.capabilities = ["SYS_ADMIN"]), /SYS_ADMIN/],
    [
      "a host path volume",
      (m) => (m.volumes = [{ name: "data", path: "/app/data", hostPath: "/etc" }]),
      /"hostPath" is not allowed/,
    ],
    ["a volume name that is a path", (m) => (m.volumes[0].name = "/etc"), /volumes\[0\].name/],
    [
      "the Docker socket",
      (m) => m.volumes.push({ name: "sock", path: "/var/run/docker.sock" }),
      /docker.sock" is not allowed/,
    ],
    ["a path that climbs", (m) => (m.volumes[0].path = "/app/../etc"), /not allowed/],
    ["a path that hides behind a dot", (m) => (m.volumes[0].path = "/./dev/x"), /not allowed/],
    [
      "a device chosen by the catalog",
      (m) => (m.inputs[0].default = "/dev/sda"),
      /not allowed for a device/,
    ],
    ["a type wrapped in a list", (m) => (m.inputs[1].type = ["choice"]), /inputs\[1\].type/],
    ["an unknown network", (m) => (m.network = "container:sowel"), /network/],
    ["no memory limit", (m) => delete m.memoryMb, /memoryMb/],
    ["no health check", (m) => delete m.health, /health/],
    ["no backup answer", (m) => delete m.backup, /backup/],
    [
      "a file that depends on something else than a toggle",
      (m) =>
        (m.files = [
          { path: "/c", mode: "managed", content: "", when: { input: "nope", is: true } },
        ]),
      /when\.input/,
    ],
    ["an unknown placeholder", (m) => (m.env.FOO = "{{secrets.nope}}"), /secrets\.nope/],
    [
      "a port published without the admin's toggle",
      (m) => (m.ports[0].publish = { input: "channel", hostPort: 8080 }),
      /toggle/,
    ],
    [
      "a seed file outside a volume",
      (m) => (m.files = [{ path: "/etc/x.conf", mode: "seed", content: "" }]),
      /must sit in a volume/,
    ],
    ["a backup outside a volume", (m) => (m.backup.paths = ["/etc"]), /must sit in a volume/],
    [
      "a health path that is a command",
      (m) => (m.health = { type: "http", port: 8080, path: "/;reboot", startTimeoutS: 30 }),
      /health.path/,
    ],
  ])("refuses %s", (_, change, message) => {
    expect(validateManifest(changed(change)).join("\n")).toMatch(message);
  });
});

describe("imageRef", () => {
  it("runs the digest, never a tag", () => {
    const e = entry("mosquitto");
    expect(imageRef(e, e.digest)).toBe(`docker.io/library/eclipse-mosquitto@${e.digest}`);
  });
});

describe("validateManifest: where an interface takes its pictures (#1447)", () => {
  const errorsWith = (origins: unknown) => {
    const e = entry("zigbee2mqtt");
    return validateCatalogEntry({
      ...e,
      manifest: { ...e.manifest, ui: { ...e.manifest.ui, imageOrigins: origins } },
    } as never).join("\n");
  };
  it("takes whole https sites", () => {
    expect(errorsWith(["https://www.zigbee2mqtt.io"])).toBe("");
  });
  it.each([
    "*",
    "https://*.example.org",
    "http://www.example.org",
    "https://www.example.org/images",
    "https://www.example.org; script-src *",
    "https://www.example.org\n",
    "https://localhost",
    "data:",
  ])("refuses %j", (origin) => {
    expect(errorsWith([origin])).toMatch(/imageOrigins\[0\]/);
  });
  it("refuses what is not a list", () => {
    expect(errorsWith("https://www.example.org")).toMatch(/imageOrigins/);
  });
});

describe("sowelApi (spec 240)", () => {
  const withEnv = (sowelApi?: unknown) =>
    changed((m) => {
      m.env = { ...m.env, SOWEL_URL: "{{sowel.url}}" };
      if (sowelApi !== undefined) m.sowelApi = sowelApi;
    });

  it("allows the placeholder only to an entry that asks for the API", () => {
    expect(validateManifest(withEnv(true))).toEqual([]);
    expect(validateManifest(withEnv()).join()).toMatch(/unknown placeholder \{\{sowel\.url\}\}/);
    expect(validateManifest(withEnv(false)).join()).toMatch(/sowel\.url/);
  });

  it("allows the token to the same entries, never in provides", () => {
    const token = (sowelApi: boolean) =>
      changed((m) => {
        m.sowelApi = sowelApi;
        m.env = { ...m.env, T: "{{sowel.token}}" };
      });
    expect(validateManifest(token(true))).toEqual([]);
    expect(validateManifest(token(false)).join()).toMatch(/unknown placeholder \{\{sowel\.token/);
    const provided = changed((m) => {
      m.sowelApi = true;
      m.provides = [{ capability: "mqtt-broker", values: { url: "{{sowel.token}}" } }];
    });
    expect(validateManifest(provided).join()).toMatch(/not for provides/);
  });

  it("allows it in files, never in provides", () => {
    const inFile = changed((m) => {
      m.sowelApi = true;
      m.files = [...m.files, { path: "/data/x.json", mode: "managed", content: "{{sowel.url}}" }];
    });
    expect(validateManifest(inFile)).toEqual([]);
    const inProvides = changed((m) => {
      m.sowelApi = true;
      m.provides = [{ capability: "mqtt-broker", values: { url: "{{sowel.url}}" } }];
    });
    expect(validateManifest(inProvides).join()).toMatch(/only for env and files, not for provides/);
  });

  it("wants a boolean", () => {
    expect(validateManifest(withEnv("yes")).join()).toMatch(/sowelApi/);
  });
});
