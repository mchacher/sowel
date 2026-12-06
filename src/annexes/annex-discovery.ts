// Spec 230 (FR13, slice E) — the Solite boxes seen on the network.
//
// A box announces `_solite._tcp` over mDNS (Solite's 110b). Sowel listens on
// the mDNS port, asks for the service when it starts and, at most every 10 s,
// when the attach form asks for the list, and keeps what it heard for a
// minute. A socket that cannot open (no multicast, the port refused) logs
// once at warn and the list stays empty; Sowel runs on. (The library's own
// `listening` handler and 5 s interface timer call `setMulticastTTL` and
// `os.networkInterfaces()` outside any try Sowel can reach; a throw there
// would reach the process crash handler. Accepted: neither throws on Linux,
// macOS or in Docker.)
//
// Everything heard is untrusted: any host of the LAN can announce. Memory is
// bounded, names lose their control and format characters, and an address
// is offered only if it is a private, non-loopback IPv4 with a real port.
//
// The TXT contract Sowel reads (keys case-insensitive, all optional):
//   name=solite-b5a42c   the box's name, its identity (else the instance's label)
//   version=0.12.0       the box's version (else null)
//   attached=1           whether the box is attached to a Sowel (1/0, true/false)
// The address is `http://<IPv4 of the A record>` plus `:port` when not 80. A
// box with only a public IPv4, a loopback one or only IPv6 is left out: the
// address rule (`annex-address.ts`) would refuse what the form fills, and a
// real box never announces loopback (a LAN host that does would point the
// attach at Sowel's own machine).

import makeMdns from "multicast-dns";
import type { Logger } from "../core/logger.js";
import type { DiscoveredBox } from "../shared/types.js";
import { isPrivateIpv4, normalizeAnnexAddress } from "./annex-address.js";

export const SERVICE = "_solite._tcp.local";
/** A box is listed while it was heard in the last minute (FR13). */
export const SEEN_WINDOW_MS = 60_000;
/** The list asked more often than this sends no new question. */
export const QUERY_INTERVAL_MS = 10_000;

// A flood of announces must not grow memory without bound.
const MAX_INSTANCES = 64;
const MAX_HOSTS = 128;
const MAX_NAME_CHARS = 64;
const MAX_VERSION_CHARS = 32;

/** The part of `multicast-dns` Sowel uses; a fake in the tests. */
export interface MdnsSocket {
  on(event: "response", fn: (packet: unknown) => void): unknown;
  on(event: "error" | "warning", fn: (err: Error) => void): unknown;
  query(questions: { name: string; type: string }[]): void;
  destroy(): void;
}

export interface AnnexDiscoveryDeps {
  logger: Logger;
  /** The box names of the annexes attached here, to mark a box `attached`. */
  attachedBoxNames: () => string[];
  createSocket?: () => MdnsSocket;
}

interface Instance {
  label: string;
  target: string | null;
  port: number | null;
  txt: Record<string, string> | null;
  seenAt: number;
}

interface Record_ {
  name: string;
  type: string;
  ttl: number;
  data: unknown;
}

function lower(name: string): string {
  return name.replace(/\.$/, "").toLowerCase();
}

function asRecords(list: unknown): Record_[] {
  if (!Array.isArray(list)) return [];
  const out: Record_[] = [];
  for (const r of list) {
    if (typeof r !== "object" || r === null) continue;
    const { name, type, ttl, data } = r as Record<string, unknown>;
    if (typeof name !== "string" || typeof type !== "string") continue;
    out.push({ name, type, ttl: typeof ttl === "number" ? ttl : 120, data });
  }
  return out;
}

/** The TXT strings as `key -> value`, keys lowercased; a key alone is `""`. First one wins. */
export function parseTxt(data: unknown): Record<string, string> {
  const parts = Array.isArray(data) ? data : [data];
  const out: Record<string, string> = {};
  for (const part of parts) {
    const text = Buffer.isBuffer(part)
      ? part.toString("utf8")
      : typeof part === "string"
        ? part
        : null;
    if (!text) continue;
    const eq = text.indexOf("=");
    const key = (eq === -1 ? text : text.slice(0, eq)).trim().toLowerCase();
    if (!key || Object.hasOwn(out, key)) continue;
    out[key] = eq === -1 ? "" : text.slice(eq + 1);
  }
  return out;
}

/** `attached` as the box says it: true, false, or null when absent or unreadable. */
export function parseAttached(txt: Record<string, string> | null): boolean | null {
  if (!txt || !Object.hasOwn(txt, "attached")) return null;
  const v = txt.attached.trim().toLowerCase();
  // RFC 6763 §6.4: a key with no value is a boolean present.
  if (v === "" || v === "1" || v === "true" || v === "yes") return true;
  if (v === "0" || v === "false" || v === "no") return false;
  return null;
}

