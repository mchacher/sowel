import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import type { EventBus } from "../core/event-bus.js";
import type { AuthService } from "../auth/auth-service.js";
import { verifyBearerToken } from "../auth/auth-middleware.js";
import type { LogRingBuffer } from "../core/log-buffer.js";
import type { Logger } from "../core/logger.js";
import { maskPrivateEvent } from "../shared/private-values.js";
import type { EngineEvent, UserRole } from "../shared/types.js";

interface WebSocketDeps {
  eventBus: EventBus;
  authService: AuthService;
  logBuffer: LogRingBuffer;
  logger: Logger;
  corsOrigins: string[];
}

/**
 * Extracts a bearer token from either the Authorization header or the
 * `Sec-WebSocket-Protocol` subprotocol (`bearer.<token>`). The subprotocol path
 * is the one used by browser clients since the WebSocket API does not allow
 * setting arbitrary request headers.
 */
export function extractWsToken(
  authorization: string | undefined,
  subprotocol: string | string[] | undefined,
): string | null {
  if (authorization && authorization.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim() || null;
  }
  if (!subprotocol) return null;
  const raw = Array.isArray(subprotocol) ? subprotocol.join(",") : subprotocol;
  const protocols = raw.split(",").map((p) => p.trim());
  const bearer = protocols.find((p) => p.startsWith("bearer."));
  if (!bearer) return null;
  return bearer.slice("bearer.".length) || null;
}

/**
 * Returns true when the connection's Origin is acceptable.
 * - Missing Origin: allowed (non-browser clients like Node scripts have no Origin).
 * - Wildcard in corsOrigins: allowed (explicit user choice).
 * - Same-origin: allowed (Origin host matches the Host header the request was
 *   reached on). This makes LAN deployments at `http://<hostname>:<port>` work
 *   without the operator having to add their hostname to CORS_ORIGINS.
 * - Otherwise: must match one of the whitelisted origins.
 */
export function isWsOriginAllowed(
  origin: string | string[] | undefined,
  corsOrigins: string[],
  hostHeader?: string | string[],
): boolean {
  if (!origin) return true;
  if (corsOrigins.includes("*")) return true;
  const value = Array.isArray(origin) ? origin[0] : origin;
  if (corsOrigins.includes(value)) return true;
  // Same-origin check: compare Origin's host to the request's Host header.
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  if (host) {
    try {
      const originHost = new URL(value).host;
      if (originHost === host) return true;
    } catch {
      // Malformed Origin URL — fall through to deny.
    }
  }
  return false;
}

type WsTopic =
  | "devices"
  | "equipments"
  | "zones"
  | "modes"
  | "recipes"
  | "calendar"
  | "mqtt-publishers"
  | "system"
  | "logs"
  | "activity"
  | "energy";

const VALID_TOPICS = new Set<WsTopic>([
  "devices",
  "equipments",
  "zones",
  "modes",
  "recipes",
  "calendar",
  "mqtt-publishers",
  "system",
  "logs",
  "activity",
  "energy",
]);
const BATCH_INTERVAL_MS = 200;

/**
 * Issue #1307 — close code for a socket whose user's sessions were revoked
 * (password change, disable, role change, admin MFA reset). RFC 6455 "policy
 * violation": the client reconnects, and the handshake decides again with the
 * account as it is now (new role, or 4001 when the token is refused).
 */
export const WS_CLOSE_SESSION_REVOKED = 1008;

/**
 * Topics that carry admin-only data — a non-admin client may neither subscribe
 * to them nor receive their events. `mqtt-publishers` events carry broker
 * passwords; `logs` streams the full server log. Both are admin-only over REST,
 * so the WebSocket must enforce the same boundary (security audit S01).
 */
const ADMIN_ONLY_TOPICS = new Set<WsTopic>(["mqtt-publishers", "logs"]);

