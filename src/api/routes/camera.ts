import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Readable } from "node:stream";
import type { EquipmentManager } from "../../equipments/equipment-manager.js";
import type { Logger } from "../../core/logger.js";
import type { DataCategory } from "../../shared/types.js";
import { openMediaUrl, sealMediaUrl } from "../camera-media-reference.js";

interface CameraDeps {
  equipmentManager: EquipmentManager;
  logger: Logger;
}

const FETCH_TIMEOUT_MS = 10_000;
// What we declare back to the browser for a rewritten manifest — the
// upstream's own Content-Type isn't trusted (see fetchAndPipe), so this is
// the one the player actually sees.
const HLS_CONTENT_TYPE = "application/vnd.apple.mpegurl";

/**
 * Media-proxy routes for the `camera` equipment type (spec 133).
 *
 * The bound `camera_snapshot_url` / `camera_stream_url` device data already
 * holds a plugin-resolved URL (local or vendor-relay) — this route simply
 * fetches it server-side and streams the bytes to the authenticated UI
 * client. The browser never learns the camera's real URL, credentials, or
 * LAN address: the REST and WebSocket answers mask those two values (#1528,
 * shared/private-values.ts) (spec 111 plugin isolation extends naturally here since no
 * plugin code runs in this path at all).
 *
 * Both routes are binding-gated: a category not bound on the equipment is
 * unreachable here even if the underlying device supports it — this is the
 * per-camera admin opt-in from spec 133, enforced server-side, not just
 * hidden in the UI.
 */
export function registerCameraRoutes(app: FastifyInstance, deps: CameraDeps): void {
  const { equipmentManager, logger } = deps;
  const log = logger.child({ module: "camera-proxy" });

  app.get<{ Params: { id: string } }>(
    "/api/v1/equipments/:id/camera/snapshot",
    async (request, reply) =>
      proxyCameraMedia(request, reply, request.params.id, "camera_snapshot_url"),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/equipments/:id/camera/stream",
    async (request, reply) =>
      proxyCameraMedia(request, reply, request.params.id, "camera_stream_url"),
  );

  // Sub-resource proxy for HLS segments/child playlists referenced by a
  // rewritten manifest (see rewriteHlsManifest below). `u` is the reference
  // the manifest gave, never an address (#1528). It must resolve to the same
  // origin as the camera's current camera_stream_url value — this
  // keeps the route from being usable as an open proxy by a caller who
  // already has an authenticated session.
  app.get<{ Params: { id: string }; Querystring: { u?: string } }>(
    "/api/v1/equipments/:id/camera/stream/segment",
    async (request, reply) => {
      const equipmentId = request.params.id;
      const reference = request.query.u;
      if (!reference) {
        return reply.code(400).send({ error: "u is required" });
      }
      const target = openMediaUrl(equipmentId, reference);
      if (!target) {
        return reply.code(400).send({ error: "Unknown segment reference" });
      }

      const gated = resolveCameraBinding(equipmentId, "camera_stream_url");
      if ("error" in gated) return reply.code(gated.status).send({ error: gated.error });

      let targetUrl: URL;
      let streamUrl: URL;
      try {
        targetUrl = new URL(target);
        streamUrl = new URL(gated.value);
      } catch {
        return reply.code(400).send({ error: "Invalid URL" });
      }
      if (targetUrl.origin !== streamUrl.origin) {
        return reply.code(403).send({ error: "Segment URL origin mismatch" });
      }

      // Re-apply the same #EXTM3U sniff/rewrite here: a variant/child
      // playlist referenced by a master manifest is itself proxied through
      // this same route, and its own relative segment URIs need rewriting
      // too, or the browser resolves them against this route's own URL and
      // 404s. Real segment bytes (.ts/.m4s) never start with #EXTM3U, so
      // this is a no-op for them.
      return fetchAndPipe(request, reply, targetUrl.toString(), log, equipmentId, {
        rewriteHls: true,
        equipmentId,
      });
    },
  );

  function resolveCameraBinding(
    equipmentId: string,
    category: DataCategory,
  ): { value: string } | { status: number; error: string } {
    const equipment = equipmentManager.getByIdWithDetails(equipmentId);
    if (!equipment) return { status: 404, error: "Equipment not found" };
    if (equipment.type !== "camera") return { status: 400, error: "Not a camera equipment" };

    const binding = equipment.dataBindings.find((b) => b.category === category);
    if (!binding) {
      return { status: 404, error: `${category} is not bound on this equipment` };
    }
    if (typeof binding.value !== "string" || binding.value.length === 0) {
      return { status: 409, error: "Camera has no current media URL" };
    }
    if (equipment.status === "offline") {
      return { status: 409, error: "Camera is offline" };
    }
    return { value: binding.value };
  }

  async function proxyCameraMedia(
    request: FastifyRequest,
    reply: FastifyReply,
    equipmentId: string,
    category: DataCategory,
  ) {
    const gated = resolveCameraBinding(equipmentId, category);
    if ("error" in gated) return reply.code(gated.status).send({ error: gated.error });

    return fetchAndPipe(request, reply, gated.value, log, equipmentId, {
      rewriteHls: category === "camera_stream_url",
      equipmentId,
    });
  }
}

