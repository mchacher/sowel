import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineEvent } from "../shared/types.js";
import { EventBus } from "./event-bus.js";
import { InfluxClient, Point } from "./influx-client.js";
import type { InfluxClientTuning } from "./influx-client.js";
import { createLogger } from "./logger.js";
import type { Logger } from "./logger.js";

/**
 * #1701: InfluxDB away for a while, against a real local HTTP server. The delays
 * are shortened, the code path is the production one.
 */

const FAST: InfluxClientTuning = {
  batchLines: 20,
  flushIntervalMs: 10,
  minRetryDelayMs: 10,
  maxRetryDelayMs: 40,
  alarmGraceMs: 100,
};

type Answer = number | "hang" | { status: number; headers: Record<string, string> };

/** Stand-in for InfluxDB's write endpoint: keeps the lines it accepts, per bucket. */
class FakeInflux {
  answer: Answer | ((bucket: string, lines: string[]) => Answer) = 204;
  accepted = new Map<string, string[]>();
  batchSizes: number[] = [];
  requests = 0;
  parallel = 0;
  maxParallel = 0;
  private server: Server;
  port = 0;

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      this.parallel++;
      this.maxParallel = Math.max(this.maxParallel, this.parallel);
      res.on("close", () => this.parallel--);
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        this.requests++;
        const raw = Buffer.concat(chunks);
        const body = req.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
        const lines = body.toString().split("\n").filter(Boolean);
        const bucket = new URL(req.url ?? "", "http://x").searchParams.get("bucket") ?? "";
        const answer = typeof this.answer === "function" ? this.answer(bucket, lines) : this.answer;
        if (answer === "hang") return;
        const { status, headers } =
          typeof answer === "number" ? { status: answer, headers: {} } : answer;
        if (status === 204) {
          this.batchSizes.push(lines.length);
          this.accepted.set(bucket, [...(this.accepted.get(bucket) ?? []), ...lines]);
        }
        res.writeHead(status, headers).end();
      });
    });
  }

  async start(port = 0): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(port, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  count(bucket: string): number {
    return this.accepted.get(bucket)?.length ?? 0;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = (check: () => void) => vi.waitFor(check, { timeout: 5_000, interval: 10 });

function spyLogger(): {
  logger: Logger;
  lines: Array<{ level: string; msg: string; ctx: object }>;
} {
  const lines: Array<{ level: string; msg: string; ctx: object }> = [];
  const base = createLogger("silent").logger;
  const at =
    (level: string) =>
    (ctx: object | string, msg?: string): void => {
      lines.push({ level, msg: msg ?? String(ctx), ctx: typeof ctx === "object" ? ctx : {} });
    };
  const logger = Object.assign(Object.create(base) as Logger, {
    info: at("info"),
    warn: at("warn"),
    error: at("error"),
    child: () => logger,
  });
  return { logger, lines };
}

describe("InfluxDB outage (#1701)", () => {
  const influx: FakeInflux[] = [];
  const clients: InfluxClient[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(clients.splice(0).map((c) => c.disconnect()));
    await Promise.all(influx.splice(0).map((s) => s.stop()));
  });

  async function setup(tuning: InfluxClientTuning = {}) {
    const server = new FakeInflux();
    await server.start();
    influx.push(server);
    const { logger, lines } = spyLogger();
    const bus = new EventBus(logger);
    const alarms: Array<Extract<EngineEvent, { type: `system.alarm.${string}` }>> = [];
    bus.on((e) => {
      if (e.type === "system.alarm.raised" || e.type === "system.alarm.resolved") alarms.push(e);
    });
    const client = new InfluxClient(logger, bus, { ...FAST, ...tuning });
    client.connect({ url: `http://127.0.0.1:${server.port}`, token: "t", org: "o", bucket: "raw" });
    clients.push(client);
    let sent = 0;
    const write = (n: number) => {
      for (let i = 0; i < n; i++) client.writePoint(new Point("m").floatField("v", sent++));
    };
    return { server, client, alarms, log: lines, write };
  }

  it("loses nothing when the server answers 503, then recovers", async () => {
    const { server, client, write } = await setup();
    server.answer = 503;
    for (let i = 0; i < 30; i++) {
      write(5);
      await sleep(10);
    }
    expect(client.getStats().pointsWritten24h).toBe(0);
    expect(client.getStats().errors24h).toBeGreaterThan(0);

    server.answer = 204;
    await until(() => expect(server.count("raw")).toBe(150));
    expect(new Set(server.accepted.get("raw")?.map((l) => /v=(\d+)/.exec(l)?.[1])).size).toBe(150);
    expect(client.getStats().pointsWritten24h).toBe(150);
  });

  it("loses nothing when the connection is refused, then recovers", async () => {
    const { server, client, write } = await setup();
    const { port } = server;
    await server.stop();
    influx.pop();
    for (let i = 0; i < 20; i++) {
      write(5);
      await sleep(10);
    }
    const back = new FakeInflux();
    await back.start(port);
    influx.push(back);
    await until(() => expect(back.count("raw")).toBe(100));
    expect(client.getStats().pointsWritten24h).toBe(100);
  });

  it("covers the energy-hourly and both rain buckets too", async () => {
    const { server, client } = await setup();
    server.answer = 503;
    const nowS = Math.floor(Date.now() / 1000);
    client.writeEnergyHourlyPoint(new Point("m").floatField("v", 1));
    client.writeLateRainHour(new Point("m").floatField("mean", 1), nowS - 7200);
    await sleep(100);
    server.answer = 204;
    await until(() => {
      for (const b of ["raw-energy-hourly", "raw-hourly", "raw-rain-hourly"]) {
        expect(server.count(b), b).toBe(1);
      }
    });
    expect(client.getStats().pointsWritten24h).toBe(3);
  });

  it("writes a late point at the time it was measured", async () => {
    const { server, client } = await setup();
    server.answer = 503;
    client.writePoint(new Point("m").floatField("v", 1));
    const measuredAt = Math.floor(Date.now() / 1000);
    await sleep(2_100);
    server.answer = 204;
    await until(() => expect(server.count("raw")).toBe(1));
    const stamp = Number(server.accepted.get("raw")?.[0]?.split(" ").pop());
    expect(stamp - measuredAt).toBeLessThanOrEqual(1);
  });

  it("sends the backlog in full batches, one after the other", async () => {
    const { server, write } = await setup();
    server.answer = 503;
    for (let i = 0; i < 40; i++) {
      write(5);
      await sleep(12);
    }
    server.batchSizes = [];
    server.maxParallel = 0;
    server.answer = 204;
    await until(() => expect(server.count("raw")).toBe(200));
    // 200 points, 5 at a time: 40 requests if each flush were kept on its own.
    expect(server.batchSizes.length).toBeLessThanOrEqual(15);
    expect(Math.max(...server.batchSizes)).toBeLessThanOrEqual(20);
    expect(server.maxParallel).toBeLessThanOrEqual(2);
  });

  it("keeps the newest points and says so when too many wait", async () => {
    const { server, write, log } = await setup({ maxBufferedPoints: 100 });
    server.answer = 503;
    for (let i = 0; i < 15; i++) {
      write(20);
      await sleep(5);
    }
    await until(() =>
      expect(log.filter((l) => l.msg.startsWith("Too many points waiting"))).not.toHaveLength(0),
    );
    server.answer = 204;
    await until(() =>
      expect(server.accepted.get("raw")?.some((l) => l.includes("v=299"))).toBe(true),
    );
    await sleep(150);
    const kept = server.accepted.get("raw") ?? [];
    expect(kept.length).toBeLessThanOrEqual(120);
    expect(kept.some((l) => / v=0 /.test(l))).toBe(false);
    const dropped = log
      .filter((l) => l.msg.startsWith("Too many points waiting"))
      .reduce((sum, l) => sum + (l.ctx as { points: number }).points, 0);
    expect(kept.length + dropped).toBe(300);
  });

  it("raises one alarm after the grace, and ends it on recovery", async () => {
    const { server, client, alarms, log, write } = await setup();
    server.answer = 503;
    for (let i = 0; i < 25; i++) {
      write(5);
      client.writeEnergyHourlyPoint(new Point("m").floatField("v", i));
      await sleep(10);
    }
    expect(alarms.map((a) => a.type)).toEqual(["system.alarm.raised"]);
    expect(alarms[0]).toMatchObject({
      level: "warning",
      source: "history",
      messageKey: "alarms.history.unreachable",
    });

    server.answer = 204;
    await until(() => expect(alarms).toHaveLength(2));
    expect(alarms[1]).toMatchObject({ type: "system.alarm.resolved", alarmId: alarms[0]?.alarmId });
    expect(alarms[1]?.message).toContain("are being saved");
    await until(() => expect(server.count("raw-energy-hourly")).toBe(25));

    // One line per bucket when it starts, one when it ends, not one per try.
    expect(log.filter((l) => l.level === "warn")).toHaveLength(2);
    expect(log.filter((l) => l.msg === "InfluxDB takes the writes again")).toHaveLength(2);
  });

  it("stays silent for an outage shorter than the grace", async () => {
    const { server, alarms, write } = await setup({ alarmGraceMs: 2_000 });
    server.answer = 503;
    for (let i = 0; i < 10; i++) {
      write(5);
      await sleep(10);
    }
    server.answer = 204;
    await until(() => expect(server.count("raw")).toBe(50));
    expect(alarms).toEqual([]);
  });

  it.each([401, 404])("does not send again what a %i refuses, and says so", async (status) => {
    const { server, client, alarms, write } = await setup();
    server.answer = status;
    for (let i = 0; i < 20; i++) {
      write(1);
      await sleep(15);
    }
    expect(alarms).toHaveLength(1);
    expect(alarms[0]).toMatchObject({
      level: "error",
      messageKey: "alarms.history.refused",
      messageParams: { status },
    });
    await sleep(60);
    const requests = server.requests;
    await sleep(100);
    expect(server.requests).toBe(requests);

    server.answer = 204;
    write(1);
    await until(() => expect(alarms).toHaveLength(2));
    expect(alarms[1]?.message).toContain("20 measures could not be kept");
    expect(client.getStats().pointsWritten24h).toBe(1);
  });

  it("drops a rejected batch without holding the next ones, and without an alarm", async () => {
    const { server, client, alarms, log, write } = await setup({ alarmGraceMs: 0 });
    server.answer = (_bucket, lines) => (lines.some((l) => / v=0 /.test(l)) ? 400 : 204);
    write(1);
    await sleep(60);
    write(3);
    await until(() => expect(server.count("raw")).toBe(3));
    expect(client.getStats()).toEqual({ pointsWritten24h: 3, errors24h: 1 });
    expect(alarms).toEqual([]);
    expect(log.some((l) => l.msg.startsWith("InfluxDB rejected a batch"))).toBe(true);
  });

  it("does not loop on a Retry-After, which the library reads as milliseconds", async () => {
    const { server, write } = await setup({ minRetryDelayMs: 400, maxRetryDelayMs: 800 });
    server.answer = { status: 503, headers: { "Retry-After": "1" } };
    write(20);
    await sleep(350);
    expect(server.requests).toBe(1);
  });

  it("stops within its bound while the server hangs", async () => {
    const { server, client, log, write } = await setup();
    server.answer = "hang";
    write(5);
    await sleep(30);
    write(5);
    const started = Date.now();
    await client.disconnect();
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(log.find((l) => l.msg.includes("at the disconnect are lost"))?.ctx).toMatchObject({
      bucket: "raw",
      points: 10,
    });
  });

  it("stops at once while the server refuses, and writes what waits when it answers", async () => {
    const down = await setup();
    down.server.answer = 503;
    down.write(50);
    await sleep(50);
    const started = Date.now();
    await down.client.disconnect();
    expect(Date.now() - started).toBeLessThan(500);

    const up = await setup({ minRetryDelayMs: 60_000, maxRetryDelayMs: 60_000 });
    up.server.answer = 503;
    up.write(45);
    await sleep(50);
    up.server.answer = 204;
    await up.client.disconnect();
    expect(up.server.count("raw")).toBe(45);
  });
});
