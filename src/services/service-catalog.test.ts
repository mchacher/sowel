import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ServiceCatalog } from "./service-catalog.js";
import { createLogger } from "../core/logger.js";
import type { ServiceCatalogEntry } from "../shared/types.js";

const logger = createLogger("silent").logger;
const shipped = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../services/registry.json"), "utf-8"),
) as ServiceCatalogEntry[];

const answer = (body: unknown, ok = true) =>
  vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response);

describe("ServiceCatalog", () => {
  let dir: string;
  let local: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sowel-catalog-"));
    local = join(dir, "registry.json");
    writeFileSync(local, JSON.stringify(shipped));
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  it("serves the bundled copy, then the remote one", async () => {
    const remote = [{ ...shipped[0], version: "1.1.0" }];
    const catalog = new ServiceCatalog("2.0.0", logger, local, answer(remote));
    expect(catalog.list().map((e) => e.id)).toEqual(["mosquitto", "zigbee2mqtt"]);
    expect(await catalog.refresh()).toBe(true);
    expect(catalog.get("mosquitto")?.version).toBe("1.1.0");
    expect(catalog.get("zigbee2mqtt")).toBeNull();
  });

  it.each([
    ["unreachable", vi.fn(async () => Promise.reject(new Error("offline")))],
    ["in error", answer(null, false)],
    ["not a list", answer({})],
    ["empty", answer([])],
  ])("keeps the previous catalog when the remote one is %s", async (_, fetchImpl) => {
    const catalog = new ServiceCatalog("2.0.0", logger, local, fetchImpl as typeof fetch);
    expect(await catalog.refresh()).toBe(false);
    expect(catalog.list()).toHaveLength(2);
  });

  it("does not fetch at each read when the remote is down", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => Promise.reject(new Error("offline")));
    const catalog = new ServiceCatalog("2.0.0", logger, local, fetchImpl);
    catalog.list();
    await vi.advanceTimersByTimeAsync(1);
    catalog.list();
    catalog.list();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * 60 * 1000);
    catalog.list();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("keeps the version it knows of an entry written for a later Sowel", async () => {
    const later = structuredClone(shipped[1]) as any;
    later.version = "9.0.0";
    later.manifest.newField = true;
    const catalog = new ServiceCatalog("2.0.0", logger, local, answer([shipped[0], later]));
    expect(await catalog.refresh()).toBe(true);
    expect(catalog.get("zigbee2mqtt")?.version).toBe(shipped[1].version);
  });

  it("ignores an entry that is not official or not allowed, and keeps the others", async () => {
    const foreign = { ...shipped[0], id: "foreign", owner: "someone" };
    const greedy = structuredClone(shipped[1]) as any;
    greedy.id = "greedy";
    greedy.manifest.privileged = true;
    const catalog = new ServiceCatalog(
      "2.0.0",
      logger,
      local,
      answer([foreign, greedy, null, shipped[0], shipped[0]]),
    );
    expect(await catalog.refresh()).toBe(true);
    expect(catalog.list().map((e) => e.id)).toEqual(["mosquitto"]);
  });

  it("says when an entry needs a newer Sowel", () => {
    const catalog = new ServiceCatalog("2.0.0", logger, local, answer([]));
    expect(catalog.isCompatible({ ...shipped[0], sowelVersion: ">=2.0.0" })).toBe(true);
    expect(catalog.isCompatible({ ...shipped[0], sowelVersion: ">=2.0.1" })).toBe(false);
  });
});