/**
 * Event type prefixes that carry admin-only data even though `getEventTopic`
 * routes them to a topic non-admins share. `notification-publisher.*` events
 * land on `system` (the default subscription for every client) yet carry the
 * publisher's `channelConfig` — e.g. a Telegram bot token. Non-admin clients
 * never receive these regardless of their subscriptions (security audit S01).
 */
// `shared_access.*` names the people holding an access (spec 181): its events
// reach admins only. The label still reaches every user in one place, on
// purpose: an opening is an order, and the Activity feed attributes an order to
// its source (R4.15, `OrderSource.label`), as it does for a recipe or a user.
// The shared-access alarms carry no label.
const ADMIN_ONLY_EVENT_PREFIXES = new Set<string>([
  "notification-publisher",
  "shared_access",
  // Spec 238 — a failure quotes the tail of a container's log.
  "service",
]);

interface ClientState {
  socket: WebSocket;
  /** Issue #1307 — whose sockets to close when that user's sessions are revoked. */
  userId: string;
  role: UserRole;
  scope?: "assistant";
  /** Set when opened with an API token: closed when that token is deleted. */
  tokenId?: string;
  topics: Set<WsTopic>;
  pending: EngineEvent[];
  logUnsubscribe?: () => void;
}

function getEventTopic(event: EngineEvent): WsTopic {
  const prefix = event.type.split(".")[0];
  switch (prefix) {
    case "device":
      return "devices";
    case "equipment":
      return "equipments";
    case "zone":
      return "zones";
    case "mode":
      return "modes";
    case "recipe":
      return "recipes";
    case "calendar":
      return "calendar";
    case "mqtt-broker":
    case "mqtt-publisher":
      return "mqtt-publishers";
    case "activity":
      return "activity";
    case "energy":
      return "energy"; // spec 140 — arbiter decisions and status
    default:
      return "system";
  }
}

/**
 * True when an event must only be delivered to admin clients — either because
 * its topic is admin-only, or because its type prefix is flagged as carrying
 * admin-only data (secrets such as the MQTT broker password or Telegram bot
 * token). See security audit S01.
 */
export function isAdminOnlyEvent(event: EngineEvent): boolean {
  if (ADMIN_ONLY_TOPICS.has(getEventTopic(event))) return true;
  return ADMIN_ONLY_EVENT_PREFIXES.has(event.type.split(".")[0]);
}

/**
 * Resolves the set of topics a client may subscribe to, given its role.
 * `system` is always included; admin-only topics are silently dropped for
 * non-admin clients so they cannot subscribe to privileged streams.
 */
export function resolveSubscribedTopics(
  requested: string[],
  role: UserRole,
  scope?: "assistant",
): Set<WsTopic> {
  const result = new Set<WsTopic>(["system"]);
  for (const t of requested) {
    if (!VALID_TOPICS.has(t as WsTopic)) continue;
    // Spec 241 — an assistant token follows equipments, nothing else.
    if (scope === "assistant" && t !== "equipments") continue;
    if (ADMIN_ONLY_TOPICS.has(t as WsTopic) && role !== "admin") continue;
    result.add(t as WsTopic);
  }
  return result;
}

