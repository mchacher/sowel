// Spec 230 (FR12, slice D) — what runs on an annex, read-only: the box's
// recipe instances and its modes, kept in memory per annex (nothing in the
// database) and shown on the mirrored zones' pages and on the annex's card.
//
// The reads: `GET /api/v1/recipes`, `/recipe-instances` and `/modes`, after
// each reconcile of the mirror, and after 2 s without another trigger when the
// box streams `recipe.instance.created`, `.removed`, `.started`, `.stopped` or
// `.error`, `.state.changed`, or any `mode.*` event (#1373: the box's
// `.state.changed` carries no state, so the countdown of a running recipe,
// `state.timerExpiresAt`, is read with the instances; a recipe sends it when
// its timer starts or ends, and the wait coalesces a burst into one read).
//
// The reads share the annex client's one queue with the orders. They go one
// after the other (each waits for the previous answer before queueing the
// next), and a trigger reads only what it concerns (a mode event, the modes;
// an instance event, the instances, and the recipes only when an instance
// names one not read yet), so an order waits at most behind one read.

import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { AnnexAutomations, AnnexRecipeInstance, AnnexStatus } from "../shared/types.js";
import type { MirrorClient } from "./annex-mirror.js";

/** The wait after the last trigger before reading again (FR12). */
export const AUTOMATIONS_DEBOUNCE_MS = 2_000;
/**
 * The longest a trigger waits for its read, however many follow it (#1373): a
 * busy box streaming state changes every second still gets read.
 */
export const AUTOMATIONS_MAX_WAIT_MS = 10_000;
/** A read that failed while the link is up is tried again after this long. */
export const AUTOMATIONS_RETRY_MS = 30_000;

/** The recipe events that read the instances again (FR12, amended by #1373). */
export const RECIPE_TRIGGERS = new Set([
  "recipe.instance.created",
  "recipe.instance.removed",
  "recipe.instance.started",
  "recipe.instance.stopped",
  "recipe.instance.state.changed",
  "recipe.instance.error",
]);

/** What a box event makes Sowel read again, or null for nothing. */
export function automationsTrigger(type: string): "instances" | "modes" | null {
  if (RECIPE_TRIGGERS.has(type)) return "instances";
  if (type.startsWith("mode.")) return "modes";
  return null;
}

export interface AutomationsTimings {
  debounceMs: number;
  maxWaitMs: number;
  retryMs: number;
}

export interface AnnexAutomationsDeps {
  db: Database.Database;
  eventBus: EventBus;
  logger: Logger;
  /** The client of an annex (the AnnexManager's). */
  getClient: (annexId: string) => MirrorClient | undefined;
  timings?: Partial<AutomationsTimings>;
}

type Json = Record<string, unknown>;
type Part = "recipes" | "instances" | "modes";

// ── The box's JSON (Sowel's shapes; untrusted, checked field by field) ──────

interface BoxRecipe {
  id: string;
  name: string;
  icon?: string;
  /** The id of the first zone slot (not cross-zone), if any. */
  zoneSlot: string | null;
  /** Language code → the recipe's name in it. */
  names: Record<string, string>;
}

interface BoxInstance {
  id: string;
  recipeId: string;
  enabled: boolean;
  params: Json;
  /** The deadline the recipe counts down to (`state.timerExpiresAt`), if any. */
  timerExpiresAt: string | null;
}

interface BoxMode {
  id: string;
  name: string;
  active: boolean;
}

const MAX_NAME_CHARS = 128;
const MAX_ERROR_CHARS = 500;
const MAX_ITEMS = 256;

