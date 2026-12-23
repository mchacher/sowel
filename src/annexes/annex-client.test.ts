import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { createLogger } from "../core/logger.js";
import type { AnnexStatus } from "../shared/types.js";
import {
  AnnexClient,
  AnnexLinkChangedError,
  AnnexOrderNoAnswerError,
  DEFAULT_TIMINGS,
  DETAIL_DETACHED,
  DETAIL_FORBIDDEN_HOST,
  DETAIL_NO_SEAT,
  DETAIL_NOT_CONFIRMED,
  DETAIL_SILENT,
  DETAIL_TRY_AGAIN_LATER,
  type AnnexTimings,
} from "./annex-client.js";
import { FakeBox, MAX_SEATS, recordedAnnex } from "./test/fake-box.js";
import { pairWithBox } from "./annex-pairing.js";

// Spec 230, slice A — the client of one box (FR3), against the fake box.
// Delays are shortened through `timings`; the production values are pinned
// by the first test. The review fixes of 2026-12-05 (night notes) add the
// queue bound to its link, the firmware's close codes, the connection
// failures, the confirmation grace and the purged keep-alive connection.

const silentLogger = createLogger("silent").logger;
const FAST: Partial<AnnexTimings> = {
  reconnectMs: 150,
  silenceMs: 400,
  requestTimeoutMs: 300,
  busyRetryMs: 50,
  confirmGraceMs: 250,
};
/** For a test that counts connections or statuses: neither a silence nor a slow
 *  machine (#1479) drops the link and adds one. */
