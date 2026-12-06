import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createLogger } from "../core/logger.js";
import type { AnnexResponse } from "./annex-client.js";
import { AnnexUpdatesReader, parseRecipeUpdates, parseSoftware } from "./annex-updates.js";

// #1377 — what a Solite has to update: its software and its recipes, read from
// Solite (`/system/version`, `/plugins`) and from its stream, shown in Sowel.

const logger = createLogger("silent").logger;
const ANNEX = "annex-1";

const PLUGINS = [
  {
    manifest: { id: "motion-light", name: "Motion Light", version: "1.1.2", type: "recipe" },
    latestVersion: "1.2.0",
  },
  { manifest: { id: "schedule-on-off", name: "Schedule", version: "2.0.2", type: "recipe" } },
];

let answers: Record<string, AnnexResponse>;
let requests: string[];
let changed: string[];
let reader: AnnexUpdatesReader;

function make(everyMs = 60_000, retryMs = 60_000, afterEventMs = 60_000) {
  return new AnnexUpdatesReader({
    logger,
    getClient: () => ({
      request: async (method: string, path: string) => {
        requests.push(`${method} ${path}`);
        return answers[path] ?? { status: 404, body: { error: "Not found" } };
      },
    }),
    onChanged: (id) => changed.push(id),
    timings: { everyMs, retryMs, afterEventMs },
  });
}

const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  answers = {
    "/api/v1/system/version": {
      status: 200,
      body: {
        current: "0.12.0",
        latest: "0.13.0",
        updateAvailable: true,
        releaseUrl: "https://github.com/mchacher/solite/releases/tag/v0.13.0",
      },
    },
    "/api/v1/plugins": { status: 200, body: PLUGINS },
  };
  requests = [];
  changed = [];
  reader = make();
});

afterEach(() => reader.stop());