function str(v: unknown, max = MAX_NAME_CHARS): string | null {
  return typeof v === "string" && v.length > 0 ? v.slice(0, max) : null;
}

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseRecipe(raw: unknown): BoxRecipe | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  let zoneSlot: string | null = null;
  for (const slot of Array.isArray(raw.slots) ? raw.slots : []) {
    if (!isObject(slot) || slot.type !== "zone") continue;
    if (slot.list === true) continue; // a zone list is never the instance's zone (spec 233)
    const crossZone = isObject(slot.constraints) && slot.constraints.crossZone === true;
    if (crossZone) continue;
    zoneSlot = str(slot.id);
    if (zoneSlot) break;
  }
  const names: Record<string, string> = {};
  if (isObject(raw.i18n)) {
    for (const [lang, pack] of Object.entries(raw.i18n)) {
      const name = isObject(pack) ? str(pack.name) : null;
      if (name && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(lang)) names[lang] = name;
    }
  }
  return { id, name: str(raw.name) ?? id, icon: str(raw.icon, 64) ?? undefined, zoneSlot, names };
}

function parseInstance(raw: unknown): BoxInstance | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  const recipeId = str(raw.recipeId);
  if (!id || !recipeId) return null;
  return {
    id,
    recipeId,
    enabled: raw.enabled === true,
    params: isObject(raw.params) ? raw.params : {},
    timerExpiresAt: parseDeadline(isObject(raw.state) ? raw.state.timerExpiresAt : undefined),
  };
}

/** An ISO date the box gives as a deadline, or null. */
function parseDeadline(v: unknown): string | null {
  const s = str(v, 64);
  return s !== null && !Number.isNaN(Date.parse(s)) ? s : null;
}

function parseMode(raw: unknown): BoxMode | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  const name = str(raw.name);
  if (!id || !name) return null;
  return { id, name, active: raw.active === true };
}

interface AutomationsState {
  status: AnnexStatus;
  /** The last answers; null until read once. Kept while the link is down (the last known). */
  recipes: BoxRecipe[] | null;
  instances: BoxInstance[] | null;
  modes: BoxMode[] | null;
  /**
   * Instance id → the box's last error for it (`recipe.instance.error`).
   * `fresh` until the next read of the instances: an error the box sends with
   * its own change of `enabled` (an instance it disabled) is kept by that read.
   */
  errors: Map<string, { text: string; fresh: boolean }>;
  /** A read failed since the last one that worked (logged once at warn). */
  failing: boolean;
  /** What the next read reads. */
  pending: Set<Part>;
  debounce: ReturnType<typeof setTimeout> | null;
  /** When the first trigger not read yet must be read at the latest (epoch ms); null when none waits. */
  dueBy: number | null;
  retry: ReturnType<typeof setTimeout> | null;
  running: Promise<void> | null;
}

export class AnnexAutomationsReader {
  private readonly logger: Logger;
  private readonly timings: AutomationsTimings;
  private readonly states = new Map<string, AutomationsState>();
  private stopped = false;

  constructor(private readonly deps: AnnexAutomationsDeps) {
    this.logger = deps.logger.child({ module: "annex-automations" });
    this.timings = {
      debounceMs: AUTOMATIONS_DEBOUNCE_MS,
      maxWaitMs: AUTOMATIONS_MAX_WAIT_MS,
      retryMs: AUTOMATIONS_RETRY_MS,
      ...deps.timings,
    };
  }

  // ── What the AnnexManager and the mirror tell the reader ───

  /** A change of the link's status: the last known answers stay; nothing is read while down. */
  onStatus(annexId: string, status: AnnexStatus): void {
    try {
      if (this.stopped) return;
      const state = this.state(annexId);
      state.status = status;
      if (status !== "connected") {
        this.clearTimers(state);
        state.pending.clear();
        state.dueBy = null;
      }
    } catch (err) {
      this.logger.error({ err, annexId }, "Annex status not applied to its automations");
    }
  }