/**
 * Free-form message fields on events that route to the shared `system` topic,
 * which every authenticated client subscribes to by default.
 *
 * These carry operator-facing strings assembled at the call site, not values a
 * schema constrains, so nothing structural stops a future one interpolating a
 * connection string, a token, or a path. No secret flows there today; the
 * point is that keeping it that way currently depends on every author
 * remembering, and a reviewer noticing (security audit S01, issue #651).
 *
 * Redacting rather than withholding the whole event is deliberate. The UI
 * reads only the TYPE of the update events, to raise and clear its overlay, so
 * a non-admin watching an update in progress still sees the overlay; what it
 * stops receiving is a string it never rendered.
 *
 * `system.alarm.raised` / `.resolved` are deliberately NOT here, and the
 * omission is the interesting one. Their `message` is the closest thing in the
 * codebase to what this guards against: `equipment-manager.ts` interpolates a
 * raw driver error into it, and `ALLOWED_EMIT_TYPES` lets any third-party
 * plugin emit the type. But that string is *rendered*: `alarm-message.ts`
 * keeps it as the fallback text for alarms the UI has no i18n key for, so
 * redacting it would blank the header issue banner for every non-admin. Nor
 * would it close anything on its own, since `activity-buffer.ts` mirrors the
 * same prose into `activity.added`, on a topic every role may subscribe to.
 * The fix there is the migration `alarm-message.ts` already started: move
 * alarms to `messageKey` / `messageParams` so the driver error stops being the
 * payload. Until then, treat alarm text as visible to every authenticated
 * client.
 *
 * TOP-LEVEL SCALAR FIELDS ONLY. `redactForRole` shallow-copies, so a nested
 * field (`activity.added.item.message.params`, the obvious next candidate)
 * would be mutated in place and stripped from every other client's copy too.
 * Adding one means deep-copying first.
 */
const FREE_FORM_SYSTEM_FIELDS = new Map<EngineEvent["type"], readonly string[]>([
  ["system.error", ["error"]],
  ["system.update.progress", ["message"]],
  ["system.update.error", ["error"]],
]);

/** Placeholder substituted for a free-form string sent to a non-admin client. */
export const REDACTED_FOR_ROLE = "[redacted]";

/**
 * Strip free-form strings from an event bound for a non-admin client.
 * Returns the event untouched for admins and for every type not listed above,
 * so this costs one map lookup on the hot path.
 */
export function redactForRole(
  event: EngineEvent,
  role: UserRole,
  scope?: "assistant",
): EngineEvent {
  if (role === "admin" && !scope) return event;
  const fields = FREE_FORM_SYSTEM_FIELDS.get(event.type);
  if (!fields) return event;
  const copy: Record<string, unknown> = { ...event };
  for (const field of fields) {
    if (field in copy) copy[field] = REDACTED_FOR_ROLE;
  }
  return copy as EngineEvent;
}

/** True when a client with the given role and subscriptions should receive the event. */
export function canReceiveEvent(
  event: EngineEvent,
  client: { role: UserRole; scope?: "assistant"; topics: Set<WsTopic> },
): boolean {
  // Spec 241 — an assistant token gets equipment events and nothing else, whatever its
  // owner's role: `system` carries secrets (publisher configs, shared access, failures).
  if (client.scope && getEventTopic(event) !== "equipments") return false;
  if (isAdminOnlyEvent(event) && client.role !== "admin") return false;
  return client.topics.has(getEventTopic(event));
}

/** Returns a dedup key for high-frequency data events, null for structural events */
function getDedupKey(event: EngineEvent): string | null {
  switch (event.type) {
    case "device.data.updated":
      return `d:${event.deviceId}:${event.key}`;
    case "device.status_changed":
      return `ds:${event.deviceId}`;
    case "device.heartbeat":
      return `dh:${event.deviceId}`;
    case "equipment.data.changed":
      return `e:${event.equipmentId}:${event.alias}`;
    case "equipment.status.changed":
      return `es:${event.equipmentId}`;
    case "zone.data.changed":
      return `z:${event.zoneId}`;
    case "energy.arbiter.status":
      return "ea:status"; // spec 140 — keep only the latest status per batch
    case "energy.battery_control.changed":
      return "ebc"; // spec 273 — the latest reason
    case "energy.capacity.budget":
      return `eb:${event.equipmentId}`; // spec 185 — the latest budget per load
    case "energy.ev_session.updated":
      return `evs:${event.session.id}`; // spec 191 — the latest state per session
    default:
      return null;
  }
}

function deduplicateEvents(events: EngineEvent[]): EngineEvent[] {
  // Walk backwards: keep only the LAST occurrence of each dedup key
  const seen = new Set<string>();
  const result: EngineEvent[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const key = getDedupKey(events[i]);
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    result.push(events[i]);
  }
  result.reverse();
  return result;
}

