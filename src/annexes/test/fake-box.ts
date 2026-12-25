// Spec 230 (plan A.5) — a fake Solite box for the tests: an HTTP and `ws`
// server that answers what Sowel asks of a box, with JSON recorded from
// Solite's host program (`solite-host --sim scenarios/garage.json --serve`,
// version 0.12.0, 2026-12-03). The name is the test's, so two fake boxes are
// two boxes for Sowel.
//
// Recorded behaviour it keeps:
// - `POST /api/v1/system/sowel/pair` 201 `{ token, name, version }`; 401
//   `Invalid pairing code`; 403 `Setup required`; 409 `Already attached to
//   Sowel`; 429 `Rate limit exceeded, retry in 1 minute`; 403 `Forbidden host`.
// - `GET /api/v1/health`: 200 always; `version` (and `mode`, when `healthMode`
//   is set) only with a token it knows.
// - Any other route with a token it does not know: 401 `Invalid or expired token`.
// - `DELETE /api/v1/system/sowel`: 204, and every open socket closed 4001.
// - `/ws`: the upgrade is accepted for any token, then a socket with an
//   unknown token is closed 4001 `Invalid token`; a known one gets
//   `{"type":"connected",...}`. A fifth client: HTTP 503 `{"error":"Busy"}`
//   before the upgrade (the host program's way). The firmware's way is a
//   close code right after the 101 (`closeAfterUpgrade`: 4003 `Forbidden
//   host` or `Origin not allowed`, 1013 for no seat, 4001 for the token).
// - `POST /api/v1/equipments/:id/orders/:alias` `{ value }` (slice C): 200
//   `{"success":true}`, or what `orderAnswers` says next (`BOX_ORDER_ANSWERS`
//   has Solite's: 400 `Invalid value for <alias>` or `Equipment is disabled`,
//   404 `Order alias not found: <alias>`, 502 `device did not answer`, 503
//   `Busy`, 503 `Safe mode: the engine is stopped`). Every order is logged in
//   `orders`.
// - `GET /api/v1/recipes`, `/recipe-instances`, `/modes` (slice D): what
//   `automations` holds (empty lists by default; `recordedAutomations()` is
//   the host program's answer with two script recipes, two instances and two
//   modes).
// - Review fixes (2026-12-05): `safeMode` (503 on the pairing, the detach and
//   the orders), the pairing's 400 `Invalid name or url`, 413, 415, and 429
//   after `MAX_WRONG_CODES` wrong codes; `pingIntervalMs` (the box pings every
//   30 s); `fragmentFrames` (a batch sent as fragmented text frames);
//   `chunkedLists` (the list routes answered chunked); `freeze()` / `thaw()`
//   (a box that hangs, as a `kill -STOP`, then comes back without its
//   pending requests); `holdPaths` (requests never answered); `resetNext`
//   (connections cut on arrival, before any byte: the LRU socket purge).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";

/** Recorded from the host program. */
export const RECORDED = {
  version: "0.12.0",
  connected: { type: "connected", message: "Connected to Sowel engine", version: "0.1.0" },
  healthWithToken: (version: string) => ({
    devices: { offline: 0, online: 0, total: 0, unknown: 0 },
    integrations: { solite: { status: "connected" } },
    status: "ok",
    uptime: { human: "22s", ms: 22590 },
    version,
  }),
  healthWithoutToken: { status: "ok", uptime: { human: "22s", ms: 22603 } },
  zones: [
    {
      id: "00000000-0000-0000-0000-000000000001",
      name: "Maison",
      parentId: null,
      icon: "home",
      displayOrder: 0,
      createdAt: "2026-12-02T23:08:15.532Z",
      updatedAt: "2026-12-02T23:08:15.532Z",
      children: [],
    },
  ],
} as const;

/**
 * Spec 230, slice B — a box with rooms, equipments and devices, recorded from
 * the host program (see `_source` in the file): 8 devices, the root and 3
 * rooms (Atelier, Garage, and Cave inside Garage), 8 equipments among which a
 * gate (with its derived `state` binding), a main energy meter, an awning, a
 * shutter, a light and two sensors.
 */
export interface BoxSnapshot {
  devices: Record<string, unknown>[];
  zones: Record<string, unknown>[];
  equipments: Record<string, unknown>[];
}

