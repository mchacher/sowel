import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createLogger } from "../core/logger.js";
import type { ServiceCatalogEntry } from "../shared/types.js";
import { loadCapabilities } from "./capabilities.js";

const logger = createLogger("silent").logger;
const root = resolve(import.meta.dirname, "../..");
const capabilities = loadCapabilities(logger, resolve(root, "services/capabilities.json"));
const services = JSON.parse(
  readFileSync(resolve(root, "services/registry.json"), "utf-8"),
) as ServiceCatalogEntry[];

describe("services/capabilities.json (spec 243)", () => {
  it("describes every capability of the service catalog, and nothing else", () => {
    const provided = services.flatMap((s) => s.manifest.provides.map((p) => p.capability));
    expect(Object.keys(capabilities).sort()).toEqual([...new Set(provided)].sort());
  });

  it("names every value a service gives, and only fields that exist", () => {
    for (const { manifest } of services) {
      for (const { capability, values } of manifest.provides) {
        const { fields, probe } = capabilities[capability];
        expect(fields.map((f) => f.key).sort()).toEqual(Object.keys(values).sort());
        if (probe) expect(Object.keys(values)).toContain(probe.url);
        for (const f of fields) expect(f.label.en && f.label.fr).toBeTruthy();
      }
    }
  });

  it("gives devices a secret the service has, on a service that opens a port", () => {
    for (const { deviceAccess = {} } of Object.values(capabilities)) {
      for (const [id, access] of Object.entries(deviceAccess)) {
        const { manifest } = services.find((s) => s.id === id)!;
        expect(manifest.secrets.map((s) => s.key)).toContain(access.secret);
        expect(manifest.ports.some((p) => p.publish)).toBe(true);
      }
    }
  });

  it("does without the file", () => {
    expect(loadCapabilities(logger, "/nonexistent")).toEqual({});
  });
});
