import { describe, it, expect, afterEach, vi } from "vitest";
import Fastify from "fastify";
import { createLogger, type Logger } from "../../core/logger.js";
import { validationAjvOptions } from "../error-handler.js";
import { registerCameraRoutes } from "./camera.js";
import { sealMediaUrl } from "../camera-media-reference.js";
import type { EngineEvent, EquipmentWithDetails } from "../../shared/types.js";

const quiet = { on: () => () => {} };

type PartialEquipment = Partial<EquipmentWithDetails> & { id: string };

function makeManager(byId: Record<string, PartialEquipment | undefined>) {
  return {
    getByIdWithDetails: (id: string) => byId[id] ?? null,
  } as unknown as Parameters<typeof registerCameraRoutes>[1]["equipmentManager"];
}

function cameraFixture(overrides: Partial<PartialEquipment> = {}): PartialEquipment {
  return {
    id: "cam1",
    type: "camera",
    status: "online",
    dataBindings: [
      {
        id: "b1",
        equipmentId: "cam1",
        deviceDataId: "dd1",
        alias: "snapshot",
        deviceId: "d1",
        deviceName: "Front door camera",
        key: "snapshot_url",
        type: "text",
        category: "camera_snapshot_url",
        value: "https://camera.example.invalid/snapshot.jpg",
        lastUpdated: new Date().toISOString(),
        lastChanged: new Date().toISOString(),
        stale: false,
      } as unknown as EquipmentWithDetails["dataBindings"][number],
    ],
    orderBindings: [],
    ...overrides,
  };
}

describe("GET /api/v1/equipments/:id/camera/snapshot — binding-gated media proxy", () => {
  let app: ReturnType<typeof Fastify>;

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it("404s when the equipment does not exist", async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({}),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/nope/camera/snapshot" });
    expect(res.statusCode).toBe(404);
  });

  it("400s when the equipment is not a camera", async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: cameraFixture({ type: "sensor" }),
      }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/snapshot" });
    expect(res.statusCode).toBe(400);
  });

  it("404s when camera_snapshot_url is not bound — even though the goal is a live camera, an admin who never bound the category must get the same 'no such thing here' response as any other unbound category, not a special-cased error", async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: cameraFixture({ dataBindings: [] }),
      }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/snapshot" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatch(/camera_snapshot_url/);
  });

  it("409s when bound but the camera is offline", async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: cameraFixture({ status: "offline" }),
      }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/snapshot" });
    expect(res.statusCode).toBe(409);
  });

  it("proxies the upstream bytes and content-type on success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Blob([new Uint8Array([1, 2, 3])]), {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: cameraFixture() }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/snapshot" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Buffer.from(res.rawPayload).equals(Buffer.from([1, 2, 3]))).toBe(true);
  });

  it("502s when the upstream fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network unreachable");
      }),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: cameraFixture() }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/snapshot" });
    expect(res.statusCode).toBe(502);
  });

  it("502s when the upstream returns a non-2xx status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 404 })),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: cameraFixture() }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/snapshot" });
    expect(res.statusCode).toBe(502);
  });
});