/** A fresh copy of the recorded annex, to change at will in a test. */
export function recordedAnnex(): BoxSnapshot {
  const raw = JSON.parse(
    readFileSync(new URL("./recorded-annex.json", import.meta.url), "utf8"),
  ) as BoxSnapshot;
  return { devices: raw.devices, zones: raw.zones, equipments: raw.equipments };
}

/** The recorded ids used by the tests. */
export const RECORDED_IDS = {
  root: "00000000-0000-0000-0000-000000000001",
  atelier: "fa925c41-1bef-495e-ab43-1259bc0a6b8a",
  garage: "4968515d-d785-4902-9646-3b74ea50a0e4",
  cave: "bf48e027-4950-4250-b100-b6ae20c38db0",
  lamp: "e2d65edb-0b48-41f5-bad7-9797746f07e8",
  gate: "614ab128-366a-4363-8ebd-6e3aa7aa4a8b",
  meter: "0cc5e924-43bd-4935-b1ec-b83c6e07631f",
  lampDevice: "df51cbab-a927-4b04-a370-e7dfdde8941b",
  plugDevice: "ad9b2371-888e-423d-babc-3f1eb2907c97",
  motionDevice: "40a5b10e-c82c-43e8-87ad-fa5ad8fe538e",
  climateDevice: "eaf87ef3-bf8c-4b64-a948-43876c254061",
} as const;

/** What runs on the box (slice D): the answers of `/recipes`, `/recipe-instances`, `/modes`. */
export interface BoxAutomations {
  recipes: Record<string, unknown>[];
  recipeInstances: Record<string, unknown>[];
  modes: Record<string, unknown>[];
}

/**
 * A fresh copy of what the host program answered (see `_source` in the file):
 * the recipes `motion-light` and `schedule-on-off` (with their French names),
 * a motion-light in Atelier (enabled), a schedule-on-off in Atelier
 * (disabled), the modes Absent and Nuit (active).
 */
export function recordedAutomations(): BoxAutomations {
  const raw = JSON.parse(
    readFileSync(new URL("./recorded-automations.json", import.meta.url), "utf8"),
  ) as BoxAutomations;
  return { recipes: raw.recipes, recipeInstances: raw.recipeInstances, modes: raw.modes };
}

/** The recorded ids of `recordedAutomations()`. */
export const RECORDED_AUTOMATION_IDS = {
  motionLight: "7fa396c3-fb3b-42fe-a3c5-07e2b3ea97aa",
  schedule: "882712e6-9650-4381-a5eb-b69bf44e785c",
  modeAbsent: "550f9af4-e1c5-41e1-98c6-3abbfa66a0b3",
  modeNuit: "e558884a-94f1-45a2-8632-2ad66e261b11",
} as const;

/** One order the box received (slice C). */
export interface BoxOrder {
  equipmentId: string;
  alias: string;
  /** The `value` of the body; undefined when the body had none. */
  value: unknown;
  body: unknown;
  at: number;
}

/** An answer to give to the next order. */
export interface OrderAnswer {
  status: number;
  body?: unknown;
  /** Answer after this long. */
  delayMs?: number;
}

/** The safe mode's answer to anything but a read (Solite `SAFE_MODE_MESSAGE`). */
export const SAFE_MODE_ANSWER: OrderAnswer = {
  status: 503,
  body: { error: "Safe mode: the engine is stopped" },
};

/** Solite's answers to an order, with its texts (`orders/resolve.rs`, `orders/queue.rs`, the API gate). */
export const BOX_ORDER_ANSWERS = {
  invalidValue: (alias: string): OrderAnswer => ({
    status: 400,
    body: { error: `Invalid value for ${alias}` },
  }),
  disabled: { status: 400, body: { error: "Equipment is disabled" } } as OrderAnswer,
  aliasNotFound: (alias: string): OrderAnswer => ({
    status: 404,
    body: { error: `Order alias not found: ${alias}` },
  }),
  noAnswer: { status: 502, body: { error: "device did not answer" } } as OrderAnswer,
  busy: { status: 503, body: { error: "Busy" } } as OrderAnswer,
  safeMode: SAFE_MODE_ANSWER,
};