async function fetchAndPipe(
  request: FastifyRequest,
  reply: FastifyReply,
  url: string,
  log: Logger,
  equipmentId: string,
  opts?: { rewriteHls?: boolean; equipmentId?: string },
) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return reply.code(502).send({ error: "Camera media URL is invalid" });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return reply.code(502).send({ error: "Camera media URL scheme is not supported" });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onClose = () => controller.abort();
  request.raw.on("close", onClose);

  try {
    const upstream = await fetch(parsed, { signal: controller.signal });
    if (!upstream.ok || !upstream.body) {
      return reply.code(502).send({ error: `Upstream returned ${upstream.status}` });
    }

    const contentType = upstream.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    reply.header("cache-control", "no-store");

    // Confirmed live against a real Netatmo Presence (2026-08-04): the
    // camera serves its HLS manifest as `application/octet-stream`, not a
    // standard HLS mime type — Content-Type alone is not a reliable
    // signal. Sniff the body instead: `#EXTM3U` is the one thing every
    // HLS manifest starts with, regardless of vendor/Content-Type.
    //
    // Regression fixed 2026-08-15 (found live, broke the already-shipped
    // Netatmo live view): this route is also used for the
    // /camera/stream/segment sub-resource, which can be a REAL binary
    // segment (.ts/.m4s), not just a manifest. The previous `.text()`
    // sniff decoded the whole body as UTF-8 before checking the prefix —
    // for binary data containing invalid UTF-8 byte sequences (routine
    // in video segments), that silently replaces them with U+FFFD and
    // corrupts the bytes irrecoverably once re-sent. Sniffing via a raw
    // byte-prefix comparison on a Buffer, and only decoding-as-text the
    // (rare) manifest case, is byte-safe for both cases.
    if (opts?.rewriteHls) {
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.subarray(0, 7).toString("ascii") === "#EXTM3U") {
        const rewritten = rewriteHlsManifest(buf.toString("utf-8"), parsed, opts.equipmentId!);
        reply.header("content-type", HLS_CONTENT_TYPE);
        return reply.send(rewritten);
      }
      // Not actually HLS on this call (e.g. a real binary segment, or a
      // vendor-specific fallback format) — pass the already-buffered
      // bytes through unchanged rather than silently dropping or
      // corrupting them.
      reply.header("content-type", contentType || "application/octet-stream");
      return reply.send(buf);
    }

    reply.header("content-type", contentType || "application/octet-stream");
    return reply.send(
      Readable.fromWeb(upstream.body as unknown as import("node:stream/web").ReadableStream),
    );
  } catch (err) {
    // Not `err` itself: its message can quote the address, and the logs are
    // readable through the API (#1528).
    log.warn({ equipmentId, reason: failureReason(err) }, "Camera media proxy fetch failed");
    return reply.code(502).send({ error: "Failed to fetch camera media" });
  } finally {
    clearTimeout(timeout);
    request.raw.off("close", onClose);
  }
}

/** What went wrong, without the address: « ECONNREFUSED », « AbortError ». */
function failureReason(err: unknown): string {
  if (!(err instanceof Error)) return "unknown";
  const code = (err.cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : err.name;
}

/**
 * Rewrite every URI line of an HLS manifest (segments, child playlists, and
 * the fMP4 init segment) to go through the /camera/stream/segment
 * sub-resource proxy, so the browser never talks to the camera's real host
 * directly. Child playlists are proxied through this same route with
 * `rewriteHls: true` (see the segment route above), so nested master →
 * variant → segment chains are rewritten recursively, not just one level
 * deep.
 */
function rewriteHlsManifest(manifest: string, manifestUrl: URL, equipmentId: string): string {
  const base = `/api/v1/equipments/${equipmentId}/camera/stream/segment`;
  const rewriteUri = (uri: string): string => {
    try {
      const target = new URL(uri, manifestUrl);
      // `data:` and the key schemes of DRM systems are not addresses to fetch here.
      if (target.protocol !== "http:" && target.protocol !== "https:") return uri;
      return `${base}?u=${sealMediaUrl(equipmentId, target.toString())}`;
    } catch {
      return uri;
    }
  };
  return manifest
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      // A tag can carry an address too: the init segment of fMP4-packaged HLS
      // (EXT-X-MAP), a key, another audio track. Its URI attribute needs the
      // same rewrite, or the browser resolves it against this route's own URL
      // and 404s, or reads the camera's address there (#1528).
      if (trimmed.startsWith("#EXT")) {
        return line.replace(/\bURI="([^"]+)"/, (_match, uri: string) => `URI="${rewriteUri(uri)}"`);
      }
      if (trimmed === "" || trimmed.startsWith("#")) return line;
      return rewriteUri(trimmed);
    })
    .join("\n");
}
