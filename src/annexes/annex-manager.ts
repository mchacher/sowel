// Spec 230 (FR1, FR2, FR4) — the annexes: the table, the attach by pairing,
// the same box attached again, the update, the removal with the box's detach,
// the bound, the statuses and their events. Owns one AnnexClient per annex,
// started at boot and stopped at shutdown.
//
// Slices B to D plug in here: `getClient(id)` gives the client of an annex
// (its queued `request()`), `handleBoxEvents` receives what the box streams,
// and `annex.status.changed` on the event bus says when the link comes and
// goes.

import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { ZoneManager } from "../zones/zone-manager.js";
import type {
  Annex,
  AnnexAutomations,
  AnnexBoxMode,
  AnnexOrderDispatcher,
  AnnexOrderResult,
  AnnexStatus,
  EngineEvent,
} from "../shared/types.js";
import { ANNEX_UNREACHABLE } from "../shared/annex-ownership.js";
import {
  AnnexClient,
  AnnexOrderNoAnswerError,
  AnnexOrderNotSentError,
  annexFetch,
} from "./annex-client.js";
import { normalizeAnnexAddress } from "./annex-address.js";
import { AnnexError, linkName, linkUrl, pairWithBox } from "./annex-pairing.js";
import type { AnnexMirror } from "./annex-mirror.js";
import type { AnnexAutomationsReader } from "./annex-automations.js";
import { AnnexUpdatesReader } from "./annex-updates.js";

/**
 * At most this many annexes. Each one holds a socket, a request queue and
 * (from slice B) a mirror of its rooms and equipments; eight boxes is far past
 * any home seen so far, and the bound keeps a mistake from opening sockets
 * without end.
 */
export const MAX_ANNEXES = 8;

/**
 * The box's detach answers within this time on removal, or Sowel removes the annex all the same.
 * The lookup of the box's name comes before and has its own time (#1374).
 */
export const DETACH_TIMEOUT_MS = 5_000;

/**
 * The topics the client subscribes to: the link's own (`system`), the
 * mirror's (slice B), and what runs on the box (slice D: `recipes`, `modes`).
 */
export const ANNEX_TOPICS = ["system", "devices", "zones", "equipments", "recipes", "modes"];

/** The longest name of an annex (the grafted zone's name). */
export const MAX_ANNEX_NAME_CHARS = 64;

export { AnnexError };

function checkName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || Array.from(name).length > MAX_ANNEX_NAME_CHARS) {
    throw new AnnexError(`The name must have 1 to ${MAX_ANNEX_NAME_CHARS} characters`, 400);
  }
  return name;
}

interface AnnexRow {
  id: string;
  name: string;
  box_name: string;
  address: string;
  token: string;
  version: string | null;
  parent_zone_id: string;
  zone_id: string | null;
  attached_at: string;
}

export interface AttachInput {
  address: string;
  code: string;
  name: string;
  parentZoneId: string;
  /** Sowel's own address, as the browser that attaches reaches it (sent to the box when it fits). */
  sowelUrl?: string;
}

export interface UpdateInput {
  address?: string;
  name?: string;
  parentZoneId?: string;
}

export interface AnnexManagerOptions {
  /** The client a manager builds; a seam for the tests. */
  makeClient?: AnnexClientFactory;
  /**
   * True in shadow mode (spec 124): a copy of production must not touch the
   * boxes with production's tokens, so a removal there does not ask the box
   * to revoke the token production still uses.
   */
  isShadow?: () => boolean;
  /**
   * The mirror of the annexes' rooms, equipments and devices (slice B).
   * Absent, the manager keeps the link only (slice A's tests).
   */
  mirror?: Pick<
    AnnexMirror,
    | "onStatus"
    | "onEvents"
    | "deleteMirror"
    | "applyGraft"
    | "forget"
    | "stop"
    | "boxEquipmentId"
    | "retypedMeters"
  >;
  /**
   * What runs on the annexes (slice D): their recipe instances and modes.
   * Absent, nothing is read of them.
   */
  automations?: Pick<AnnexAutomationsReader, "onStatus" | "onEvents" | "get" | "forget" | "stop">;
  /** #1377: the wait between two reads of an annex's updates (tests). */
  updatesEveryMs?: number;
}

/** The client a manager builds; a seam for the tests. */
export type AnnexClientFactory = (
  row: { id: string; address: string; token: string },
  hooks: {
    onStatus: (
      status: AnnexStatus,
      detail: string | null,
      version: string | null,
      mode: AnnexBoxMode,
    ) => void;
    onEvents: (events: Record<string, unknown>[]) => void;
  },
) => AnnexClient;

