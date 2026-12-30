import Fastify from "fastify";
import { describe, it, expect, afterEach } from "vitest";
import { createLogger } from "../../core/logger.js";
import { registerSettingsRoutes } from "./settings.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";
import type { UserRole } from "../../shared/types.js";

// Characterization tests for the #482 schema-validation conversion of the
// settings routes: admin gating moved to an onRequest hook (403 before the body
// schema's 400), and the PUT body validated by `additionalProperties: string`
// instead of the hand-rolled per-entry typeof check.

const logger = createLogger("silent").logger;

interface BuildOpts {
  authed?: boolean;
  role?: UserRole;
  /** Settings already stored when the app starts. */
  seed?: Record<string, string>;
}

/** Audit entries the route emitted, so a test can prove one was not lost. */
let audited: unknown[] = [];

async function buildApp(opts: BuildOpts = {}) {
  audited = [];
  const app = Fastify({ logger: false, ajv: validationAjvOptions });
  installValidationErrorHandler(app);

  // Registered before the routes so it runs first: it stands in for the global
  // auth middleware that populates request.auth ahead of the route's own
  // onRequest admin gate.
  if (opts.authed) {
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role: opts.role ?? "admin" };
    });
  }

  const store: Record<string, string> = { ...opts.seed };
  registerSettingsRoutes(app, {
    settingsManager: {
      getAll: () => ({ ...store }),
      get: (k: string) => store[k],
      setMany: (entries: Record<string, string>) => Object.assign(store, entries),
    } as never,
    eventBus: { emit: () => {} } as never,
    auditLogger: { log: (e: unknown) => audited.push(e) } as never,
    userManager: { getById: () => ({ username: "admin" }) } as never,
    settingInfo: (id, key) =>
      id === "acme" && key === "poll"
        ? { min: 60 }
        : key === "root"
          ? { pattern: "[a-z]+" }
          : undefined,
    coreSettingInfo: (key) =>
      key === "energy.batteryControl.maxChargeW" ? { min: 50, max: 2400 } : undefined,
    logger,
  });

  // Stand-in for a foreign route that borrows the /settings namespace (e.g.
  // energy tariff, energy.ts): the settings admin hook must NOT gate it.
  app.get("/api/v1/settings/energy/tariff", async () => ({ ok: true }));

  await app.ready();
  return app;
}

describe("settings routes (schema validation, #482)", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | null = null;

  afterEach(async () => {
    if (app) await app.close();
    app = null;
  });

  it("403s a non-admin on GET /settings (admin gate)", async () => {
    app = await buildApp({ authed: true, role: "standard" });
    const res = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(res.statusCode).toBe(403);
  });

  it("returns all settings to an admin on GET /settings", async () => {
    app = await buildApp({ authed: true, role: "admin" });
    const res = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({});
  });

  it("403s a non-admin BEFORE body validation on PUT (precedence preserved)", async () => {
    app = await buildApp({ authed: true, role: "standard" });
    // Malformed body (number value) from a non-admin must 403, not 400.
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { "some.key": 123 },
    });
    expect(res.statusCode).toBe(403);
  });

  it("400s an admin with a non-string value, in { error } shape", async () => {
    app = await buildApp({ authed: true, role: "admin" });
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { "home.timezone": 42 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toHaveProperty("error");
    expect(typeof res.json().error).toBe("string");
  });

  it("accepts a valid admin write and persists it", async () => {
    app = await buildApp({ authed: true, role: "admin" });
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { "home.timezone": "Europe/Paris" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });

    const after = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(after.json()).toEqual({ "home.timezone": "Europe/Paris" });
  });

  it("accepts an empty object (no-op write)", async () => {
    app = await buildApp({ authed: true, role: "admin" });
    const res = await app.inject({ method: "PUT", url: "/api/v1/settings", payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });
  });

  it("does NOT admin-gate a foreign route sharing the /settings prefix", async () => {
    // The hook matches the exact settings path, so /api/v1/settings/energy/tariff
    // (owned by energy.ts, which self-guards) is reachable by a non-admin here.
    app = await buildApp({ authed: true, role: "standard" });
    const res = await app.inject({ method: "GET", url: "/api/v1/settings/energy/tariff" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });
});

