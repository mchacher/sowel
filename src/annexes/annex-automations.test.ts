import { describe, it, expect, afterEach, beforeEach } from "vitest";
import Fastify, { type FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import { createLogger } from "../core/logger.js";
import { EventBus } from "../core/event-bus.js";
import { SettingsManager } from "../core/settings-manager.js";
import { ZoneManager } from "../zones/zone-manager.js";
import { DeviceManager } from "../devices/device-manager.js";
import { EquipmentManager } from "../equipments/equipment-manager.js";
import { createMigratedTestDb } from "../test-helpers/migrations.js";
import { ROOT_ZONE_ID } from "../shared/constants.js";
import type { AnnexAutomations, EngineEvent } from "../shared/types.js";
import { isAdminOnlyEvent } from "../api/websocket.js";
import { registerAnnexRoutes } from "../api/routes/annexes.js";
import { AnnexClient, type AnnexTimings } from "./annex-client.js";
import { ANNEX_TOPICS, AnnexManager, type AnnexClientFactory } from "./annex-manager.js";
import { AnnexMirror } from "./annex-mirror.js";
import { AnnexAutomationsReader } from "./annex-automations.js";
import {
  FakeBox,
  RECORDED_AUTOMATION_IDS,
  RECORDED_IDS,
  recordedAnnex,
  recordedAutomations,
} from "./test/fake-box.js";

// Spec 230, slice D — what runs on an annex (FR12): the box's recipe
// instances and modes, read after each reconcile and after 2 s without
// another recipe or mode event, kept in memory, served read-only.

const silentLogger = createLogger("silent").logger;
const DEBOUNCE_MS = 150;
let timings: Partial<AnnexTimings>;

const clients: AnnexClientFactory = (row, hooks) =>
  new AnnexClient({
    annexId: row.id,
    address: row.address,
    token: row.token,
    logger: silentLogger,
    topics: ANNEX_TOPICS,
    timings,
    ...hooks,
  });

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let db: Database.Database;
let bus: EventBus;
let events: EngineEvent[];
let zones: ZoneManager;
let equipments: EquipmentManager;
let mirror: AnnexMirror;
let reader: AnnexAutomationsReader;
let manager: AnnexManager;
let box: FakeBox;

beforeEach(async () => {
  timings = { reconnectMs: 150, silenceMs: 3000, requestTimeoutMs: 1500, busyRetryMs: 50 };
  db = createMigratedTestDb();
  bus = new EventBus(silentLogger);
  events = [];
  bus.on((e) => events.push(e));
  zones = new ZoneManager(db, bus, silentLogger);
  zones.ensureRootZone();
  const devices = new DeviceManager(db, bus, silentLogger);
  equipments = new EquipmentManager(db, bus, {} as never, devices, silentLogger);
  reader = new AnnexAutomationsReader({
    db,
    eventBus: bus,
    logger: silentLogger,
    getClient: (id) => manager.getClient(id),
    timings: { debounceMs: DEBOUNCE_MS, maxWaitMs: DEBOUNCE_MS * 4, retryMs: 300 },
  });
  mirror = new AnnexMirror({
    db,
    eventBus: bus,
    deviceManager: devices,
    deviceWriter: devices.takeMirrorWriter(),
    zoneWriter: zones.takeMirrorWriter(),
    equipmentWriter: equipments.takeMirrorWriter(),
    logger: silentLogger,
    getClient: (id) => manager.getClient(id),
    getAnnex: (id) => manager.getById(id),
    onReconciled: (id) => reader.onReconciled(id),
    timings: { debounceMs: 120, retryMs: 250, offlineAfterMs: 500 },
  });
  manager = new AnnexManager(db, bus, new SettingsManager(db), zones, silentLogger, {
    makeClient: clients,
    mirror,
    automations: reader,
  });
  equipments.setAnnexOrderDispatcher(manager);
  manager.start();
  box = new FakeBox();
  box.snapshot = recordedAnnex();
  box.automations = recordedAutomations();
  await box.start();
});

afterEach(async () => {
  manager.stop();
  equipments.destroy();
  await box.stop();
  db.close();
});

async function attach(): Promise<string> {
  const { annex } = await manager.attach({
    address: box.address,
    code: box.code,
    name: "Garage",
    parentZoneId: ROOT_ZONE_ID,
  });
  await waitFor(() => box.count("GET /api/v1/modes") > 0);
  await settle();
  return annex.id;
}

/** Waits until no request has reached the box for a while. */
async function settle(ms = 300): Promise<void> {
  let last = box.requests.length;
  for (;;) {
    await sleep(ms);
    if (box.requests.length === last) return;
    last = box.requests.length;
  }
}

/** Makes the fake box answer 404 on one path (a box that does not serve it), counting the hits. */
class FakeBoxRouteGone {
  hits = 0;
  private readonly original: FakeBox["automations"];
  constructor(
    private readonly fake: FakeBox,
    private readonly path: string,
  ) {
    this.original = fake.automations;
    fake.notFound.add(path);
    fake.onEachRequest = (request) => {
      if (request === `GET ${path}`) this.hits += 1;
    };
  }
  restore(): void {
    this.fake.notFound.delete(this.path);
    this.fake.onEachRequest = null;
    this.fake.automations = this.original;
  }
}

const sowelZoneOf = (remoteId: string) =>
  (
    db.prepare("SELECT id FROM zones WHERE annex_remote_id = ?").get(remoteId) as
      { id: string } | undefined
  )?.id;

const reads = () => ({
  recipes: box.count("GET /api/v1/recipes"),
  instances: box.count("GET /api/v1/recipe-instances"),
  modes: box.count("GET /api/v1/modes"),
});

async function withRoutes<T>(
  language: "fr" | "en" | null,
  fn: (app: ReturnType<typeof Fastify>) => Promise<T>,
): Promise<T> {
  const app = Fastify({ logger: false });
  app.addHook("onRequest", async (request: FastifyRequest) => {
    (request as unknown as { auth: unknown }).auth = { userId: "u", role: "standard" };
  });
  registerAnnexRoutes(app, {
    annexManager: manager,
    userManager: {
      getById: () => (language ? ({ preferences: { language } } as never) : null),
    },
  });
  await app.ready();
  try {
    return await fn(app);
  } finally {
    await app.close();
  }
}

async function getAutomations(annexId: string, language: "fr" | "en" | null = "en") {
  return withRoutes(language, async (app) => {
    const res = await app.inject({ method: "GET", url: `/api/v1/annexes/${annexId}/automations` });
    return { status: res.statusCode, body: res.json() as AnnexAutomations };
  });
}

describe("what runs on an annex: the reads", () => {
  it("subscribes to the box's recipes and modes topics", async () => {
    await attach();
    const subscribe = box.received.map((m) => JSON.parse(m)).find((m) => m.type === "subscribe");
    expect(subscribe.topics).toEqual(expect.arrayContaining(["recipes", "modes"]));
  });

  it("reads the recipes, the instances and the modes after the reconcile, one at a time", async () => {
    await attach();
    const order = box.requests.filter((r) => r.startsWith("GET /api/v1/") && !r.endsWith("health"));
    const after = (path: string) => order.indexOf(`GET /api/v1/${path}`);
    expect(after("equipments")).toBeGreaterThanOrEqual(0);
    expect(after("recipe-instances")).toBeGreaterThan(after("equipments"));
    expect(after("recipes")).toBeGreaterThan(after("equipments"));
    expect(after("modes")).toBeGreaterThan(after("equipments"));
    expect(reads()).toEqual({ recipes: 1, instances: 1, modes: 1 });
    // Never two requests at once on the box.
    expect(box.maxConcurrent).toBe(1);
  });

  it("serves the instances with their zone, state and name, and the modes (recorded box)", async () => {
    const annexId = await attach();
    const { status, body } = await getAutomations(annexId, "en");
    expect(status).toBe(200);
    const atelier = sowelZoneOf(RECORDED_IDS.atelier);
    expect(atelier).toBeTruthy();
    expect(body.recipeInstances).toEqual([
      {
        id: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
        recipeName: "Motion Light",
        icon: "Lightbulb",
        zoneId: atelier,
        enabled: true,
        error: null,
      },
      expect.objectContaining({
        id: RECORDED_AUTOMATION_IDS.schedule,
        recipeId: "schedule-on-off",
        zoneId: atelier,
        enabled: false,
        error: null,
      }),
    ]);
    expect(body.modes).toEqual([
      { id: RECORDED_AUTOMATION_IDS.modeAbsent, name: "Absent", active: false },
      { id: RECORDED_AUTOMATION_IDS.modeNuit, name: "Nuit", active: true },
    ]);
    // Nothing of it is written to the database.
    expect(db.prepare("SELECT COUNT(*) AS n FROM recipe_instances").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM modes").get()).toEqual({ n: 0 });
  });

  it("names the recipe in the user's language when the box has it, the box's name otherwise", async () => {
    const annexId = await attach();
    const fr = (await getAutomations(annexId, "fr")).body.recipeInstances;
    expect(fr[0].recipeName).toBe("Lumière sur mouvement");
    // A user with no known language: the box's own name.
    const none = (await getAutomations(annexId, null)).body.recipeInstances;
    expect(none[0].recipeName).toBe("Motion Light");
    // The interface's language first, when it says it.
    const asked = await withRoutes("en", async (app) =>
      app.inject({ method: "GET", url: `/api/v1/annexes/${annexId}/automations?lang=fr` }),
    );
    expect((asked.json() as AnnexAutomations).recipeInstances[0].recipeName).toBe(
      "Lumière sur mouvement",
    );
    const bad = await withRoutes("en", async (app) =>
      app.inject({ method: "GET", url: `/api/v1/annexes/${annexId}/automations?lang=../x` }),
    );
    expect(bad.statusCode).toBe(400);
  });

  it("puts an instance in a room on its mirrored zone, one on the box's root on the grafted zone, one without a zone nowhere (null)", async () => {
    const auto = recordedAutomations();
    const motion = auto.recipeInstances[0];
    auto.recipeInstances = [
      { ...motion, id: "in-room" },
      {
        ...motion,
        id: "on-root",
        params: { ...(motion.params as object), zone: RECORDED_IDS.root },
      },
      { ...motion, id: "no-zone", params: { lights: [] } },
      { ...motion, id: "unknown-zone", params: { zone: "not-a-zone-of-the-box" } },
    ];
    box.automations = auto;
    const annexId = await attach();
    const grafted = manager.getById(annexId)!.zoneId;
    const byId = Object.fromEntries(
      (await getAutomations(annexId)).body.recipeInstances.map((i) => [i.id, i.zoneId]),
    );
    expect(byId).toEqual({
      "in-room": sowelZoneOf(RECORDED_IDS.atelier),
      "on-root": grafted,
      "no-zone": null,
      "unknown-zone": null,
    });
  });

  it("reads again once, after the wait, on recipe.instance.stopped and mode.activated", async () => {
    const annexId = await attach();
    const before = reads();
    box.automations.recipeInstances[0] = { ...box.automations.recipeInstances[0], enabled: false };
    box.automations.modes = box.automations.modes.map((m) => ({ ...m, active: !m.active }));
    events.length = 0;
    box.pushEvents([
      {
        type: "recipe.instance.stopped",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
      },
    ]);
    await sleep(DEBOUNCE_MS / 2);
    box.pushEvents([
      { type: "mode.activated", modeId: RECORDED_AUTOMATION_IDS.modeAbsent, modeName: "Absent" },
    ]);
    // Not before the wait after the last event.
    await sleep(DEBOUNCE_MS / 2);
    expect(reads()).toEqual(before);
    await settle();
    // Once each; the recipes are not read again (every instance's recipe is known).
    expect(reads()).toEqual({
      recipes: before.recipes,
      instances: before.instances + 1,
      modes: before.modes + 1,
    });
    const body = (await getAutomations(annexId)).body;
    expect(body.recipeInstances[0].enabled).toBe(false);
    expect(body.modes.find((m) => m.name === "Absent")?.active).toBe(true);
    expect(events.filter((e) => e.type === "annex.automations.changed")).toEqual([
      { type: "annex.automations.changed", annexId },
    ]);
  });

  it("reads the instances once on fifty recipe.instance.state.changed, and serves the countdown (#1373)", async () => {
    const annexId = await attach();
    const before = reads();
    const deadline = new Date(Date.now() + 53_000).toISOString();
    // The box's event carries no state: the deadline comes from the read.
    box.automations.recipeInstances[0] = {
      ...box.automations.recipeInstances[0],
      state: { timerExpiresAt: deadline },
    };
    box.automations.recipeInstances[1] = {
      ...box.automations.recipeInstances[1],
      state: { timerExpiresAt: deadline },
    };
    events.length = 0;
    box.pushEvents(
      Array.from({ length: 50 }, () => ({
        type: "recipe.instance.state.changed",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
      })),
    );
    await sleep(DEBOUNCE_MS * 3);
    await settle();
    expect(reads()).toEqual({ ...before, instances: before.instances + 1 });
    expect(events.filter((e) => e.type === "annex.automations.changed")).toEqual([
      { type: "annex.automations.changed", annexId },
    ]);
    const body = (await getAutomations(annexId)).body;
    expect(body.recipeInstances[0].timerExpiresAt).toBe(deadline);
    // A disabled instance shows no countdown.
    expect(body.recipeInstances[1].timerExpiresAt).toBeUndefined();

    // The timer ends: the next state change takes the countdown away.
    box.automations.recipeInstances[0] = { ...box.automations.recipeInstances[0], state: {} };
    box.pushEvents([
      {
        type: "recipe.instance.state.changed",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
      },
    ]);
    await sleep(DEBOUNCE_MS * 3);
    await settle();
    expect((await getAutomations(annexId)).body.recipeInstances[0].timerExpiresAt).toBeUndefined();
  });

  it("still reads while the box keeps streaming state changes, within the longest wait", async () => {
    await attach();
    const before = reads();
    // One event every half wait, for eight waits: the wait alone would never end.
    for (let i = 0; i < 16; i++) {
      box.pushEvents([
        {
          type: "recipe.instance.state.changed",
          instanceId: RECORDED_AUTOMATION_IDS.motionLight,
          recipeId: "motion-light",
        },
      ]);
      await sleep(DEBOUNCE_MS / 2);
    }
    // Read at least once during the stream (longest wait: four waits).
    expect(reads().instances).toBeGreaterThan(before.instances);
    await settle();
  });

  it("ignores a deadline that is not a date", async () => {
    box.automations.recipeInstances[0] = {
      ...box.automations.recipeInstances[0],
      state: { timerExpiresAt: "soon" },
    };
    const annexId = await attach();
    await settle();
    expect((await getAutomations(annexId)).body.recipeInstances[0].timerExpiresAt).toBeUndefined();
  });

  it("reads the recipes too when an instance names a recipe not read yet", async () => {
    await attach();
    const before = reads();
    box.automations.recipes.push({ id: "new-recipe", name: "New recipe", slots: [] });
    box.automations.recipeInstances.push({
      id: "new-instance",
      recipeId: "new-recipe",
      params: {},
      enabled: true,
      createdAt: "2026-12-03T02:00:00.000Z",
      state: {},
    });
    box.pushEvents([
      { type: "recipe.instance.created", instanceId: "new-instance", recipeId: "new-recipe" },
    ]);
    await settle();
    expect(reads()).toEqual({
      recipes: before.recipes + 1,
      instances: before.instances + 1,
      modes: before.modes,
    });
  });

  it("shows the box's error until the instance starts again", async () => {
    const annexId = await attach();
    events.length = 0;
    box.pushEvents([
      {
        type: "recipe.instance.error",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
        error: "Script recipe failed: out of memory",
      },
    ]);
    await waitFor(() => events.some((e) => e.type === "annex.automations.changed"));
    const inError = (await getAutomations(annexId)).body.recipeInstances[0];
    expect(inError.error).toBe("Script recipe failed: out of memory");
    box.pushEvents([
      {
        type: "recipe.instance.started",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
      },
    ]);
    await settle();
    expect((await getAutomations(annexId)).body.recipeInstances[0].error).toBeNull();
  });

  it("an error cleared when the instance is then disabled on the box (only a state change is sent)", async () => {
    const annexId = await attach();
    const id = RECORDED_AUTOMATION_IDS.motionLight;
    box.pushEvents([
      {
        type: "recipe.instance.error",
        instanceId: id,
        recipeId: "motion-light",
        error: "Bad zone",
      },
    ]);
    await settle();
    expect(manager.getAutomations(annexId, "en")!.recipeInstances[0].error).toBe("Bad zone");
    // Disabled on the box: an instance that did not run sends no `.stopped`.
    box.automations.recipeInstances[0] = { ...box.automations.recipeInstances[0], enabled: false };
    box.pushEvents([
      { type: "recipe.instance.state.changed", instanceId: id, recipeId: "motion-light" },
    ]);
    await settle();
    const inst = manager.getAutomations(annexId, "en")!.recipeInstances[0];
    expect(inst).toMatchObject({ enabled: false, error: null });
  });

  it("keeps the reason of an instance the box disabled itself (stopped, then error, in one batch)", async () => {
    const annexId = await attach();
    const id = RECORDED_AUTOMATION_IDS.motionLight;
    box.automations.recipeInstances[0] = { ...box.automations.recipeInstances[0], enabled: false };
    box.pushEvents([
      { type: "recipe.instance.stopped", instanceId: id, recipeId: "motion-light" },
      {
        type: "recipe.instance.error",
        instanceId: id,
        recipeId: "motion-light",
        error: "No light",
      },
    ]);
    await settle();
    expect(manager.getAutomations(annexId, "en")!.recipeInstances[0]).toMatchObject({
      enabled: false,
      error: "No light",
    });
  });

  it("keeps an error followed by a stop in the same batch", async () => {
    const annexId = await attach();
    const id = RECORDED_AUTOMATION_IDS.motionLight;
    box.pushEvents([
      { type: "recipe.instance.error", instanceId: id, recipeId: "motion-light", error: "Crash" },
      { type: "recipe.instance.stopped", instanceId: id, recipeId: "motion-light" },
    ]);
    await settle();
    expect(manager.getAutomations(annexId, "en")!.recipeInstances[0].error).toBe("Crash");
  });

  it("reads again after a structure change (each reconcile reads them)", async () => {
    await attach();
    const before = reads();
    box.pushEvents([{ type: "zone.updated", zoneId: RECORDED_IDS.atelier }]);
    await waitFor(() => reads().modes > before.modes);
    await settle();
    expect(reads()).toEqual({
      recipes: before.recipes + 1,
      instances: before.instances + 1,
      modes: before.modes + 1,
    });
  });
});

describe("what runs on an annex: the route", () => {
  it("answers the last known while the annex is unreachable, and 404 for an unknown annex", async () => {
    const annexId = await attach();
    const known = (await getAutomations(annexId)).body;
    await box.stop();
    await waitFor(() => manager.getById(annexId)?.status === "unreachable");
    const { status, body } = await getAutomations(annexId);
    expect(status).toBe(200);
    expect(body).toEqual(known);
    expect(body.modes.some((m) => m.active)).toBe(true);
    expect((await getAutomations("nope")).status).toBe(404);
  });

  it("is empty before the box was read", async () => {
    box.muted = true; // no `connected` message: the link is never confirmed, nothing is read
    const { annex } = await manager.attach({
      address: box.address,
      code: box.code,
      name: "Garage",
      parentZoneId: ROOT_ZONE_ID,
    });
    const { status, body } = await getAutomations(annex.id);
    expect(status).toBe(200);
    expect(body).toEqual({ recipeInstances: [], modes: [] });
  });

  it("keeps the last known when a read fails, and reads it again later", async () => {
    const annexId = await attach();
    box.failing.add("/api/v1/modes");
    box.automations.modes = [];
    box.pushEvents([{ type: "mode.removed", modeId: "x", modeName: "x" }]);
    await sleep(DEBOUNCE_MS + 200);
    expect((await getAutomations(annexId)).body.modes).toHaveLength(2);
    box.failing.delete("/api/v1/modes");
    await waitFor(() => manager.getAutomations(annexId, "en")!.modes.length === 0, 3000);
  });

  it("reads again only the part that failed", async () => {
    const annexId = await attach();
    box.failing.add("/api/v1/modes");
    const before = reads();
    box.pushEvents([
      { type: "mode.activated", modeId: "x", modeName: "x" },
      {
        type: "recipe.instance.stopped",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
      },
    ]);
    await waitFor(() => reads().modes === before.modes + 1);
    box.failing.delete("/api/v1/modes");
    // The retry (300 ms in the tests) reads the modes, not the instances again.
    await waitFor(() => reads().modes === before.modes + 2, 3000);
    await settle();
    expect(reads().instances).toBe(before.instances + 1);
    expect(manager.getAutomations(annexId, "en")!.modes).toHaveLength(2);
  });

  it("takes a route the box does not serve (404) as empty, and does not try it again", async () => {
    box.automations.modes = [];
    const annexId = await attach();
    const missing = new FakeBoxRouteGone(box, "/api/v1/modes");
    box.pushEvents([{ type: "mode.activated", modeId: "x", modeName: "x" }]);
    await settle(DEBOUNCE_MS + 300);
    await sleep(500);
    expect(missing.hits).toBe(1);
    expect(manager.getAutomations(annexId, "en")!.modes).toEqual([]);
    missing.restore();
  });

  it("stores nothing and arms no retry when the link drops during a read; reads all again on return", async () => {
    const annexId = await attach();
    box.answerDelayMs = 400;
    box.automations.modes = [];
    const before = reads();
    box.pushEvents([{ type: "mode.activated", modeId: "x", modeName: "x" }]);
    await waitFor(() => reads().modes === before.modes + 1);
    await box.stop();
    await waitFor(() => manager.getById(annexId)?.status === "unreachable");
    expect(manager.getAutomations(annexId, "en")!.modes).toHaveLength(2);
    box.answerDelayMs = 0;
    await box.start();
    await waitFor(() => manager.getById(annexId)?.status === "connected", 4000);
    await waitFor(() => manager.getAutomations(annexId, "en")!.modes.length === 0, 4000);
    await settle();
    // Read again by the reconcile of the new link: all three.
    expect(reads().recipes).toBeGreaterThan(before.recipes);
  });

  it("emits nothing and keeps nothing for an annex removed during a slow read", async () => {
    const annexId = await attach();
    box.answerDelayMs = 400;
    box.pushEvents([{ type: "mode.activated", modeId: "x", modeName: "x" }]);
    const modes = box.count("GET /api/v1/modes");
    await waitFor(() => box.count("GET /api/v1/modes") > modes);
    events.length = 0;
    await manager.remove(annexId);
    await sleep(600);
    expect(events.filter((e) => e.type === "annex.automations.changed")).toEqual([]);
    expect((reader as unknown as { states: Map<string, unknown> }).states.has(annexId)).toBe(false);
  });

  it("forgets what ran on a removed annex", async () => {
    const annexId = await attach();
    await manager.remove(annexId);
    expect(manager.getAutomations(annexId, "en")).toBeNull();
    expect(reader.get(annexId, "en")).toEqual({ recipeInstances: [], modes: [] });
  });

  it("sends annex.automations.changed to every session, on the system topic", () => {
    expect(isAdminOnlyEvent({ type: "annex.automations.changed", annexId: "a" })).toBe(false);
  });
});

describe("what runs on an annex: orders are not starved", () => {
  it("an order sent during the reads still goes, behind one read at most", async () => {
    timings = { ...timings, orderQueueLimitMs: 450 };
    const annexId = await attach();
    const lamp = (
      db.prepare("SELECT id FROM equipments WHERE annex_remote_id = ?").get(RECORDED_IDS.lamp) as {
        id: string;
      }
    ).id;
    // Each read takes 300 ms: three reads queued at once would hold an order 900 ms.
    box.answerDelayMs = 300;
    const instancesBefore = box.count("GET /api/v1/recipe-instances");
    box.pushEvents([
      {
        type: "recipe.instance.stopped",
        instanceId: RECORDED_AUTOMATION_IDS.motionLight,
        recipeId: "motion-light",
      },
      { type: "mode.activated", modeId: RECORDED_AUTOMATION_IDS.modeNuit, modeName: "Nuit" },
    ]);
    await waitFor(() => box.count("GET /api/v1/recipe-instances") > instancesBefore, 3000);
    const result = await manager.sendOrder(lamp, "state", "ON");
    expect(result).toEqual({ ok: true });
    expect(box.orders).toHaveLength(1);
    await settle(400);
    // The order went between two reads of the automations.
    const tail = box.requests.slice(box.requests.lastIndexOf("GET /api/v1/recipe-instances"));
    expect(tail).toContain(`POST /api/v1/equipments/${RECORDED_IDS.lamp}/orders/state`);
    expect(tail).toContain("GET /api/v1/modes");
    expect(annexId).toBeTruthy();
  });

  it("serves Solite's software and recipe updates on the annex, and forgets them on removal (#1377)", async () => {
    box.versionInfo = {
      current: "0.12.0",
      latest: "0.13.0",
      updateAvailable: true,
      releaseUrl: "https://github.com/mchacher/solite/releases/tag/v0.13.0",
    };
    box.plugins = [
      {
        manifest: { id: "motion-light", name: "Motion Light", version: "1.1.2", type: "recipe" },
        latestVersion: "1.2.0",
      },
    ];
    const annexId = await attach();
    await waitFor(() => (manager.getById(annexId)?.updates.recipes.length ?? 0) > 0);
    const annex = manager.getById(annexId);
    expect(annex?.updates.recipes).toEqual([
      { id: "motion-light", name: "Motion Light", version: "1.1.2", latestVersion: "1.2.0" },
    ]);
    // The recorded box runs an older version than 0.13.0: the software update shows.
    expect(annex?.updates.software?.latest).toBe("0.13.0");
    expect(
      events.some(
        (e) =>
          e.type === "annex.updated" && e.annex.id === annexId && e.annex.updates.recipes.length,
      ),
    ).toBe(true);
    await manager.remove(annexId);
    expect(manager.getById(annexId)).toBeNull();
  });
});
