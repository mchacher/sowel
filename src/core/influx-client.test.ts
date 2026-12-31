import { describe, expect, it, vi } from "vitest";
import {
  InfluxClient,
  Point,
  RAIN_HOURLY_RETENTION,
  buildEnergySumDailyFlux,
  buildRainCopyHourlyFlux,
} from "./influx-client.js";
import { createLogger } from "./logger.js";

/**
 * `connect()` is synchronous and calls `disconnect()` without awaiting it.
 *
 * Anything `disconnect()` does after its first `await` therefore runs as a
 * microtask, after `connect()` has already installed the new config. Clearing
 * state there wipes the config that was just set, and the symptom is every
 * bucket and downsampling task failing at startup with "cannot read properties
 * of null" — a warning, so the process starts and looks healthy.
 */
describe("InfluxClient connect after a previous connection", () => {
  const logger = createLogger("silent").logger;
  const config = { url: "http://127.0.0.1:9", token: "t", org: "o", bucket: "b" };

  it("keeps its config once the deferred half of disconnect has run", async () => {
    const client = new InfluxClient(logger);
    client.connect(config);
    // Let every pending microtask from the implicit disconnect settle.
    await Promise.resolve();
    await Promise.resolve();

    expect(client.isConnected()).toBe(true);
    expect(client.getConfig()?.bucket).toBe("b");
  });

  it("carries no writer over to the new connection", async () => {
    const client = new InfluxClient(logger);
    const writers = (client as unknown as { writers: Map<string, unknown> }).writers;
    client.connect(config);
    client.writePoint(new Point("m").floatField("v", 1));
    client.writeEnergyHourlyPoint(new Point("m").floatField("v", 1));
    expect([...writers.keys()]).toEqual(["b", "b-energy-hourly"]);

    // Left in place, a writer bound to the previous client would take every
    // later point and lose it.
    client.connect({ ...config, bucket: "other" });
    expect(writers.size).toBe(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(client.getConfig()?.bucket).toBe("other");
    await client.disconnect();
  });
});

// Spec 186 — the hourly rain points, copied unchanged into a bucket kept a year.
describe("buildRainCopyHourlyFlux", () => {
  const params = {
    hourlyBucket: "sowel-hourly",
    rainHourlyBucket: "sowel-rain-hourly",
    org: "sowel-org",
  };

  it("schedules an hourly task after the hourly downsample has run", () => {
    const flux = buildRainCopyHourlyFlux({ ...params, task: true });
    expect(flux).toContain('option task = {name: "sowel-rain-copy-hourly", every: 1h, offset: 5m}');
    // imports must precede the task option
    expect(flux.indexOf('import "date"')).toBeLessThan(flux.indexOf("option task"));
  });

  it("reaches past the scheduled time, where the hour that just ended is stamped", () => {
    const flux = buildRainCopyHourlyFlux({ ...params, task: true });
    expect(flux).toContain("range(start: -1d, stop: date.add(d: 1m, to: now()))");
  });

  it("backfills inside the retention, without a task option", () => {
    const flux = buildRainCopyHourlyFlux(params);
    expect(flux).not.toContain("option task");
    expect(flux).toContain("range(start: -364d)");
    expect(364 * 86_400).toBeLessThan(RAIN_HOURLY_RETENTION);
  });

  it("copies the rain means as they are, with nothing zone-dependent", () => {
    for (const flux of [
      buildRainCopyHourlyFlux({ ...params, task: true }),
      buildRainCopyHourlyFlux(params),
    ]) {
      expect(flux).toContain('r.category == "rain"');
      expect(flux).toContain('r._field == "mean"');
      expect(flux).toContain('to(bucket: "sowel-rain-hourly", org: "sowel-org")');
      expect(flux).not.toContain("timezone");
      expect(flux).not.toContain("aggregateWindow");
      expect(flux).not.toContain("timeShift");
    }
  });
});

describe("sowel-energy-sum-daily (#1750)", () => {
  const flux = (tz = "Europe/Paris") => buildEnergySumDailyFlux("h", "d", "org", tz);

  it("cuts whole local days, whatever the clocks do in between", () => {
    expect(flux()).toContain('zone = timezone.location(name: "Europe/Paris")');
    expect(flux()).toContain('fn: sum, createEmpty: false, timeSrc: "_start", location: zone)');
    const midnight = "date.truncate(t: now(), unit: 1d, location: zone)";
    expect(flux()).toContain(
      `range(start: date.truncate(t: date.sub(d: 48h, from: ${midnight}), unit: 1d, location: zone), stop: ${midnight})`,
    );
  });

  it("runs every hour, after the hourly sums", () => {
    expect(flux()).toContain("every: 1h, offset: 10m");
    expect(flux().indexOf('import "timezone"')).toBeLessThan(flux().indexOf("option task"));
  });

  function primed(existing: string | null, patchOk = true, query = async () => [] as object[]) {
    const client = new InfluxClient(createLogger("silent").logger);
    Object.assign(client as unknown as object, {
      config: { url: "http://x", org: "org", bucket: "sowel", token: "t" },
      getOrgId: async () => "org-1",
      ensureBucket: async () => {},
      query,
      listTasks: async () => [
        { id: "1", name: "sowel-energy-sum-hourly", status: "active", flux: "anything" },
        ...(existing === null
          ? []
          : [{ id: "2", name: "sowel-energy-sum-daily", status: "active", flux: existing }]),
      ],
    });
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: patchOk,
      status: patchOk ? 200 : 500,
      text: async () => "no",
    }));
    vi.stubGlobal("fetch", fetchMock);
    return { client, fetchMock };
  }
  const current = buildEnergySumDailyFlux(
    "sowel-energy-hourly",
    "sowel-energy-daily",
    "org",
    "Europe/Paris",
  );

  it("replaces the text of a task made by an older version, and only that one", async () => {
    const { client, fetchMock } = primed("old text");
    expect(await client.ensureEnergyBuckets("Europe/Paris")).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://x/api/v2/tasks/2");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ flux: current });
    vi.unstubAllGlobals();
  });

  it("leaves a working task alone when InfluxDB does not know the zone", async () => {
    const { client, fetchMock } = primed("old text", true, async () => {
      throw new Error('unknown time zone "europe/paris"');
    });
    expect(await client.ensureEnergyBuckets("europe/paris")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("replaces the old text in every task of that name", async () => {
    const { client, fetchMock } = primed("old text");
    const inner = client as unknown as { listTasks: () => Promise<object[]> };
    const tasks = await inner.listTasks();
    inner.listTasks = async () => [...tasks, { ...tasks[1], id: "3" }];
    expect(await client.ensureEnergyBuckets("Europe/Paris")).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "http://x/api/v2/tasks/2",
      "http://x/api/v2/tasks/3",
    ]);
    vi.unstubAllGlobals();
  });

  it("leaves an up-to-date task alone, and says no when InfluxDB refuses", async () => {
    const same = primed(current);
    expect(await same.client.ensureEnergyBuckets("Europe/Paris")).toBe(true);
    expect(same.fetchMock).not.toHaveBeenCalled();
    const refused = primed("old text", false);
    expect(await refused.client.ensureEnergyBuckets("Europe/Paris")).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("InfluxClient.ensureRainBuckets", () => {
  const logger = createLogger("silent").logger;

  function primed(opts: { orgId?: string | null; queryFails?: boolean } = {}) {
    const client = new InfluxClient(logger);
    const collectRows = vi.fn(() =>
      opts.queryFails ? Promise.reject(new Error("influx down")) : Promise.resolve([{}, {}]),
    );
    const inner = client as unknown as {
      client: unknown;
      config: unknown;
      getOrgId: () => Promise<string | null>;
      ensureBucket: (name: string, retention: number, orgId: string) => Promise<void>;
      ensureTask: (name: string, flux: string, orgId: string) => Promise<void>;
    };
    inner.client = { getQueryApi: () => ({ collectRows }) };
    inner.config = { url: "http://x", org: "o", bucket: "sowel", token: "t" };
    inner.getOrgId = vi.fn().mockResolvedValue(opts.orgId === undefined ? "org-1" : opts.orgId);
    const ensureBucket = vi.fn().mockResolvedValue(undefined);
    const ensureTask = vi.fn().mockResolvedValue(undefined);
    inner.ensureBucket = ensureBucket;
    inner.ensureTask = ensureTask;
    return { client, ensureBucket, ensureTask, collectRows };
  }

  it("creates the bucket and the copy task, then backfills", async () => {
    const { client, ensureBucket, ensureTask, collectRows } = primed();
    await client.ensureRainBuckets();
    expect(ensureBucket).toHaveBeenCalledWith("sowel-rain-hourly", RAIN_HOURLY_RETENTION, "org-1");
    expect(ensureTask).toHaveBeenCalledWith(
      "sowel-rain-copy-hourly",
      expect.stringContaining('from(bucket: "sowel-hourly")'),
      "org-1",
    );
    expect(collectRows).toHaveBeenCalledOnce();
    expect(collectRows.mock.calls[0]).toEqual([expect.stringContaining("range(start: -364d)")]);
  });

  it("skips the backfill when asked (before a restore)", async () => {
    const { client, ensureBucket, collectRows } = primed();
    await client.ensureRainBuckets({ backfill: false });
    expect(ensureBucket).toHaveBeenCalledOnce();
    expect(collectRows).not.toHaveBeenCalled();
  });

  it("does nothing without an org", async () => {
    const { client, ensureBucket, ensureTask } = primed({ orgId: null });
    await client.ensureRainBuckets();
    expect(ensureBucket).not.toHaveBeenCalled();
    expect(ensureTask).not.toHaveBeenCalled();
  });

  it("never throws when the backfill fails", async () => {
    const { client } = primed({ queryFails: true });
    await expect(client.ensureRainBuckets()).resolves.toBeUndefined();
  });
});

describe("InfluxClient.ensureBatteryBucket (spec 275)", () => {
  function primed(buckets: string[], orgId: string | null = "org-1") {
    const client = new InfluxClient(createLogger("silent").logger);
    const ensureBucket = vi.fn(async (name: string) => void buckets.push(name));
    Object.assign(client as unknown as object, {
      config: { url: "http://x", org: "o", bucket: "sowel", token: "t" },
      getOrgId: async () => orgId,
      listBuckets: async () => buckets.map((name) => ({ name })),
      ensureBucket,
    });
    return { client, ensureBucket };
  }

  it("keeps the reports a year, and says that the bucket is there", async () => {
    const { client, ensureBucket } = primed([]);
    expect(await client.ensureBatteryBucket()).toBe(true);
    expect(ensureBucket).toHaveBeenCalledWith("sowel-battery", 365 * 86_400, "org-1");
  });

  it("says no when InfluxDB does not answer or refuses, without throwing", async () => {
    expect(await primed([], null).client.ensureBatteryBucket()).toBe(false);
    const refused = primed([]);
    refused.ensureBucket.mockResolvedValue(undefined);
    expect(await refused.client.ensureBatteryBucket()).toBe(false);
    refused.ensureBucket.mockRejectedValue(new Error("away"));
    expect(await refused.client.ensureBatteryBucket()).toBe(false);
    expect(await new InfluxClient(createLogger("silent").logger).ensureBatteryBucket()).toBe(false);
  });
});

// #1284 — a fresh install starts Sowel before InfluxDB answers.
describe("InfluxClient.waitUntilReady", () => {
  const logger = createLogger("silent").logger;

  function withOrgLookups(results: Array<string | null>) {
    const client = new InfluxClient(logger);
    const inner = client as unknown as { config: unknown; getOrgId: () => Promise<string | null> };
    inner.config = { url: "http://x", org: "o", bucket: "sowel", token: "t" };
    const getOrgId = vi.fn();
    for (const r of results) getOrgId.mockResolvedValueOnce(r);
    inner.getOrgId = getOrgId;
    return { client, getOrgId };
  }

  it("retries until the org resolves", async () => {
    const { client, getOrgId } = withOrgLookups([null, null, "org-1"]);
    await expect(client.waitUntilReady({ intervalMs: 1, timeoutMs: 1000 })).resolves.toBe(true);
    expect(getOrgId).toHaveBeenCalledTimes(3);
  });

  it("answers at once when InfluxDB is already up", async () => {
    const { client, getOrgId } = withOrgLookups(["org-1"]);
    await expect(client.waitUntilReady({ intervalMs: 1, timeoutMs: 1000 })).resolves.toBe(true);
    expect(getOrgId).toHaveBeenCalledOnce();
  });

  it("gives up after the timeout instead of blocking", async () => {
    const { client, getOrgId } = withOrgLookups([]);
    getOrgId.mockResolvedValue(null);
    await expect(client.waitUntilReady({ intervalMs: 5, timeoutMs: 30 })).resolves.toBe(false);
    expect(getOrgId.mock.calls.length).toBeGreaterThan(1);
  });

  it("returns false without a config", async () => {
    const client = new InfluxClient(logger);
    await expect(client.waitUntilReady({ intervalMs: 1, timeoutMs: 10 })).resolves.toBe(false);
  });
});

// #1036 — a late rain hour goes straight to the hourly buckets, each within its retention.
describe("InfluxClient.writeLateRainHour", () => {
  const logger = createLogger("silent").logger;
  const NOW_MS = Date.UTC(2026, 9, 10, 10, 20);

  function primed() {
    const client = new InfluxClient(logger);
    const writers = new Map<
      string,
      { writePoint: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }
    >();
    const inner = client as unknown as { client: unknown; config: unknown; _connected: boolean };
    inner.client = {
      getWriteApi: (_org: string, bucket: string) => {
        const w = {
          writePoint: vi.fn(),
          flush: vi.fn().mockResolvedValue(undefined),
          dispose: vi.fn(),
        };
        writers.set(bucket, w);
        return w;
      },
    };
    inner.config = { url: "http://x", org: "o", bucket: "sowel", token: "t" };
    inner._connected = true;
    return { client, writers };
  }

  const point = {} as never;
  const daysAgo = (d: number) => NOW_MS / 1000 - d * 86_400;

  it("writes a recent hour to both the hourly and the rain-hourly bucket", () => {
    const { client, writers } = primed();
    client.writeLateRainHour(point, daysAgo(1), NOW_MS);
    expect(writers.get("sowel-hourly")?.writePoint).toHaveBeenCalledWith(point);
    expect(writers.get("sowel-rain-hourly")?.writePoint).toHaveBeenCalledWith(point);
  });

  it("writes an hour past the hourly retention to the rain-hourly bucket only", () => {
    const { client, writers } = primed();
    client.writeLateRainHour(point, daysAgo(120), NOW_MS);
    expect(writers.has("sowel-hourly")).toBe(false);
    expect(writers.get("sowel-rain-hourly")?.writePoint).toHaveBeenCalledWith(point);
  });

  it("drops an hour older than both retentions", () => {
    const { client, writers } = primed();
    client.writeLateRainHour(point, daysAgo(400), NOW_MS);
    expect(writers.has("sowel-hourly")).toBe(false);
    expect(writers.has("sowel-rain-hourly")).toBe(false);
  });

  it("closes both writers on disconnect", async () => {
    const { client, writers } = primed();
    client.writeLateRainHour(point, daysAgo(1), NOW_MS);
    await client.disconnect();
    expect(writers.get("sowel-hourly")?.dispose).toHaveBeenCalledOnce();
    expect(writers.get("sowel-rain-hourly")?.dispose).toHaveBeenCalledOnce();
  });
});
