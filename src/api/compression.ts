import { createGzip, gzip } from "node:zlib";
import { pipeline, Readable } from "node:stream";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";

const gzipAsync = promisify(gzip);

/** Below this, the headers weigh as much as what is saved. */
const MIN_BYTES = 1024;

/**
 * Spec 276: what is worth compressing. A house's upload link is slow, and a
 * proxy in front of Sowel can only compress what has already crossed it. The
 * list is closed: pictures and video segments are compressed already, some
 * cameras send theirs without a type, and an event stream must not wait in a
 * buffer. This is why it is not `@fastify/compress`, which adds types of its
 * own and also decompresses requests.
 */
const COMPRESSIBLE =
  /^(?:application\/(?:json|javascript|manifest\+json)|text\/(?:html|css|javascript|plain|csv)|image\/svg\+xml)\s*(?:;|$)/i;

function acceptsGzip(header: string | string[] | undefined): boolean {
  return String(header ?? "")
    .split(",")
    .some((part) => /^\s*(?:gzip|\*)\s*(?:;\s*q=(?!0(?:\.0*)?\s*$).*)?$/i.test(part));
}

/** Gzip alone: on answers of this size, Brotli costs more CPU for little. */
export function registerCompression(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply, payload: unknown) => {
    if (request.method === "HEAD" || payload === null || payload === undefined) return payload;
    // A part of a file is counted in the bytes of the plain one.
    if (reply.statusCode === 206 || reply.hasHeader("content-range")) return payload;
    if (reply.hasHeader("content-encoding")) return payload;
    if (!COMPRESSIBLE.test(String(reply.getHeader("content-type") ?? ""))) return payload;
    if (/no-transform/i.test(String(reply.getHeader("cache-control") ?? ""))) return payload;

    const buffered = typeof payload === "string" || Buffer.isBuffer(payload);
    // A stream of unknown length may be a live one: it goes out as it comes.
    const bytes = buffered
      ? Buffer.byteLength(payload)
      : payload instanceof Readable
        ? Number(reply.getHeader("content-length") ?? 0)
        : 0;
    if (!(bytes >= MIN_BYTES)) return payload;

    const vary = String(reply.getHeader("vary") ?? "");
    if (!/accept-encoding|\*/i.test(vary)) {
      reply.header("vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
    }
    if (!acceptsGzip(request.headers["accept-encoding"])) return payload;

    reply.header("content-encoding", "gzip");
    reply.removeHeader("content-length");
    if (buffered) return gzipAsync(payload);
    // An error on either side destroys both, and Fastify ends the answer.
    return pipeline(payload as Readable, createGzip(), () => {});
  });
}
