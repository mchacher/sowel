import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { AuthService, JwtPayload } from "./auth-service.js";
import type { UserManager } from "./user-manager.js";
import type { Logger } from "../core/logger.js";
import type { ApiTokenScope } from "../shared/types.js";

// ============================================================
// Augment Fastify request with auth info
// ============================================================

declare module "fastify" {
  interface FastifyRequest {
    auth?: JwtPayload;
    /** Spec 113: how the request was authenticated. Used by the audit logger. */
    tokenKind?: "jwt" | "api_token";
  }
}

// ============================================================
// Public routes that don't require authentication
// ============================================================

export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  "/api/v1/auth/status",
  "/api/v1/auth/setup",
  "/api/v1/auth/login",
  "/api/v1/auth/refresh",
  "/api/v1/health",
  // Spec 151 — authenticated via `mfaToken` in the body, not a bearer header.
  "/api/v1/auth/mfa/verify",
]);

export function isPublicRoute(url: string): boolean {
  // Strip query string
  const path = url.split("?")[0];
  if (PUBLIC_ROUTES.has(path)) return true;
  // OAuth callbacks from external providers (no auth header available)
  if (path.match(/^\/api\/v1\/plugins\/[^/]+\/oauth\/callback$/)) return true;
  // Spec 181 — the visitor's phone carries its own token, not a Sowel session.
  // The routes answer 404 while shared access is off.
  if (path.startsWith("/api/v1/shared-access/public/")) return true;
  return false;
}

// ============================================================
// Bearer token verification
// ============================================================

export type BearerVerification =
  | { ok: true; payload: JwtPayload; kind: "jwt" | "api_token" }
  | { ok: false; reason: "invalid_api_token" | "invalid_token" };

/**
 * Verify a raw bearer token value (the part after `Bearer `).
 *
 * Shared by the auth middleware, which turns a failure into a 401, and by the
 * public routes that vary their payload with authentication instead of
 * rejecting (issue #926) — the middleware skips `PUBLIC_ROUTES` entirely, so
 * `request.auth` is never populated for them.
 */
export function verifyBearerToken(token: string, authService: AuthService): BearerVerification {
  try {
    // API token (swl_ = current, swa_ = scoped (spec 241), wch_ and cbl_ = legacy)
    if (
      token.startsWith("swl_") ||
      token.startsWith("swa_") ||
      token.startsWith("wch_") ||
      token.startsWith("cbl_")
    ) {
      const payload = authService.verifyApiToken(token);
      if (!payload) return { ok: false, reason: "invalid_api_token" };
      return { ok: true, payload, kind: "api_token" };
    }
    return { ok: true, payload: authService.verifyAccessToken(token), kind: "jwt" };
  } catch {
    return { ok: false, reason: "invalid_token" };
  }
}

/**
 * Resolve the caller of a public route, without ever rejecting the request.
 * Returns null when no bearer header is present or the token does not verify.
 */
export function optionalAuth(request: FastifyRequest, authService: AuthService): JwtPayload | null {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;

  const result = verifyBearerToken(header.slice(7), authService);
  // A scoped token is not a full caller: public routes answer it as anonymous.
  return result.ok && !result.payload.scope ? result.payload : null;
}

// ============================================================
// Role gate (spec 131): config is admin-only, standard = usage
// ============================================================

const MUTATING_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * (method, path) templates a `standard` user is allowed to mutate. Everything
 * else that mutates is admin-only — the gate is fail-closed, so a new mutating
 * endpoint is admin-only until it is explicitly added here.
 */