  /** The mirror reconciled the annex: everything is read again, now. */
  onReconciled(annexId: string): void {
    try {
      if (this.stopped) return;
      const state = this.state(annexId);
      if (state.status !== "connected") return;
      for (const part of ["recipes", "instances", "modes"] as const) state.pending.add(part);
      this.clearTimer(state, "debounce");
      void this.readNow(annexId);
    } catch (err) {
      this.logger.error({ err, annexId }, "Annex automations not read");
    }
  }

  /** What the box streams: the recipe and mode events. Every other event is ignored. */
  onEvents(annexId: string, events: Json[]): void {
    if (this.stopped) return;
    let changed = false;
    let trigger = false;
    const state = this.state(annexId);
    // Instances given an error in this batch: a `.stopped` after it does not clear it.
    const erroredNow = new Set<string>();
    for (const event of events) {
      try {
        const type = typeof event.type === "string" ? event.type : "";
        const part = automationsTrigger(type);
        if (!part) continue;
        trigger = true;
        state.pending.add(part);
        if (part === "instances") {
          changed = this.noteError(state, type, event, erroredNow) || changed;
        }
      } catch (err) {
        this.logger.warn({ err, annexId }, "Annex recipe or mode event not applied");
      }
    }
    if (changed) this.emitChanged(annexId);
    if (trigger && state.status === "connected") this.schedule(annexId, state);
  }

  /** What runs on the annex, as last read; empty lists before the first read. */
  get(annexId: string, lang: string): AnnexAutomations {
    const state = this.states.get(annexId);
    if (!state) return { recipeInstances: [], modes: [] };
    const recipes = new Map((state.recipes ?? []).map((r) => [r.id, r]));
    const zoneOf = this.zoneResolver(annexId);
    const recipeInstances: AnnexRecipeInstance[] = (state.instances ?? []).map((inst) => {
      const recipe = recipes.get(inst.recipeId);
      const shortLang = lang.split("-")[0];
      const out: AnnexRecipeInstance = {
        id: inst.id,
        recipeId: inst.recipeId,
        recipeName: recipe ? this.recipeName(recipe, lang, shortLang) : inst.recipeId,
        zoneId: zoneOf(this.zoneParam(recipe, inst)),
        enabled: inst.enabled,
        error: state.errors.get(inst.id)?.text ?? null,
      };
      if (recipe?.icon) out.icon = recipe.icon;
      // A disabled instance shows no countdown (Sowel's own rows do the same).
      if (inst.enabled && inst.timerExpiresAt) out.timerExpiresAt = inst.timerExpiresAt;
      return out;
    });
    return {
      recipeInstances,
      modes: (state.modes ?? []).map((m) => ({ id: m.id, name: m.name, active: m.active })),
    };
  }

  /** Forgets an annex (removed): its timers and what was read. */
  forget(annexId: string): void {
    const state = this.states.get(annexId);
    if (state) this.clearTimers(state);
    this.states.delete(annexId);
  }

  /** Stops every timer. */
  stop(): void {
    this.stopped = true;
    for (const state of this.states.values()) this.clearTimers(state);
    this.states.clear();
  }

  /** Reads what is pending now (after the read in progress, if any). Resolves when done. */
  readNow(annexId: string): Promise<void> {
    // A removed annex, or a stopped reader, is not brought back by a late timer.
    const state = this.states.get(annexId);
    if (!state || this.stopped) return Promise.resolve();
    this.clearTimer(state, "debounce");
    if (state.running) {
      // The read in progress ends, then one more reads what is pending.
      return state.running.then(() => this.readNow(annexId));
    }
    state.running = this.read(annexId, state)
      .catch((err) => this.logger.error({ err, annexId }, "Annex automations read failed"))
      .finally(() => {
        state.running = null;
      });
    return state.running;
  }

  // ── Internals ──────────────────────────────────────────────