export class AnnexManager implements AnnexOrderDispatcher {
  private readonly logger: Logger;
  private readonly clients = new Map<string, AnnexClient>();
  private readonly statuses = new Map<string, { status: AnnexStatus; detail: string | null }>();
  /** Each box's mode, from its health at the last connection (absent: `normal`). */
  private readonly modes = new Map<string, AnnexBoxMode>();
  private readonly makeClient: AnnexClientFactory;
  private started = false;
  /**
   * Serialises the attaches and the removals: two attaches at once must not
   * both pass the bound or both create the same box, and an attach of the box
   * being removed waits for the removal to end.
   */
  private writes: Promise<unknown> = Promise.resolve();
  private readonly isShadow: () => boolean;
  private readonly mirror: AnnexManagerOptions["mirror"];
  private readonly automations: AnnexManagerOptions["automations"];
  /** #1377: what each Solite has to update (software, recipes). */
  private readonly updates: AnnexUpdatesReader;

  constructor(
    private readonly db: Database.Database,
    private readonly eventBus: EventBus,
    private readonly settings: Pick<SettingsManager, "get">,
    private readonly zones: Pick<ZoneManager, "getById">,
    logger: Logger,
    options: AnnexManagerOptions = {},
  ) {
    this.logger = logger.child({ module: "annex-manager" });
    this.isShadow = options.isShadow ?? (() => false);
    this.mirror = options.mirror;
    this.automations = options.automations;
    this.updates = new AnnexUpdatesReader({
      logger,
      getClient: (id) => this.clients.get(id),
      onChanged: (id) => {
        const annex = this.getById(id);
        if (annex) this.eventBus.emit({ type: "annex.updated", annex });
      },
      timings: { everyMs: options.updatesEveryMs },
    });
    this.makeClient =
      options.makeClient ??
      ((row, hooks) =>
        new AnnexClient({
          annexId: row.id,
          address: row.address,
          token: row.token,
          logger,
          topics: ANNEX_TOPICS,
          ...hooks,
        }));
  }

  // ── Reads ──────────────────────────────────────────────────

  getAll(): Annex[] {
    const rows = this.db
      .prepare("SELECT * FROM annexes ORDER BY name COLLATE NOCASE, attached_at")
      .all() as AnnexRow[];
    return rows.map((r) => this.toAnnex(r));
  }

  getById(id: string): Annex | null {
    const row = this.row(id);
    return row ? this.toAnnex(row) : null;
  }

  /**
   * What runs on an annex (FR12): its recipe instances, with their names in
   * `lang` when the box has it, and its modes. The last known while the link
   * is down; null for an annex that does not exist.
   */
  getAutomations(id: string, lang: string): AnnexAutomations | null {
    if (!this.row(id)) return null;
    return this.automations?.get(id, lang) ?? { recipeInstances: [], modes: [] };
  }

  /** The client of an annex, for the slices that read the box (B, D) or order it (C). */
  getClient(id: string): AnnexClient | undefined {
    return this.clients.get(id);
  }

  // ── Orders (FR11, slice C) ─────────────────────────────────