describe("GET /api/v1/equipments/:id/camera/snapshot — kept a minute (spec 253)", () => {
  let app: ReturnType<typeof Fastify>;
  let send: (event: EngineEvent) => void = () => {};
  const upstream = vi.fn(async () => new Response(new Uint8Array([1])));
  const get = (query = "") =>
    app.inject({ url: `/api/v1/equipments/cam1/camera/snapshot${query}` });

  async function start(monitoring = true) {
    const camera = cameraFixture();
    camera.dataBindings!.push({
      category: "camera_monitoring",
      value: monitoring,
    } as unknown as EquipmentWithDetails["dataBindings"][number]);
    vi.stubGlobal("fetch", upstream.mockClear());
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      equipmentManager: makeManager({ cam1: camera }),
      eventBus: {
        on: (handler) => {
          send = handler;
          return () => {};
        },
      },
      logger: createLogger("silent").logger,
    });
    await app.ready();
  }
  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it("reads the camera each time unless a kept picture is accepted, and gives its age", async () => {
    await start();
    await get();
    await get();
    expect(upstream).toHaveBeenCalledTimes(2);
    expect((await get("?maxAge=60")).headers["x-picture-age"]).toBe("0");
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("drops the picture as soon as the monitoring is turned off", async () => {
    await start();
    await get();
    send({
      type: "equipment.data.changed",
      equipmentId: "cam1",
      alias: "monitoring",
      value: false,
      previous: true,
    });
    await get("?maxAge=60");
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("keeps nothing of a camera that still answers while off", async () => {
    await start(false);
    await get("?maxAge=60");
    await get("?maxAge=60");
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("accepts the queries the app sends, with the real server's validation", async () => {
    // v1.106.0 declared integers: the server converts nothing and refused them all.
    await start();
    for (const query of ["?width=480&maxAge=60", "?width=960&maxAge=60", "?width=480&maxAge=0"]) {
      expect((await get(query)).statusCode, query).toBe(200);
    }
  });

  it("refuses other sizes and ages", async () => {
    await start();
    expect((await get("?width=481")).statusCode).toBe(400);
    expect((await get("?maxAge=61")).statusCode).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/equipments/:id/camera/stream — binding gate mirrors snapshot", () => {
  let app: ReturnType<typeof Fastify>;

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it("404s when camera_stream_url is not bound, independent of camera_snapshot_url", async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      // Snapshot is bound, stream is not — this is exactly the "admin
      // opted into snapshot but not live view" case spec 133 requires.
      equipmentManager: makeManager({ cam1: cameraFixture() }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/stream" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatch(/camera_stream_url/);
  });

  it("rewrites an HLS manifest to route segments through the segment proxy", async () => {
    const manifest = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXTINF:2.0,",
      "segment1.ts",
      "#EXTINF:2.0,",
      "segment2.ts",
    ].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(manifest, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: cameraFixture({
          dataBindings: [
            {
              id: "b2",
              equipmentId: "cam1",
              deviceDataId: "dd2",
              alias: "stream",
              deviceId: "d1",
              deviceName: "Front door camera",
              key: "stream_url",
              type: "text",
              category: "camera_stream_url",
              value: "https://camera.example.invalid/live/index.m3u8",
              lastUpdated: new Date().toISOString(),
              lastChanged: new Date().toISOString(),
              stale: false,
            } as unknown as EquipmentWithDetails["dataBindings"][number],
          ],
        }),
      }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/stream" });
    expect(res.statusCode).toBe(200);
    const body = res.body;
    expect(body).toContain("#EXTM3U");
    expect(body).toContain(
      "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/segment1.ts"),
    );
    expect(body.split("\n")).not.toContain("segment1.ts");
  });

  it("rewrites the EXT-X-MAP init-segment URI in an fMP4-packaged manifest — fMP4 points at an init.mp4 via this tag rather than a plain URI line, which the line-rewrite previously skipped as a comment", async () => {
    const manifest = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      '#EXT-X-MAP:URI="init.mp4?id=abc123"',
      "#EXTINF:0.5,",
      "segment.m4s?id=abc123&n=0",
    ].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(manifest, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: cameraFixture({
          dataBindings: [
            {
              id: "b2",
              equipmentId: "cam1",
              deviceDataId: "dd2",
              alias: "stream",
              deviceId: "d1",
              deviceName: "Front door camera",
              key: "stream_url",
              type: "text",
              category: "camera_stream_url",
              value: "https://camera.example.invalid/live/index.m3u8",
              lastUpdated: new Date().toISOString(),
              lastChanged: new Date().toISOString(),
              stale: false,
            } as unknown as EquipmentWithDetails["dataBindings"][number],
          ],
        }),
      }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/stream" });
    expect(res.statusCode).toBe(200);
    const body = res.body;
    expect(body).toContain(
      '#EXT-X-MAP:URI="/api/v1/equipments/cam1/camera/stream/segment?u=' +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/init.mp4?id=abc123") +
        '"',
    );
    expect(body).toContain(
      "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/segment.m4s?id=abc123&n=0"),
    );
  });

  it("rewrites the manifest by sniffing the body even when Content-Type is generic — confirmed live against a real Netatmo Presence (2026-08-04), which serves its HLS manifest as application/octet-stream", async () => {
    const manifest = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXTINF:2.0,", "live0001.ts"].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(manifest, {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: cameraFixture({
          dataBindings: [
            {
              id: "b2",
              equipmentId: "cam1",
              deviceDataId: "dd2",
              alias: "stream",
              deviceId: "d1",
              deviceName: "Front door camera",
              key: "stream_url",
              type: "text",
              category: "camera_stream_url",
              value: "https://camera.example.invalid/live/index.m3u8",
              lastUpdated: new Date().toISOString(),
              lastChanged: new Date().toISOString(),
              stale: false,
            } as unknown as EquipmentWithDetails["dataBindings"][number],
          ],
        }),
      }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/v1/equipments/cam1/camera/stream" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/vnd.apple.mpegurl");
    expect(res.body).toContain(
      "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/live0001.ts"),
    );
  });
});