function printable(value: string | undefined, max: number): string | null {
  if (value === undefined) return null;
  // Control characters, and format characters (bidi overrides, zero-width
  // spaces) that would let a name look like another box's.
  const clean = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  return clean ? clean.slice(0, max) : null;
}

/**
 * The instance's own label (`solite-b5a42c` in `solite-b5a42c._solite._tcp.local`).
 * `dns-packet` gives labels unescaped, so nothing is unescaped here.
 */
function instanceLabel(fqdn: string): string {
  const suffix = `.${SERVICE}`;
  const name = fqdn.replace(/\.$/, "");
  return name.toLowerCase().endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}

function isLoopback(ip: string): boolean {
  return ip.startsWith("127.");
}

export class AnnexDiscovery {
  private readonly logger: Logger;
  private readonly deps: AnnexDiscoveryDeps;
  private socket: MdnsSocket | null = null;
  private failed = false;
  private lastQueryAt = -Infinity;
  private readonly instances = new Map<string, Instance>();
  private readonly hosts = new Map<string, { ipv4: string[]; seenAt: number }>();

  constructor(deps: AnnexDiscoveryDeps) {
    this.deps = deps;
    this.logger = deps.logger.child({ module: "annex-discovery" });
  }

  /** Opens the mDNS socket and asks once. Never throws. */
  start(): void {
    if (this.socket || this.failed) return;
    try {
      const socket = (this.deps.createSocket ?? (() => makeMdns() as unknown as MdnsSocket))();
      this.socket = socket;
      socket.on("error", (err) => this.fail(err));
      socket.on("warning", (err) => {
        this.logger.debug({ err }, "mDNS warning");
      });
      socket.on("response", (packet) => {
        try {
          this.handleResponse(packet);
        } catch (err) {
          this.logger.debug({ err }, "mDNS answer ignored");
        }
      });
      this.logger.info("Listening for Solite boxes on the network");
      this.ask();
    } catch (err) {
      this.fail(err);
    }
  }

  stop(): void {
    const socket = this.socket;
    this.socket = null;
    this.instances.clear();
    this.hosts.clear();
    if (!socket) return;
    try {
      socket.destroy();
    } catch (err) {
      this.logger.debug({ err }, "mDNS socket close failed");
    }
  }

  /** The boxes heard in the last minute; asks the network again when the last question is 10 s old. */
  list(): DiscoveredBox[] {
    if (!this.socket) return [];
    this.prune();
    const now = Date.now();
    if (now - this.lastQueryAt >= QUERY_INTERVAL_MS) this.ask();
    const attachedHere = new Set(this.deps.attachedBoxNames().map((n) => n.toLowerCase()));
    const boxes: DiscoveredBox[] = [];
    const seen = new Set<string>();
    for (const instance of this.instances.values()) {
      const box = this.toBox(instance);
      if (!box) continue;
      // Two announces of one name at two addresses are both listed: a host
      // claiming a box's name must not hide the box, nor pass for it alone.
      const key = `${box.boxName.toLowerCase()} ${box.address}`;
      if (seen.has(key)) continue;
      seen.add(key);
      boxes.push({ ...box, attached: attachedHere.has(box.boxName.toLowerCase()) });
    }
    return boxes.sort(
      (a, b) => a.boxName.localeCompare(b.boxName) || a.address.localeCompare(b.address),
    );
  }

  /** One mDNS response: its answers and additional records, whatever their order. Exported for tests. */
  handleResponse(packet: unknown): void {
    if (typeof packet !== "object" || packet === null) return;
    const p = packet as { answers?: unknown; additionals?: unknown };
    const records = [...asRecords(p.answers), ...asRecords(p.additionals)];
    const now = Date.now();
    const service = SERVICE.toLowerCase();
    // PTR first: it names the instances the other records belong to.
    for (const r of records) {
      if (r.type !== "PTR" || lower(r.name) !== service || typeof r.data !== "string") continue;
      const key = lower(r.data);
      if (!key.endsWith(`.${service}`)) continue;
      if (r.ttl === 0) {
        this.instances.delete(key);
        continue;
      }
      this.touch(key, r.data, now);
    }
    for (const r of records) {
      const key = lower(r.name);
      if (r.type === "SRV" && key.endsWith(`.${service}`)) {
        if (r.ttl === 0) {
          this.instances.delete(key);
          continue;
        }
        const d = r.data as { target?: unknown; port?: unknown } | null;
        if (!d || typeof d.target !== "string" || typeof d.port !== "number") continue;
        const instance = this.touch(key, r.name, now);
        if (!instance) continue;
        instance.target = lower(d.target);
        instance.port = d.port;
      } else if (r.type === "TXT" && key.endsWith(`.${service}`) && r.ttl !== 0) {
        const instance = this.touch(key, r.name, now);
        if (instance) instance.txt = parseTxt(r.data);
      } else if (r.type === "A" && typeof r.data === "string") {
        if (r.ttl === 0) this.removeHostAddress(key, r.data);
        else this.addHostAddress(key, r.data, now);
      }
    }
  }

