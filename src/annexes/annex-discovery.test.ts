import { EventEmitter } from "node:events";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Logger } from "../core/logger.js";
import {
  AnnexDiscovery,
  QUERY_INTERVAL_MS,
  SEEN_WINDOW_MS,
  parseAttached,
  parseTxt,
  type MdnsSocket,
} from "./annex-discovery.js";

// Spec 230 (FR13, slice E) — the Solite boxes heard on the network, against a
// fake mDNS socket fed with the packets `multicast-dns` decodes.

class FakeMdns extends EventEmitter implements MdnsSocket {
  queries: { name: string; type: string }[][] = [];
  destroyed = 0;
  query(questions: { name: string; type: string }[]): void {
    this.queries.push(questions);
  }
  destroy(): void {
    this.destroyed++;
  }
}

function fakeLogger() {
  const log = {
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    child: () => log,
  };
  return log;
}

const SVC = "_solite._tcp.local";

function ptr(instance: string, ttl = 4500) {
  return { name: SVC, type: "PTR", ttl, data: `${instance}.${SVC}` };
}
function srv(instance: string, target: string, port = 80, ttl = 120) {
  return { name: `${instance}.${SVC}`, type: "SRV", ttl, data: { target, port } };
}
function txt(instance: string, entries: string[]) {
  return {
    name: `${instance}.${SVC}`,
    type: "TXT",
    ttl: 4500,
    data: entries.map((e) => Buffer.from(e)),
  };
}
function a(host: string, ip: string, ttl = 120) {
  return { name: host, type: "A", ttl, data: ip };
}
function aaaa(host: string, ip: string) {
  return { name: host, type: "AAAA", ttl: 120, data: ip };
}
function response(answers: unknown[], additionals: unknown[] = []) {
  return { type: "response", answers, additionals };
}

/** The usual announce of a box: PTR in the answers, the rest in the additionals. */
function announce(
  instance = "solite-b5a42c",
  {
    ip = "192.168.1.42",
    port = 80,
    entries = ["name=solite-b5a42c", "version=0.12.0", "attached=0"],
  } = {},
) {
  const host = `${instance}.local`;
  return response(
    [ptr(instance)],
    [srv(instance, host, port), txt(instance, entries), a(host, ip)],
  );
}

let socket: FakeMdns;
let log: ReturnType<typeof fakeLogger>;
let attachedHere: string[];
let discovery: AnnexDiscovery;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T03:00:00Z"));
  socket = new FakeMdns();
  log = fakeLogger();
  attachedHere = [];
  discovery = new AnnexDiscovery({
    logger: log as unknown as Logger,
    attachedBoxNames: () => attachedHere,
    createSocket: () => socket,
  });
  discovery.start();
});

afterEach(() => {
  discovery.stop();
  vi.useRealTimers();
});

describe("parseTxt and parseAttached", () => {
  it("reads buffers and strings, lowercases keys, keeps the first of a key", () => {
    expect(
      parseTxt([Buffer.from("Name=solite-abc123"), "VERSION=1.0", "name=other", "flag", "=x", ""]),
    ).toEqual({ name: "solite-abc123", version: "1.0", flag: "" });
    expect(parseTxt(Buffer.from("version=0.1"))).toEqual({ version: "0.1" });
    expect(parseTxt(undefined)).toEqual({});
    expect(parseTxt([42, null])).toEqual({});
  });

  it("keeps an `=` inside the value", () => {
    expect(parseTxt(["name=a=b"])).toEqual({ name: "a=b" });
  });

  it("reads attached as 1/0, true/false, a bare key, and null otherwise", () => {
    expect(parseAttached({ attached: "1" })).toBe(true);
    expect(parseAttached({ attached: "TRUE" })).toBe(true);
    expect(parseAttached({ attached: "" })).toBe(true);
    expect(parseAttached({ attached: "0" })).toBe(false);
    expect(parseAttached({ attached: "no" })).toBe(false);
    expect(parseAttached({ attached: "maybe" })).toBeNull();
    expect(parseAttached({})).toBeNull();
    expect(parseAttached(null)).toBeNull();
  });
});

