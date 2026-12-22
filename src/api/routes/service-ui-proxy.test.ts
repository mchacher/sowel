import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import helmet from "@fastify/helmet";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { createLogger } from "../../core/logger.js";
import { ServiceError } from "../../services/service-error.js";
import { registerServiceUiProxy } from "./service-ui-proxy.js";

describe("service interface proxy", () => {
  let upstream: Server;
  let sockets: WebSocketServer;
  let seen: Array<{ url: string; headers: IncomingHttpHeaders }>;
  let app: FastifyInstance;
  let base: string;
  let role: "admin" | "standard";
  let user: { role: string; enabled: boolean };
  let revoke: (userId: string) => void;
  let logout: (userId: string) => void;
  let address: string;
  let imageOrigins: string[];

  let tokenKind: "jwt" | "api_token";
  beforeEach(async () => {
    tokenKind = "jwt";
    imageOrigins = [];
    seen = [];
    role = "admin";
    user = { role: "admin", enabled: true };
    upstream = createServer((req, res) => {
      seen.push({ url: req.url!, headers: req.headers });
      res.setHeader("Set-Cookie", "evil=1; Path=/");
      res.setHeader("Service-Worker-Allowed", "/");
      res.setHeader("Content-Security-Policy", "default-src *");
      res.setHeader("Content-Type", "text/html");
      if (req.url!.endsWith("/out")) {
        res.statusCode = 302;
        res.setHeader("Location", "https://elsewhere.example/");
      }
      res.end("<p>service</p>");
    });
    sockets = new WebSocketServer({ server: upstream });
    sockets.on("connection", (socket, req) => {
      seen.push({ url: req.url!, headers: req.headers });
      socket.on("message", (data, binary) => socket.send(data, { binary }));
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    address = `127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    app = Fastify();
    await app.register(helmet, {
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], scriptSrc: ["'self'"] },
      },
    });
    await app.register(websocket);
    app.addHook("onRequest", async (request) => {
      if (request.url.startsWith("/api/")) {
        request.auth = { userId: "u1", role } as never;
        request.tokenKind = tokenKind;
      }
    });
    logout = registerServiceUiProxy(app, {
      serviceManager: {
        uiTarget: (id: string) => {
          if (id === "none") throw new ServiceError(404, "no_ui", "No interface");
          return { address, websocket: true, token: "s3cret", imageOrigins };
        },
        get: () => ({ name: "Maison" }),
      } as never,
      authService: {
        onSessionsRevoked: (listener: (userId: string) => void) => {
          revoke = listener;
          return () => {};
        },
      },
      userManager: { getById: () => user } as never,
      auditLogger: { log: vi.fn() } as never,
      corsOrigins: [],
      logger: createLogger("silent").logger,
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await app.close();
    for (const client of sockets.clients) client.terminate();
    await new Promise((r) => upstream.close(r));
  });

  const open = async (id = "i1") => {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/services/instances/${id}/ui-session`,
    });
    return { res, cookie: String(res.headers["set-cookie"] ?? "").split(";")[0] };
  };
  const get = (path: string, cookie = "") =>
    fetch(`http://${base}${path}`, {
      redirect: "manual",
      headers: { cookie, authorization: "Bearer sowel-token" },
    });
  const connect = (cookie: string, headers: Record<string, string> = {}, id = "i1") => {
    const socket = new WebSocket(`ws://${base}/services/${id}/ui/api?token=page`, {
      headers: { cookie, ...headers },
    });
    const closed = new Promise<number>((r) => {
      socket.on("close", (code) => r(code));
      socket.on("error", () => r(-1));
    });
    return { socket, closed };
  };
  const echo = (socket: WebSocket, text: string) =>
    new Promise<string>((r) => {
      socket.once("message", (data) => r(String(data)));
      socket.once("open", () => socket.send(text));
    });

  it("gives an administrator a cookie good for this interface alone", async () => {
    const { res } = await open();
    expect(res.json()).toEqual({ path: "/services/i1/ui/" });
    const header = String(res.headers["set-cookie"]);
    for (const part of ["Path=/services/i1/ui/", "HttpOnly", "SameSite=Strict"]) {
      expect(header).toContain(part);
    }
    role = "standard";
    expect((await open()).res.statusCode).toBe(403);
    role = "admin";
    expect((await open("none")).res.statusCode).toBe(404);
  });

  it("refuses without a session, with another instance's, or no longer an admin", async () => {
    const { cookie } = await open();
    expect((await get("/services/i1/ui/")).status).toBe(401);
    expect((await get("/services/i2/ui/", cookie)).status).toBe(401);
    expect(await connect("").closed).toBe(-1);
    user.role = "standard";
    expect((await get("/services/i1/ui/", cookie)).status).toBe(401);
    expect(await connect(cookie).closed).toBe(-1);
    expect(seen).toEqual([]);
  });

  it("lets the interface load its declared pictures, and changes nothing else (#1447)", async () => {
    const { res: api, cookie } = await open();
    const own = "default-src 'self';img-src 'self' data:;script-src 'self'";
    const policy = async () =>
      (await get("/services/i1/ui/", cookie)).headers.get("content-security-policy");
    expect(await policy()).toBe(own);
    imageOrigins = ["https://www.example.org", "https://img.example.org"];
    expect(await policy()).toBe(
      "default-src 'self';img-src 'self' data: https://www.example.org https://img.example.org;script-src 'self'",
    );
    expect(api.headers["content-security-policy"]).toBe(own);
    expect((await open()).res.headers["content-security-policy"]).toBe(own);
  });

  it("forwards the page, without Sowel's credentials one way or its rights the other", async () => {
    const { cookie } = await open();
    const res = await get("/services/i1/ui/a.js?v=1", cookie);
    expect(await res.text()).toBe("<p>service</p>");
    expect(res.headers.get("content-type")).toBe("text/html");
    for (const name of ["set-cookie", "service-worker-allowed"]) {
      expect(res.headers.get(name)).toBeNull();
    }
    // Sowel's own policy, not the service's "default-src *".
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(seen[0].url).toBe("/services/i1/ui/a.js?v=1");
    expect(seen[0].headers.cookie).toBeUndefined();
    expect(seen[0].headers.authorization).toBeUndefined();
    expect((await get("/services/i1/ui/out", cookie)).headers.get("location")).toBeNull();
  });

  it("relays the socket both ways, with the service's token", async () => {
    const { cookie } = await open();
    const { socket, closed } = connect(cookie);
    expect(await echo(socket, "hello")).toBe("hello");
    expect(seen[0].url).toBe("/services/i1/ui/api?token=s3cret");
    expect(seen[0].headers.cookie).toBeUndefined();
    for (const client of sockets.clients) client.close(1000);
    expect(await closed).toBe(1000);
  });

  it("refuses a socket opened by another site", async () => {
    const { cookie } = await open();
    expect(await connect(cookie, { origin: "http://evil.example" }).closed).toBe(4003);
    expect(seen).toEqual([]);
  });

  it.each(["revoked", "logout"])("closes the socket and the page: %s", async (how) => {
    const { cookie } = await open();
    const { socket, closed } = connect(cookie);
    await echo(socket, "x");
    (how === "revoked" ? revoke : logout)("someone else");
    expect((await get("/services/i1/ui/", cookie)).status).toBe(200);
    (how === "revoked" ? revoke : logout)("u1");
    expect(await closed).toBe(1008);
    expect((await get("/services/i1/ui/", cookie)).status).toBe(401);
  });

  it("is not opened with an API token, which could not end it", async () => {
    tokenKind = "api_token";
    expect((await open()).res.statusCode).toBe(403);
  });

  it("ends the oldest session past the limit", async () => {
    const first = (await open()).cookie;
    const { socket, closed } = connect(first);
    await echo(socket, "x");
    for (let i = 0; i < 9; i++) await open();
    expect((await get("/services/i1/ui/", first)).status).toBe(200);
    await open();
    expect(await closed).toBe(1008);
    expect((await get("/services/i1/ui/", first)).status).toBe(401);
  });

  it("stops relaying at once, even if the browser does not close", async () => {
    const { cookie } = await open();
    const { socket } = connect(cookie);
    await echo(socket, "x");
    const [service] = sockets.clients;
    const ended = new Promise((r) => service.once("close", r));
    socket.pause();
    revoke("u1");
    await ended;
    socket.terminate();
  });

  it("says so when the service does not answer", async () => {
    const { cookie } = await open();
    address = "127.0.0.1:1";
    expect((await get("/services/i1/ui/", cookie)).status).toBe(502);
    expect(await connect(cookie).closed).toBe(1011);
  });
});
