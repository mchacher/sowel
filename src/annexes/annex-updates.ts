// #1377 — what Solite has to update, read-only: its software (`GET
// /api/v1/system/version`, and `system.update.available` from the stream) and
// its recipes (`GET /api/v1/plugins`, `latestVersion` from the catalogue it
// holds). Kept in memory per Solite, nothing in the database. Sowel installs
// nothing: the interface links to Solite.
//
// The reads: when the link opens, then every hour while it is up; again 5 s
// after an instance of a recipe starts, stops, is created or removed (an
// updated recipe restarts its instances; Solite sends no event of its own for
// an install or an update); 30 s after a read that failed. Both routes answer
// from what Solite holds (no network on its side). A route Solite does not
// serve (404, an older one) reads as nothing to update.

import type { Logger } from "../core/logger.js";
import { isNewerVersion } from "../shared/version.js";
import type { AnnexRecipeUpdate, AnnexStatus, AnnexUpdates } from "../shared/types.js";
import type { MirrorClient } from "./annex-mirror.js";

/** The wait between two reads while the link is up. */
export const UPDATES_READ_EVERY_MS = 60 * 60 * 1000;
/** A read that failed is tried again after this long. */
export const UPDATES_RETRY_MS = 30_000;
/** The wait after a recipe instance event before reading again (a burst gives one read). */
export const UPDATES_AFTER_RECIPE_EVENT_MS = 5_000;

/** The recipe events after which Solite's recipes are read again. */
const RECIPE_EVENTS = new Set([
  "recipe.instance.created",
  "recipe.instance.removed",
  "recipe.instance.started",
  "recipe.instance.stopped",
]);

const MAX_TEXT = 128;
const MAX_URL = 512;
const MAX_RECIPES = 64;
const VERSION = /^\d+\.\d+\.\d+$/;

export interface AnnexUpdatesDeps {
  logger: Logger;
  getClient: (annexId: string) => MirrorClient | undefined;
  /** Something an annex shows changed: the manager sends `annex.updated`. */
  onChanged: (annexId: string) => void;
  timings?: { everyMs?: number; retryMs?: number; afterEventMs?: number };
}

interface SoftwareUpdate {
  latest: string;
  releaseUrl: string | null;
}

interface UpdatesState {
  status: AnnexStatus;
  software: SoftwareUpdate | null;
  recipes: AnnexRecipeUpdate[];
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  /** A read was asked while one ran: read again when it ends. */
  again: boolean;
}

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function version(v: unknown): string | null {
  return typeof v === "string" && VERSION.test(v) ? v : null;
}

function text(v: unknown, max = MAX_TEXT): string | null {
  return typeof v === "string" && v.length > 0 ? v.slice(0, max) : null;
}

/** An http(s) address, or null: the interface turns it into a link. */
function httpUrl(v: unknown): string | null {
  const s = text(v, MAX_URL);
  return s && /^https?:\/\//.test(s) ? s : null;
}

/** `{latest, updateAvailable, releaseUrl}` (`GET /system/version`, or the event's fields). */
export function parseSoftware(raw: unknown, requireFlag: boolean): SoftwareUpdate | null {
  if (!isObject(raw)) return null;
  if (requireFlag && raw.updateAvailable !== true) return null;
  const latest = version(raw.latest);
  return latest ? { latest, releaseUrl: httpUrl(raw.releaseUrl) } : null;
}

/** Sowel's `PluginInfo[]` (`GET /plugins`): the installed recipes with a newer version. */
export function parseRecipeUpdates(raw: unknown): AnnexRecipeUpdate[] {
  if (!Array.isArray(raw)) return [];
  const out: AnnexRecipeUpdate[] = [];
  for (const item of raw.slice(0, MAX_RECIPES)) {
    if (!isObject(item) || !isObject(item.manifest)) continue;
    const id = text(item.manifest.id);
    const current = version(item.manifest.version);
    const latest = version(item.latestVersion);
    if (!id || !current || !latest || !isNewerVersion(latest, current)) continue;
    out.push({ id, name: text(item.manifest.name) ?? id, version: current, latestVersion: latest });
  }
  return out;
}

export class AnnexUpdatesReader {
  private readonly logger: Logger;
  private readonly everyMs: number;
  private readonly retryMs: number;
  private readonly afterEventMs: number;
  private readonly states = new Map<string, UpdatesState>();
  private stopped = false;

  constructor(private readonly deps: AnnexUpdatesDeps) {
    this.logger = deps.logger.child({ module: "annex-updates" });
    this.everyMs = deps.timings?.everyMs ?? UPDATES_READ_EVERY_MS;
    this.retryMs = deps.timings?.retryMs ?? UPDATES_RETRY_MS;
    this.afterEventMs = deps.timings?.afterEventMs ?? UPDATES_AFTER_RECIPE_EVENT_MS;
  }

