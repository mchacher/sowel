/**
 * Characterization tests for the plugin routes that carry a body (#597,
 * #482 Lot C).
 *
 * Written BEFORE the schema conversion and run green against the hand-rolled
 * checks first: this file is a 539-line route with a community-owner
 * confirmation flow, so "zero behavioural regression" needs writing down
 * rather than asserting.
 *
 * Only the four body-carrying routes are exercised. The install and update
 * success paths reach deep into PackageManager and both loaders; what matters
 * here is the validation boundary and the order of the answers.
 */

import Fastify, { type FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import { describe, it, expect, afterEach, vi } from "vitest";
import { createLogger } from "../../core/logger.js";
import { registerPluginRoutes } from "./plugins.js";
import { installValidationErrorHandler, validationAjvOptions } from "../error-handler.js";
import { applyMigrations } from "../../test-helpers/migrations.js";
import { PackageManager } from "../../packages/package-manager.js";
import { SowelTooOldError } from "../../packages/registry-types.js";
import type { UserRole } from "../../shared/types.js";

const logger = createLogger("silent").logger;

interface BuildOpts {
  role?: UserRole | null;
  /** Repos known as personal sources, which routes install through PackageManager. */
  personalSources?: string[];
  addSource?: (repo: string) => Promise<unknown>;
  removeSource?: (repo: string) => void;
  /** Makes the update of an integration or of a recipe fail with this error. */
  updateError?: Error;
  /** Integrations the OAuth callback can reach (spec 212). */
  integrations?: Record<string, unknown>;
  /** Replaces the stub by the real one. */
  packageManager?: PackageManager;
}

/** What each stub was asked to do, so a test can prove the handler ran. */
let calls: Array<[string, ...unknown[]]> = [];

async function buildApp(opts: BuildOpts = {}): Promise<FastifyInstance> {
  calls = [];
  const app = Fastify({ logger: false, ajv: validationAjvOptions });
  installValidationErrorHandler(app);
  const role = opts.role === undefined ? "admin" : opts.role;
  if (role !== null) {
    app.addHook("onRequest", async (request) => {
      request.auth = { userId: "u1", role };
    });
  }

  const packageManager = opts.packageManager ?? {
    addPersonalSource: async (repo: string) => {
      calls.push(["addPersonalSource", repo]);
      return opts.addSource ? await opts.addSource(repo) : { repo, latestVersion: "1.0.0" };
    },
    removePersonalSource: (repo: string) => {
      calls.push(["removePersonalSource", repo]);
      opts.removeSource?.(repo);
    },
    getStore: () => [],
    refreshRegistryNow: async (o?: unknown) => {
      calls.push(["refreshRegistryNow", o]);
      return { count: 1, source: "remote", checkedAt: null, skipped: false };
    },
    getById: (id: string) =>
      id.startsWith("recipe-") ? { type: "recipe", manifest: { version: "1.0.0" } } : undefined,
    getCurrentVersion: () => "1.63.0",
    sources: new Map((opts.personalSources ?? []).map((r) => [r, {}])),
    listPersonalSources: () => [],
    installFromGitHub: async (repo: string, o?: unknown) => {
      calls.push(["installFromGitHub", repo, o]);
      return { id: "x", version: "1.0.0", type: "integration" };
    },
  };

  registerPluginRoutes(app, {
    packageManager,
    pluginLoader: {
      loadNewlyInstalled: async () => {},
      install: async (repo: string, o?: unknown) => {
        calls.push(["pluginLoader.install", repo, o]);
        return { id: "x", version: "1.0.0" };
      },
      update: async (id: string, o?: unknown) => {
        calls.push(["pluginLoader.update", id, o]);
        if (opts.updateError) throw opts.updateError;
        return { id, version: "1.0.1" };
      },
      uninstall: async (id: string) => void calls.push(["pluginLoader.uninstall", id]),
      enable: async (id: string) => void calls.push(["pluginLoader.enable", id]),
      disable: async (id: string) => void calls.push(["pluginLoader.disable", id]),
    },
    recipeLoader: {
      loadNewlyInstalled: async () => {},
      install: async (repo: string) => {
        calls.push(["recipeLoader.install", repo]);
      },
      update: async (id: string, o?: unknown) => {
        calls.push(["recipeLoader.update", id, o]);
        if (opts.updateError) throw opts.updateError;
      },
      enable: async (id: string) => void calls.push(["recipeLoader.enable", id]),
      stopInstances: (id: string) => void calls.push(["recipeLoader.stopInstances", id]),
    },
    integrationRegistry: { getById: (id: string) => opts.integrations?.[id] },
    auditLogger: { log: () => {} },
    userManager: { getById: () => ({ username: "admin" }) },
    logger,
  } as unknown as Parameters<typeof registerPluginRoutes>[1]);
  await app.ready();
  return app;
}

let app: FastifyInstance | null = null;
afterEach(async () => {
  if (app) await app.close();
  app = null;
});

const SOURCES = "/api/v1/plugins/sources";
const REMOVE = "/api/v1/plugins/sources/remove";
const INSTALL = "/api/v1/plugins/install";
const UPDATE = "/api/v1/plugins/pluginid/update";

/** The `{ error }` 400 shape #482 preserves, not Fastify's own envelope. */
function expectAppErrorShape(body: unknown): void {
  const b = body as Record<string, unknown>;
  expect(typeof b.error).toBe("string");
  expect(b.statusCode).toBeUndefined();
  expect(b.code).toBeUndefined();
}

describe("POST /api/v1/plugins/sources", () => {
  it("accepts a well-formed owner/repo", async () => {
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: SOURCES, payload: { repo: "me/plug" } });
    expect(res.statusCode).toBe(201);
    expect(calls).toContainEqual(["addPersonalSource", "me/plug"]);
  });

  it("trims surrounding whitespace before validating and storing", async () => {
    // The `.trim()` is coercion no schema performs, so it stays in the
    // handler: dropping it would turn a paste with a trailing newline from
    // working into a 400.
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: SOURCES,
      payload: { repo: "  me/plug\n" },
    });
    expect(res.statusCode).toBe(201);
    expect(calls).toContainEqual(["addPersonalSource", "me/plug"]);
  });

  const rejects: [string, unknown][] = [
    ["no body", undefined],
    ["missing repo", {}],
    ["empty repo", { repo: "" }],
    ["whitespace-only repo", { repo: "   " }],
    ["repo without a slash", { repo: "notarepo" }],
    ["repo with too many segments", { repo: "a/b/c" }],
  ];
  for (const [name, payload] of rejects) {
    it(`400s on ${name}`, async () => {
      app = await buildApp();
      const res = await app.inject({ method: "POST", url: SOURCES, payload: payload as never });
      expect(res.statusCode).toBe(400);
      expectAppErrorShape(res.json());
      expect(calls).toEqual([]);
    });
  }

  it("400s a non-string repo, which used to be a 500 (#597)", async () => {
    // `(request.body?.repo ?? "").trim()` throws on a number, so a malformed
    // body crashed the handler instead of being refused. The schema settles
    // the type before the trim ever runs.
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: SOURCES, payload: { repo: 42 } });
    expect(res.statusCode).toBe(400);
    expectAppErrorShape(res.json());
    expect(calls).toEqual([]);
  });

  it("403s a non-admin, before looking at the body", async () => {
    app = await buildApp({ role: "standard" });
    const res = await app.inject({ method: "POST", url: SOURCES, payload: { repo: 42 } });
    expect(res.statusCode).toBe(403);
  });

  it("403s a request with no identity at all", async () => {
    app = await buildApp({ role: null });
    const res = await app.inject({ method: "POST", url: SOURCES, payload: { repo: "me/plug" } });
    expect(res.statusCode).toBe(403);
  });
});

