import dns from "node:dns";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type Database from "better-sqlite3";
import { createLogger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import { SettingsManager } from "../core/settings-manager.js";
import { ZoneManager, ZoneError } from "../zones/zone-manager.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ROOT_ZONE_ID } from "../shared/constants.js";
import type { EngineEvent } from "../shared/types.js";
import { AnnexClient, type AnnexTimings } from "./annex-client.js";
import { AnnexManager, MAX_ANNEXES, type AnnexClientFactory } from "./annex-manager.js";
import { FakeBox } from "./test/fake-box.js";

// Spec 230, slice A — the annexes' manager (FR1, FR2, FR4) against fake boxes.

const silentLogger = createLogger("silent").logger;
const FAST: Partial<AnnexTimings> = {
  reconnectMs: 150,
  silenceMs: 2000,
  requestTimeoutMs: 300,
  busyRetryMs: 50,
};

const clientsWith =
  (timings: Partial<AnnexTimings>): AnnexClientFactory =>
  (row, hooks) =>
    new AnnexClient({
      annexId: row.id,
      address: row.address,
      token: row.token,
      logger: silentLogger,
      topics: ["system"],
      timings,
      ...hooks,
    });
const fastClients = clientsWith(FAST);

/** `saw` is read when the time is up, for the error to say what was there instead. */
async function waitFor(check: () => boolean, ms = 3000, saw?: () => unknown): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) {
      throw new Error(`timed out waiting${saw ? `, saw ${JSON.stringify(saw())}` : ""}`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

let db: Database.Database;
let manager: AnnexManager;
let events: EngineEvent[];
let zones: ZoneManager;
let settings: SettingsManager;
const boxes: FakeBox[] = [];

async function newBox(name = "solite"): Promise<FakeBox> {
  const box = new FakeBox({ name });
  await box.start();
  boxes.push(box);
  return box;
}

function attachInput(box: FakeBox, extra: Record<string, string> = {}) {
  return {
    address: box.address,
    code: box.code,
    name: "Garage",
    parentZoneId: ROOT_ZONE_ID,
    ...extra,
  };
}

beforeEach(() => {
  db = createMigratedTestDb();
  const bus = new EventBus(silentLogger);
  events = [];
  bus.on((e) => events.push(e));
  zones = new ZoneManager(db, bus, silentLogger);
  zones.ensureRootZone();
  settings = new SettingsManager(db);
  manager = new AnnexManager(db, bus, settings, zones, silentLogger, { makeClient: fastClients });
  manager.start();
});

afterEach(async () => {
  manager.stop();
  for (const b of boxes.splice(0)) await b.stop();
  db.close();
});

describe("AnnexManager (spec 230, slice A)", () => {
  it("attaches a box: created, connecting, then connected; the token in no answer and no event", async () => {
    const box = await newBox();
    const { annex, created } = await manager.attach(attachInput(box));
    expect(created).toBe(true);
    expect(annex).toMatchObject({
      name: "Garage",
      boxName: "solite",
      address: box.address,
      version: "0.12.0",
      parentZoneId: ROOT_ZONE_ID,
      zoneId: null,
      status: "connecting",
    });
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    expect(box.attached).toBe(true);
    const token = box.currentToken!;
    expect(JSON.stringify(manager.getAll())).not.toContain(token);
    expect(JSON.stringify(events)).not.toContain(token);
    expect(events.map((e) => e.type)).toContain("annex.created");
    expect(events).toContainEqual({
      type: "annex.status.changed",
      annexId: annex.id,
      status: "connected",
      statusDetail: null,
    });
  });

  it("the same box attached again: the same annex, a new token and address, nothing else changed", async () => {
    const box = await newBox();
    const first = await manager.attach(attachInput(box));
    await waitFor(() => manager.getById(first.annex.id)?.status === "connected");
    box.detachFromBox();
    await waitFor(() => manager.getById(first.annex.id)?.status === "detached");
    const oldToken = (
      db.prepare("SELECT token FROM annexes WHERE id = ?").get(first.annex.id) as { token: string }
    ).token;

    const again = await manager.attach(
      attachInput(box, { name: "Ignored", address: box.address.replace("127.0.0.1", "localhost") }),
    );
    expect(again.created).toBe(false);
    expect(again.annex.id).toBe(first.annex.id);
    expect(again.annex.name).toBe("Garage");
    expect(again.annex.address).toBe(box.address.replace("127.0.0.1", "localhost"));
    expect(manager.getAll()).toHaveLength(1);
    const newToken = (
      db.prepare("SELECT token FROM annexes WHERE id = ?").get(first.annex.id) as { token: string }
    ).token;
    expect(newToken).not.toBe(oldToken);
    await waitFor(() => manager.getById(first.annex.id)?.status === "connected");
  });

  it("two boxes with two names: two annexes, each with its own status", async () => {
    const a = await newBox("solite-aaaaaa");
    const b = await newBox("solite-bbbbbb");
    const annexA = (await manager.attach(attachInput(a, { name: "Garage" }))).annex;
    const annexB = (await manager.attach(attachInput(b, { name: "Studio" }))).annex;
    await waitFor(
      () =>
        manager.getById(annexA.id)?.status === "connected" &&
        manager.getById(annexB.id)?.status === "connected",
    );
    await b.stop();
    await waitFor(() => manager.getById(annexB.id)?.status === "unreachable");
    expect(manager.getById(annexA.id)?.status).toBe("connected");
  });

  it("removal: the box is asked to revoke the token; removed also when the box is off", async () => {
    const on = await newBox("solite-aaaaaa");
    const off = await newBox("solite-bbbbbb");
    const annexOn = (await manager.attach(attachInput(on))).annex;
    const annexOff = (await manager.attach(attachInput(off))).annex;

    await manager.remove(annexOn.id);
    expect(on.requests).toContain("DELETE /api/v1/system/sowel");
    expect(on.attached).toBe(false);
    expect(manager.getById(annexOn.id)).toBeNull();
    expect(events).toContainEqual({ type: "annex.removed", annexId: annexOn.id });

    await off.stop();
    await manager.remove(annexOff.id);
    expect(manager.getAll()).toHaveLength(0);
  });

  it("removal with hanging reads queued: the detach goes out on its own, within the detach timeout", async () => {
    // Review fix 7: the card is gone already; the stopped client's queue may
    // hold reads that each wait their 10 s. Here three reads the box never
    // answers, 2 s each: the detach must not wait behind them.
    const slowClients: AnnexClientFactory = (row, hooks) =>
      new AnnexClient({
        annexId: row.id,
        address: row.address,
        token: row.token,
        logger: silentLogger,
        topics: ["system"],
        timings: { ...FAST, requestTimeoutMs: 2000 },
        ...hooks,
      });
    manager.stop();
    manager = new AnnexManager(db, new EventBus(silentLogger), settings, zones, silentLogger, {
      makeClient: slowClients,
    });
    manager.start();
    const box = await newBox();
    const annex = (await manager.attach(attachInput(box))).annex;
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    box.holdPaths.add("/api/v1/devices");
    const client = manager.getClient(annex.id)!;
    const reads = [1, 2, 3].map(() => client.request("GET", "/api/v1/devices").catch(() => null));

    const started = Date.now();
    await manager.remove(annex.id);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(box.requests).toContain("DELETE /api/v1/system/sowel");
    expect(box.attached).toBe(false);
    await Promise.all(reads);
  });

  it("removing a detached annex does not call the box with its revoked token", async () => {
    // Review fix 8: the box would answer 401 `Invalid or expired token`.
    const box = await newBox();
    const annex = (await manager.attach(attachInput(box))).annex;
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    box.detachFromBox();
    await waitFor(() => manager.getById(annex.id)?.status === "detached");
    await manager.remove(annex.id);
    expect(box.requests).not.toContain("DELETE /api/v1/system/sowel");
    expect(manager.getById(annex.id)).toBeNull();
  });

  it("a box in safe mode refuses the detach: removed all the same", async () => {
    const box = await newBox();
    const annex = (await manager.attach(attachInput(box))).annex;
    box.safeMode = true;
    await manager.remove(annex.id);
    expect(box.requests).toContain("DELETE /api/v1/system/sowel");
    expect(box.attached).toBe(true); // the box still holds the token: its own detach, later
    expect(manager.getById(annex.id)).toBeNull();
  });

  it(`refuses a ${MAX_ANNEXES + 1}th annex with 409, and gives the box its token back`, async () => {
    for (let i = 0; i < MAX_ANNEXES; i++) {
      const box = await newBox(`solite-00000${i}`);
      await manager.attach(attachInput(box, { name: `Annex ${i}` }));
    }
    const ninth = await newBox("solite-ffffff");
    await expect(manager.attach(attachInput(ninth))).rejects.toMatchObject({
      status: 409,
      message: `Annex limit reached (${MAX_ANNEXES})`,
    });
    expect(ninth.attached).toBe(false);
    expect(manager.getAll()).toHaveLength(MAX_ANNEXES);
  }, 20_000);

  it("sends the home's name cut to 64 characters, `Sowel` when there is none, and Sowel's address when it fits", async () => {
    const box = await newBox();
    await manager.attach(attachInput(box));
    expect(box.pairBodies[0]).toEqual({ code: box.code, name: "Sowel" });

    const other = await newBox("solite-bbbbbb");
    settings.set("home.name", "M".repeat(80));
    await manager.attach({ ...attachInput(other), sowelUrl: "http://192.168.1.10:3000" });
    expect(other.pairBodies[0]).toEqual({
      code: other.code,
      name: "M".repeat(64),
      url: "http://192.168.1.10:3000",
    });
  });

  it("refuses an unknown parent zone, and an annex's own zone, before calling the box", async () => {
    const box = await newBox();
    await expect(manager.attach(attachInput(box, { parentZoneId: "nope" }))).rejects.toMatchObject({
      status: 400,
    });
    const { annex } = await manager.attach(attachInput(box));
    const grafted = zones.create({ name: "Garage", parentId: ROOT_ZONE_ID });
    db.prepare("UPDATE annexes SET zone_id = ? WHERE id = ?").run(grafted.id, annex.id);
    const other = await newBox("solite-bbbbbb");
    await expect(
      manager.attach(attachInput(other, { parentZoneId: grafted.id })),
    ).rejects.toMatchObject({ status: 400 });
    expect(other.pairBodies).toHaveLength(0);
  });

  it("a new address closes the old socket and tries the new one at once", async () => {
    // #1479: a busy machine can take longer than the fast request timeout, which
    // drops the link and connects again. The silence delay is past every wait
    // below: a socket left open would otherwise be alone after a silence.
    manager.stop();
    manager = new AnnexManager(db, new EventBus(silentLogger), settings, zones, silentLogger, {
      makeClient: clientsWith({ ...FAST, silenceMs: 10_000, requestTimeoutMs: 3000 }),
    });
    manager.start();
    const box = await newBox();
    const { annex } = await manager.attach(attachInput(box));
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    expect(box.liveSockets).toBe(1);
    const lookup = vi.spyOn(dns, "lookup");
    const connections = box.connections;
    const updated = manager.update(annex.id, {
      address: box.address.replace("127.0.0.1", "localhost"),
    });
    expect(updated.address).toContain("localhost");
    // The address itself, not a number of connections: a link that reconnected
    // on its own would make the count right for the wrong reason, or never right.
    // The socket goes to the IPv4 address of the name (#1374): the lookup shows the name.
    await waitFor(() => lookup.mock.calls.some(([host]) => host === "localhost"));
    lookup.mockRestore();
    await waitFor(() => box.connections > connections);
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    await waitFor(
      () => box.liveSockets === 1,
      3000,
      () => box.liveSockets,
    );
  });

  it("in shadow mode, a removal does not ask the box to revoke production's token", async () => {
    const box = await newBox();
    const shadowDb = db;
    const bus = new EventBus(silentLogger);
    const shadow = new AnnexManager(shadowDb, bus, settings, zones, silentLogger, {
      makeClient: fastClients,
      isShadow: () => true,
    });
    const { annex } = await manager.attach(attachInput(box));
    manager.stop();
    await shadow.remove(annex.id);
    expect(box.requests).not.toContain("DELETE /api/v1/system/sowel");
    expect(box.attached).toBe(true);
  });

  it("an update during a removal finds no annex, and leaves no client behind", async () => {
    const box = await newBox();
    const { annex } = await manager.attach(attachInput(box));
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    box.answerDelayMs = 200; // the box's detach takes a while
    const removing = manager.remove(annex.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(() => manager.update(annex.id, { name: "Late" })).toThrow(/Annex not found/);
    await removing;
    expect(manager.getClient(annex.id)).toBeUndefined();
    expect(manager.getAll()).toHaveLength(0);
  });

  it("the parent zone deleted during the pairing: refused, and the token given back", async () => {
    const box = await newBox();
    const parent = zones.create({ name: "Jardin", parentId: ROOT_ZONE_ID });
    box.pairDelayMs = 100;
    const attaching = manager.attach(attachInput(box, { parentZoneId: parent.id }));
    await new Promise((r) => setTimeout(r, 30));
    zones.delete(parent.id);
    await expect(attaching).rejects.toMatchObject({ status: 400 });
    expect(box.attached).toBe(false);
    expect(manager.getAll()).toHaveLength(0);
  });

  it("a parent zone with an annex under it cannot be deleted", async () => {
    const box = await newBox();
    const parent = zones.create({ name: "Jardin", parentId: ROOT_ZONE_ID });
    await manager.attach(attachInput(box, { parentZoneId: parent.id }));
    expect(() => zones.delete(parent.id)).toThrow(ZoneError);
    expect(() => zones.delete(parent.id)).toThrow(/annex "Garage"/);
  });

  it("stop() closes every socket; start() opens them again from the table", async () => {
    const a = await newBox("solite-aaaaaa");
    const b = await newBox("solite-bbbbbb");
    await manager.attach(attachInput(a));
    await manager.attach(attachInput(b));
    await waitFor(() => a.liveSockets === 1 && b.liveSockets === 1);
    manager.stop();
    await waitFor(() => a.liveSockets === 0 && b.liveSockets === 0);
    expect(manager.getClient(manager.getAll()[0].id)).toBeUndefined();
    manager.start();
    await waitFor(() => a.liveSockets === 1 && b.liveSockets === 1);
  });

  it("the box's mode, read at each connection: safe shown, absent or normal read as normal", async () => {
    const box = await newBox();
    box.healthMode = "safe";
    const { annex } = await manager.attach(attachInput(box));
    expect(annex.boxMode).toBe("normal");
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    expect(manager.getById(annex.id)?.boxMode).toBe("safe");
    const updated = events.filter(
      (e): e is Extract<EngineEvent, { type: "annex.updated" }> => e.type === "annex.updated",
    );
    expect(updated.at(-1)?.annex.boxMode).toBe("safe");

    // Out of safe mode (a reboot): the reconnection's health says normal.
    box.healthMode = "normal";
    const before = events.length;
    box.closeAll(1001);
    await waitFor(() => manager.getById(annex.id)?.status === "unreachable");
    expect(manager.getById(annex.id)?.boxMode).toBe("safe"); // the last read stands
    await waitFor(() => manager.getById(annex.id)?.status === "connected");
    expect(manager.getById(annex.id)?.boxMode).toBe("normal");
    expect(
      events.slice(before).some((e) => e.type === "annex.updated" && e.annex.boxMode === "normal"),
    ).toBe(true);

    // An older box sends no `mode`: normal, and no event for it.
    box.healthMode = "safe";
    box.closeAll(1001);
    await waitFor(() => manager.getById(annex.id)?.boxMode === "safe", 5000);
    box.healthMode = null;
    const mark = events.length;
    box.closeAll(1001);
    await waitFor(() => manager.getById(annex.id)?.boxMode === "normal", 5000);
    const after = events.slice(mark).filter((e) => e.type === "annex.updated");
    expect(after).toHaveLength(1);
    // A connection with an unchanged mode emits no annex.updated.
    const quiet = events.length;
    box.closeAll(1001);
    await waitFor(() =>
      events
        .slice(quiet)
        .some((e) => e.type === "annex.status.changed" && e.status === "connected"),
    );
    expect(events.slice(quiet).filter((e) => e.type === "annex.updated")).toHaveLength(0);
  });
});