describe("AnnexDiscovery", () => {
  it("asks for the service when it starts", () => {
    expect(socket.queries).toEqual([[{ name: SVC, type: "PTR" }]]);
  });

  it("lists a box from its announce, port 80 without a port", () => {
    socket.emit("response", announce());
    expect(discovery.list()).toEqual([
      {
        boxName: "solite-b5a42c",
        address: "http://192.168.1.42",
        version: "0.12.0",
        attached: false,
        boxAttached: false,
      },
    ]);
  });

  it("adds the port when it is not 80", () => {
    socket.emit("response", announce("solite-abc123", { port: 8091, ip: "10.0.0.5" }));
    expect(discovery.list()[0].address).toBe("http://10.0.0.5:8091");
  });

  it("joins records that come in separate packets, in any order", () => {
    socket.emit("response", response([a("box.local", "192.168.1.7")]));
    socket.emit("response", response([srv("solite-abc123", "box.local", 80)]));
    expect(discovery.list()).toHaveLength(1);
    socket.emit("response", response([txt("solite-abc123", ["version=0.13.0", "attached=1"])]));
    expect(discovery.list()[0]).toMatchObject({ version: "0.13.0", boxAttached: true });
  });

  it("without TXT: the instance's name, no version, attached unknown", () => {
    socket.emit(
      "response",
      response(
        [ptr("solite-abc123")],
        [srv("solite-abc123", "h.local"), a("h.local", "192.168.1.9")],
      ),
    );
    expect(discovery.list()).toEqual([
      {
        boxName: "solite-abc123",
        address: "http://192.168.1.9",
        version: null,
        attached: false,
        boxAttached: null,
      },
    ]);
  });

  it("a TXT without `name` falls back to the instance's name; one with `name` wins over it", () => {
    socket.emit("response", announce("solite-abc123", { entries: ["version=1"] }));
    socket.emit(
      "response",
      announce("Garage box", { ip: "192.168.1.50", entries: ["name=solite"] }),
    );
    expect(discovery.list().map((b) => b.boxName)).toEqual(["solite", "solite-abc123"]);
  });

  it("leaves out a box with only IPv6 or only a public IPv4", () => {
    socket.emit(
      "response",
      response(
        [ptr("solite-aaaaaa")],
        [srv("solite-aaaaaa", "v6.local"), aaaa("v6.local", "fe80::1")],
      ),
    );
    socket.emit("response", announce("solite-bbbbbb", { ip: "8.8.8.8" }));
    expect(discovery.list()).toEqual([]);
  });

  it("takes the private IPv4 when the host has a public one too", () => {
    socket.emit(
      "response",
      response(
        [ptr("solite-abc123")],
        [srv("solite-abc123", "h.local"), a("h.local", "203.0.113.4"), a("h.local", "192.168.1.3")],
      ),
    );
    expect(discovery.list()[0].address).toBe("http://192.168.1.3");
  });

  it("ignores other services and malformed packets", () => {
    socket.emit("response", {
      answers: [
        { name: "_http._tcp.local", type: "PTR", ttl: 120, data: "printer._http._tcp.local" },
        {
          name: "printer._http._tcp.local",
          type: "SRV",
          ttl: 120,
          data: { target: "p.local", port: 80 },
        },
        { name: "p.local", type: "A", ttl: 120, data: "192.168.1.8" },
        { type: "PTR" },
        null,
        { name: SVC, type: "PTR", data: 42 },
      ],
      additionals: "nope",
    });
    socket.emit("response", null);
    socket.emit("response", "garbage");
    expect(discovery.list()).toEqual([]);
  });

  it("lists a box for a minute after it was last heard, then drops it", () => {
    socket.emit("response", announce());
    vi.advanceTimersByTime(SEEN_WINDOW_MS - 1000);
    expect(discovery.list()).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    expect(discovery.list()).toEqual([]);
  });

  it("a box heard again stays listed", () => {
    socket.emit("response", announce());
    vi.advanceTimersByTime(40_000);
    socket.emit("response", announce());
    vi.advanceTimersByTime(40_000);
    expect(discovery.list()).toHaveLength(1);
  });

  it("a goodbye (TTL 0) drops the box at once", () => {
    socket.emit("response", announce());
    socket.emit("response", response([ptr("solite-b5a42c", 0)]));
    expect(discovery.list()).toEqual([]);
  });

  it("marks a box attached when an annex here has its name, whatever the case", () => {
    socket.emit("response", announce());
    socket.emit("response", announce("solite-cccccc", { ip: "192.168.1.43", entries: [] }));
    attachedHere = ["SOLITE-B5A42C"];
    const list = discovery.list();
    expect(list.find((b) => b.boxName === "solite-b5a42c")?.attached).toBe(true);
    expect(list.find((b) => b.boxName === "solite-cccccc")?.attached).toBe(false);
  });

  it("lists both announces of one name at two addresses; one entry at one address", () => {
    socket.emit("response", announce("one", { entries: ["name=solite-abc123"] }));
    socket.emit(
      "response",
      announce("two", { ip: "192.168.1.60", entries: ["name=solite-abc123"] }),
    );
    socket.emit(
      "response",
      response([ptr("three")], [srv("three", "one.local"), txt("three", ["name=solite-abc123"])]),
    );
    expect(discovery.list().map((b) => b.address)).toEqual([
      "http://192.168.1.42",
      "http://192.168.1.60",
    ]);
  });

  it("leaves out a loopback address and a port 0", () => {
    socket.emit("response", announce("solite-aaaaaa", { ip: "127.0.0.1", port: 8086 }));
    socket.emit("response", announce("solite-bbbbbb", { ip: "192.168.1.44", port: 0 }));
    expect(discovery.list()).toEqual([]);
  });

  it("strips control and format characters (bidi, zero-width) from names", () => {
    socket.emit(
      "response",
      announce("x", { entries: ["name=solite-\u202eb5a42c\u200b\u0007", "version=1.0\u200d"] }),
    );
    expect(discovery.list()[0]).toMatchObject({ boxName: "solite-b5a42c", version: "1.0" });
  });

  it("a newer answer replaces a host's old address; an address goodbye drops it", () => {
    socket.emit("response", announce());
    vi.advanceTimersByTime(1000);
    socket.emit("response", response([a("solite-b5a42c.local", "192.168.1.99")]));
    expect(discovery.list()[0].address).toBe("http://192.168.1.99");
    socket.emit("response", response([a("solite-b5a42c.local", "192.168.1.99", 0)]));
    expect(discovery.list()).toEqual([]);
  });

  it("a flood of other hosts' addresses does not push a box's out", () => {
    socket.emit("response", announce());
    for (let i = 0; i < 500; i++) {
      socket.emit("response", response([a(`phone-${i}.local`, `192.168.3.${i % 250}`)]));
    }
    expect(discovery.list()).toHaveLength(1);
    // And a box heard after the flood still finds room for its address.
    socket.emit("response", announce("solite-cccccc", { ip: "192.168.1.43", entries: [] }));
    expect(discovery.list()).toHaveLength(2);
  });

  it("asks again at most every 10 s when the list is read, and asks a host's address it lacks", () => {
    socket.emit("response", response([srv("solite-abc123", "noaddr.local", 80)]));
    discovery.list();
    expect(socket.queries).toHaveLength(1);
    vi.advanceTimersByTime(QUERY_INTERVAL_MS);
    discovery.list();
    expect(socket.queries).toHaveLength(2);
    expect(socket.queries[1]).toEqual([
      { name: SVC, type: "PTR" },
      { name: "noaddr.local", type: "A" },
    ]);
  });

  it("keeps at most 64 boxes in memory", () => {
    for (let i = 0; i < 100; i++) {
      socket.emit("response", announce(`box-${i}`, { ip: `192.168.2.${i + 1}`, entries: [] }));
    }
    expect(discovery.list()).toHaveLength(64);
  });

  it("an answer that throws while handled is ignored", () => {
    const spy = vi.spyOn(discovery, "handleResponse").mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => socket.emit("response", announce())).not.toThrow();
    spy.mockRestore();
  });

  it("stop closes the socket and empties the list", () => {
    socket.emit("response", announce());
    discovery.stop();
    expect(socket.destroyed).toBe(1);
    expect(discovery.list()).toEqual([]);
  });
});