const STANDARD_WRITE_ALLOWLIST: ReadonlyArray<{ method: string; re: RegExp }> = [
  // Usage: actuate an equipment / run a zone command
  { method: "POST", re: /^\/api\/v1\/equipments\/[^/]+\/orders\/[^/]+$/ },
  // Spec 239 — an intent is an order whose value the core picks
  { method: "POST", re: /^\/api\/v1\/equipments\/[^/]+\/intent$/ },
  { method: "POST", re: /^\/api\/v1\/zones\/[^/]+\/orders\/[^/]+$/ },
  // Issue #912 — spec 131 classified modes as configuration wholesale, which
  // conflated two things: what a mode DOES (its name, its zone impacts — still
  // admin-only, and nothing below touches that) and WHEN it is on. The second
  // is runtime state, changed several times a day, and a standard user was
  // already trusted with the comparable act one line above: a zone command
  // that turns every light in the house off.
  //
  // Read this before adding to the list: activating is NOT a pure actuation.
  // `ModeManager.executeImpact` also runs `recipe_toggle` and `recipe_params`
  // actions, which durably enable/disable a recipe instance and rewrite its
  // params — writes a standard user is refused directly, and that deactivating
  // the mode does not undo. What makes it acceptable is that an ADMIN authored
  // those impacts: the standard user chooses when the mode runs, never what it
  // does. The same delegation already existed unguarded through the calendar
  // (cron) and through a physical button bound to a mode, neither of which
  // carries a role at all. Gating recipe actions by the activator's role was
  // the alternative and it is worse: the same mode would half-apply depending
  // on who pressed it, which is exactly the inconsistency automation must not
  // have.
  { method: "POST", re: /^\/api\/v1\/modes\/[^/]+\/activate$/ },
  { method: "POST", re: /^\/api\/v1\/modes\/[^/]+\/deactivate$/ },
  // `applyModeToZone` runs one zone's impacts and does not touch the active
  // flag, so it is narrower than `activate` in reach while carrying the same
  // delegation. Allowing `activate` and refusing this would permit the wider
  // act and deny the narrower one.
  { method: "POST", re: /^\/api\/v1\/modes\/[^/]+\/apply-to-zone\/[^/]+$/ },
  // Spec 174 — a timed command is an ordinary actuation with a deadline on it,
  // and the surfaces that offer it (the Home row, the Dashboard tile) render
  // for every user. What a standard user may already do outright, they may do
  // for fifteen minutes. Configuring WHICH command stays admin-only: that is a
  // PUT on the equipment.
  { method: "POST", re: /^\/api\/v1\/equipments\/[^/]+\/timed-action$/ },
  { method: "DELETE", re: /^\/api\/v1\/equipments\/[^/]+\/timed-action$/ },
  // Spec 191 — saying which car a charge session was is bookkeeping, not
  // configuration: it drives nothing, and the household member who charged is
  // often the one who knows. Every role may correct it.
  { method: "PUT", re: /^\/api\/v1\/ev-sessions\/[^/]+\/attribution$/ },
  // Issue #1211 — firing a recipe's action (the mode pill on a card, a zone
  // header or a recipe tile) is an actuation among the options an admin
  // configured, like an equipment order. Those controls render for every role;
  // refusing the call left a standard user with a pill that silently did
  // nothing. Configuring the instance (create, params, enable, disable,
  // delete) stays admin-only.
  { method: "POST", re: /^\/api\/v1\/recipe-instances\/[^/]+\/actions$/ },
  // Personal: own account, preferences, password, own API tokens
  { method: "PUT", re: /^\/api\/v1\/me$/ },
  { method: "PUT", re: /^\/api\/v1\/me\/preferences$/ },
  { method: "PUT", re: /^\/api\/v1\/me\/password$/ },
  { method: "POST", re: /^\/api\/v1\/me\/tokens$/ },
  { method: "DELETE", re: /^\/api\/v1\/me\/tokens\/[^/]+$/ },
  // Personal: own push-notification subscription
  { method: "POST", re: /^\/api\/v1\/push\/subscriptions$/ },
  { method: "DELETE", re: /^\/api\/v1\/push\/subscriptions$/ },
  // Spec 199 — name / remove one of the caller's own devices (ownership checked in the route)
  { method: "PATCH", re: /^\/api\/v1\/push\/subscriptions\/[^/]+$/ },
  { method: "DELETE", re: /^\/api\/v1\/push\/subscriptions\/[^/]+$/ },
  // Personal: end own session
  { method: "POST", re: /^\/api\/v1\/auth\/logout$/ },
  // Personal: own MFA enrollment/management (spec 151)
  { method: "POST", re: /^\/api\/v1\/me\/mfa\/totp\/setup$/ },
  { method: "POST", re: /^\/api\/v1\/me\/mfa\/totp\/confirm$/ },
  { method: "DELETE", re: /^\/api\/v1\/me\/mfa\/totp$/ },
  { method: "POST", re: /^\/api\/v1\/me\/mfa\/backup-codes\/regenerate$/ },
  { method: "DELETE", re: /^\/api\/v1\/me\/mfa\/trusted-devices\/[^/]+$/ },
];

/**
 * The ONLY (method, route pattern) pairs a scoped API token may call: what a
 * voice-assistant bridge needs (spec 241), what a wall display shows (spec 274).
 * One entry per scope, so a new scope does not compile without its list. Matched on the pattern the router chose (`routeOptions.url`),
 * never on the raw path, so no spelling of a URL can reach another route.
 * Fail-closed: no pattern (404) or an unlisted one is refused, whatever the
 * owner's role. The owner's role still applies on top (role gate below).
 */
export const SCOPE_ALLOWLISTS: Readonly<Record<ApiTokenScope, ReadonlySet<string>>> = {
  assistant: new Set([
    "GET /api/v1/equipments",
    "GET /api/v1/equipments/:id",
    // Equipments reference a zone by id; the bridge needs the name (room).
    "GET /api/v1/zones",
    "POST /api/v1/equipments/:id/intent",
  ]),
  // Reads only: the token sits in a device on a wall.
  display: new Set([
    "GET /api/v1/equipments",
    "GET /api/v1/energy/battery-control",
    "GET /api/v1/energy/history",
    "GET /api/v1/energy/installation",
    "GET /api/v1/system/sunlight",
  ]),
};