/** How the box answers the next pairing. */
export type PairBehaviour =
  | "ok"
  | "invalid-code"
  | "setup-required"
  | "already-attached"
  | "rate-limited"
  | "forbidden-host"
  | "silent"
  | "html"
  | "bad-request"
  | "invalid-name-or-url"
  | "unsupported-media"
  | "too-large";

export const MAX_SEATS = 4;
/** Wrong codes the box takes in a minute before it answers 429 (its login and setup share the limit). */
export const MAX_WRONG_CODES = 10;

/** A close the box sends right after the 101 (the firmware's `live_ws.rs`). */
export interface CloseAfterUpgrade {
  code: number;
  reason: string;
  /** After this long; at once when absent. */
  delayMs?: number;
}

export interface FakeBoxOptions {
  /** The box's network name (`solite` on a Mac, `solite-<6 hex>` on a box). */
  name?: string;
  version?: string;
  /** The code the pairing accepts. */
  code?: string;
}

export class FakeBox {
  readonly name: string;
  version: string;
  code: string;
  pairBehaviour: PairBehaviour = "ok";
  /** Answer the health without `version` even for a known token. */
  healthWithoutVersion = false;
  /**
   * The `mode` of the health for a known token (Solite PR #183: `normal` or
   * `safe`); null sends none, as an older box.
   */
  healthMode: "normal" | "safe" | null = null;
  /** Answer the next N requests (other than the pairing) 503 `Busy`. */
  busyAnswers = 0;
  /** Delay every answer (other than the pairing) by this long. */
  answerDelayMs = 0;
  /** Answer the `/ws` upgrade with this HTTP status instead of upgrading. */
  upgradeStatus: number | null = null;
  /** Delay the pairing's answer by this long. */
  pairDelayMs = 0;
  /** Do not answer the `/ws` upgrade at all. */
  silentUpgrade = false;
  /** Do not send the `connected` message (and so no reaction from Sowel). */
  muted = false;
  /** Close every accepted socket with this code right after the 101, before `connected`. */
  closeAfterUpgrade: CloseAfterUpgrade | null = null;
  /** Send a WebSocket ping to every live client this often (the box: 30 s). Off when 0. */
  pingIntervalMs = 0;
  /** Send each text message as three fragmented frames. */
  fragmentFrames = false;
  /** Answer the list routes chunked (`Transfer-Encoding: chunked`, three writes). */
  chunkedLists = false;
  /** The engine is stopped: 503 `Safe mode: the engine is stopped` on the pairing, the detach and the orders. */
  safeMode = false;
  /** Paths never answered (the response is held until `stop()`). */
  readonly holdPaths = new Set<string>();
  /** Cut this many connections on arrival, before any byte of an answer (the LRU purge). */
  resetNext = 0;
  /** Wrong pairing codes received; at `MAX_WRONG_CODES` the box answers 429. */
  wrongCodes = 0;
  /** What `/devices`, `/zones` and `/equipments` answer (slice A's: the root zone alone). */
  snapshot: BoxSnapshot = {
    devices: [],
    zones: RECORDED.zones.map((z) => ({ ...z, children: [] })),
    equipments: [],
  };
  /** What `/recipes`, `/recipe-instances` and `/modes` answer (slice D). */
  automations: BoxAutomations = { recipes: [], recipeInstances: [], modes: [] };
  /** #1377: what `/system/version` answers; null answers 404 (an older box). */
  versionInfo: Record<string, unknown> | null = null;
  /** #1377: what `/plugins` answers (the installed recipes); null answers 404. */
  plugins: Record<string, unknown>[] | null = null;
  /** Paths answered 404 (a box that does not serve them). */
  readonly notFound = new Set<string>();
  /** Called with `METHOD path` for every request (a test's counter). */
  onEachRequest: ((request: string) => void) | null = null;
  /** Paths answered 500 (a read that fails). */
  readonly failing = new Set<string>();
  /** The answers to the next orders, in turn; 200 `{"success":true}` when empty. */
  readonly orderAnswers: OrderAnswer[] = [];
  /** Every order that reached the route, in order: each send of a retried one counts. */
  readonly orders: BoxOrder[] = [];
  /** Called after each order the box accepted (to stream the new value back). */
  onOrderAccepted: ((order: BoxOrder) => void) | null = null;