describe("AnnexUpdatesReader", () => {
  it("reads the software and the recipes when the link opens", async () => {
    reader.onStatus(ANNEX, "connected");
    await settle();
    expect(requests).toEqual(["GET /api/v1/system/version", "GET /api/v1/plugins"]);
    expect(reader.get(ANNEX, "0.12.0")).toEqual({
      software: {
        latest: "0.13.0",
        releaseUrl: "https://github.com/mchacher/solite/releases/tag/v0.13.0",
      },
      recipes: [
        { id: "motion-light", name: "Motion Light", version: "1.1.2", latestVersion: "1.2.0" },
      ],
    });
    expect(changed).toEqual([ANNEX]);
  });

  it("drops the software update once Solite runs it", async () => {
    reader.onStatus(ANNEX, "connected");
    await settle();
    expect(reader.get(ANNEX, "0.13.0").software).toBeNull();
    expect(reader.get(ANNEX, "0.14.0").software).toBeNull();
  });

  it("shows nothing for a Solite that does not serve the routes (older one)", async () => {
    answers = {};
    reader.onStatus(ANNEX, "connected");
    await settle();
    expect(reader.get(ANNEX, "0.12.0")).toEqual({ software: null, recipes: [] });
    expect(changed).toEqual([]);
  });

  it("keeps the last known when a read fails", async () => {
    reader.onStatus(ANNEX, "connected");
    await settle();
    answers["/api/v1/plugins"] = { status: 500, body: undefined };
    answers["/api/v1/system/version"] = { status: 500, body: undefined };
    await reader.read(ANNEX);
    expect(reader.get(ANNEX, "0.12.0").software?.latest).toBe("0.13.0");
    expect(reader.get(ANNEX, "0.12.0").recipes).toHaveLength(1);
  });

  it("takes system.update.available from the stream at once", () => {
    reader.onEvents(ANNEX, [
      { type: "recipe.instance.started", instanceId: "x" },
      {
        type: "system.update.available",
        current: "0.12.0",
        latest: "0.14.0",
        releaseUrl: "https://example.org/v0.14.0",
      },
    ]);
    expect(reader.get(ANNEX, "0.12.0").software).toEqual({
      latest: "0.14.0",
      releaseUrl: "https://example.org/v0.14.0",
    });
    expect(changed).toEqual([ANNEX]);
    expect(requests).toEqual([]);
  });

  it("reads again every period while connected, not while down", async () => {
    reader.stop();
    reader = make(40);
    reader.onStatus(ANNEX, "connected");
    await new Promise((r) => setTimeout(r, 110));
    const whileUp = requests.length;
    expect(whileUp).toBeGreaterThanOrEqual(4); // the first read, then at least one more
    reader.onStatus(ANNEX, "unreachable");
    await new Promise((r) => setTimeout(r, 110));
    expect(requests.length).toBe(whileUp);
  });

  it("reads again when the link comes back while a read was running", async () => {
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => (release = r));
    reader.stop();
    reader = new AnnexUpdatesReader({
      logger,
      getClient: () => ({
        request: async (method: string, path: string) => {
          requests.push(`${method} ${path}`);
          if (requests.length === 1) await slow;
          return answers[path] ?? { status: 404, body: undefined };
        },
      }),
      onChanged: (id) => changed.push(id),
      timings: { everyMs: 60_000 },
    });
    reader.onStatus(ANNEX, "connected");
    reader.onStatus(ANNEX, "unreachable");
    reader.onStatus(ANNEX, "connected"); // while the first read waits
    release();
    await settle();
    await settle();
    expect(requests.filter((r) => r.endsWith("/plugins"))).toHaveLength(2);
  });

  it("tries a failed read again soon, not in an hour", async () => {
    reader.stop();
    reader = make(60_000, 30);
    answers["/api/v1/plugins"] = { status: 503, body: undefined };
    reader.onStatus(ANNEX, "connected");
    await settle();
    answers["/api/v1/plugins"] = { status: 200, body: PLUGINS };
    await new Promise((r) => setTimeout(r, 80));
    expect(reader.get(ANNEX, "0.12.0").recipes).toHaveLength(1);
  });

  it("reads the recipes again shortly after a recipe instance restarts (an update on Solite)", async () => {
    reader.stop();
    reader = make(60_000, 60_000, 30);
    reader.onStatus(ANNEX, "connected");
    await settle();
    expect(reader.get(ANNEX, "0.12.0").recipes).toHaveLength(1);
    answers["/api/v1/plugins"] = {
      status: 200,
      body: [{ manifest: { id: "motion-light", name: "Motion Light", version: "1.2.0" } }],
    };
    reader.onEvents(ANNEX, [
      { type: "recipe.instance.stopped", instanceId: "i", recipeId: "motion-light" },
      { type: "recipe.instance.started", instanceId: "i", recipeId: "motion-light" },
    ]);
    await new Promise((r) => setTimeout(r, 80));
    expect(reader.get(ANNEX, "0.12.0").recipes).toEqual([]);
    // One read for the burst.
    expect(requests.filter((r) => r.endsWith("/plugins"))).toHaveLength(2);
  });

  it("forgets a removed annex", async () => {
    reader.onStatus(ANNEX, "connected");
    await settle();
    reader.forget(ANNEX);
    expect(reader.get(ANNEX, "0.12.0")).toEqual({ software: null, recipes: [] });
  });
});

describe("parsing what Solite answers", () => {
  it("needs updateAvailable on the version route and a x.y.z version", () => {
    expect(parseSoftware({ latest: "0.13.0", updateAvailable: false }, true)).toBeNull();
    expect(parseSoftware({ latest: "soon", updateAvailable: true }, true)).toBeNull();
    expect(parseSoftware({ latest: "0.13.0", updateAvailable: true }, true)).toEqual({
      latest: "0.13.0",
      releaseUrl: null,
    });
  });

  it("keeps only an http(s) release address", () => {
    expect(
      parseSoftware({ latest: "0.13.0", updateAvailable: true, releaseUrl: "javascript:x" }, true)
        ?.releaseUrl,
    ).toBeNull();
  });

  it("lists only recipes with a newer valid version", () => {
    expect(
      parseRecipeUpdates([
        ...PLUGINS,
        { manifest: { id: "old", name: "Old", version: "2.0.0" }, latestVersion: "1.0.0" },
        { manifest: { id: "bad", version: "1.0.0" }, latestVersion: "x" },
        "junk",
      ]),
    ).toEqual([
      { id: "motion-light", name: "Motion Light", version: "1.1.2", latestVersion: "1.2.0" },
    ]);
    expect(parseRecipeUpdates({ not: "a list" })).toEqual([]);
  });
});