  /** A change of the link's status: read when it comes up, then every hour; stop while down. */
  onStatus(annexId: string, status: AnnexStatus): void {
    try {
      if (this.stopped) return;
      const state = this.state(annexId);
      const was = state.status;
      state.status = status;
      if (status !== "connected") {
        this.clearTimer(state);
        return;
      }
      if (was !== "connected") void this.read(annexId);
    } catch (err) {
      this.logger.error({ err, annexId }, "Annex status not applied to its updates");
    }
  }

  /**
   * `system.update.available` from the stream: Solite just found a release.
   * A recipe instance event: read again shortly (a recipe updated on Solite).
   */
  onEvents(annexId: string, events: Json[]): void {
    if (this.stopped) return;
    let recipeEvent = false;
    for (const event of events) {
      try {
        if (typeof event.type === "string" && RECIPE_EVENTS.has(event.type)) recipeEvent = true;
        if (event.type !== "system.update.available") continue;
        const software = parseSoftware(event, false);
        if (!software) continue;
        const state = this.state(annexId);
        if (sameSoftware(state.software, software)) continue;
        state.software = software;
        this.logger.info({ annexId, latest: software.latest }, "Annex software update available");
        this.deps.onChanged(annexId);
      } catch (err) {
        this.logger.warn({ err, annexId }, "Annex update event not applied");
      }
    }
    const state = this.states.get(annexId);
    if (recipeEvent && state?.status === "connected" && !state.running) {
      this.schedule(annexId, state, this.afterEventMs);
    }
  }

  /**
   * What an annex has to update. The software only when newer than `running`
   * (the version read at the last connection): gone once Solite runs it.
   */
  get(annexId: string, running: string | null): AnnexUpdates {
    const state = this.states.get(annexId);
    const software = state?.software ?? null;
    const newer = software && (!running || isNewerVersion(software.latest, running));
    return { software: newer ? software : null, recipes: state?.recipes ?? [] };
  }

  /** Forgets an annex (removed). */
  forget(annexId: string): void {
    const state = this.states.get(annexId);
    if (state) this.clearTimer(state);
    this.states.delete(annexId);
  }

  stop(): void {
    this.stopped = true;
    for (const state of this.states.values()) this.clearTimer(state);
    this.states.clear();
  }

  /** Reads both routes now. Resolves when done (tests). */
  async read(annexId: string): Promise<void> {
    const state = this.states.get(annexId);
    if (!state || this.stopped) return;
    if (state.running) {
      // A new connection, or an event, while a read runs: it reads again after.
      state.again = true;
      return;
    }
    const client = this.deps.getClient(annexId);
    if (!client || state.status !== "connected") return;
    state.running = true;
    state.again = false;
    this.clearTimer(state);
    let failed = false;
    try {
      const before = JSON.stringify([state.software, state.recipes]);
      const version = await this.readRoute(client, "/api/v1/system/version");
      const plugins = await this.readRoute(client, "/api/v1/plugins");
      if (this.states.get(annexId) !== state) return; // removed meanwhile
      if (version !== undefined) state.software = parseSoftware(version, true);
      if (plugins !== undefined) state.recipes = parseRecipeUpdates(plugins);
      failed = version === undefined || plugins === undefined;
      if (JSON.stringify([state.software, state.recipes]) !== before) {
        this.logger.info(
          { annexId, software: state.software?.latest ?? null, recipes: state.recipes.length },
          "Annex updates read",
        );
        this.deps.onChanged(annexId);
      }
    } catch (err) {
      failed = true;
      this.logger.debug({ err, annexId }, "Annex updates not read, the last known kept");
    } finally {
      state.running = false;
      if (this.states.get(annexId) === state && state.status === "connected" && !this.stopped) {
        const wait = state.again ? 0 : failed ? this.retryMs : this.everyMs;
        this.schedule(annexId, state, wait);
      }
    }
  }

  private schedule(annexId: string, state: UpdatesState, wait: number): void {
    this.clearTimer(state);
    state.timer = setTimeout(() => {
      state.timer = null;
      void this.read(annexId);
    }, wait);
  }

  /** The body, `null` for a route Solite does not serve, `undefined` for a failed read (kept). */
  private async readRoute(client: MirrorClient, path: string): Promise<unknown> {
    const res = await client.request("GET", path);
    if (res.status === 404) return null;
    if (res.status !== 200) return undefined;
    return res.body;
  }

  private state(annexId: string): UpdatesState {
    let state = this.states.get(annexId);
    if (!state) {
      state = {
        status: "connecting",
        software: null,
        recipes: [],
        timer: null,
        running: false,
        again: false,
      };
      this.states.set(annexId, state);
    }
    return state;
  }

  private clearTimer(state: UpdatesState): void {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
  }
}

function sameSoftware(a: SoftwareUpdate | null, b: SoftwareUpdate | null): boolean {
  return a?.latest === b?.latest && a?.releaseUrl === b?.releaseUrl;
}