  /** Every request received, in order: `METHOD path`. */
  readonly requests: string[] = [];
  /** The bodies the pairing received. */
  readonly pairBodies: Record<string, unknown>[] = [];
  /** The `Origin` header each upgrade carried (undefined when none). */
  readonly upgradeOrigins: (string | undefined)[] = [];
  /** The `Host` header each accepted socket carried: the address the client used. */
  readonly acceptedHosts: (string | undefined)[] = [];
  /** The text messages received from clients. */
  readonly received: string[] = [];
  /** How many sockets were accepted with a known token. */
  connections = 0;
  /** Requests in progress at once, at most. */
  maxConcurrent = 0;

  private token: string | null = null;
  private server: Server | null = null;
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly sockets = new Set<WebSocket>();
  private readonly rawSockets = new Set<Socket>();
  private readonly pingTimers = new Map<WebSocket, ReturnType<typeof setInterval>>();
  /** Responses held (frozen, or a `holdPaths` path) and upgrades held while frozen. */
  private readonly held = new Set<ServerResponse | Socket>();
  private frozen = false;
  private inFlight = 0;
  private port = 0;

  constructor(options: FakeBoxOptions = {}) {
    this.name = options.name ?? "solite";
    this.version = options.version ?? RECORDED.version;
    this.code = options.code ?? "123456";
  }