// Issue #1686: through the real PackageManager, only GitHub is replaced.
describe("the release status of a personal source", () => {
  let db: Database.Database;
  let github: () => Response;

  async function buildRealApp(): Promise<FastifyInstance> {
    db = new Database(":memory:");
    applyMigrations(db);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (!url.startsWith("https://api.github.com/repos/me/plug/")) throw new Error("offline");
        return github();
      }),
    );
    return buildApp({ packageManager: new PackageManager(db, logger) });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  const release = (assets: string[]) =>
    Response.json({ tag_name: "v1.2.0", assets: assets.map((name) => ({ name })) });
  const refused = () => Response.json({ message: "API rate limit exceeded" }, { status: 403 });

  const cases: [string, () => Response, Record<string, string>][] = [
    [
      "a package",
      () => release(["sowel-plugin-plug-1.2.0.tar.gz"]),
      { releaseStatus: "available", latestVersion: "1.2.0" },
    ],
    ["a 404", () => Response.json({}, { status: 404 }), { releaseStatus: "none" }],
    ["a release without a package", () => release(["x.zip"]), { releaseStatus: "no_package" }],
    ["a refusal", refused, { releaseStatus: "unavailable" }],
  ];
  it.each(cases)("is sent after %s, on add and in the list", async (_, answer, expected) => {
    github = answer;
    app = await buildRealApp();
    const source = { repo: "me/plug", addedAt: expect.any(String), ...expected };
    const added = await app.inject({ method: "POST", url: SOURCES, payload: { repo: "me/plug" } });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toEqual(source);
    const list = await app.inject({ method: "GET", url: SOURCES });
    expect(list.json()).toEqual([source]);
  });

  it("keeps the known version when a refresh is refused", async () => {
    github = () => release(["sowel-plugin-plug-1.2.0.tar.gz"]);
    app = await buildRealApp();
    await app.inject({ method: "POST", url: SOURCES, payload: { repo: "me/plug" } });
    github = refused;
    await app.inject({ method: "POST", url: "/api/v1/plugins/store/refresh" });
    const list = await app.inject({ method: "GET", url: SOURCES });
    expect(list.json()).toMatchObject([{ releaseStatus: "unavailable", latestVersion: "1.2.0" }]);
  });

  it("is not asked again by each opening of a page, only by the button", async () => {
    // The registry is unreachable too, so the 10 minutes of spec 249 do not apply.
    const asked = vi.fn(refused);
    github = asked;
    app = await buildRealApp();
    await app.inject({ method: "POST", url: SOURCES, payload: { repo: "me/plug" } });
    const refresh = "/api/v1/plugins/store/refresh";
    for (let i = 0; i < 3; i++) await app.inject({ method: "POST", url: `${refresh}?auto=true` });
    expect(asked).toHaveBeenCalledTimes(1);
    await app.inject({ method: "POST", url: refresh });
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

describe("POST /api/v1/plugins/sources/remove", () => {
  it("accepts and trims", async () => {
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: REMOVE, payload: { repo: " me/plug " } });
    expect(res.statusCode).toBe(200);
    expect(calls).toContainEqual(["removePersonalSource", "me/plug"]);
  });

  it("does NOT require owner/repo shape, unlike the add route", async () => {
    // Deliberate asymmetry in the original: removal only checks non-empty, so
    // a source stored under an odd key can still be removed.
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: REMOVE, payload: { repo: "whatever" } });
    expect(res.statusCode).toBe(200);
  });

  for (const [name, payload] of [
    ["no body", undefined],
    ["missing repo", {}],
    ["empty repo", { repo: "" }],
    ["whitespace-only repo", { repo: "  " }],
  ] as [string, unknown][]) {
    it(`400s on ${name}`, async () => {
      app = await buildApp();
      const res = await app.inject({ method: "POST", url: REMOVE, payload: payload as never });
      expect(res.statusCode).toBe(400);
      expectAppErrorShape(res.json());
      expect(calls).toEqual([]);
    });
  }

  it("403s a non-admin before the body", async () => {
    app = await buildApp({ role: "standard" });
    const res = await app.inject({ method: "POST", url: REMOVE, payload: {} });
    expect(res.statusCode).toBe(403);
  });
});