  /** `recipe.instance.error` records the box's error; `.started`, `.stopped`, `.removed` clear it. */
  private noteError(
    state: AutomationsState,
    type: string,
    event: Json,
    erroredNow: Set<string>,
  ): boolean {
    const instanceId = str(event.instanceId);
    if (!instanceId) return false;
    if (type === "recipe.instance.error") {
      const text = str(event.error, MAX_ERROR_CHARS) ?? "Error";
      erroredNow.add(instanceId);
      const before = state.errors.get(instanceId);
      state.errors.set(instanceId, { text, fresh: true });
      return before?.text !== text;
    }
    if (type === "recipe.instance.removed") return state.errors.delete(instanceId);
    if (type === "recipe.instance.started") {
      erroredNow.delete(instanceId);
      return state.errors.delete(instanceId);
    }
    if (type === "recipe.instance.stopped" && !erroredNow.has(instanceId)) {
      return state.errors.delete(instanceId);
    }
    return false;
  }

  /** The recipe's name in `lang` when the box has it (own keys only), else its own. */
  private recipeName(recipe: BoxRecipe, lang: string, shortLang: string): string {
    if (Object.hasOwn(recipe.names, lang)) return recipe.names[lang];
    if (Object.hasOwn(recipe.names, shortLang)) return recipe.names[shortLang];
    return recipe.name;
  }

  private schedule(annexId: string, state: AutomationsState): void {
    this.clearTimer(state, "debounce");
    const now = Date.now();
    state.dueBy ??= now + this.timings.maxWaitMs;
    state.debounce = setTimeout(
      () => {
        state.debounce = null;
        void this.readNow(annexId);
      },
      Math.max(0, Math.min(this.timings.debounceMs, state.dueBy - now)),
    );
  }

  private async read(annexId: string, state: AutomationsState): Promise<void> {
    if (state.status !== "connected" || this.stopped || state.pending.size === 0) return;
    const client = this.deps.getClient(annexId);
    if (!client) return;
    this.clearTimer(state, "retry");
    const before = this.signature(state);
    const parts = new Set(state.pending);
    state.pending.clear();
    state.dueBy = null;

    // One after the other: each waits for its answer before the next is queued.
    // A 404 is a box that does not serve the route (an older one): nothing
    // runs there of that kind, and it is not asked again until the next trigger.
    const list = async (path: string): Promise<unknown[]> => {
      const res = await client.request("GET", path);
      if (res.status === 404) return [];
      if (res.status !== 200 || !Array.isArray(res.body)) {
        throw new Error(`${path} answered ${res.status}`);
      }
      return res.body.slice(0, MAX_ITEMS);
    };
    const done = new Set<Part>();
    try {
      if (parts.has("instances")) {
        const instances = (await list("/api/v1/recipe-instances"))
          .map(parseInstance)
          .filter((i): i is BoxInstance => i !== null);
        if (!this.current(annexId, state)) return;
        this.storeInstances(state, instances);
        done.add("instances");
        // An instance of a recipe not read yet (one just installed): read the recipes too.
        const known = new Set((state.recipes ?? []).map((r) => r.id));
        if (instances.some((i) => !known.has(i.recipeId))) parts.add("recipes");
      }
      if (parts.has("recipes")) {
        const recipes = (await list("/api/v1/recipes"))
          .map(parseRecipe)
          .filter((r): r is BoxRecipe => r !== null);
        if (!this.current(annexId, state)) return;
        state.recipes = recipes;
        done.add("recipes");
      }
      if (parts.has("modes")) {
        const modes = (await list("/api/v1/modes"))
          .map(parseMode)
          .filter((m): m is BoxMode => m !== null);
        if (!this.current(annexId, state)) return;
        state.modes = modes;
        done.add("modes");
      }
      if (state.failing) {
        state.failing = false;
        this.logger.info({ annexId }, "Annex automations read again");
      }
    } catch (err) {
      // What was not read stays as last known, and only that is read again later.
      for (const part of parts) if (!done.has(part)) state.pending.add(part);
      const reason = err instanceof Error ? err.message : String(err);
      if (state.failing) {
        this.logger.debug({ annexId, reason }, "Annex automations still not read");
      } else {
        state.failing = true;
        this.logger.warn(
          { annexId, reason },
          "Annex automations not read: the last known kept, tried again later",
        );
      }
      if (this.current(annexId, state)) this.scheduleRetry(annexId, state);
    } finally {
      if (this.states.get(annexId) === state && this.signature(state) !== before) {
        this.logger.debug({ annexId }, "Annex automations changed");
        this.emitChanged(annexId);
      }
    }
  }