describe("GET /api/v1/equipments/:id/camera/stream/segment — origin allowlist", () => {
  let app: ReturnType<typeof Fastify>;

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  const streamBoundFixture = cameraFixture({
    dataBindings: [
      {
        id: "b2",
        equipmentId: "cam1",
        deviceDataId: "dd2",
        alias: "stream",
        deviceId: "d1",
        deviceName: "Front door camera",
        key: "stream_url",
        type: "text",
        category: "camera_stream_url",
        value: "https://camera.example.invalid/live/index.m3u8",
        lastUpdated: new Date().toISOString(),
        lastChanged: new Date().toISOString(),
        stale: false,
      } as unknown as EquipmentWithDetails["dataBindings"][number],
    ],
  });

  it("403s when the requested segment URL is on a different origin than the camera's stream URL", async () => {
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: streamBoundFixture }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url:
        "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://attacker.example.invalid/steal"),
    });
    expect(res.statusCode).toBe(403);
  });

  it("proxies the segment when the origin matches", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Blob([new Uint8Array([9, 9])]), {
            status: 200,
            headers: { "content-type": "video/mp2t" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: streamBoundFixture }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url:
        "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/segment1.ts"),
    });
    expect(res.statusCode).toBe(200);
  });

  it("recursively rewrites a child playlist fetched through this same route — a two-level relay (master -> variant -> segments) previously 404'd because only the top-level proxyCameraMedia call rewrote HLS, leaving the variant playlist's own segment URIs untouched", async () => {
    const childPlaylist = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXTINF:0.5,", "segment.ts?n=0"].join(
      "\n",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(childPlaylist, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: streamBoundFixture }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url:
        "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/variant.m3u8"),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(
      "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/segment.ts?n=0"),
    );
    expect(res.body.split("\n")).not.toContain("segment.ts?n=0");
  });

  it("passes a real binary segment through byte-for-byte, without corrupting bytes that aren't valid UTF-8 — a live regression (2026-08-15) that broke the already-shipped Netatmo camera plugin: the #EXTM3U sniff used to decode the whole body as UTF-8 text before checking the prefix, which silently mangles binary .ts data", async () => {
    // 0xFF 0xFE is not valid UTF-8 — decoding-then-re-encoding this as text
    // replaces it with U+FFFD (the replacement character), corrupting it.
    const binarySegment = new Uint8Array([0x47, 0xff, 0xfe, 0x00, 0x01, 0x02, 0x03]);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Blob([binarySegment]), {
            status: 200,
            headers: { "content-type": "video/mp2t" },
          }),
      ),
    );

    app = Fastify({ logger: false, ajv: validationAjvOptions });
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({ cam1: streamBoundFixture }),
      logger: createLogger("silent").logger,
    });
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url:
        "/api/v1/equipments/cam1/camera/stream/segment?u=" +
        sealMediaUrl("cam1", "https://camera.example.invalid/live/segment1.ts"),
    });
    expect(res.statusCode).toBe(200);
    expect(Buffer.from(res.rawPayload).equals(Buffer.from(binarySegment))).toBe(true);
  });
});

