import dns from "node:dns";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { createLogger } from "../core/logger.js";
import type { AnnexStatus } from "../shared/types.js";
import { AnnexClient, AnnexLinkChangedError } from "./annex-client.js";
import { resolveAnnexAddress } from "./annex-lookup.js";
import { pairWithBox, PAIR_TIMEOUT_MS } from "./annex-pairing.js";
import { FakeBox } from "./test/fake-box.js";

// #1374: a box reached by its `.local` name. `dns.lookup`, which Node's `fetch`
// and `ws` also call, is replaced by a network where the box answers the IPv4
// question at once and the IPv6 one never: a lookup of any family ends after
// ANY_FAMILY_MS, longer than the pairing waits.

const NAME = "solite-b5a42c.local";
const ANY_FAMILY_MS = PAIR_TIMEOUT_MS + 1_000;
const NOT_FOUND = `The name ${NAME} was not found: try the box's IP address`;
const silentLogger = createLogger("silent").logger;

type LookupCallback = (err: Error | null, address?: unknown, family?: number) => void;

let box: FakeBox;
let byName: string;
let client: AnnexClient | null = null;
/** The family of each lookup asked. */
let families: unknown[];
/** How the name behaves: the box's network, a name nobody answers, a lookup without end. */
let network: "box" | "unknown" | "stuck";
/** Before the answer of an IPv4 lookup. */
let ipv4DelayMs: number;

beforeEach(async () => {
  box = new FakeBox();
  await box.start();
  byName = box.address.replace("127.0.0.1", NAME);
  families = [];
  network = "box";
  ipv4DelayMs = 0;
  vi.spyOn(dns, "lookup").mockImplementation(((
    _host: string,
    options: { family?: unknown; all?: boolean },
    callback: LookupCallback,
  ) => {
    families.push(options.family);
    if (network === "stuck") return;
    if (network === "unknown") {
      const err = Object.assign(new Error(`getaddrinfo ENOTFOUND ${NAME}`), { code: "ENOTFOUND" });
      setImmediate(() => callback(err));
      return;
    }
    const found = () =>
      options.all
        ? callback(null, [{ address: "127.0.0.1", family: 4 }])
        : callback(null, "127.0.0.1", 4);
    setTimeout(found, options.family === 4 ? ipv4DelayMs : ANY_FAMILY_MS);
  }) as unknown as typeof dns.lookup);
});

afterEach(async () => {
  client?.stop();
  client = null;
  vi.restoreAllMocks();
  await box.stop();
});

function clientByName(
  token: string,
  onStatus: (status: AnnexStatus, detail: string | null) => void = () => undefined,
): AnnexClient {
  client = new AnnexClient({
    annexId: "a-1",
    address: byName,
    token,
    logger: silentLogger,
    topics: ["system"],
    onStatus,
    timings: { requestTimeoutMs: 1_000 },
  });
  return client;
}

describe("a box reached by its name (#1374)", () => {
  it("pairs, opens the live socket and reads, every lookup in IPv4 only", async () => {
    const { token } = await pairWithBox(byName, { code: box.code, name: "Sowel" });
    const c = clientByName(token);
    c.start();
    await vi.waitFor(() => expect(c.getStatus().status).toBe("connected"), { timeout: 3_000 });
    expect((await c.request("GET", "/api/v1/devices")).status).toBe(200);
    // The pairing, the socket, the health and the read.
    expect(families.length).toBeGreaterThanOrEqual(4);
    expect(new Set(families)).toEqual(new Set([4]));
  }, 10_000);

  it("the box has its whole time to answer after a slow lookup", async () => {
    const { token } = await pairWithBox(byName, { code: box.code, name: "Sowel" });
    ipv4DelayMs = 400;
    box.answerDelayMs = 200;
    const c = clientByName(token);
    const res = await c.request("GET", "/api/v1/devices", { timeoutMs: 500 });
    expect(res.status).toBe(200);
  });

  it("a name not found: the pairing suggests the IP address", async () => {
    network = "unknown";
    await expect(pairWithBox(byName, { code: box.code, name: "Sowel" })).rejects.toMatchObject({
      message: NOT_FOUND,
      status: 502,
    });
  });

  it("a name not found: the link says it too", async () => {
    network = "unknown";
    const seen: [AnnexStatus, string | null][] = [];
    clientByName("swl_x", (status, detail) => seen.push([status, detail])).start();
    await vi.waitFor(() => expect(seen).toContainEqual(["unreachable", NOT_FOUND]));
  });

  it("a lookup that never ends counts as a name not found", async () => {
    network = "stuck";
    expect(await resolveAnnexAddress(byName, 50)).toBeNull();
  });

  it("a link stopped during the lookup opens no socket", async () => {
    const { token } = await pairWithBox(byName, { code: box.code, name: "Sowel" });
    ipv4DelayMs = 100;
    const c = clientByName(token);
    c.start();
    c.stop();
    await new Promise((r) => setTimeout(r, 250));
    expect(box.connections).toBe(0);
  });

  it("an order whose link ended during its lookup is never sent (FR11)", async () => {
    const { token } = await pairWithBox(byName, { code: box.code, name: "Sowel" });
    const c = clientByName(token);
    c.start();
    await vi.waitFor(() => expect(c.getStatus().status).toBe("connected"), { timeout: 3_000 });
    ipv4DelayMs = 100;
    const order = c.sendOrder("/api/v1/equipments/e-1/orders/state", true);
    await new Promise((r) => setTimeout(r, 20)); // its lookup is running
    c.stop();
    await expect(order).rejects.toBeInstanceOf(AnnexLinkChangedError);
    expect(box.requests.filter((r) => r.includes("/orders/"))).toEqual([]);
  });

  it("an IPv4 address is used as it is, without a lookup", async () => {
    expect(await resolveAnnexAddress(box.address)).toBe(box.address);
    expect(await resolveAnnexAddress("http://192.168.1.42")).toBe("http://192.168.1.42");
    expect(families).toEqual([]);
  });
});