const STEADY: Partial<AnnexTimings> = { ...FAST, silenceMs: 5000, requestTimeoutMs: 3000 };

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
      // started within 10 s is dropped; 15 s for the box's answer (its own
      // order deadline is 12 s plus 0.5 s, behind the firmware's one script
      // thread).
      orderBusyRetryMs: 500,
      orderQueueLimitMs: 10_000,
      orderTimeoutMs: 15_000,
      // A health without `version`: 2 s for a 4001 to arrive first.
      confirmGraceMs: 2_000,
    });
  });

  it("is connected once the socket is open and the health gave a version; subscribes after `connected`; sends no Origin", async () => {
    const c = await attachedClient(STEADY);
    c.start();
    await waitFor(() => last() === "connected");
    expect(c.getStatus()).toEqual({
      status: "connected",
      statusDetail: null,
      version: "0.12.0",
      mode: "normal",
    });
    await waitFor(() => box.received.length > 0);
    expect(JSON.parse(box.received[0])).toEqual({ type: "subscribe", topics: ["system"] });
    expect(box.upgradeOrigins).toEqual([undefined]);
  });

  it("a health without `version` is not a connection: unreachable once the grace for a close passed", async () => {
    box.healthWithoutVersion = true;
    const c = await attachedClient(STEADY);
    c.start();
    const started = Date.now();
    await waitFor(() => last() === "unreachable");
    expect(Date.now() - started).toBeGreaterThanOrEqual(FAST.confirmGraceMs!);
    expect(statuses.some((s) => s.status === "connected")).toBe(false);
    expect(c.getStatus().statusDetail).toBe(DETAIL_NOT_CONFIRMED);
  });

  it("a health without `version` followed by a 4001 within the grace: detached, never unreachable", async () => {
    // The firmware notes the token, answers the health, then closes 4001: the
    // close must win over the health's silence (review fix 5).
    box.healthWithoutVersion = true;
    box.closeAfterUpgrade = { code: 4001, reason: "Invalid token", delayMs: 100 };
    const c = await attachedClient(STEADY);
    c.start();
    await waitFor(() => last() === "detached");
    expect(statuses.map((s) => s.status)).toEqual(["detached"]);
    expect(c.getStatus().statusDetail).toBe(DETAIL_DETACHED);
    await sleep(FAST.confirmGraceMs! + 100);
    expect(last()).toBe("detached");
  });

  it("a closed socket: unreachable, then one attempt per delay, never two at once", async () => {
    const c = await attachedClient(STEADY);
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

  it("close 1013 (no seat, or too many events) and an HTTP 503 on the upgrade: unreachable, tried again", async () => {
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "connected");
    // Mid-session: the firmware's event queue overflowed (`live/mod.rs`).
    box.closeAll(1013, "Try again later");
    await waitFor(() => statuses.some((s) => s.detail === DETAIL_TRY_AGAIN_LATER));
    expect(last()).toBe("unreachable");
    await waitFor(() => last() === "connected");

    // Right after the 101: no seat (the firmware's `live_ws.rs`).
    statuses = [];
    box.closeAfterUpgrade = { code: 1013, reason: "Try again later" };
    box.closeAll(1001);
    await waitFor(() => statuses.some((s) => s.detail === DETAIL_TRY_AGAIN_LATER));
    const upgrades = box.upgradeOrigins.length;
    box.closeAfterUpgrade = null;
    await waitFor(() => last() === "connected");
    expect(box.upgradeOrigins.length).toBeGreaterThan(upgrades);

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

  it("close 4003 after the 101 (Forbidden host): the address refused, tried again until the admin fixes it", async () => {
    box.closeAfterUpgrade = { code: 4003, reason: "Forbidden host" };
    const c = await attachedClient();
    c.start();
    await waitFor(() => statuses.some((s) => s.detail === DETAIL_FORBIDDEN_HOST));
    expect(last()).toBe("unreachable");
    expect(DETAIL_FORBIDDEN_HOST).toBe("The box refuses this address: use its IP address");
    const upgrades = box.upgradeOrigins.length;
    // Tried again, as a loss: the admin will give the box's IP address.
    await waitFor(() => box.upgradeOrigins.length > upgrades);
    box.closeAfterUpgrade = null;
    await waitFor(() => last() === "connected");
  });

  it("close 4001 after the 101: detached, nothing tried again", async () => {
    box.closeAfterUpgrade = { code: 4001, reason: "Invalid token" };
    const c = await attachedClient();
    c.start();
    await waitFor(() => last() === "detached");
    const upgrades = box.upgradeOrigins.length;
    await sleep(400);
    expect(box.upgradeOrigins.length).toBe(upgrades);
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

  it("the box hangs mid-reconcile with six reads queued, back later: the stale reads never run, the new link stays up", async () => {
    // Review fix 1. Scaled: a read's 10 s is 200 ms, the 10 s between
    // attempts 100 ms, the box back "25 s" later is 500 ms. Before the fix
    // the five reads queued behind the first ran one after the other against
    // the box, and the ones that timed out after the new socket opened
    // dropped it: a loss every 10 s for a minute.
    const c = await attachedClient({
      reconnectMs: 100,
      silenceMs: 5000,
      requestTimeoutMs: 200,
      busyRetryMs: 50,
    });
    c.start();
    await waitFor(() => last() === "connected");
    // From here only: a slow start may have lost the link once already (#1479).
    statuses = [];
    const before = box.count("GET /api/v1/devices");
    box.freeze();
    const reads = Array.from({ length: 6 }, () =>
      c.request("GET", "/api/v1/devices").then(
        () => "answered",
        (err: unknown) => (err as Error).name,
      ),
    );
    setTimeout(() => box.thaw(), 500);
    const settled = await Promise.all(reads);
    // The first timed out (the loss); the five behind it failed unsent, at once.
    expect(settled).toEqual([
      "AnnexUnreachableError",
      ...Array.from({ length: 5 }, () => "AnnexLinkChangedError"),
    ]);
    expect(box.count("GET /api/v1/devices") - before).toBe(1);
    await waitFor(() => last() === "connected");
    // One loss only, and the recovery right after the box came back.
    expect(statuses.filter((s) => s.status === "unreachable")).toHaveLength(1);
    await sleep(500);
    expect(last()).toBe("connected");
    expect(statuses.filter((s) => s.status === "unreachable")).toHaveLength(1);
  });

  it("a read queued on a link that was lost fails unsent and leaves the next link alone", async () => {
    const c = await attachedClient({ ...FAST, silenceMs: 5000 });
    c.start();
    await waitFor(() => last() === "connected");
    box.answerDelayMs = 200;
    const first = c.request("GET", "/api/v1/zones");
    const second = c.request("GET", "/api/v1/zones");
    await sleep(50);
    box.closeAll(1001); // the link is lost while the first read is in flight
    await waitFor(() => last() === "unreachable");
    await expect(first).resolves.toMatchObject({ status: 200 });
    await expect(second).rejects.toBeInstanceOf(AnnexLinkChangedError);
    box.answerDelayMs = 0;
    await waitFor(() => last() === "connected");
    expect(box.count("GET /api/v1/zones")).toBe(1);
  });

  it("an order whose connection the box cut after it was written: its fate unknown, the link kept", async () => {
    // Review fix 4, the reviewer's split: a reset means the request was
    // written and may have reached the box (undici's "other side closed"),
    // so an order is "maybe carried out", never sent again, and the silence
    // timer watches the link. A read on a reset is sent once more (fix 6).
    const c = await attachedClient({ ...FAST, silenceMs: 5000 });
    c.start();
    await waitFor(() => last() === "connected");
    box.resetNext = 1;
    const order = c.sendOrder("/api/v1/equipments/e/orders/state", true);
    await expect(order).rejects.toBeInstanceOf(AnnexOrderNoAnswerError);
    expect(box.orders).toHaveLength(0);
    expect(box.count("POST /api/v1/equipments/e/orders/state")).toBe(1);
    expect(last()).toBe("connected");
  });

  it("an order sent to a box that is off (connection refused) is unreachable, not 'no answer': nothing left Sowel", async () => {
    // Review fix 4.
    const c = await attachedClient({ ...FAST, silenceMs: 5000 });
    c.start();
    await waitFor(() => last() === "connected");
    // The HTTP port closed under an open socket: the socket's close is held
    // back by stopping the box only after the order is queued.
    const address = box.address;
    const stopped = box.stop();
    const order = c.sendOrder("/api/v1/equipments/e/orders/state", true);
    await stopped;
    await expect(order).rejects.toMatchObject({ name: "AnnexUnreachableError", reached: false });
    await expect(order).rejects.not.toBeInstanceOf(AnnexOrderNoAnswerError);
    expect(c.getStatus().status).toBe("unreachable");
    expect(address).toBe(box.address);
  });

  it("a GET on a kept-alive connection the box purged is sent once more, on a fresh one", async () => {
    // Review fix 6: the box closes its least recently used socket; Node keeps
    // an idle connection a few seconds. Cut before any byte: once more.
    const c = await attachedClient({ ...FAST, silenceMs: 5000 });
    c.start();
    await waitFor(() => last() === "connected");
    box.resetNext = 1;
    const res = await c.request("GET", "/api/v1/zones");
    expect(res.status).toBe(200);
    expect(box.count("GET /api/v1/zones")).toBe(2);
    expect(last()).toBe("connected");
    // Twice in a row: the link is lost (no third send).
    box.resetNext = 2;
    await expect(c.request("GET", "/api/v1/zones")).rejects.toMatchObject({ reached: false });
    expect(box.count("GET /api/v1/zones")).toBe(4);
    expect(last()).toBe("unreachable");
  });

  it("takes the box's pings as signs of life, a fragmented batch as one message, a chunked list as one answer", async () => {
    const received: Record<string, unknown>[][] = [];
    const c = await attachedClient({ ...FAST, silenceMs: 300 }, (e) => received.push(e));
    box.pingIntervalMs = 100;
    box.fragmentFrames = true;
    box.chunkedLists = true;
    box.snapshot = recordedAnnex();
    c.start();
    await waitFor(() => last() === "connected");
    await sleep(700); // past two silence delays: the pings kept the link
    expect(statuses.some((s) => s.detail === DETAIL_SILENT)).toBe(false);
    expect(last()).toBe("connected");
    box.pushEvents([{ type: "device.data.updated", deviceId: "d", key: "k", value: 1 }]);
    await waitFor(() => received.length === 1);
    expect(received[0]).toEqual([
      { type: "device.data.updated", deviceId: "d", key: "k", value: 1 },
    ]);
    const res = await c.request("GET", "/api/v1/devices");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body) && res.body.length).toBe(8);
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
