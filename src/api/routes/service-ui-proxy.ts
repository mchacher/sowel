import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { WebSocket } from "ws";
import type { AuthService } from "../../auth/auth-service.js";
import { requireAdmin } from "../../auth/auth-middleware.js";
import type { UserManager } from "../../auth/user-manager.js";
import type { AuditLogger } from "../../core/audit-logger.js";
import type { Logger } from "../../core/logger.js";
import { ServiceError } from "../../services/service-error.js";
import type { ServiceManager } from "../../services/service-manager.js";
import { buildActor } from "../audit-context.js";
import { isWsOriginAllowed } from "../websocket.js";

// Spec 238, FR11 — the web interface of a service, through Sowel and for an
// administrator only. Nothing of it is published on the network.

const COOKIE = "sowel_service_ui";
const SESSION_MS = 12 * 60 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 30_000;
/** What the browser may send before the service has answered. */
const MAX_PENDING_BYTES = 1024 * 1024;
/** Sent by the service and not read by a stalled tab. */
const MAX_UNREAD_BYTES = 16 * 1024 * 1024;
/** Tabs and browsers of one administrator on one interface; the oldest ends. */
const MAX_SESSIONS = 10;
const WS_CLOSE_SESSION_ENDED = 1008;

/** Asked by the browser and meaningful to the service; the rest stays here. */
const REQUEST_HEADERS = [
  "accept",
  "accept-encoding",
  "accept-language",
  "if-none-match",
  "if-modified-since",
  "range",
];
/**
 * Given back to the browser. A list of what passes: the service runs under
 * Sowel's origin, and must not set its cookies, its security policy or the
 * scope of a service worker there.
 */
const RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "content-encoding",
  "content-range",
  "accept-ranges",
  "cache-control",
  "etag",
  "last-modified",
  "vary",
];

interface UiSession {
  userId: string;
  instanceId: string;
  expiresAt: number;
  /** Ends each open socket, both sides. */
  sockets: Set<() => void>;
}

export interface ServiceUiProxyDeps {
  serviceManager: Pick<ServiceManager, "uiTarget" | "get">;
  authService: Pick<AuthService, "onSessionsRevoked">;
  userManager: UserManager;
  auditLogger: AuditLogger;
  corsOrigins: string[];
  logger: Logger;
}

const uiPath = (id: string): string => `/services/${id}/ui/`;

function cookieOf(request: FastifyRequest): string | null {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE && value) return value;
  }
  return null;
}

