import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerMatterRoutes } from "./matter.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";
import { MatterBridgeManager, MATTER_ENABLED_SETTING } from "../../matter/matter-bridge-manager.js";
import {
  createMatterHarness,
  silentLogger,
  type MatterHarness,
} from "../../test-helpers/matter.js";

// Spec 236, slice C — the Matter routes (admin only), over the real manager
// (its node on an ephemeral port) and the real exposure store.

let h: MatterHarness;
let app: FastifyInstance;
let manager: MatterBridgeManager;
let dir: string;

beforeEach(async () => {
  h = createMatterHarness();
  dir = mkdtempSync(join(tmpdir(), "sowel-matter-route-"));
  manager = new MatterBridgeManager({
    eventBus: h.bus,
    settingsManager: h.settings,
    equipmentManager: h.equipments,
    store: h.store,
    logger: silentLogger,
    instanceId: randomUUID(),
    port: 0,
    storageDir: dir,
    isShadow: () => false,
  });
  await manager.init();
  await manager.whenIdle();

  app = Fastify({ logger: false, ajv: validationAjvOptions });
  installValidationErrorHandler(app);
  // The role comes from a test header; only the routes' own admin check is under test.
  app.addHook("onRequest", async (request: FastifyRequest) => {
    const role = request.headers["x-role"] === "standard" ? "standard" : "admin";
    (request as unknown as { auth: unknown }).auth = { userId: "u", role };
  });
  registerMatterRoutes(app, { matterBridge: manager, matterExposures: h.store });
  await app.ready();
});

afterEach(async () => {
  await manager.stop();
  await app.close();
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

const standard = { "x-role": "standard" };

describe("routes/matter (spec 236)", () => {
  it("refuses every route to a non-admin, reads included", async () => {
    const { equipmentId } = h.seedLight("Lampe");
    const calls = [
      { method: "GET", url: "/api/v1/matter" },
      { method: "PUT", url: "/api/v1/matter", payload: { enabled: true } },
      { method: "POST", url: "/api/v1/matter/reset" },
      { method: "GET", url: "/api/v1/matter/exposures" },
      {
        method: "PUT",
        url: `/api/v1/equipments/${equipmentId}/matter`,
        payload: { exposed: true },
      },
    ] as const;
    for (const call of calls) {
      const res = await app.inject({ ...call, headers: standard });
      expect(res.statusCode, `${call.method} ${call.url}`).toBe(403);
    }
    expect(manager.getStatus().enabled).toBe(false);
    expect(h.store.view(equipmentId)?.exposed).toBe(false);
  });

  it("cannot be reached around the admin check with a percent-encoded path", async () => {
    const { equipmentId } = h.seedLight("Lampe");
    const res = await app.inject({
      method: "PUT",
      url: `/api/v1/equipments/${equipmentId}/%6datter`,
      headers: standard,
      payload: { exposed: true },
    });
    expect(res.statusCode).toBe(403);
    expect(h.store.view(equipmentId)?.exposed).toBe(false);
    const status = await app.inject({ method: "GET", url: "/api/v1/%6datter", headers: standard });
    expect(status.statusCode).toBe(403);
  });

  it("GET /matter says the bridge is off by default", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/matter" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ enabled: false, state: "disabled", exposedCount: 0 });
  });

  it("PUT /matter stores the setting and starts then stops the bridge", async () => {
    const on = await app.inject({
      method: "PUT",
      url: "/api/v1/matter",
      payload: { enabled: true },
    });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, state: "waiting_pairing" });
    expect(on.json().pairing.manualPairingCode).toMatch(/^\d{11}$/);
    expect(h.settings.get(MATTER_ENABLED_SETTING)).toBe("true");

    const off = await app.inject({
      method: "PUT",
      url: "/api/v1/matter",
      payload: { enabled: false },
    });
    expect(off.json()).toMatchObject({ enabled: false, state: "disabled" });
    expect(h.settings.get(MATTER_ENABLED_SETTING)).toBe("false");
  });

  it("PUT /matter refuses a body that is not a boolean (400)", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/matter",
      payload: { enabled: "yes" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("POST /matter/reset needs a running bridge (409), then draws a new code", async () => {
    expect((await app.inject({ method: "POST", url: "/api/v1/matter/reset" })).statusCode).toBe(
      409,
    );
    const first = await app.inject({
      method: "PUT",
      url: "/api/v1/matter",
      payload: { enabled: true },
    });
    const reset = await app.inject({ method: "POST", url: "/api/v1/matter/reset" });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().state).toBe("waiting_pairing");
    expect(reset.json().pairing.manualPairingCode).not.toBe(first.json().pairing.manualPairingCode);
  });

  it("PUT /equipments/:id/matter exposes with a voice name; GET /matter/exposures lists it", async () => {
    const light = h.seedLight("Lampe");
    h.equipments.create({ name: "Thermo", type: "thermostat", zoneId: h.zoneId });
    const put = await app.inject({
      method: "PUT",
      url: `/api/v1/equipments/${light.equipmentId}/matter`,
      payload: { exposed: true, voiceName: " Ma chambre " },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({
      exposed: true,
      voiceName: "Ma chambre",
      effectiveName: "Ma chambre",
    });
    const list = await app.inject({ method: "GET", url: "/api/v1/matter/exposures" });
    expect(list.json()).toHaveLength(1);
    expect(list.json()[0]).toMatchObject({ equipmentId: light.equipmentId, zoneName: "Salon" });
  });

  it("refuses a name that is too long (400), a taken name (409 with the owner), an ineligible equipment (422), an unknown one (404)", async () => {
    const a = h.seedLight("Ma chambre");
    const b = h.seedLight("Autre");
    const thermostat = h.equipments.create({
      name: "Thermo",
      type: "thermostat",
      zoneId: h.zoneId,
    });
    const put = (id: string, payload: unknown) =>
      app.inject({
        method: "PUT",
        url: `/api/v1/equipments/${id}/matter`,
        payload: payload as never,
      });

    expect(
      (await put(b.equipmentId, { exposed: true, voiceName: "é".repeat(17) })).statusCode,
    ).toBe(400);
    expect((await put(a.equipmentId, { exposed: true })).statusCode).toBe(200);
    const clash = await put(b.equipmentId, { exposed: true, voiceName: "ma chambre" });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({
      conflictEquipmentId: a.equipmentId,
      conflictName: "Ma chambre",
    });
    expect((await put(thermostat.id, { exposed: true })).statusCode).toBe(422);
    expect((await put("nope", { exposed: true })).statusCode).toBe(404);
  });

  it("exposing an equipment while the bridge runs makes it appear in the count at once", async () => {
    await app.inject({ method: "PUT", url: "/api/v1/matter", payload: { enabled: true } });
    const light = h.seedLight("Lampe");
    await app.inject({
      method: "PUT",
      url: `/api/v1/equipments/${light.equipmentId}/matter`,
      payload: { exposed: true },
    });
    await manager.whenIdle();
    const status = await app.inject({ method: "GET", url: "/api/v1/matter" });
    expect(status.json().exposedCount).toBe(1);
  });
});
