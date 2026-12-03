import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createLogger } from "../core/logger.js";
import type { AnnexStatus } from "../shared/types.js";
import {
  AnnexClient,
  DEFAULT_TIMINGS,
  DETAIL_DETACHED,
  DETAIL_NO_SEAT,
  DETAIL_NOT_CONFIRMED,
  DETAIL_SILENT,
  type AnnexTimings,
} from "./annex-client.js";
import { FakeBox, MAX_SEATS } from "./test/fake-box.js";
import { pairWithBox } from "./annex-pairing.js";

// Spec 230, slice A — the client of one box (FR3), against the fake box.
// Delays are shortened through `timings`; the production values are pinned
// by the first test.

const silentLogger = createLogger("silent").logger;
const FAST: Partial<AnnexTimings> = {
  reconnectMs: 150,
  silenceMs: 400,
  requestTimeoutMs: 300,
  busyRetryMs: 50,
};

let box: FakeBox;
let client: AnnexClient | null = null;
let statuses: { status: AnnexStatus; detail: string | null }[];
const others: FakeBox[] = [];

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const last = () => statuses[statuses.length - 1]?.status;

async function attachedClient(
  timings: Partial<AnnexTimings> = FAST,
  onEvents?: (e: Record<string, unknown>[]) => void,
): Promise<AnnexClient> {
  const paired = await pairWithBox(box.address, { code: box.code, name: "Sowel" });
  client = new AnnexClient({
    annexId: "a-1",
    address: box.address,
    token: paired.token,
    logger: silentLogger,
    topics: ["system"],
    onStatus: (status, detail) => statuses.push({ status, detail }),
    onEvents,
    timings,
  });
  return client;
}

beforeEach(async () => {
  statuses = [];
  box = new FakeBox();
  await box.start();
});

afterEach(async () => {
  client?.stop();
  client = null;
  await box.stop();
  for (const b of others.splice(0)) await b.stop();
});

