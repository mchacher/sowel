import { afterEach, describe, expect, it } from "vitest";
import { createServer as createHttp } from "node:http";
import { createServer, type AddressInfo, type Server } from "node:net";
import type { CapabilityInfo } from "../shared/types.js";
import { probe } from "./probe.js";

const info = (kind: "mqtt" | "http" | "tcp") =>
  ({ probe: { kind, url: "url" } }) as unknown as CapabilityInfo;
const servers: Server[] = [];
const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
};
/** A broker that answers a CONNECT with this code, or never when null. */
const broker = (code: number | null) =>
  listen(
    createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => {
        if (code !== null) socket.write(Buffer.from([0x20, 0x02, 0x00, code]));
      });
    }),
  );
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe("probe (spec 243, FR7)", () => {
  it("tells a broker that answers from one that refuses who we are", async () => {
    expect(await probe(info("mqtt"), { url: `mqtt://${await broker(0)}` })).toBe("ok");
    for (const code of [4, 5]) {
      expect(await probe(info("mqtt"), { url: `mqtt://${await broker(code)}` })).toBe("refused");
    }
  });

  it("gives up on a closed port, a silent host, and what is not an address", async () => {
    const closed = await broker(0);
    servers.splice(0).forEach((s) => s.close());
    expect(await probe(info("mqtt"), { url: `mqtt://${closed}` }, 500)).toBe("unreachable");
    const started = Date.now();
    expect(await probe(info("mqtt"), { url: `mqtt://${await broker(null)}` }, 200)).toBe(
      "unreachable",
    );
    expect(Date.now() - started).toBeLessThan(2_000);
    for (const url of ["", "nas", "mqtt://", "file:///etc/passwd", "http://nas"]) {
      expect(await probe(info("mqtt"), { url }, 200)).toBe("malformed");
    }
  });

  it("tries a page and a port", async () => {
    let status = 200;
    const http = createHttp((_, res) => res.writeHead(status).end("x"));
    const address = await listen(http as unknown as Server);
    expect(await probe(info("http"), { url: `http://${address}` })).toBe("ok");
    status = 401;
    expect(await probe(info("http"), { url: `http://${address}` })).toBe("refused");
    expect(await probe(info("tcp"), { url: address })).toBe("ok");
    expect(await probe(info("tcp"), { url: "127.0.0.1" })).toBe("malformed");
  });

  it("does not claim anything of a capability it cannot try", async () => {
    expect(await probe(undefined, {})).toBe("unknown");
    expect(await probe({ label: { en: "", fr: "" }, fields: [] }, {})).toBe("unknown");
  });
});