describe("POST /api/v1/plugins/install", () => {
  it("accepts repo alone", async () => {
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: INSTALL, payload: { repo: "me/plug" } });
    expect(res.statusCode).toBeLessThan(400);
  });

  it("hands `confirmed` to the loader on the registry path", async () => {
    // Asserting the status alone let the whole spec 089 / spec 136
    // confirmation plumbing be torn out with the suite still green (#597
    // review). What the loader RECEIVES is the contract.
    //
    // Note the registry path forwards `confirmed` only: the TOFU hash belongs
    // to the personal-source path below, and pinning that here would have
    // asserted something the route never does.
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: INSTALL,
      payload: { repo: "me/plug", confirmed: true, expectedSha256: "a".repeat(64) },
    });
    expect(res.statusCode).toBeLessThan(400);
    expect(calls).toContainEqual(["pluginLoader.install", "me/plug", { confirmed: true }]);
  });

  it("hands both confirmation fields through on the personal-source path", async () => {
    // Spec 136 TOFU: the approved hash must reach PackageManager, or the
    // re-downloaded tarball is never checked against what the admin approved.
    app = await buildApp({ personalSources: ["me/plug"] });
    const sha = "a".repeat(64);
    const res = await app.inject({
      method: "POST",
      url: INSTALL,
      payload: { repo: "me/plug", confirmed: true, expectedSha256: sha },
    });
    expect(res.statusCode).toBeLessThan(400);
    expect(calls).toContainEqual([
      "installFromGitHub",
      "me/plug",
      { confirmed: true, expectedSha256: sha },
    ]);
  });

  it("still accepts an explicit null for either optional field", async () => {
    // The hand-rolled version handed both straight on, so `null` reached the
    // loader as "absent". A client that always emits a null hash when it has
    // none is idiomatic and must keep working.
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: INSTALL,
      payload: { repo: "me/plug", confirmed: null, expectedSha256: null },
    });
    expect(res.statusCode).toBeLessThan(400);
  });

  it("400s a wrongly typed confirmation field (tightening, #597)", async () => {
    // `confirmed: "true"` used to install as though confirmed, because the
    // loader only reads it for truthiness. A client bug that silently defeated
    // the spec 089 confirmation step.
    app = await buildApp();
    for (const payload of [
      { repo: "me/plug", confirmed: "true" },
      { repo: "me/plug", confirmed: 1 },
      { repo: "me/plug", expectedSha256: 42 },
    ]) {
      const res = await app.inject({ method: "POST", url: INSTALL, payload });
      expect(res.statusCode).toBe(400);
      expect(calls).toEqual([]);
    }
  });

  it("requires the owner/repo shape (tightening, #597)", async () => {
    // The first draft did not, on the reasoning that install looks the value
    // up in the store. That reasoning was wrong on the point that matters:
    // `repo` is interpolated into `api.github.com/repos/${repo}/...` and joined
    // onto the plugin directory with resolve(), so its shape is a security
    // boundary. CodeQL flags the flow, and it is right to.
    app = await buildApp();
    for (const repo of ["anything", "../../etc/passwd", "a/b/c", "evil.com/x/../y"]) {
      const res = await app.inject({ method: "POST", url: INSTALL, payload: { repo } });
      expect(res.statusCode).toBe(400);
      expect(calls).toEqual([]);
    }
    // The shape every legitimate caller already sends still works.
    const ok = await app.inject({ method: "POST", url: INSTALL, payload: { repo: "me/plug" } });
    expect(ok.statusCode).toBeLessThan(400);
  });

  for (const [name, payload] of [
    ["no body", undefined],
    ["missing repo", { confirmed: true }],
    ["empty repo", { repo: "" }],
    ["repo that is not a string", { repo: 42 }],
  ] as [string, unknown][]) {
    it(`400s on ${name}`, async () => {
      app = await buildApp();
      const res = await app.inject({ method: "POST", url: INSTALL, payload: payload as never });
      expect(res.statusCode).toBe(400);
      expectAppErrorShape(res.json());
    });
  }

  it("403s a non-admin before the body", async () => {
    app = await buildApp({ role: "standard" });
    const res = await app.inject({ method: "POST", url: INSTALL, payload: { repo: 42 } });
    expect(res.statusCode).toBe(403);
  });
});