  private touch(key: string, fqdn: string, now: number): Instance | null {
    let instance = this.instances.get(key);
    if (!instance) {
      if (this.instances.size >= MAX_INSTANCES) this.prune();
      if (this.instances.size >= MAX_INSTANCES) return null;
      instance = { label: instanceLabel(fqdn), target: null, port: null, txt: null, seenAt: now };
      this.instances.set(key, instance);
    }
    instance.seenAt = now;
    return instance;
  }

  /**
   * Every A record of the LAN is heard (phones, printers), and the one of a
   * box may come before its SRV, so all are kept, in least-recently-heard
   * order. When full, the oldest host no box points at makes room: a busy or
   * flooding network cannot push a box's address out.
   */
  private addHostAddress(host: string, ip: string, now: number): void {
    let entry = this.hosts.get(host);
    if (entry) {
      this.hosts.delete(host);
    } else {
      if (this.hosts.size >= MAX_HOSTS) this.evictHost();
      if (this.hosts.size >= MAX_HOSTS) return;
      entry = { ipv4: [], seenAt: now };
    }
    this.hosts.set(host, entry);
    // A host's records come together; one older than this answer is replaced.
    if (entry.seenAt !== now) entry.ipv4 = [];
    entry.seenAt = now;
    if (!entry.ipv4.includes(ip) && entry.ipv4.length < 8) entry.ipv4.push(ip);
  }

  /** A goodbye (TTL 0) for one address of a host. */
  private removeHostAddress(host: string, ip: string): void {
    const entry = this.hosts.get(host);
    if (!entry) return;
    entry.ipv4 = entry.ipv4.filter((a) => a !== ip);
    if (entry.ipv4.length === 0) this.hosts.delete(host);
  }

  private evictHost(): void {
    this.prune();
    if (this.hosts.size < MAX_HOSTS) return;
    const targets = new Set<string>();
    for (const instance of this.instances.values()) {
      if (instance.target) targets.add(instance.target);
    }
    for (const key of this.hosts.keys()) {
      if (!targets.has(key)) {
        this.hosts.delete(key);
        return;
      }
    }
  }

  private toBox(instance: Instance): Omit<DiscoveredBox, "attached"> | null {
    if (!instance.target || instance.port === null) return null;
    if (!Number.isInteger(instance.port) || instance.port < 1 || instance.port > 65535) return null;
    const host = this.hosts.get(instance.target);
    const ip = host?.ipv4.find((a) => isPrivateIpv4(a) && !isLoopback(a));
    if (!ip) return null;
    const address = normalizeAnnexAddress(
      instance.port === 80 ? `http://${ip}` : `http://${ip}:${instance.port}`,
    );
    if (!address) return null;
    const txt = instance.txt;
    const boxName =
      printable(txt?.name, MAX_NAME_CHARS) ?? printable(instance.label, MAX_NAME_CHARS);
    if (!boxName) return null;
    return {
      boxName,
      address,
      version: printable(txt?.version, MAX_VERSION_CHARS),
      boxAttached: parseAttached(txt),
    };
  }

  private prune(): void {
    const limit = Date.now() - SEEN_WINDOW_MS;
    for (const [key, instance] of this.instances) {
      if (instance.seenAt < limit) this.instances.delete(key);
    }
    for (const [key, host] of this.hosts) {
      if (host.seenAt < limit) this.hosts.delete(key);
    }
  }

  private ask(): void {
    const socket = this.socket;
    if (!socket) return;
    this.lastQueryAt = Date.now();
    const questions: { name: string; type: string }[] = [{ name: SERVICE, type: "PTR" }];
    // A box heard without its address: ask for the address of its host too.
    for (const instance of this.instances.values()) {
      if (instance.target && !this.hosts.has(instance.target) && questions.length < 9) {
        questions.push({ name: instance.target, type: "A" });
      }
    }
    try {
      socket.query(questions);
    } catch (err) {
      this.logger.debug({ err }, "mDNS question not sent");
    }
  }

  private fail(err: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.logger.warn(
      { err },
      "Cannot listen for Solite boxes on the network (mDNS): the attach form lists none; attaching by address still works",
    );
    const socket = this.socket;
    this.socket = null;
    this.instances.clear();
    this.hosts.clear();
    try {
      socket?.destroy();
    } catch {
      // Already broken; nothing else to close.
    }
  }
}