// Issue #1528: a manifest must not tell the browser where the camera is.
describe("camera addresses in a rewritten manifest", () => {
  let app: ReturnType<typeof Fastify>;

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  const HOST = "camera.example.invalid";
  const manifest = [
    "#EXTM3U",
    `#EXT-X-KEY:METHOD=AES-128,URI="https://${HOST}/live/key.bin"`,
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="a",URI="audio.m3u8"',
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXTINF:2.0,",
    "live0001.ts?token=abc",
  ].join("\n");

  async function start(
    fetchMock: (url: URL) => Response,
    logger: Logger = createLogger("silent").logger,
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => fetchMock(url)),
    );
    app = Fastify({ logger: false, ajv: validationAjvOptions });
    const base = cameraFixture();
    registerCameraRoutes(app, {
      eventBus: quiet,
      equipmentManager: makeManager({
        cam1: {
          ...base,
          dataBindings: [
            {
              ...base.dataBindings![0],
              category: "camera_stream_url",
              value: `https://${HOST}/live/index.m3u8`,
            },
          ],
        },
      }),
      logger,
    });
    await app.ready();
  }

  it("names neither the host nor the path of the camera, in the lines and in the tags", async () => {
    await start(() => new Response(manifest));
    const { body } = await app.inject({ url: "/api/v1/equipments/cam1/camera/stream" });
    const decoded = decodeURIComponent(body);
    for (const secret of [HOST, "token=abc", "live0001", "key.bin", "audio.m3u8", "init.mp4"]) {
      expect(decoded).not.toContain(secret);
    }
    expect(body.match(/camera\/stream\/segment\?u=/g)).toHaveLength(4);
  });

  it("serves the segment a manifest names, and names it the same way each time", async () => {
    const asked: string[] = [];
    await start((url) => {
      asked.push(String(url));
      return new Response(manifest);
    });
    const read = async () =>
      (await app.inject({ url: "/api/v1/equipments/cam1/camera/stream" })).body.split("\n").at(-1)!;
    const segment = await read();
    expect(await read()).toBe(segment);
    expect((await app.inject({ url: segment })).statusCode).toBe(200);
    expect(asked.at(-1)).toBe(`https://${HOST}/live/live0001.ts?token=abc`);
  });

  it("does not write the address in the logs when the camera cannot be read", async () => {
    const warn = vi.fn();
    const refused = new TypeError(`cannot fetch https://user:pass@${HOST}/live/index.m3u8`, {
      cause: Object.assign(new Error(`connect ECONNREFUSED ${HOST}`), { code: "ECONNREFUSED" }),
    });
    await start(
      () => {
        throw refused;
      },
      { child: () => ({ warn }) } as unknown as Logger,
    );
    const res = await app.inject({ url: "/api/v1/equipments/cam1/camera/stream" });
    expect(res.statusCode).toBe(502);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { equipmentId: "cam1", reason: "ECONNREFUSED" },
      expect.any(String),
    );
  });

  it("refuses a plain address, a changed reference, and one made for another camera", async () => {
    await start(() => new Response("x"));
    const url = `https://${HOST}/live/a.ts`;
    const good = sealMediaUrl("cam1", url);
    const changed = (good[0] === "A" ? "B" : "A") + good.slice(1);
    for (const u of [url, changed, sealMediaUrl("cam2", url), "x"]) {
      const res = await app.inject({
        url: `/api/v1/equipments/cam1/camera/stream/segment?u=${encodeURIComponent(u)}`,
      });
      expect(res.statusCode).toBe(400);
    }
  });
});
