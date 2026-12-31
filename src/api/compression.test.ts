import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { registerCompression } from "./compression.js";

const LIST = Array.from({ length: 200 }, (_, i) => ({ id: i, name: `Lampe ${i} à l'étage` }));
const BYTES = Buffer.alloc(4096, 7);
const LEFT_ALONE = [
  "image/jpeg",
  "video/mp2t",
  "application/vnd.apple.mpegurl",
  "application/octet-stream",
  "application/zip",
  "text/event-stream",
];
const SCRIPT = "let a;\n".repeat(400);
const PAGE = `<!doctype html><title>Sowel</title>${"<p>x</p>".repeat(300)}`;

describe("compressed answers (spec 276)", () => {
  let app: FastifyInstance;
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "sowel-compress-"));
    writeFileSync(join(dir, "app.js"), SCRIPT);
    writeFileSync(join(dir, "index.html"), PAGE);
    app = Fastify({ logger: false });
    registerCompression(app);
    app.get("/list", async () => LIST);
    app.get("/small", async () => ({ ok: true }));
    LEFT_ALONE.forEach((type, i) =>
      app.get(`/typed/${i}`, async (_req, reply) => reply.type(type).send(BYTES)),
    );
    app.get("/live", async (_req, reply) =>
      reply.type("text/plain").send(Readable.from([SCRIPT, SCRIPT])),
    );
    app.get("/ready", async (_req, reply) =>
      reply.type("text/html").header("content-encoding", "br").send(BYTES),
    );
    app.get("/broken", async (_req, reply) =>
      reply
        .type("text/plain")
        .header("content-length", "9000")
        .send(
          new Readable({
            read() {
              this.destroy(new Error("disk"));
            },
          }),
        ),
    );
    app.post("/count", async (req) => ({ fields: Object.keys(req.body as object).length }));
    await app.register(fastifyStatic, { root: dir, prefix: "/", wildcard: false });
    app.setNotFoundHandler((_req, reply) => void reply.sendFile("index.html"));
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ url, headers: { "accept-encoding": "gzip, deflate, br", ...headers } });

  it("compresses a list, without changing it", async () => {
    const res = await get("/list");
    expect(res.headers["content-encoding"]).toBe("gzip");
    expect(res.headers.vary).toBe("Accept-Encoding");
    expect(res.rawPayload.length).toBeLessThan(JSON.stringify(LIST).length / 3);
    expect(JSON.parse(gunzipSync(res.rawPayload).toString())).toEqual(LIST);
  });

  it("compresses the interface's files, and the page served for any address", async () => {
    const script = await get("/app.js");
    expect(script.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(script.rawPayload).toString()).toBe(SCRIPT);
    const page = await get("/dashboard");
    expect(page.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(page.rawPayload).toString()).toBe(PAGE);
  });

  it("leaves a part of a file, an unchanged file and a HEAD as they are", async () => {
    const part = await get("/app.js", { range: "bytes=0-1999" });
    expect(part.statusCode).toBe(206);
    expect(part.headers["content-encoding"]).toBeUndefined();
    expect(part.rawPayload.length).toBe(2000);
    const etag = String((await get("/app.js")).headers.etag);
    expect((await get("/app.js", { "if-none-match": etag })).statusCode).toBe(304);
    const head = await app.inject({
      method: "HEAD",
      url: "/app.js",
      headers: { "accept-encoding": "gzip" },
    });
    expect(head.headers["content-encoding"]).toBeUndefined();
  });

  it.each(["identity", "br", "gzip;q=0", "gzip;q=0.0", ""])(
    "sends a client that accepts « %s » the plain answer",
    async (accepted) => {
      const res = await get("/list", { "accept-encoding": accepted });
      expect(res.headers["content-encoding"]).toBeUndefined();
      expect(res.json()).toEqual(LIST);
    },
  );

  it.each(["gzip", "br;q=1, gzip;q=0.5", "*"])("compresses for « %s »", async (accepted) => {
    const res = await get("/list", { "accept-encoding": accepted });
    expect(res.headers["content-encoding"]).toBe("gzip");
  });

  it("leaves a short answer as it is", async () => {
    expect((await get("/small")).headers["content-encoding"]).toBeUndefined();
  });

  it.each(LEFT_ALONE)("leaves %s as it is", async (type) => {
    const res = await get(`/typed/${LEFT_ALONE.indexOf(type)}`);
    expect(res.headers["content-type"]).toContain(type);
    expect(res.headers["content-encoding"]).toBeUndefined();
    expect(res.rawPayload.equals(BYTES)).toBe(true);
  });

  it("does not hold back a stream of unknown length", async () => {
    const res = await get("/live");
    expect(res.headers["content-encoding"]).toBeUndefined();
    expect(res.payload).toBe(SCRIPT + SCRIPT);
  });

  it("does not compress again what is sent compressed", async () => {
    const res = await get("/ready");
    expect(res.headers["content-encoding"]).toBe("br");
    expect(res.rawPayload.equals(BYTES)).toBe(true);
  });

  it("survives a file that fails while it is read", async () => {
    await get("/broken").catch(() => {});
    expect((await get("/list")).statusCode).toBe(200);
  });

  it("does not touch what is received", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/count",
      headers: { "content-type": "application/json", "content-encoding": "utf-8" },
      payload: '{"a":1}',
    });
    expect(res.json()).toEqual({ fields: 1 });
    const packed = await app.inject({
      method: "POST",
      url: "/count",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      payload: gzipSync('{"a":1}'),
    });
    expect(packed.statusCode).toBe(400);
  });
});