  /**
   * Sends an order on an annex's equipment to its box:
   * `POST /api/v1/equipments/<the box's id>/orders/<alias>` `{ value }`, the
   * alias and the value as Sowel received them. Never throws. The box's
   * refusal (400, 404, 502, a 503 other than `Busy`) comes back with its text,
   * as do an order whose turn came too late (not sent) and one sent but not
   * answered in time (its fate unknown). A link that is not connected, or lost
   * before the order left, or a revoked token is `Annex unreachable`, at once;
   * nothing is kept for later.
   */
  async sendOrder(equipmentId: string, alias: string, value: unknown): Promise<AnnexOrderResult> {
    const unreachable: AnnexOrderResult = {
      ok: false,
      error: ANNEX_UNREACHABLE,
      unreachable: true,
    };
    const target = this.mirror?.boxEquipmentId(equipmentId) ?? null;
    if (!target) {
      return { ok: false, error: "Equipment unknown to the annex", unreachable: false };
    }
    const client = this.clients.get(target.annexId);
    if (!client) return unreachable;
    const path = `/api/v1/equipments/${encodeURIComponent(target.remoteId)}/orders/${encodeURIComponent(alias)}`;
    try {
      const res = await client.sendOrder(path, value);
      if (res.status >= 200 && res.status < 300) {
        this.logger.debug(
          { annexId: target.annexId, equipmentId, alias },
          "Annex order accepted by the box",
        );
        return { ok: true };
      }
      // The box revoked the token: the annex turns detached (the client saw the 401).
      if (res.status === 401) return unreachable;
      const text = (res.body as { error?: unknown } | undefined)?.error;
      return {
        ok: false,
        error:
          typeof text === "string" && text.length > 0 ? text : `The annex answered ${res.status}`,
        unreachable: false,
      };
    } catch (err) {
      if (err instanceof AnnexOrderNoAnswerError) {
        return { ok: false, error: err.message, unreachable: false, noAnswer: true };
      }
      if (err instanceof AnnexOrderNotSentError) {
        return { ok: false, error: err.message, unreachable: false };
      }
      this.logger.debug(
        { err, annexId: target.annexId, equipmentId, alias },
        "Annex order not sent",
      );
      return unreachable;
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────

  /** Starts one client per annex. */
  start(): void {
    if (this.started) return;
    this.started = true;
    for (const row of this.db.prepare("SELECT * FROM annexes").all() as AnnexRow[]) {
      this.startClient(row);
    }
    this.logger.info({ count: this.clients.size }, "Annexes started");
  }

  /** Closes every socket and timer. */
  stop(): void {
    this.started = false;
    for (const client of this.clients.values()) client.stop();
    this.clients.clear();
    this.mirror?.stop();
    this.automations?.stop();
    this.updates.stop();
  }

  // ── Attach (FR2) ───────────────────────────────────────────

  /**
   * Pairs with the box and stores the annex. `created` is false when the box
   * was already an annex (the same `boxName`): that annex takes the new token
   * and address, and keeps everything else.
   */
  attach(input: AttachInput): Promise<{ annex: Annex; created: boolean }> {
    return this.serialised(() => this.attachNow(input));
  }

  private serialised<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writes.then(task, task);
    this.writes = next.catch(() => undefined);
    return next;
  }

  private async attachNow(input: AttachInput): Promise<{ annex: Annex; created: boolean }> {
    const address = normalizeAnnexAddress(input.address);
    if (!address) throw new AnnexError("Invalid address", 400);
    if (!/^\d{6}$/.test(input.code)) throw new AnnexError("Invalid pairing code", 400);
    const name = checkName(input.name);
    this.checkParentZone(input.parentZoneId);

    const paired = await pairWithBox(address, {
      code: input.code,
      name: linkName(this.settings.get("home.name")),
      url: linkUrl(input.sowelUrl),
    });

    const existing = this.db
      .prepare("SELECT * FROM annexes WHERE box_name = ?")
      .get(paired.boxName) as AnnexRow | undefined;
    if (existing) {
      this.db
        .prepare("UPDATE annexes SET address = ?, token = ?, version = ? WHERE id = ?")
        .run(address, paired.token, paired.version ?? existing.version, existing.id);
      this.restartClient(existing.id);
      const annex = this.getById(existing.id)!;
      this.eventBus.emit({ type: "annex.updated", annex });
      this.logger.info({ annexId: existing.id, boxName: paired.boxName }, "Annex attached again");
      return { annex, created: false };
    }

    const count = (this.db.prepare("SELECT COUNT(*) AS n FROM annexes").get() as { n: number }).n;
    if (count >= MAX_ANNEXES) {
      // The box now holds a token for a link Sowel will not keep: give it back.
      await this.giveBack(address, paired.token);
      throw new AnnexError(`Annex limit reached (${MAX_ANNEXES})`, 409);
    }

    const id = randomUUID();
    try {
      // The parent zone may have been deleted during the pairing.
      this.checkParentZone(input.parentZoneId);
      this.db
        .prepare(
          `INSERT INTO annexes (id, name, box_name, address, token, version, parent_zone_id, zone_id, attached_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        )
        .run(
          id,
          name,
          paired.boxName,
          address,
          paired.token,
          paired.version,
          input.parentZoneId,
          new Date().toISOString(),
        );
    } catch (err) {
      // Never leave the box holding a token Sowel did not keep.
      await this.giveBack(address, paired.token);
      throw err;
    }
    this.statuses.set(id, { status: "connecting", detail: null });
    const annex = this.getById(id)!;
    this.eventBus.emit({ type: "annex.created", annex });
    this.logger.info({ annexId: id, boxName: paired.boxName, address }, "Annex attached");
    if (this.started) this.startClient(this.row(id)!);
    return { annex: this.getById(id)!, created: true };
  }

  // ── Update ─────────────────────────────────────────────────

  update(id: string, input: UpdateInput): Annex {
    const row = this.row(id);
    if (!row) throw new AnnexError("Annex not found", 404);
    let address = row.address;
    if (input.address !== undefined) {
      const normalized = normalizeAnnexAddress(input.address);
      if (!normalized) throw new AnnexError("Invalid address", 400);
      address = normalized;
    }
    if (input.parentZoneId !== undefined) this.checkParentZone(input.parentZoneId);
    const name = input.name !== undefined ? checkName(input.name) : row.name;
    const parentZoneId = input.parentZoneId ?? row.parent_zone_id;
    // A new name renames the grafted zone, a new parent moves it (FR2): the
    // annex's own row and its zone change together.
    const zoneEvents = this.db.transaction(() => {
      this.db
        .prepare("UPDATE annexes SET name = ?, address = ?, parent_zone_id = ? WHERE id = ?")
        .run(name, address, parentZoneId, id);
      return this.mirror?.applyGraft(id) ?? [];
    })();
    for (const event of zoneEvents) this.eventBus.emit(event);
    if (address !== row.address) this.restartClient(id);
    const annex = this.getById(id)!;
    this.eventBus.emit({ type: "annex.updated", annex });
    this.logger.info({ annexId: id, addressChanged: address !== row.address }, "Annex updated");
    return annex;
  }

  // ── Removal (FR4) ──────────────────────────────────────────

  /** Removes the annex; the box is asked to revoke the token, best effort. */
  remove(id: string): Promise<void> {
    return this.serialised(() => this.removeNow(id));
  }

  private async removeNow(id: string): Promise<void> {
    const row = this.row(id);
    if (!row) throw new AnnexError("Annex not found", 404);
    // A box that revoked the token already (detached) would answer the
    // detach 401: it is not asked.
    const detached = this.statuses.get(id)?.status === "detached";
    const client = this.clients.get(id);
    client?.stop();
    this.clients.delete(id);
    this.mirror?.forget(id);
    this.automations?.forget(id);
    // The row goes first: nothing (an update, a status) can bring the annex
    // back while the box is asked to revoke the token. Its mirror (equipments,
    // zones, devices) goes with it, in the same transaction (FR4).
    let mirrorEvents: EngineEvent[];
    try {
      mirrorEvents = this.db.transaction(() => {
        const events = this.mirror?.deleteMirror(id) ?? [];
        this.db.prepare("DELETE FROM annexes WHERE id = ?").run(id);
        return events;
      })();
    } catch (err) {
      // Nothing was removed: the annex keeps its link.
      if (this.started) this.startClient(row);
      throw err;
    }
    this.statuses.delete(id);
    this.modes.delete(id);
    this.updates.forget(id);
    for (const event of mirrorEvents) this.eventBus.emit(event);
    this.eventBus.emit({ type: "annex.removed", annexId: id });
    this.logger.info({ annexId: id, boxName: row.box_name }, "Annex removed");
    if (detached) {
      this.logger.debug({ annexId: id }, "Annex was detached by the box: no token to give back");
      return;
    }
    await this.giveBack(row.address, row.token);
  }

  // ── Internals ──────────────────────────────────────────────

  private row(id: string): AnnexRow | undefined {
    return this.db.prepare("SELECT * FROM annexes WHERE id = ?").get(id) as AnnexRow | undefined;
  }

  private toAnnex(row: AnnexRow): Annex {
    const s = this.statuses.get(row.id) ?? { status: "connecting" as const, detail: null };
    return {
      id: row.id,
      name: row.name,
      boxName: row.box_name,
      address: row.address,
      version: row.version,
      parentZoneId: row.parent_zone_id,
      zoneId: row.zone_id,
      status: s.status,
      statusDetail: s.detail,
      boxMode: this.modes.get(row.id) ?? "normal",
      attachedAt: row.attached_at,
      retypedMeters: this.mirror?.retypedMeters(row.id) ?? [],
      updates: this.updates.get(row.id, row.version),
    };
  }

  /** The parent zone exists and is not an annex's own (FR2). */
  private checkParentZone(zoneId: string): void {
    if (!this.zones.getById(zoneId)) throw new AnnexError("Parent zone not found", 400);
    // Any zone an annex brought: its grafted zone and its rooms.
    const grafted =
      this.db.prepare("SELECT 1 FROM annexes WHERE zone_id = ?").get(zoneId) ??
      this.db.prepare("SELECT 1 FROM zones WHERE id = ? AND annex_id IS NOT NULL").get(zoneId);
    if (grafted) throw new AnnexError("The parent zone cannot be an annex's zone", 400);
  }

  /**
   * Asks the box to revoke a token (`DELETE /api/v1/system/sowel`); never
   * throws. One fetch of its own, outside any client's queue: on a removal
   * the card is already gone, and the stopped client's queue may hold reads
   * that each wait their 10 s.
   */
  private async giveBack(address: string, token: string): Promise<void> {
    if (this.isShadow()) {
      this.logger.warn({ address }, "Shadow mode: the box is not asked to revoke the token");
      return;
    }
    try {
      const res = await annexFetch(address, "DELETE", "/api/v1/system/sowel", token, {
        timeoutMs: DETACH_TIMEOUT_MS,
        once: true,
      });
      if (res.status === 401) {
        this.logger.debug({ address }, "The box no longer knew the token: nothing to give back");
      } else if (res.status >= 200 && res.status < 300) {
        this.logger.info({ address, status: res.status }, "Annex token given back to the box");
      } else {
        this.logger.warn(
          { address, status: res.status },
          "The box refused the detach; removed all the same",
        );
      }
    } catch (err) {
      this.logger.warn({ err, address }, "The box did not answer the detach; removed all the same");
    }
  }

  private startClient(row: AnnexRow): void {
    const id = row.id;
    if (!this.statuses.has(id)) this.statuses.set(id, { status: "connecting", detail: null });
    const client = this.makeClient(
      { id, address: row.address, token: row.token },
      {
        onStatus: (status, detail, version, mode) =>
          this.onClientStatus(id, status, detail, version, mode),
        onEvents: (events) => this.handleBoxEvents(id, events),
      },
    );
    this.clients.set(id, client);
    client.start();
  }

  private restartClient(id: string): void {
    const row = this.row(id);
    if (!row) return;
    this.setStatus(id, "connecting", null);
    const client = this.clients.get(id);
    if (client) client.restart(row.address, row.token);
    else if (this.started) this.startClient(row);
  }

  private onClientStatus(
    id: string,
    status: AnnexStatus,
    detail: string | null,
    version: string | null,
    mode: AnnexBoxMode,
  ): void {
    try {
      if (!this.clients.has(id)) return; // removed meanwhile
      let changed = false;
      if (version) {
        const row = this.row(id);
        if (row && row.version !== version) {
          this.db.prepare("UPDATE annexes SET version = ? WHERE id = ?").run(version, id);
          changed = true;
        }
      }
      // The mode is read with each connection's health; until the next one,
      // the last read stands (the card shows it only while connected).
      if (status === "connected" && (this.modes.get(id) ?? "normal") !== mode) {
        this.modes.set(id, mode);
        changed = true;
        const level = mode === "safe" ? "warn" : "info";
        this.logger[level]({ annexId: id, mode }, "Annex box mode changed");
      }
      if (changed) {
        const annex = this.getById(id);
        if (annex) this.eventBus.emit({ type: "annex.updated", annex });
      }
      this.setStatus(id, status, detail);
    } catch (err) {
      this.logger.error({ err, annexId: id }, "Annex status not recorded");
    }
  }

  private setStatus(id: string, status: AnnexStatus, detail: string | null): void {
    const before = this.statuses.get(id);
    if (before && before.status === status && before.detail === detail) return;
    this.statuses.set(id, { status, detail });
    this.eventBus.emit({ type: "annex.status.changed", annexId: id, status, statusDetail: detail });
    if (before?.status !== status) {
      // The reader first: a reconcile the mirror starts on `connected` ends by reading it.
      this.automations?.onStatus(id, status);
      this.mirror?.onStatus(id, status);
      this.updates.onStatus(id, status);
    }
    const level = status === "connected" || status === "connecting" ? "info" : "warn";
    this.logger[level]({ annexId: id, status, detail }, "Annex status changed");
  }

  /**
   * What the box streams: the mirror reads the devices', zones' and
   * equipments' events, the automations reader the recipes' and modes'.
   */
  private handleBoxEvents(id: string, events: Record<string, unknown>[]): void {
    this.logger.trace({ annexId: id, count: events.length }, "Annex events received");
    if (!this.clients.has(id)) return; // removed meanwhile
    this.mirror?.onEvents(id, events);
    try {
      this.automations?.onEvents(id, events);
    } catch (err) {
      this.logger.warn({ err, annexId: id }, "Annex recipe or mode events not applied");
    }
    this.updates.onEvents(id, events);
  }
}
