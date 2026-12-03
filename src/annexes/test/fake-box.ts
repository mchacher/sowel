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
// - `GET /api/v1/health`: 200 always; `version` only with a token it knows.
// - Any other route with a token it does not know: 401 `Invalid or expired token`.
// - `DELETE /api/v1/system/sowel`: 204, and every open socket closed 4001.
// - `/ws`: the upgrade is accepted for any token, then a socket with an
//   unknown token is closed 4001 `Invalid token`; a known one gets
//   `{"type":"connected",...}`. A fifth client: HTTP 503 `{"error":"Busy"}`
//   before the upgrade (the host program's way).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { randomBytes } from "node:crypto";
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
  | "bad-request";

export const MAX_SEATS = 4;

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

  /** Every request received, in order: `METHOD path`. */
  readonly requests: string[] = [];
  /** The bodies the pairing received. */
  readonly pairBodies: Record<string, unknown>[] = [];
  /** The `Origin` header each upgrade carried (undefined when none). */
  readonly upgradeOrigins: (string | undefined)[] = [];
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
    for (const ws of this.sockets) ws.terminate();
    this.sockets.clear();
    for (const s of this.rawSockets) s.destroy();
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** The box's own detach (its Settings page): the token revoked, sockets closed 4001. */
  detachFromBox(): void {
    this.token = null;
    for (const ws of this.sockets) ws.close(4001, "Invalid token");
  }

  /** Sends raw text to every live client. */
  sendRaw(text: string): void {
    for (const ws of this.sockets) ws.send(text);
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

    if (req.method === "POST" && path === "/api/v1/system/sowel/pair") {
      if (this.pairDelayMs > 0) await new Promise((r) => setTimeout(r, this.pairDelayMs));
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
            ? RECORDED.healthWithToken(this.version)
            : RECORDED.healthWithoutToken,
        );
      }
      if (!this.known(req)) return send(401, { error: "Invalid or expired token" });
      if (req.method === "DELETE" && path === "/api/v1/system/sowel") {
        this.detachFromBox();
        return send(204);
      }
      if (req.method === "GET" && path === "/api/v1/zones") return send(200, RECORDED.zones);
      if (req.method === "GET" && (path === "/api/v1/devices" || path === "/api/v1/equipments")) {
        return send(200, []);
      }
      return send(404, { error: "Not found" });
    } finally {
      this.inFlight -= 1;
    }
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
    if (body.code !== this.code) return send(401, { error: "Invalid pairing code" });
    if (this.token !== null) return send(409, { error: "Already attached to Sowel" });
    this.token = `swl_${randomBytes(32).toString("hex")}`;
    send(201, { token: this.token, name: this.name, version: this.version });
  }

  private onUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): void {
    this.upgradeOrigins.push(req.headers.origin);
    if (this.silentUpgrade) return;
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
      this.sockets.add(ws);
      ws.on("close", () => this.sockets.delete(ws));
      ws.on("message", (data) => this.received.push(data.toString()));
      if (!this.muted) ws.send(JSON.stringify(RECORDED.connected));
    });
  }
}