  /**
   * The instances as read. An error the box gave before the previous read is
   * cleared when the instance's `enabled` changed since (a person enabled or
   * disabled it on the box); one given since is kept (the box disabled it
   * with a reason). Errors of instances gone are dropped.
   */
  private storeInstances(state: AutomationsState, instances: BoxInstance[]): void {
    const before = new Map((state.instances ?? []).map((i) => [i.id, i.enabled]));
    state.instances = instances;
    const kept = new Set(instances.map((i) => i.id));
    for (const id of [...state.errors.keys()]) if (!kept.has(id)) state.errors.delete(id);
    for (const inst of instances) {
      const error = state.errors.get(inst.id);
      const was = before.get(inst.id);
      if (error && !error.fresh && was !== undefined && was !== inst.enabled) {
        state.errors.delete(inst.id);
      }
    }
    for (const error of state.errors.values()) error.fresh = false;
  }

  /** The annex was not removed, nor its link lost, during a read. */
  private current(annexId: string, state: AutomationsState): boolean {
    return this.states.get(annexId) === state && state.status === "connected" && !this.stopped;
  }

  private scheduleRetry(annexId: string, state: AutomationsState): void {
    this.clearTimer(state, "retry");
    state.retry = setTimeout(() => {
      state.retry = null;
      void this.readNow(annexId);
    }, this.timings.retryMs);
  }

  private emitChanged(annexId: string): void {
    this.deps.eventBus.emit({ type: "annex.automations.changed", annexId });
  }

  private signature(state: AutomationsState): string {
    const errors = [...state.errors].map(([id, e]) => [id, e.text]);
    return JSON.stringify([state.recipes, state.instances, state.modes, errors]);
  }

  /** The box zone an instance names: its recipe's first zone slot, else `zone`. */
  private zoneParam(recipe: BoxRecipe | undefined, inst: BoxInstance): string | null {
    const slot = recipe ? recipe.zoneSlot : "zone";
    if (!slot) return null;
    const value = inst.params[slot];
    if (typeof value === "string") return value;
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    return null;
  }

  /** Box zone id → Sowel's mirrored zone (the box's root is the grafted zone). */
  private zoneResolver(annexId: string): (boxZoneId: string | null) => string | null {
    const rows = this.deps.db
      .prepare("SELECT id, annex_remote_id FROM zones WHERE annex_id = ?")
      .all(annexId) as { id: string; annex_remote_id: string | null }[];
    const map = new Map(rows.map((r) => [r.annex_remote_id, r.id]));
    return (boxZoneId) => (boxZoneId ? (map.get(boxZoneId) ?? null) : null);
  }

  private state(annexId: string): AutomationsState {
    let state = this.states.get(annexId);
    if (!state) {
      state = {
        status: "connecting",
        recipes: null,
        instances: null,
        modes: null,
        errors: new Map(),
        failing: false,
        pending: new Set(),
        debounce: null,
        dueBy: null,
        retry: null,
        running: null,
      };
      this.states.set(annexId, state);
    }
    return state;
  }

  private clearTimer(state: AutomationsState, which: "debounce" | "retry"): void {
    const timer = state[which];
    if (timer) clearTimeout(timer);
    state[which] = null;
  }

  private clearTimers(state: AutomationsState): void {
    this.clearTimer(state, "debounce");
    this.clearTimer(state, "retry");
  }
}