describe("AnnexDiscovery that cannot listen", () => {
  it("a socket error (port refused) warns once, closes it, and the list is empty", () => {
    socket.emit("response", announce());
    socket.emit("error", Object.assign(new Error("bind EADDRINUSE"), { code: "EADDRINUSE" }));
    socket.emit("error", new Error("again"));
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(socket.destroyed).toBe(1);
    expect(discovery.list()).toEqual([]);
    // A later start does not try again.
    discovery.start();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("a socket that cannot be made warns once and the list is empty", () => {
    const logger = fakeLogger();
    const broken = new AnnexDiscovery({
      logger: logger as unknown as Logger,
      attachedBoxNames: () => [],
      createSocket: () => {
        throw new Error("no multicast");
      },
    });
    expect(() => broken.start()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(broken.list()).toEqual([]);
    broken.stop();
  });

  it("a query that throws is not fatal", () => {
    socket.query = () => {
      throw new Error("send failed");
    };
    vi.advanceTimersByTime(QUERY_INTERVAL_MS);
    expect(() => discovery.list()).not.toThrow();
  });

  it("warnings of the socket are only debug", () => {
    socket.emit("warning", new Error("addMembership EADDRNOTAVAIL"));
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.debug).toHaveBeenCalled();
  });

  it("before start, the list is empty (shadow mode never starts it)", () => {
    const idle = new AnnexDiscovery({
      logger: fakeLogger() as unknown as Logger,
      attachedBoxNames: () => [],
      createSocket: () => new FakeMdns(),
    });
    expect(idle.list()).toEqual([]);
  });
});