/** Returns what to call when a user logs out: it ends their open interfaces. */
export function registerServiceUiProxy(
  app: FastifyInstance,
  deps: ServiceUiProxyDeps,
): (userId: string) => void {
  const { serviceManager, authService, userManager, auditLogger, corsOrigins } = deps;
  const logger = deps.logger.child({ module: "service-ui-proxy" });
  const sessions = new Map<string, UiSession>();

  const end = (token: string, session: UiSession): void => {
    sessions.delete(token);
    for (const close of session.sockets) close();
  };
  const endWhere = (match: (session: UiSession) => boolean): void => {
    for (const [token, session] of sessions) if (match(session)) end(token, session);
  };

  const sweep = setInterval(() => endWhere((s) => s.expiresAt <= Date.now()), 60_000);
  sweep.unref();
  const stopRevocationWatch = authService.onSessionsRevoked((userId) =>
    endWhere((s) => s.userId === userId),
  );
  app.addHook("onClose", () => {
    clearInterval(sweep);
    stopRevocationWatch();
    endWhere(() => true);
  });

  /** The session of a request, for this very instance and a current admin. */
  const sessionOf = (request: FastifyRequest): UiSession | null => {
    const session = sessions.get(cookieOf(request) ?? "");
    const { id } = request.params as { id: string };
    if (!session || session.instanceId !== id || session.expiresAt <= Date.now()) return null;
    const user = userManager.getById(session.userId);
    return user?.enabled && user.role === "admin" ? session : null;
  };

  // A tab opens with no `Authorization` header: the page asks for this first,
  // and gets a cookie good for that interface alone.
  app.post<{ Params: { id: string } }>(
    "/api/v1/services/instances/:id/ui-session",
    {
      preHandler: async (request, reply) => {
        requireAdmin(request, reply);
        if (reply.sent) return reply;
        // Nothing would end the page when the token is deleted.
        if (request.tokenKind === "api_token") {
          return reply.code(403).send({ error: "Sign in to open a service's interface" });
        }
      },
      errorHandler: (err, _, reply) => {
        if (!(err instanceof ServiceError)) throw err;
        return reply.code(err.status).send({ error: err.message, code: err.code });
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      serviceManager.uiTarget(id);
      const { userId } = request.auth!;
      const open = [...sessions].filter(([, s]) => s.userId === userId && s.instanceId === id);
      if (open.length >= MAX_SESSIONS) end(...open[0]);
      const token = randomBytes(32).toString("base64url");
      sessions.set(token, {
        userId,
        instanceId: id,
        expiresAt: Date.now() + SESSION_MS,
        sockets: new Set(),
      });
      auditLogger.log({
        ...buildActor(request, userManager),
        action: "service.open_ui",
        targetType: "service",
        targetId: id,
        ip: request.ip,
        meta: { name: serviceManager.get(id).name },
      });
      const secure = request.protocol === "https" ? "; Secure" : "";
      reply.header(
        "Set-Cookie",
        `${COOKIE}=${token}; Path=${uiPath(id)}; Max-Age=${SESSION_MS / 1000}; HttpOnly; SameSite=Strict${secure}`,
      );
      return { path: uiPath(id) };
    },
  );

  app.get<{ Params: { id: string } }>("/services/:id/ui", (request, reply) =>
    reply.redirect(uiPath(encodeURIComponent(request.params.id))),
  );

  app.route({
    method: "GET",
    url: "/services/:id/ui/*",
    preHandler: async (request, reply) => {
      if (!sessionOf(request)) {
        return reply
          .code(401)
          .type("text/plain; charset=utf-8")
          .send("Open this page from Sowel, in Administration.");
      }
    },
    handler: (request, reply) => forward(request, reply),
    wsHandler: (socket, request) => relay(socket, request),
  });

  const targetOf = (request: FastifyRequest) =>
    serviceManager.uiTarget((request.params as { id: string }).id);

  function forward(request: FastifyRequest, reply: FastifyReply): FastifyReply {
    const unavailable = (err: unknown): void => {
      logger.warn({ err }, "Service interface not reachable");
      if (reply.sent || reply.raw.headersSent) return void reply.raw.destroy();
      void reply
        .code(502)
        .type("text/plain; charset=utf-8")
        .send("This service does not answer. Check its state in Sowel.");
    };
    let address: string;
    let imageOrigins: string[];
    try {
      ({ address, imageOrigins } = targetOf(request));
    } catch (err) {
      unavailable(err);
      return reply;
    }
    const headers: Record<string, string> = {};
    for (const name of REQUEST_HEADERS) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    // The path as it came: the service is told its base path in its config.
    const upstream = httpRequest(
      `http://${address}`,
      { method: request.method, path: request.url, headers, timeout: UPSTREAM_TIMEOUT_MS },
      (response) => {
        for (const name of RESPONSE_HEADERS) {
          const value = response.headers[name];
          if (value !== undefined) reply.header(name, value);
        }
        allowImages(reply, imageOrigins);
        // A redirect may only stay inside the interface.
        const { location } = response.headers;
        const base = uiPath((request.params as { id: string }).id);
        if (location?.startsWith(base)) reply.header("location", location);
        response.once("error", unavailable);
        void reply.code(response.statusCode ?? 502).send(response);
      },
    );
    upstream.once("timeout", () => upstream.destroy(new Error("no answer in time")));
    upstream.once("error", unavailable);
    reply.raw.once("close", () => upstream.destroy());
    upstream.end();
    return reply;
  }

  function relay(socket: WebSocket, request: FastifyRequest): void {
    const session = sessionOf(request);
    if (!session) return socket.close(WS_CLOSE_SESSION_ENDED, "Session ended");
    if (!isWsOriginAllowed(request.headers.origin, corsOrigins, request.headers.host)) {
      return socket.close(4003, "Origin not allowed");
    }
    let target: ReturnType<ServiceManager["uiTarget"]>;
    try {
      target = targetOf(request);
    } catch (err) {
      logger.warn({ err }, "Service interface not reachable");
      return socket.close(1011, "Service not available");
    }
    if (!target.websocket) return socket.close(1011, "No WebSocket on this service");

    const url = new URL(`ws://${target.address}`);
    const [path, query] = request.url.split("?");
    url.pathname = path;
    url.search = query ?? "";
    // Without it another container of the network could drive the service. Set
    // over whatever the page sent, which does not know it.
    if (target.token) url.searchParams.set("token", target.token);
    // Built from nothing: neither Sowel's cookie nor its token goes through.
    const upstream = new WebSocket(url, { handshakeTimeout: UPSTREAM_TIMEOUT_MS });

    // The service's side at once: a browser may take its time to close its own.
    const endSocket = (): void => {
      upstream.terminate();
      socket.close(WS_CLOSE_SESSION_ENDED, "Session ended");
    };
    session.sockets.add(endSocket);
    const pending: Array<{ data: Buffer; binary: boolean }> = [];
    let pendingBytes = 0;
    socket.on("message", (data, binary) => {
      const buffer = data as Buffer;
      if (upstream.readyState === WebSocket.OPEN) return upstream.send(buffer, { binary });
      if (upstream.readyState !== WebSocket.CONNECTING) return;
      pendingBytes += buffer.length;
      if (pendingBytes > MAX_PENDING_BYTES) return socket.close(1009, "Too much data");
      pending.push({ data: buffer, binary });
    });
    upstream.on("open", () => {
      for (const { data, binary } of pending.splice(0)) upstream.send(data, { binary });
    });
    upstream.on("message", (data, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > MAX_UNREAD_BYTES) return socket.terminate();
      socket.send(data as Buffer, { binary });
    });
    upstream.on("close", (code, reason) => socket.close(sendable(code), reason.toString()));
    // `close` follows, on both sides.
    upstream.on("error", (err) => logger.warn({ err }, "Service interface socket failed"));
    socket.on("error", (err) => logger.debug({ err }, "Browser socket failed"));
    socket.on("close", () => {
      session.sockets.delete(endSocket);
      upstream.close();
    });
  }

  return (userId) => endWhere((s) => s.userId === userId);
}

/** Sowel's own policy, plus the sites this interface takes its pictures from (#1447). */
function allowImages(reply: FastifyReply, origins: string[]): void {
  const policy = reply.getHeader("content-security-policy");
  if (origins.length === 0 || typeof policy !== "string") return;
  reply.header(
    "content-security-policy",
    policy.replace(/(^|;)(\s*img-src [^;]*)/, (_, start: string, rule: string) =>
      [start + rule, ...origins].join(" "),
    ),
  );
}

/** 1005 and 1006 say how a socket ended, and cannot be sent. */
function sendable(code: number): number {
  return code === 1000 || (code >= 3000 && code < 5000) ? code : 1011;
}