describe("POST /api/v1/plugins/:id/update", () => {
  it("accepts no body at all", async () => {
    // The body is optional here and a bare update is the normal call.
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: UPDATE });
    expect(res.statusCode).toBeLessThan(400);
  });

  it("accepts an empty body, and hands the confirmation fields to the loader", async () => {
    app = await buildApp();
    expect(
      (await app.inject({ method: "POST", url: UPDATE, payload: {} })).statusCode,
    ).toBeLessThan(400);
    const res = await app.inject({
      method: "POST",
      url: UPDATE,
      payload: { confirmed: true, expectedSha256: "b".repeat(64) },
    });
    expect(res.statusCode).toBeLessThan(400);
    expect(calls).toContainEqual([
      "pluginLoader.update",
      "pluginid",
      { confirmed: true, expectedSha256: "b".repeat(64) },
    ]);
  });

  it("400s an update that needs a newer Sowel, and says which one (#1654)", async () => {
    const updateError = new SowelTooOldError("pluginid", ">=1.109.0", "1.63.0");
    app = await buildApp({ updateError });
    for (const url of [UPDATE, "/api/v1/plugins/recipe-x/update"]) {
      const res = await app.inject({ method: "POST", url });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toContain("requires Sowel >= 1.109.0 (current: 1.63.0)");
    }
    expect(calls.map(([name]) => name)).toEqual(["pluginLoader.update", "recipeLoader.update"]);
  });

  it("still answers 500 to any other failed update", async () => {
    app = await buildApp({ updateError: new Error("disk full") });
    const res = await app.inject({ method: "POST", url: UPDATE });
    expect(res.statusCode).toBe(500);
  });

  it("still accepts an explicit null for either optional field", async () => {
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: UPDATE,
      payload: { confirmed: null, expectedSha256: null },
    });
    expect(res.statusCode).toBeLessThan(400);
  });

  it("400s a body that is not an object (tightening, #597)", async () => {
    // `request.body ?? {}` destructured a string or an array into undefined
    // fields and updated anyway, so a client sending nonsense got a 200 and
    // an unconfirmed update.
    app = await buildApp();
    // Sent as raw JSON with an explicit content type: `inject`'s `payload`
    // shortcut would send a bare string as text/plain, which Fastify refuses
    // with 415 before validation ever runs.
    for (const body of ["[]", '[{"confirmed":true}]', '"str"', "5", "true"]) {
      const res = await app.inject({
        method: "POST",
        url: UPDATE,
        headers: { "content-type": "application/json" },
        body,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("400s a wrongly typed confirmation field (tightening, #597)", async () => {
    app = await buildApp();
    for (const payload of [{ confirmed: "true" }, { confirmed: 1 }, { expectedSha256: 42 }]) {
      const res = await app.inject({ method: "POST", url: UPDATE, payload });
      expect(res.statusCode).toBe(400);
      expect(calls).toEqual([]);
    }
  });

  it("403s a non-admin", async () => {
    app = await buildApp({ role: "standard" });
    const res = await app.inject({ method: "POST", url: UPDATE });
    expect(res.statusCode).toBe(403);
  });
});

describe("GET /api/v1/plugins/:id/oauth/callback (spec 212)", () => {
  const CB = "/api/v1/plugins/tesla/oauth/callback";
  /** Starts the flow as the admin would and returns the state the provider will echo. */
  async function start(): Promise<string> {
    const res = await app!.inject({ method: "GET", url: "/api/v1/plugins/tesla/oauth/url" });
    return new URL(res.json().url).searchParams.get("state")!;
  }
  const tesla = (handle: (c: string) => Promise<void>) => ({
    tesla: {
      getOAuthUrl: () => "https://auth.example/a?state=plugin-own&x=1",
      handleOAuthCallback: handle,
    },
  });

  it("sets a fresh state on the URL, replacing the plugin's own", async () => {
    app = await buildApp({ integrations: tesla(async () => {}) });
    const state = await start();
    expect(state).toMatch(/^[0-9a-f]{48}$/);
    expect(await start()).not.toBe(state);
  });

  it("names the plugin in the success redirect", async () => {
    const codes: string[] = [];
    app = await buildApp({ integrations: tesla(async (c) => void codes.push(c)) });
    const state = await start();
    const res = await app.inject({ method: "GET", url: `${CB}?code=abc&state=${state}` });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/connections/tesla?oauth_success=1");
    expect(codes).toEqual(["abc"]);
  });

  it("keeps the error redirect unchanged", async () => {
    app = await buildApp({
      integrations: tesla(async () => {
        throw new Error("Cliquez d'abord sur Connecter");
      }),
    });
    const state = await start();
    const res = await app.inject({ method: "GET", url: `${CB}?code=abc&state=${state}` });
    expect(res.headers.location).toBe(
      "/connections/tesla?oauth_error=" + encodeURIComponent("Cliquez d'abord sur Connecter"),
    );
  });

  it("refuses a missing, wrong or replayed state without touching the plugin", async () => {
    const codes: string[] = [];
    app = await buildApp({ integrations: tesla(async (c) => void codes.push(c)) });
    const state = await start();
    const bad = "/connections/tesla?oauth_error=state";
    for (const q of [
      "code=abc",
      "code=abc&state=nope",
      `error=${encodeURIComponent("<b>x</b>")}`,
    ]) {
      expect((await app.inject({ method: "GET", url: `${CB}?${q}` })).headers.location).toBe(bad);
    }
    expect(codes).toEqual([]);
    // The refusals did not consume the pending state: the real redirect still works.
    expect(
      (await app.inject({ method: "GET", url: `${CB}?code=ok&state=${state}` })).headers.location,
    ).toContain("oauth_success");
    // Single use.
    expect(
      (await app.inject({ method: "GET", url: `${CB}?code=again&state=${state}` })).headers
        .location,
    ).toBe(bad);
    expect(codes).toEqual(["ok"]);
  });

  it("refuses an expired state", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      app = await buildApp({ integrations: tesla(async () => {}) });
      const state = await start();
      vi.setSystemTime(Date.now() + 10 * 60_000 + 1000);
      const res = await app.inject({ method: "GET", url: `${CB}?code=abc&state=${state}` });
      expect(res.headers.location).toBe("/connections/tesla?oauth_error=state");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("uninstalling or disabling a recipe package", () => {
  it.each(["uninstall", "disable"])("stops its running instances before the %s", async (op) => {
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: `/api/v1/plugins/recipe-x/${op}` });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      ["recipeLoader.stopInstances", "recipe-x"],
      [`pluginLoader.${op}`, "recipe-x"],
    ]);
  });

  it("loads the recipe again when its package is enabled", async () => {
    app = await buildApp();
    const res = await app.inject({ method: "POST", url: "/api/v1/plugins/recipe-x/enable" });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([["recipeLoader.enable", "recipe-x"]]);
  });

  it("leaves recipes alone when the package is an integration", async () => {
    app = await buildApp();
    await app.inject({ method: "POST", url: "/api/v1/plugins/some-plugin/uninstall" });
    expect(calls).toEqual([["pluginLoader.uninstall", "some-plugin"]]);
  });
});

describe("POST /plugins/store/refresh (spec 249)", () => {
  const refresh = (query = "") =>
    app!.inject({ method: "POST", url: `/api/v1/plugins/store/refresh${query}` });

  it.each([
    ["", false],
    ["?auto=true", true],
  ])("passes on whether the page asked by itself: %s", async (query, auto) => {
    app = await buildApp();
    expect((await refresh(query)).json()).toMatchObject({ source: "remote", skipped: false });
    expect(calls).toEqual([["refreshRegistryNow", { auto }]]);
  });

  it("refuses another value, and a standard user", async () => {
    app = await buildApp();
    expect((await refresh("?auto=maybe")).statusCode).toBe(400);
    await app.close();
    app = await buildApp({ role: "standard" });
    expect((await refresh("?auto=true")).statusCode).toBe(403);
    expect(calls).toEqual([]);
  });
});