describe("a __proto__ key never reaches the handler", () => {
  it("is refused by the body parser, before any route code runs", async () => {
    // What actually protects this route, and it is the framework rather than
    // anything here: Fastify parses with secure-json-parse and its default
    // protoAction is `error`, so the request is rejected outright.
    //
    // Pinned because the handler's audit capture writes body keys into a map,
    // and CodeQL flags that shape. It is unreachable while this holds, and if a
    // future Fastify or a custom parser ever changed it, this test is where the
    // assumption is written down.
    const app = await buildApp({ authed: true });
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { "content-type": "application/json" },
      body: '{"__proto__":"x","home.latitude":"45.0"}',
    });
    expect(res.statusCode).toBe(400);
    expect(audited).toEqual([]);
    await app.close();
  });

  it("lets an ordinary inherited name through and audits it", async () => {
    // `constructor` is not special to the parser and is an ordinary own-property
    // write, so nothing is lost.
    const app = await buildApp({ authed: true });
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { "content-type": "application/json" },
      body: '{"constructor":"x"}',
    });
    expect(res.statusCode).toBe(200);
    expect((audited as { targetId: string }[]).map((e) => e.targetId)).toContain("constructor");
    await app.close();
  });
});

describe("internal settings (spec 181)", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | null = null;

  afterEach(async () => {
    if (app) await app.close();
    app = null;
  });

  // Spec 181 R3.8 — the link secret rebuilds every live link: never shown, never written here.
  it("keeps the shared-access link secret out of GET and refuses it on PUT", async () => {
    app = await buildApp({
      authed: true,
      role: "admin",
      seed: { "sharedAccess.linkSecret": "the-house-secret", "home.name": "Maison" },
    });
    const put = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { "sharedAccess.linkSecret": "forged" },
    });
    expect(put.statusCode).toBe(400);
    expect(put.json()).toMatchObject({ error: "internal_setting" });
    const res = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(res.json()).toEqual({ "home.name": "Maison" });
  });

  it("refuses a value outside the limits of a setting of Sowel itself (spec 273)", async () => {
    app = await buildApp({ authed: true });
    const put = (value: string) =>
      app!.inject({
        method: "PUT",
        url: "/api/v1/settings",
        payload: { "energy.batteryControl.maxChargeW": value, "home.name": "x" },
      });
    const refused = await put("9000");
    expect(refused.statusCode).toBe(400);
    expect(refused.json().settings).toMatchObject([
      { key: "energy.batteryControl.maxChargeW", reason: "max", limit: 2400 },
    ]);
    const stored = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(stored.json()).not.toHaveProperty("home.name");
    expect((await put("1200")).statusCode).toBe(200);
  });

  it("refuses the dates of the battery's full charge: Sowel writes them (spec 275)", async () => {
    app = await buildApp({ authed: true });
    const payload = { "energy.batteryControl.fullCharge": "{}" };
    const res = await app.inject({ method: "PUT", url: "/api/v1/settings", payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "internal_setting" });
  });

  it("refuses a value outside the limits of the integration, and saves nothing (spec 243)", async () => {
    app = await buildApp({ authed: true });
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: {
        "integration.acme.poll": "5",
        "integration.acme.root": "a b",
        "integration.acme.name": "x",
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: "poll: 60 at least, root: this value is not accepted",
      code: "invalid_setting",
      settings: [
        { key: "integration.acme.poll", reason: "min", limit: 60 },
        { key: "integration.acme.root", reason: "pattern" },
      ],
    });
    const after = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(after.json()).toEqual({});
  });

  it("lets a value stored before the limit go with the rest of the form (spec 243)", async () => {
    app = await buildApp({ authed: true, seed: { "integration.acme.poll": "5" } });
    const res = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { "integration.acme.poll": "5", "integration.acme.name": "x" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("keeps only an address of the house as this machine's (spec 243)", async () => {
    app = await buildApp({ authed: true });
    const put = (address: string) =>
      app!.inject({
        method: "PUT",
        url: "/api/v1/settings",
        payload: { "system.lan_address": address },
      });
    for (const bad of ["sowel.example.org", "8.8.8.8", "172.32.0.1", "192.168.1.300", "10.1"]) {
      const res = await put(bad);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().code).toBe("invalid_setting");
    }
    for (const good of ["10.0.0.4", "172.16.0.1", "172.31.9.9", "192.168.1.20", ""]) {
      expect((await put(good)).statusCode, good).toBe(200);
    }
  });
});