/** False for a scope this version does not know, and for a path no route matched. */
export function isScopeAllowed(
  scope: string,
  method: string,
  routePattern: string | undefined,
): boolean {
  if (routePattern === undefined || !Object.hasOwn(SCOPE_ALLOWLISTS, scope)) return false;
  return SCOPE_ALLOWLISTS[scope as ApiTokenScope].has(`${method} ${routePattern}`);
}

/** True if a non-admin (`standard`) may perform this mutating request. */
export function isStandardWriteAllowed(method: string, path: string): boolean {
  return STANDARD_WRITE_ALLOWLIST.some((e) => e.method === method && e.re.test(path));
}

/** Whether a request must pass the admin-only gate given its method + role. */
export function isMutationDeniedForStandard(
  method: string,
  path: string,
  role: string | undefined,
): boolean {
  if (!MUTATING_METHODS.has(method.toUpperCase())) return false;
  if (role === "admin") return false;
  return !isStandardWriteAllowed(method.toUpperCase(), path);
}

// ============================================================
// Register auth middleware
// ============================================================

export function registerAuthMiddleware(
  app: FastifyInstance,
  deps: {
    authService: AuthService;
    userManager: UserManager;
    logger: Logger;
  },
): void {
  const { authService, userManager } = deps;

  app.addHook("onRequest", async (request, reply) => {
    // Decide on what the router matched, never on the raw request target.
    // find-my-way percent-decodes before matching, so a raw `/%61pi/v1/...`
    // reaches an `/api/v1/...` handler while failing `startsWith("/api/")`.
    // The matched route template is the ground truth; when nothing matched
    // (404), fall back to the path decoded the same way the router does.
    // `/ws` is not under `/api/` and authenticates itself on the handshake.
    const path = decodedPath(request);
    const routePath = request.routeOptions?.url ?? path;

    // Skip auth for static UI files and public routes
    if (!routePath.startsWith("/api/") && !path.startsWith("/api/")) return;
    if (isPublicRoute(routePath)) return;

    // Setup mode: if no users exist, only setup endpoint is allowed
    if (!userManager.hasUsers()) {
      if (routePath !== "/api/v1/auth/setup") {
        return reply.code(403).send({ error: "Setup required", setupRequired: true });
      }
      return;
    }

    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return reply.code(401).send({ error: "Authentication required" });
    }

    const result = verifyBearerToken(authHeader.slice(7), authService);

    if (!result.ok) {
      const error =
        result.reason === "invalid_api_token" ? "Invalid API token" : "Invalid or expired token";
      return reply.code(401).send({ error });
    }

    request.tokenKind = result.kind;
    request.auth = result.payload;

    // Spec 241 — a scoped token is cut down to its allowlist before anything else.
    // Any scope this version does not know is refused outright (fail-closed).
    const scope: string | undefined = result.payload.scope;
    if (scope !== undefined && !isScopeAllowed(scope, request.method, request.routeOptions?.url)) {
      return reply
        .code(403)
        .send({ error: "This token does not give access to this", code: "token_scope" });
    }

    // Role gate (spec 131): a non-admin may only run the allowlisted usage
    // mutations (actuate + own account); every other write is admin-only.
    if (isMutationDeniedForStandard(request.method, path, request.auth?.role)) {
      return reply.code(403).send({ error: "Admin access required" });
    }
  });
}

// ============================================================
// Role guard helper
// ============================================================

export function requireAdmin(request: FastifyRequest, reply: FastifyReply): void {
  if (!request.auth || request.auth.role !== "admin") {
    reply.code(403).send({ error: "Admin access required" });
  }
}

/**
 * The request path a route hook must compare against: query string removed and
 * percent-decoding applied ONCE, which is exactly what the router does.
 *
 * `request.url` is the raw request target. find-my-way decodes it before
 * matching, so `/api/v1/%62ackup` reaches the `/api/v1/backup` handler while a
 * hook comparing the raw string sees a path it does not recognise and lets the
 * request through ungated. Every admin gate bound to a URL prefix was written
 * against `request.url` and was bypassable that way.
 *
 * One decode, not a loop: the router decodes once too, so `/api/v1/%2562ackup`
 * decodes to `/api/v1/%62ackup` here and 404s at the router. Decoding until
 * stable would make this function see a path the router never will.
 *
 * A malformed sequence (`%zz`) throws; the raw path is then the honest answer,
 * and the router will not match it either.
 */
export function decodedPath(request: FastifyRequest): string {
  const raw = request.url.split("?")[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** True when the decoded path is exactly `path`. */
export function pathIs(request: FastifyRequest, path: string): boolean {
  return decodedPath(request) === path;
}

/** True when the decoded path is `base` or sits under `base/`. */
export function pathIsUnder(request: FastifyRequest, base: string): boolean {
  const path = decodedPath(request);
  return path === base || path.startsWith(base + "/");
}
