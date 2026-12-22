import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Logger } from "../core/logger.js";
import type { ServiceCatalogEntry } from "../shared/types.js";
import { satisfiesMinVersion } from "../shared/version.js";
import { validateCatalogEntry } from "./manifest.js";

const CATALOG_URL = "https://raw.githubusercontent.com/mchacher/sowel/main/services/registry.json";
const CATALOG_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const CATALOG_FETCH_TIMEOUT_MS = 15_000;

/**
 * The services Sowel offers (spec 238, FR2): `services/registry.json` from
 * `main`, cached, with the copy bundled in the image as a fallback.
 *
 * Whatever its source, an entry is offered only when it passes the allowlist:
 * the CI check is a convenience for the author, this is the guarantee.
 */
export class ServiceCatalog {
  private logger: Logger;
  private cache: ServiceCatalogEntry[] | null = null;
  private cacheTime = 0;
  private refreshing: Promise<boolean> | null = null;
  /** Entries already reported as refused, so each is logged once. */
  private refused = new Set<string>();

  constructor(
    private sowelVersion: string,
    logger: Logger,
    private localPath: string = resolve(process.cwd(), "services/registry.json"),
    private fetchImpl: typeof fetch = fetch,
  ) {
    this.logger = logger.child({ module: "service-catalog" });
  }

  /** Every valid entry. Refreshes in the background when the cache is old. */
  list(): ServiceCatalogEntry[] {
    if (!this.cache) this.cache = this.readLocal();
    if (Date.now() - this.cacheTime >= CATALOG_CACHE_TTL_MS) void this.refresh();
    return this.cache;
  }

  get(id: string): ServiceCatalogEntry | null {
    return this.list().find((entry) => entry.id === id) ?? null;
  }

  isCompatible(entry: ServiceCatalogEntry): boolean {
    return !entry.sowelVersion || satisfiesMinVersion(this.sowelVersion, entry.sowelVersion);
  }

  /** Fetch the remote catalog now. False when the previous one was kept. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.fetchRemote().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async fetchRemote(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(CATALOG_URL, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(CATALOG_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const entries = this.accept(await res.json(), this.cache ?? this.readLocal());
      // An empty answer is a broken file, not a catalog with nothing in it.
      if (entries.length === 0) throw new Error("no valid entry");
      this.cache = entries;
      this.logger.debug({ count: entries.length }, "Service catalog refreshed");
      return true;
    } catch (err) {
      this.logger.debug({ err }, "Service catalog not refreshed, keeping the previous one");
      return false;
    } finally {
      // Set on a failure too: a machine without Internet must not fetch at each read.
      this.cacheTime = Date.now();
    }
  }

  private readLocal(): ServiceCatalogEntry[] {
    try {
      return this.accept(JSON.parse(readFileSync(this.localPath, "utf-8")), []);
    } catch (err) {
      this.logger.warn({ err }, "Bundled service catalog not readable");
      return [];
    }
  }

  private accept(raw: unknown, previous: ServiceCatalogEntry[]): ServiceCatalogEntry[] {
    if (!Array.isArray(raw)) throw new Error("the catalog is not a list");
    const accepted: ServiceCatalogEntry[] = [];
    const refusedIds: string[] = [];
    for (const entry of raw as ServiceCatalogEntry[]) {
      const errors = validateCatalogEntry(entry);
      const id = String(entry?.id);
      if (accepted.some((e) => e.id === id)) errors.push(`id: "${id}" is declared twice`);
      if (errors.length === 0) {
        accepted.push(entry);
        continue;
      }
      refusedIds.push(id);
      const key = `${id}@${String(entry?.version)}`;
      if (this.refused.has(key)) continue;
      this.refused.add(key);
      this.logger.warn({ serviceId: id, errors }, "Service catalog entry refused");
    }
    // An entry this Sowel does not understand (a field of a later version) must
    // not make the service vanish for it: the last version it accepted stays.
    for (const id of refusedIds) {
      const known = previous.find((entry) => entry.id === id);
      if (known && !accepted.some((entry) => entry.id === id)) accepted.push(known);
    }
    return accepted;
  }
}