  /** `http://127.0.0.1:<port>`. */
  get address(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get liveSockets(): number {
    return this.sockets.size;
  }

  get attached(): boolean {
    return this.token !== null;
  }

  /** The token the box holds for Sowel, to check what Sowel never shows. */
  get currentToken(): string | null {
    return this.token;
  }

  /** Starts listening; on the same port as before when it was stopped (a box switched on again). */
  async start(): Promise<void> {
    const server = createServer((req, res) => void this.onRequest(req, res));
    server.on("connection", (s) => {
      this.rawSockets.add(s);
      s.on("close", () => this.rawSockets.delete(s));
    });
    server.on("upgrade", (req, socket, head) => this.onUpgrade(req, socket as Socket, head));
    await new Promise<void>((resolve) => server.listen(this.port, "127.0.0.1", resolve));
    this.port = (server.address() as AddressInfo).port;
    this.server = server;
  }

  /** Stops answering, as a box switched off: every connection dropped. */
  async stop(): Promise<void> {
    this.dropEverything();
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /**
   * The box hangs (a `kill -STOP`): connections are accepted, nothing is
   * answered, no frame is sent, the live sockets stay open and silent.
   */
  freeze(): void {
    this.frozen = true;
  }

  /**
   * The box comes back (a restart): what it held is gone (the connections
   * cut, the live sockets dropped), and it answers again.
   */
  thaw(): void {
    this.frozen = false;
    this.dropEverything();
  }

  private dropEverything(): void {
    for (const ws of this.sockets) ws.terminate();
    this.sockets.clear();
    for (const t of this.pingTimers.values()) clearInterval(t);
    this.pingTimers.clear();
    for (const h of this.held) h.destroy();
    this.held.clear();
    for (const s of this.rawSockets) s.destroy();
  }

  /** The box's own detach (its Settings page): the token revoked, sockets closed 4001. */
  detachFromBox(): void {
    this.token = null;
    for (const ws of this.sockets) ws.close(4001, "Invalid token");
  }

  /** Sends one batch of events to every live client, as the box streams them. */
  pushEvents(events: Record<string, unknown>[]): void {
    this.sendRaw(JSON.stringify(events));
  }

  /** Every request received for a path, counted. */
  count(request: string): number {
    return this.requests.filter((r) => r === request).length;
  }

  /** Sends raw text to every live client (as three fragmented frames when `fragmentFrames`). */
  sendRaw(text: string): void {
    if (this.frozen) return;
    for (const ws of this.sockets) {
      if (!this.fragmentFrames || text.length < 3) {
        ws.send(text);
        continue;
      }
      const cut = Math.floor(text.length / 3);
      ws.send(text.slice(0, cut), { fin: false });
      ws.send(text.slice(cut, 2 * cut), { fin: false });
      ws.send(text.slice(2 * cut), { fin: true });
    }
  }

  /** Closes every live socket with this code. */
  closeAll(code: number, reason = ""): void {
    for (const ws of this.sockets) ws.close(code, reason);
  }

  private bearer(req: IncomingMessage): string | null {
    const header = req.headers.authorization;
    return header?.startsWith("Bearer ") ? header.slice(7) : null;
  }

  private known(req: IncomingMessage): boolean {
    return this.token !== null && this.bearer(req) === this.token;
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? "/").split("?")[0];
    this.requests.push(`${req.method} ${path}`);
    this.onEachRequest?.(`${req.method} ${path}`);
    if (this.resetNext > 0) {
      this.resetNext -= 1;
      req.socket.destroy();
      return;
    }
    if (this.frozen || this.holdPaths.has(path)) {
      this.held.add(res);
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const send = (status: number, body?: unknown) => {
      if (body === undefined) {
        res.writeHead(status).end();
      } else {
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      }
    };
    /** A list answered in three chunks when `chunkedLists` (no content-length). */
    const sendList = (list: unknown) => {
      if (!this.chunkedLists) return send(200, list);
      const text = JSON.stringify(list);
      const cut = Math.max(1, Math.floor(text.length / 3));
      res.writeHead(200, { "content-type": "application/json" });
      res.write(text.slice(0, cut));
      res.write(text.slice(cut, 2 * cut));
      res.end(text.slice(2 * cut));
    };

    if (req.method === "POST" && path === "/api/v1/system/sowel/pair") {
      if (this.pairDelayMs > 0) await new Promise((r) => setTimeout(r, this.pairDelayMs));
      if (this.safeMode) return send(503, SAFE_MODE_ANSWER.body);
      return this.pair(raw, send, res);
    }

    this.inFlight += 1;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.inFlight);
    try {
      if (this.answerDelayMs > 0) await new Promise((r) => setTimeout(r, this.answerDelayMs));
      if (this.busyAnswers > 0) {
        this.busyAnswers -= 1;
        return send(503, { error: "Busy" });
      }
      if (req.method === "GET" && path === "/api/v1/health") {
        return send(
          200,
          this.known(req) && !this.healthWithoutVersion
            ? {
                ...RECORDED.healthWithToken(this.version),
                ...(this.healthMode && { mode: this.healthMode }),
              }
            : RECORDED.healthWithoutToken,
        );
      }
      if (!this.known(req)) return send(401, { error: "Invalid or expired token" });
      if (req.method === "DELETE" && path === "/api/v1/system/sowel") {
        if (this.safeMode) return send(503, SAFE_MODE_ANSWER.body);
        this.detachFromBox();
        return send(204);
      }
      if (this.safeMode && req.method !== "GET") return send(503, SAFE_MODE_ANSWER.body);
      if (req.method === "GET" && this.notFound.has(path)) {
        return send(404, { error: "Not found" });
      }
      if (req.method === "GET" && this.failing.has(path)) {
        return send(500, { error: "Internal error" });
      }
      const order = /^\/api\/v1\/equipments\/([^/]+)\/orders\/([^/]+)$/.exec(path);
      if (req.method === "POST" && order) {
        return await this.onOrder(
          decodeURIComponent(order[1]),
          decodeURIComponent(order[2]),
          raw,
          send,
        );
      }
      if (req.method === "GET" && path === "/api/v1/zones") return sendList(this.snapshot.zones);
      if (req.method === "GET" && path === "/api/v1/devices") {
        return sendList(this.snapshot.devices);
      }
      if (req.method === "GET" && path === "/api/v1/equipments") {
        return sendList(this.snapshot.equipments);
      }
      if (req.method === "GET" && path === "/api/v1/recipes") {
        return sendList(this.automations.recipes);
      }
      if (req.method === "GET" && path === "/api/v1/recipe-instances") {
        return sendList(this.automations.recipeInstances);
      }
      if (req.method === "GET" && path === "/api/v1/modes") {
        return sendList(this.automations.modes);
      }
      if (req.method === "GET" && path === "/api/v1/system/version" && this.versionInfo) {
        return send(200, this.versionInfo);
      }
      if (req.method === "GET" && path === "/api/v1/plugins" && this.plugins) {
        return sendList(this.plugins);
      }
      return send(404, { error: "Not found" });
    } finally {
      this.inFlight -= 1;
    }
  }

  private async onOrder(
    equipmentId: string,
    alias: string,
    raw: string,
    send: (status: number, body?: unknown) => void,
  ): Promise<void> {
    let body: unknown;
    try {
      body = raw ? (JSON.parse(raw) as unknown) : undefined;
    } catch {
      return send(400, { error: "Invalid JSON" });
    }
    const entry: BoxOrder = {
      equipmentId,
      alias,
      value: (body as { value?: unknown } | undefined)?.value,
      body,
      at: Date.now(),
    };
    this.orders.push(entry);
    const answer = this.orderAnswers.shift() ?? { status: 200, body: { success: true } };
    if (answer.delayMs) await new Promise((r) => setTimeout(r, answer.delayMs));
    send(answer.status, answer.body);
    if (answer.status === 200) this.onOrderAccepted?.(entry);
  }

  private pair(
    raw: string,
    send: (status: number, body?: unknown) => void,
    res: ServerResponse,
  ): void {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return send(400, { error: "Invalid JSON" });
    }
    this.pairBodies.push(body);
    switch (this.pairBehaviour) {
      case "silent":
        return; // never answers
      case "html":
        res.writeHead(200, { "content-type": "text/html" }).end("<html>router</html>");
        return;
      case "bad-request":
        return send(400, { error: "Missing field: name" });
      case "invalid-name-or-url":
        return send(400, { error: "Invalid name or url" });
      case "unsupported-media":
        return send(415, { error: "Unsupported Media Type" });
      case "too-large":
        return send(413, { error: "Body too large" });
      case "setup-required":
        return send(403, { error: "Setup required" });
      case "forbidden-host":
        return send(403, { error: "Forbidden host" });
      case "rate-limited":
        return send(429, { error: "Rate limit exceeded, retry in 1 minute" });
      case "already-attached":
        return send(409, { error: "Already attached to Sowel" });
      case "invalid-code":
        return send(401, { error: "Invalid pairing code" });
    }
    if (this.wrongCodes >= MAX_WRONG_CODES) {
      return send(429, { error: "Rate limit exceeded, retry in 1 minute" });
    }
    if (body.code !== this.code) {
      this.wrongCodes += 1;
      return send(401, { error: "Invalid pairing code" });
    }
    if (this.token !== null) return send(409, { error: "Already attached to Sowel" });
    this.token = `swl_${randomBytes(32).toString("hex")}`;
    send(201, { token: this.token, name: this.name, version: this.version });
  }