describe("AnnexClient (spec 230, FR3)", () => {
  it("keeps the spec's delays: 10 s between attempts, 45 s of silence, 10 s per request, 1 s before a Busy retry", () => {
    expect(DEFAULT_TIMINGS).toEqual({
      reconnectMs: 10_000,
      silenceMs: 45_000,
      requestTimeoutMs: 10_000,
      busyRetryMs: 1_000,
      // Slice C (FR11): 500 ms before an order's Busy retry; an order not
      // started within 10 s is dropped; 13 s for the box's answer (its own
      // order deadline is 12 s plus 0.5 s).
      orderBusyRetryMs: 500,
      orderQueueLimitMs: 10_000,
      orderTimeoutMs: 13_000,
    });
  });

  it("is connected once the socket is open and the health gave a version; subscribes after `connected`; sends no Origin", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    expect(c.getStatus()).toEqual({ status: "connected", statusDetail: null, version: "0.12.0" });
    await waitFor(() => box.received.length > 0);
    expect(JSON.parse(box.received[0])).toEqual({ type: "subscribe", topics: ["system"] });
    expect(box.upgradeOrigins).toEqual([undefined]);
  });

  it("a health without `version` is not a connection", async () => {
    box.healthWithoutVersion = true;
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "unreachable");
    expect(statuses.some((s) => s.status === "connected")).toBe(false);
    expect(c.getStatus().statusDetail).toBe(DETAIL_NOT_CONFIRMED);
  });

  it("a closed socket: unreachable, then one attempt per delay, never two at once", async () => {
    // A long silence delay, so that no silence closes the socket during the count.
    const c = await attachedClient({ ...FAST, silenceMs: 5000 });
    c.start();
    await waitFor(() => last() === "connected");
    box.closeAll(1001, "Going away");
    await waitFor(() => last() === "unreachable");
    expect(box.liveSockets).toBeLessThanOrEqual(1);
    await waitFor(() => last() === "connected");
    // One reconnection only: the first socket plus one.
    expect(box.connections).toBe(2);
    await sleep(400);
    expect(box.connections).toBe(2);
  });

  it("a box switched off and on again: unreachable, then connected without a hand on it", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    await box.stop();
    await waitFor(() => last() === "unreachable");
    const before = box.upgradeOrigins.length;
    await sleep(500); // three or four attempts while off, none answered
    await box.start();
    await waitFor(() => last() === "connected");
    // Attempts at the reconnection delay, not in a tight loop.
    expect(box.upgradeOrigins.length - before).toBeLessThanOrEqual(2);
  });

  it("no frame for the silence delay: the socket is closed and tried again", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    // The fake box sends no ping: after `connected`, silence.
    await waitFor(() => statuses.some((s) => s.detail === DETAIL_SILENT), 2000);
    await waitFor(() => last() === "connected");
    expect(box.connections).toBeGreaterThanOrEqual(2);
  });

  it("close 4001: detached, and nothing tried again", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    box.detachFromBox();
    await waitFor(() => last() === "detached");
    expect(c.getStatus().statusDetail).toBe(DETAIL_DETACHED);
    const upgrades = box.upgradeOrigins.length;
    await sleep(500);
    expect(box.upgradeOrigins.length).toBe(upgrades);
  });

  it("a 401 on a route other than the health: detached", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    // The box forgets the token without closing the socket (a reset), then a read.
    (box as unknown as { token: string | null }).token = "swl_other";
    const res = await c.request("GET", "/api/v1/devices");
    expect(res.status).toBe(401);
    expect(last()).toBe("detached");
  });

  it("close 1013 and an HTTP 503 on the upgrade: no seat, unreachable, tried again", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    box.closeAll(1013, "Try again later");
    await waitFor(() => statuses.some((s) => s.detail === DETAIL_NO_SEAT));
    expect(last()).toBe("unreachable");
    await waitFor(() => last() === "connected");

    // Every seat taken by others: the host program answers 503 before the upgrade.
    c.stop();
    statuses = [];
    const { default: WebSocket } = await import("ws");
    const seats: InstanceType<typeof WebSocket>[] = [];
    for (let i = 0; i < MAX_SEATS; i++) {
      const ws = new WebSocket(`${box.address.replace("http", "ws")}/ws`, {
        headers: { Authorization: `Bearer ${box.currentToken}` },
      });
      await new Promise((r) => ws.once("open", r));
      seats.push(ws);
    }
    c.start();
    await waitFor(() => statuses.some((s) => s.detail === DETAIL_NO_SEAT));
    expect(last()).toBe("unreachable");
    for (const ws of seats) ws.close();
    await waitFor(() => last() === "connected");
  });

  it("a 401 before the upgrade: detached, nothing tried again", async () => {
    box.upgradeStatus = 401;
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "detached");
    const upgrades = box.upgradeOrigins.length;
    await sleep(400);
    expect(box.upgradeOrigins.length).toBe(upgrades);
  });

  it("a request lost after a restart changes nothing of the new link", async () => {
    const c = await attachedClient({ ...FAST, requestTimeoutMs: 600, silenceMs: 5000 });
    c.start();
    await waitFor(() => last() === "connected");
    box.answerDelayMs = 2000;
    const old = c.request("GET", "/api/v1/devices"); // will time out at the "old" link
    await sleep(50);
    box.answerDelayMs = 0;
    statuses = [];
    // The same address (`localhost` may resolve to ::1 first, where the fake box does not listen).
    c.restart(box.address, box.currentToken!);
    // The queue is behind the hanging request; the socket of the new link opens meanwhile.
    await expect(old).rejects.toThrow(/No answer from/);
    await waitFor(() => last() === "connected");
    await sleep(300);
    // The old request's timeout never touched the new link.
    expect(statuses.map((s) => s.status)).toEqual(["connecting", "connected"]);
  });

  it("a request timeout clears the silence timer of the lost socket", async () => {
    // The next attempt comes after the old silence deadline would have passed.
    const c = await attachedClient({
      ...FAST,
      silenceMs: 500,
      requestTimeoutMs: 300,
      reconnectMs: 500,
    });
    c.start();
    await waitFor(() => last() === "connected");
    statuses = [];
    box.answerDelayMs = 1000;
    await expect(c.request("GET", "/api/v1/devices")).rejects.toThrow(/No answer from/);
    box.answerDelayMs = 0;
    await waitFor(() => last() === "connected");
    expect(statuses.some((s) => s.detail === DETAIL_SILENT)).toBe(false);
  });

  it("three calls made together are sent one after the other", async () => {
    const c = await attachedClient();
    box.answerDelayMs = 30;
    const answers = await Promise.all([
      c.request("GET", "/api/v1/devices"),
      c.request("GET", "/api/v1/zones"),
      c.request("GET", "/api/v1/equipments"),
    ]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(box.maxConcurrent).toBe(1);
    expect(box.requests.slice(-3)).toEqual([
      "GET /api/v1/devices",
      "GET /api/v1/zones",
      "GET /api/v1/equipments",
    ]);
  });

  it("a read answered 503 Busy is sent again once, after the retry delay", async () => {
    const c = await attachedClient();
    box.busyAnswers = 1;
    const started = Date.now();
    const res = await c.request("GET", "/api/v1/zones");
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
    expect(box.requests.filter((r) => r === "GET /api/v1/zones")).toHaveLength(2);

    box.busyAnswers = 2; // busy twice: one retry only, the second Busy is the answer
    const again = await c.request("GET", "/api/v1/zones");
    expect(again.status).toBe(503);
  });

  it("a request with no answer in time: unreachable, the socket started over", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    box.answerDelayMs = 1000;
    await expect(c.request("GET", "/api/v1/devices")).rejects.toThrow(/No answer from/);
    expect(last()).toBe("unreachable");
    box.answerDelayMs = 0;
    await waitFor(() => last() === "connected");
  });

  it("invalid JSON, an unknown message, a 2 MB frame: ignored, the client stays up", async () => {
    const received: Record<string, unknown>[][] = [];
    const c = await attachedClient(FAST, (e) => received.push(e));
    c.start();
    await waitFor(() => last() === "connected");
    box.sendRaw("{not json");
    box.sendRaw(JSON.stringify({ type: "something.new" }));
    box.sendRaw(JSON.stringify([{ type: "device.data.updated", deviceId: "d" }, 42, null]));
    await waitFor(() => received.length === 1);
    expect(received[0]).toEqual([{ type: "device.data.updated", deviceId: "d" }]);
    expect(last()).toBe("connected");
    // Past the frame limit the socket is closed (1009) and opened again.
    box.sendRaw("x".repeat(2 * 1024 * 1024));
    await waitFor(() => last() === "unreachable");
    await waitFor(() => last() === "connected");
  });

  it("never puts the token in a status, a detail or a log line", async () => {
    const lines: string[] = [];
    const { Writable } = await import("node:stream");
    const pino = (await import("pino")).default;
    const sink = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logger = pino({ level: "trace" }, sink);
    const paired = await pairWithBox(box.address, { code: box.code, name: "Sowel" });
    client = new AnnexClient({
      annexId: "a-1",
      address: box.address,
      token: paired.token,
      logger,
      topics: ["system"],
      onStatus: (status, detail) => statuses.push({ status, detail }),
      timings: FAST,
    });
    client.start();
    await waitFor(() => last() === "connected");
    box.sendRaw("{not json");
    box.closeAll(1013);
    await waitFor(() => last() === "connected");
    box.detachFromBox();
    await waitFor(() => last() === "detached");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).not.toContain(paired.token.slice(4));
    for (const s of statuses) expect(JSON.stringify(s)).not.toContain(paired.token.slice(4));
  });
});