export function registerWebSocket(app: FastifyInstance, deps: WebSocketDeps): void {
  const { eventBus, authService, logBuffer, logger: baseLogger, corsOrigins } = deps;
  const logger = baseLogger.child({ module: "websocket" });
  const clients = new Map<WebSocket, ClientState>();

  // Batch flush: every BATCH_INTERVAL_MS, send accumulated events per client
  const batchTimer = setInterval(() => {
    for (const [, state] of clients) {
      if (state.pending.length === 0) continue;
      if (state.socket.readyState !== 1) {
        state.pending.length = 0;
        continue;
      }

      const deduped = deduplicateEvents(state.pending);
      state.pending.length = 0;

      try {
        state.socket.send(JSON.stringify(deduped));
      } catch {
        // Socket may have closed between check and send
      }
    }
  }, BATCH_INTERVAL_MS);

  // Listen for all engine events and enqueue for subscribed clients.
  // canReceiveEvent enforces both the topic subscription and the role gate on
  // admin-only topics/events (security audit S01).
  eventBus.on((raw) => {
    if (clients.size === 0) return;
    const event = maskPrivateEvent(raw); // for every role (#1528)

    for (const [, state] of clients) {
      if (canReceiveEvent(event, state)) {
        state.pending.push(redactForRole(event, state.role, state.scope));
      }
    }
  });

  /** Subscribe a client to log streaming via ring buffer */
  function subscribeToLogs(state: ClientState): void {
    // Second gate. Reaching here already requires `logs` in state.topics, which
    // resolveSubscribedTopics only grants to an admin, so this is unreachable
    // today. It is here because every other privileged delivery has two
    // independent checks (the subscription AND canReceiveEvent) while this one
    // had a single line standing between a non-admin and the full server log,
    // secrets included. Deleting the role check in resolveSubscribedTopics is a
    // one-line edit; it should not be enough on its own.
    if (state.role !== "admin") {
      logger.warn({ role: state.role }, "Refused log stream for a non-admin client");
      return;
    }
    // Unsubscribe previous if any
    if (state.logUnsubscribe) {
      state.logUnsubscribe();
      state.logUnsubscribe = undefined;
    }

    state.logUnsubscribe = logBuffer.subscribe((entry) => {
      if (state.socket.readyState !== 1) return;
      try {
        state.socket.send(JSON.stringify({ type: "log.entry", ...entry }));
      } catch {
        // Socket may have closed
      }
    });
  }

  /** Unsubscribe a client from log streaming */
  function unsubscribeFromLogs(state: ClientState): void {
    if (state.logUnsubscribe) {
      state.logUnsubscribe();
      state.logUnsubscribe = undefined;
    }
  }

  app.get("/ws", { websocket: true }, (socket, request) => {
    // Origin check: refuse browser clients from non-whitelisted origins.
    if (!isWsOriginAllowed(request.headers.origin, corsOrigins, request.headers.host)) {
      logger.warn({ origin: request.headers.origin }, "WebSocket rejected: Origin not allowed");
      socket.close(4003, "Origin not allowed");
      return;
    }

    // Authentication: token via Authorization header (Bearer) or via
    // `Sec-WebSocket-Protocol: bearer.<token>` subprotocol (browser path).
    const token = extractWsToken(
      request.headers.authorization,
      request.headers["sec-websocket-protocol"],
    );

    if (!token) {
      logger.warn("WebSocket rejected: no authentication credentials provided");
      socket.close(4001, "Authentication required");
      return;
    }

    // Both failure paths close the same way, so the shared verification covers
    // this handshake as it does the HTTP middleware — one place knows which
    // prefixes name an API token (#926).
    const verified = verifyBearerToken(token, authService);
    if (!verified.ok) {
      socket.close(4001, "Invalid token");
      return;
    }
    // Spec 274 — only the assistant scope has something to follow here. Any other
    // restricted token is turned away rather than given a socket with no topic.
    const scope = verified.payload.scope;
    if (scope !== undefined && scope !== "assistant") {
      logger.warn({ scope }, "WebSocket rejected: this token scope has no live feed");
      socket.close(4003, "Token scope not allowed");
      return;
    }
    const role: UserRole = verified.payload.role;

    // Default subscription: system events only
    const state: ClientState = {
      socket,
      userId: verified.payload.userId,
      role,
      scope,
      tokenId: verified.payload.tokenId,
      topics: new Set(["system"]),
      pending: [],
    };
    clients.set(socket, state);
    logger.info({ clients: clients.size }, "WebSocket client connected");

    // Handle incoming messages (subscribe commands)
    socket.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; topics?: string[] };
        // Liveness probe: a client back from the background asks whether its
        // socket still reaches us (a half-open one never answers).
        if (msg.type === "ping") {
          if (socket.readyState === 1) socket.send(JSON.stringify({ type: "pong" }));
          return;
        }
        if (msg.type === "subscribe" && Array.isArray(msg.topics)) {
          // Drops admin-only topics for non-admin clients (security audit S01).
          const newTopics = resolveSubscribedTopics(msg.topics, state.role, state.scope);

          // Handle logs topic subscription/unsubscription
          const hadLogs = state.topics.has("logs");
          const wantsLogs = newTopics.has("logs");
          if (!hadLogs && wantsLogs) {
            subscribeToLogs(state);
          } else if (hadLogs && !wantsLogs) {
            unsubscribeFromLogs(state);
          }

          state.topics = newTopics;
          logger.debug({ topics: [...newTopics], role: state.role }, "Client subscribed");
        }
      } catch {
        // Ignore malformed messages
      }
    });

    socket.on("close", () => {
      unsubscribeFromLogs(state);
      clients.delete(socket);
      logger.info({ clients: clients.size }, "WebSocket client disconnected");
    });

    socket.on("error", (err) => {
      logger.error({ err }, "WebSocket error");
      unsubscribeFromLogs(state);
      clients.delete(socket);
    });

    // Send a welcome message
    socket.send(
      JSON.stringify({
        type: "connected",
        message: "Connected to Sowel engine",
        version: "0.1.0",
      }),
    );
  });

  // Issue #1307 — a socket is authenticated once, at the handshake. When the
  // user's sessions are revoked, its role may be stale, so it is closed and the
  // client re-authenticates. Dropped from `clients` first, so not one more
  // event is queued for it under the old role.
  const stopRevocationWatch = authService.onSessionsRevoked((userId) => {
    let closed = 0;
    for (const [socket, state] of clients) {
      if (state.userId !== userId) continue;
      unsubscribeFromLogs(state);
      clients.delete(socket);
      try {
        socket.close(WS_CLOSE_SESSION_REVOKED, "Session revoked");
      } catch (err) {
        logger.warn({ err, userId }, "Failed to close a revoked WebSocket");
      }
      closed++;
    }
    if (closed > 0) logger.info({ userId, closed }, "Closed WebSockets of a revoked user");
  });

  // A deleted API token must not keep a socket it opened.
  const stopTokenRevocationWatch = authService.onApiTokenRevoked((tokenId) => {
    for (const [socket, state] of clients) {
      if (state.tokenId !== tokenId) continue;
      unsubscribeFromLogs(state);
      clients.delete(socket);
      try {
        socket.close(WS_CLOSE_SESSION_REVOKED, "Token revoked");
      } catch (err) {
        logger.warn({ err, tokenId }, "Failed to close a WebSocket of a deleted token");
      }
    }
  });

  // Cleanup on server close
  app.addHook("onClose", () => {
    clearInterval(batchTimer);
    stopRevocationWatch();
    stopTokenRevocationWatch();
  });
}