  private onUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): void {
    this.upgradeOrigins.push(req.headers.origin);
    if (this.silentUpgrade) return;
    if (this.frozen) {
      this.held.add(socket);
      return;
    }
    if (this.closeAfterUpgrade) {
      const { code, reason, delayMs } = this.closeAfterUpgrade;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        if (delayMs) setTimeout(() => ws.close(code, reason), delayMs);
        else ws.close(code, reason);
      });
      return;
    }
    if (this.upgradeStatus !== null) {
      const body = JSON.stringify({ error: "Invalid or expired token" });
      socket.end(
        `HTTP/1.1 ${this.upgradeStatus} Refused\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
      );
      return;
    }
    if (this.sockets.size >= MAX_SEATS) {
      const body = JSON.stringify({ error: "Busy" });
      socket.end(
        `HTTP/1.1 503 Service Unavailable\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
      );
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      if (!this.known(req)) {
        ws.close(4001, "Invalid token");
        return;
      }
      this.connections += 1;
      this.acceptedHosts.push(req.headers.host);
      this.sockets.add(ws);
      ws.on("close", () => {
        this.sockets.delete(ws);
        const timer = this.pingTimers.get(ws);
        if (timer) clearInterval(timer);
        this.pingTimers.delete(ws);
      });
      ws.on("message", (data) => this.received.push(data.toString()));
      if (this.pingIntervalMs > 0) {
        this.pingTimers.set(
          ws,
          setInterval(() => {
            if (!this.frozen && ws.readyState === ws.OPEN) ws.ping();
          }, this.pingIntervalMs),
        );
      }
      if (!this.muted) ws.send(JSON.stringify(RECORDED.connected));
    });
  }
}
