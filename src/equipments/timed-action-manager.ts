import type Database from "better-sqlite3";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { EquipmentWithDetails, OrderSource, TimedAction } from "../shared/types.js";
import type { DeviceManager } from "../devices/device-manager.js";
import type { IntegrationRegistry } from "../integrations/integration-registry.js";
import type { EquipmentManager, OrderResult } from "./equipment-manager.js";
import { gateSensors, knownGateState } from "./intent-handlers.js";
import { GATE_CLOSE_WINDOW_MS, valuesMatch } from "./order-confirmation-tracker.js";
import { mayRetry } from "./order-repeat.js";
import { isTimedCommandEligible, nextStep, resolveStep } from "../shared/timed-command.js";

// ============================================================
// Spec 174 — a timed action on an actuable equipment
//
// "Act now, revert after N minutes" had no expression in the engine, so every
// instance of it was a recipe holding its own clock: motion-light,
// state-trigger-light, delivery-gate. Three copies, three sets of cancellation
// rules, and the rules already disagreed.
//
// This manager owns the DEADLINE, and nothing else. The action itself is
// dispatched through `executeOrder` like any other order, so it inherits
// inversion (spec 154), value resolution (spec 150), delivery confirmation and
// its replay (spec 141) — none of which is re-implemented here. What is added
// is the one thing missing: something that remembers, across a restart, that
// the gate in the yard is open.
//
// The four rules the issue asked to be decided rather than discovered:
//
//   1. PERSISTED. The revert is a row, not a setTimeout. A deadline that
//      passed while the engine was down fires on the way back up — that outage
//      is the case the whole feature exists for.
//   2. A HAND-REVERT DISARMS. The mirror binding reporting the revert value
//      while a deadline stands means the user already did it. Firing later
//      would undo their own hand, and on a toggling command it would do worse:
//      re-open the gate they just closed.
//   3. A SECOND ARM REPLACES. "Open again", from somebody looking at a gate
//      that is already open, means "give me more time" — not "open twice". The
//      same action on an already-armed equipment moves the deadline and sends
//      nothing.
//   4. A FAILED DISPATCH ALARMS AND DISARMS. The engine cannot know whether
//      replaying a command is safe: a dedicated CLOSE is a no-op, a sequential
//      impulse re-opens what it just closed. Until an integration can declare
//      which it is, the honest move is to put a human in the loop rather than
//      guess. (Spec 141 still replays the orders it can confirm — that path is
//      unchanged and is not a blind retry.)
//
// #1698 — rule 4 is about an order whose outcome is unknown. An order whose
// integration is not connected is known NOT to have been sent: it is not even
// tried, the row stays, and the revert goes out once the integration connects.
// A command that toggles goes out late only if the gate has confirmed, since the
// outage, that it is still open: closed by hand meanwhile, it would be re-opened.
//
// #1713 — the ACTION may be the order nobody answered. It may have been carried
// out, so an absolute revert (OFF, CLOSE) is owed all the same: it does no harm
// to an equipment that never moved. A command that toggles would open a gate
// that never opened, and a contact read through an integration that no longer
// answers proves nothing: nothing is armed, and an alarm asks to check it.
// ============================================================

/** Shortest window worth persisting; below it, this is just an order. */
export const MIN_DURATION_MS = 10_000;
/** Longest window. A day is the limit of "temporary" for an opening. */
export const MAX_DURATION_MS = 24 * 3_600_000;

/** OrderSource channel identifying the reverts this manager dispatches. */
export const TIMED_ACTION_CHANNEL = "timed-action";

const ALARM_SOURCE = "timed-action";

const ALREADY_BACK = "already back when the deadline came";

/** How often a revert held back is looked at again. */
const HELD_RECHECK_MS = 2_000;
/** How long a revert may be held back before the user is told: a restart takes less. */
const HELD_ALARM_GRACE_MS = 60_000;

/** A revert past its deadline and not sent. In memory: a restart starts it again. */
interface HeldRevert {
  heldSince: number;
  /**
   * The last instant the equipment may have been moved without the engine
   * seeing it. Only a reading received since says where a gate is.
   */
  unseenUntil: number;
  /**
   * When every contact had reported since `unseenUntil`. That first report may
   * be an old one: Zigbee2MQTT repeats its cached states when it comes back.
   * What counts is the next, one gate travel later.
   */
  heardAt?: number;
  /** When that next report came. The gate may be moving: one more travel, then read it. */
  confirmedAt?: number;
  /** Heard open. Closed after that is a movement, which no cached state repeats. */
  heardOpen?: true;
  /** What the alarm standing for this revert says. */
  alarmed?: "disconnected" | "state_unknown";
}

type Verdict =
  | { kind: "send" }
  /** The equipment is already back: a toggle would undo that. */
  | { kind: "done" }
  /** Not sent for now. `settling`: the gate may still be travelling. */
  | { kind: "hold"; why: "disconnected" | "settling" | "state_unknown" }
  /** Nothing will ever say whether sending is safe. */
  | { kind: "give_up"; error: string };

/** SQLite dates have no milliseconds: compare a reading to a whole second. */
const wholeSecond = (ms: number): number => Math.floor(ms / 1000) * 1000;

function heldFromNow(): HeldRevert {
  const now = Date.now();
  return { heldSince: now, unseenUntil: wholeSecond(now) };
}

/** What was heard so far no longer says where the equipment is. */
function outOfSight(held: HeldRevert): void {
  held.unseenUntil = wholeSecond(Date.now());
  delete held.heardAt;
  delete held.confirmedAt;
  delete held.heardOpen;
}

interface TimedActionRow {
  equipment_id: string;
  alias: string;
  action_value: string;
  revert_value: string;
  expires_at: number;
  armed_at: number;
  armed_by: string | null;
  /** Spec 178 — the rung this window is on. 0 without a ladder. */
  step_index: number;
  /** Spec 178 — the length of the window as armed, so the rung can be
   *  re-resolved against a ladder that changed under it (FR-6). */
  duration_ms: number;
}

export interface ArmTimedActionInput {
  /** Order alias carrying both the action and the revert. */
  alias: string;
  /** Value dispatched now. */
  value: unknown;
  /** Value dispatched at the deadline. */
  revertValue: unknown;
  durationMs: number;
  /** Spec 178 — the ladder a further press walks up. Absent = extend in place. */
  durationStepsMs?: number[];
}

export class TimedActionError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "TimedActionError";
  }
}

export class TimedActionManager {
  private readonly db: Database.Database;
  private readonly eventBus: EventBus;
  private readonly equipmentManager: EquipmentManager;
  private readonly deviceManager: Pick<DeviceManager, "getById">;
  private readonly integrationRegistry: Pick<IntegrationRegistry, "getById">;
  private readonly logger: Logger;

  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** #1698 — by equipment, the reverts past their deadline that wait to be sent. */
  private readonly held = new Map<string, HeldRevert>();
  /** `equipmentId:alias` of the alarms standing; they end with the next good arm or revert. */
  private readonly failedAlarms = new Set<string>();
  /** The equipments whose action or revert is on its way, up to 65 s without an answer. */
  private readonly sending = new Set<string>();
  /**
   * #1713 — the equipments armed by an action that got no answer. In memory:
   * after a restart, the next press only asks for more time.
   */
  private readonly unanswered = new Set<string>();
  private readonly unsubscribes: (() => void)[] = [];
  private readonly stmts;
  private started = false;

  constructor(
    db: Database.Database,
    eventBus: EventBus,
    equipmentManager: EquipmentManager,
    deviceManager: Pick<DeviceManager, "getById">,
    integrationRegistry: Pick<IntegrationRegistry, "getById">,
    logger: Logger,
  ) {
    this.db = db;
    this.eventBus = eventBus;
    this.equipmentManager = equipmentManager;
    this.deviceManager = deviceManager;
    this.integrationRegistry = integrationRegistry;
    this.logger = logger.child({ module: "timed-action" });
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      upsert: this.db.prepare(
        `INSERT INTO timed_actions
           (equipment_id, alias, action_value, revert_value, expires_at, armed_at, armed_by,
            step_index, duration_ms)
         VALUES (@equipmentId, @alias, @actionValue, @revertValue, @expiresAt, @armedAt, @armedBy,
                 @stepIndex, @durationMs)
         ON CONFLICT(equipment_id) DO UPDATE SET
           alias = excluded.alias,
           action_value = excluded.action_value,
           revert_value = excluded.revert_value,
           expires_at = excluded.expires_at,
           armed_at = excluded.armed_at,
           armed_by = excluded.armed_by,
           step_index = excluded.step_index,
           duration_ms = excluded.duration_ms`,
      ),
      getOne: this.db.prepare(`SELECT * FROM timed_actions WHERE equipment_id = ?`),
      getAll: this.db.prepare(`SELECT * FROM timed_actions ORDER BY expires_at ASC`),
      remove: this.db.prepare(`DELETE FROM timed_actions WHERE equipment_id = ?`),
    };
  }

  // ── Lifecycle ────────────────────────────────────────────────

  /**
   * Rehydrate the deadlines the previous run left behind, then watch for the
   * hand-reverts that end them early.
   */
  start(): void {
    if (this.started) return;
    this.started = true;

    const rows = this.stmts.getAll.all() as TimedActionRow[];
    const now = Date.now();
    for (const row of rows) {
      if (!this.equipmentManager.getById(row.equipment_id)) {
        // The equipment went away while the engine was down and the cascade
        // did not run (a restore, a manual edit). Nothing to revert.
        this.stmts.remove.run(row.equipment_id);
        continue;
      }
      if (row.expires_at <= now) {
        this.logger.warn(
          { equipmentId: row.equipment_id, expiredBy: now - row.expires_at },
          "Timed action expired while the engine was down",
        );
        const reason = "expired while the engine was down";
        this.held.set(row.equipment_id, heldFromNow());
        void this.settle(row, reason);
        continue;
      }
      this.schedule(row);
      this.logger.info(
        { equipmentId: row.equipment_id, remainingMs: row.expires_at - now },
        "Timed action picked back up",
      );
    }

    this.unsubscribes.push(
      this.eventBus.onType("equipment.data.changed", (event) => {
        this.onDataChanged(event.equipmentId, event.alias, event.value);
      }),
      // Somebody else moves an equipment whose revert is held: what it reported
      // before that no longer says where it is.
      this.eventBus.onType("equipment.order.started", (event) => {
        const held = this.held.get(event.equipmentId);
        if (held) outOfSight(held);
      }),
      this.eventBus.onType("equipment.removed", (event) => {
        this.clearTimer(event.equipmentId);
        this.unanswered.delete(event.equipmentId);
        for (const key of [...this.failedAlarms]) {
          if (key.startsWith(`${event.equipmentId}:`)) this.resolveFailed(key);
        }
      }),
    );
  }

  stop(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.held.clear();
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes.length = 0;
    this.started = false;
  }

  // ── Reading ──────────────────────────────────────────────────

  /** The deadline standing on an equipment, for the API and the UI. */
  getFor(equipmentId: string): TimedAction | null {
    const row = this.stmts.getOne.get(equipmentId) as TimedActionRow | undefined;
    return row ? this.toView(row) : null;
  }

  /**
   * The view reads the ladder from the EQUIPMENT, not from the row: a ladder
   * edited while a window stands must take effect on the next press, which is
   * exactly what FR-6 re-resolves.
   */
  private toView(row: TimedActionRow): TimedAction {
    // Spec 178 — the rung and the next press's length are resolved here, once,
    // so no surface has to walk the ladder itself. Without a ladder the next
    // press extends by the configured duration (spec 174 rule 3), so the field
    // answers the same question either way and `null` means one thing only:
    // the next press gives the deadline up.
    const configured = this.equipmentManager.getById(row.equipment_id)?.timedCommand;
    const ladder = configured?.durationStepsMs ?? [];
    // May be `ladder.length` — past the top, which is what makes the next press
    // the way out. Kept whole for `nextStep`, and clamped before it is
    // published: "step 3 of 2" is a number no client can use.
    const resolved =
      ladder.length > 0 ? resolveStep(ladder, row.step_index, row.duration_ms) : row.step_index;
    // Without a ladder the next press extends (spec 174 rule 3), so this field
    // answers the same question either way and `null` keeps ONE meaning: the
    // next press gives the deadline up. A row written before migration 034
    // carries no length of its own, so it is reconstructed from the window
    // itself rather than reported as null, which would read as "gives up".
    const ownLength = row.duration_ms > 0 ? row.duration_ms : row.expires_at - row.armed_at;
    return {
      alias: row.alias,
      value: JSON.parse(row.action_value) as unknown,
      revertValue: JSON.parse(row.revert_value) as unknown,
      expiresAt: new Date(row.expires_at).toISOString(),
      armedAt: new Date(row.armed_at).toISOString(),
      ...(row.armed_by !== null ? { armedBy: row.armed_by } : {}),
      stepIndex: ladder.length > 0 ? Math.min(resolved, ladder.length - 1) : resolved,
      nextDurationMs:
        ladder.length > 0
          ? nextStep(ladder, resolved)
          : (configured?.durationMs ?? (ownLength > 0 ? ownLength : null)),
    };
  }

  // ── Arming ───────────────────────────────────────────────────

  /**
   * Act now, and owe a revert at the deadline.
   *
   * Rule 3: re-arming the same action on the same equipment moves the deadline
   * and sends nothing. Anything else — a different alias, a different value —
   * is a new intent and is dispatched.
   */
  /**
   * FR-13 — what the equipment's own configuration arms.
   *
   * A surface holding an equipment does not have to restate the three values
   * its configuration already carries; a caller that knows better still passes
   * them explicitly to `arm`.
   */
  async armConfigured(equipmentId: string, source?: OrderSource): Promise<TimedAction | null> {
    const equipment = this.equipmentManager.getById(equipmentId);
    if (!equipment) throw new TimedActionError("Equipment not found", 404);
    const configured = equipment.timedCommand;
    if (!configured) {
      // Told apart from "cannot be armed" on purpose: one is a configuration a
      // user can go and write, the other is an equipment that will never do it.
      throw new TimedActionError("No timed command configured on this equipment", 409);
    }
    return this.arm(
      equipmentId,
      {
        alias: configured.alias,
        value: configured.value,
        revertValue: configured.revertValue,
        durationMs: configured.durationMs,
        ...(configured.durationStepsMs !== undefined
          ? { durationStepsMs: configured.durationStepsMs }
          : {}),
      },
      source,
    );
  }

  /**
   * Spec 178 — returns `null` when the press walked off the top of the ladder:
   * the deadline is given up and NOTHING is dispatched, so the gate stays where
   * it is. That is a different intent from cancelling, which reverts.
   */
  async arm(
    equipmentId: string,
    input: ArmTimedActionInput,
    source?: OrderSource,
  ): Promise<TimedAction | null> {
    const equipment = this.equipmentManager.getById(equipmentId);
    if (!equipment) throw new TimedActionError("Equipment not found", 404);
    const outOfRange = (ms: number) => ms < MIN_DURATION_MS || ms > MAX_DURATION_MS;
    const rangeError = () =>
      new TimedActionError(
        `Duration must be between ${MIN_DURATION_MS / 1000}s and ${MAX_DURATION_MS / 3_600_000}h`,
      );
    if (outOfRange(input.durationMs)) throw rangeError();
    // Spec 178 — the ladder is bounds-checked HERE too, not only where it is
    // written. What this method schedules is a rung, not `durationMs`, and a
    // ladder can reach the row by a path the PUT route never saw: a backup
    // restored from another instance, a hand-edited column. Before this, a
    // `[500, 1000]` ladder armed a window that expired half a second later —
    // the gate opening and closing itself, with nothing to alarm on.
    if ((input.durationStepsMs ?? []).some(outOfRange)) throw rangeError();
    // Issue #1310 — the revert is stored now and sent at the deadline. Check
    // both values here: a revert the order would refuse later must not be
    // armed, or the equipment is left where the action put it.
    for (const v of [input.value, input.revertValue]) {
      try {
        this.equipmentManager.validateOrderValue(equipmentId, input.alias, v);
      } catch (err) {
        throw new TimedActionError(err instanceof Error ? err.message : String(err), 400);
      }
    }
    // FR-9b. The first draft refused an action and a revert carrying the same
    // value, reasoning that the deadline would send what is already there. True
    // of a dedicated ON/OFF pair, false of the hardware this feature exists for:
    // a sliding gate on a sequential impulse is opened and closed by the SAME
    // command, carrying no value at all. The refusal excluded the primary use
    // case, so what stands in its place is FR-11 — the equipment must carry the
    // order, and a state reading tied to it. Without that reading nothing can
    // tell the engine the user already reverted by hand (FR-4), so the deadline
    // would run to its end and act on an equipment that has moved since.
    const details = this.equipmentManager.getByIdWithDetails(equipmentId);
    if (!details || !isTimedCommandEligible(details, input.alias)) {
      throw new TimedActionError(
        `${equipment.name} cannot carry a timed "${input.alias}": it needs that order and a state reading tied to it`,
      );
    }

    const existing = this.stmts.getOne.get(equipmentId) as TimedActionRow | undefined;
    // After an action that got no answer, a press is a retry: sent again. Not on
    // a guarded equipment, whose tile asks no confirmation while a window runs.
    const retrying = this.unanswered.has(equipmentId) && !equipment.requireConfirmation;
    const extending =
      existing !== undefined &&
      existing.alias === input.alias &&
      valuesMatch(JSON.parse(existing.action_value), input.value) &&
      !retrying;

    // Spec 178 — a further press walks up the ladder, and past its top it gives
    // the deadline up. Only the WINDOW LENGTH changes here: spec 174 rule 3
    // still holds, so nothing is dispatched on any press but the first.
    const ladder = input.durationStepsMs ?? [];
    let stepIndex = 0;
    let durationMs = ladder.length > 0 ? ladder[0] : input.durationMs;

    if (extending && existing) {
      if (ladder.length > 0) {
        const current = resolveStep(ladder, existing.step_index, existing.duration_ms);
        const next = nextStep(ladder, current);
        if (next === null) {
          // FR-4. The top rung was already standing: this press is the way out.
          // Nothing is sent — the equipment stays where the first press put it.
          this.disarm(equipmentId, "the ladder was walked to its end");
          return null;
        }
        stepIndex = current + 1;
        durationMs = next;
      } else {
        // No ladder: spec 174 rule 3, extend by the configured duration.
        stepIndex = existing.step_index;
        durationMs = input.durationMs;
      }
    }

    let noAnswer: string | undefined;
    if (!extending) {
      // executeOrder throws on an unknown alias or a disabled equipment, which
      // is what should happen: nothing is persisted for an order that cannot go.
      const result = await this.send(equipmentId, input.alias, input.value, source);
      if (!result.success) {
        const error = result.error ?? "dispatch failed";
        if (!result.noAnswer) {
          throw new TimedActionError(`The action could not be sent: ${error}`, 502);
        }
        // Removed during the wait: there is nothing left to put back.
        if (!this.equipmentManager.getById(equipmentId)) throw new TimedActionError(error, 502);
        if (isToggle(details, input.alias, input.value, input.revertValue)) {
          this.raiseFailed(
            `${equipmentId}:${input.alias}`,
            `Timed action got no answer from ${equipment.name} (${input.alias}): it may have been carried out, and Sowel will not put it back. Check it`,
          );
          throw new TimedActionError(`${error}. It will not be put back, check it`, 502);
        }
        noAnswer = error;
      }
      if (noAnswer === undefined) this.unanswered.delete(equipmentId);
      else this.unanswered.add(equipmentId);
    }

    const now = Date.now();
    const row: TimedActionRow = {
      equipment_id: equipmentId,
      alias: input.alias,
      action_value: JSON.stringify(input.value ?? null),
      revert_value: JSON.stringify(input.revertValue ?? null),
      // FR-3 — counted from NOW, not from armedAt: the press answers "how much
      // longer from here", and a rung shorter than the elapsed time would
      // otherwise land in the past and fire at once.
      expires_at: now + durationMs,
      armed_at: extending && existing ? existing.armed_at : now,
      armed_by: source?.kind === "manual" ? source.userId : null,
      step_index: stepIndex,
      duration_ms: durationMs,
    };
    this.stmts.upsert.run({
      equipmentId: row.equipment_id,
      alias: row.alias,
      actionValue: row.action_value,
      revertValue: row.revert_value,
      expiresAt: row.expires_at,
      armedAt: row.armed_at,
      armedBy: row.armed_by,
      stepIndex: row.step_index,
      durationMs: row.duration_ms,
    });
    // More time for a held revert does not say where the gate is: the new
    // deadline asks its contacts as the old one did.
    const held = extending ? this.held.get(equipmentId) : undefined;
    this.schedule(row);
    if (held) {
      this.held.set(equipmentId, { heldSince: row.expires_at, unseenUntil: held.unseenUntil });
    }
    if (existing) this.resolveFailed(`${equipmentId}:${existing.alias}`);
    this.resolveFailed(`${equipmentId}:${input.alias}`);

    this.logger.info(
      {
        equipmentId,
        alias: input.alias,
        durationMs,
        stepIndex,
        extended: extending,
        ...(noAnswer !== undefined ? { noAnswer: true } : {}),
      },
      extending ? "Timed action extended" : "Timed action armed",
    );
    this.eventBus.emit({
      type: "equipment.timed_action.armed",
      equipmentId,
      equipmentName: equipment.name,
      orderAlias: input.alias,
      value: input.value,
      revertValue: input.revertValue,
      expiresAt: row.expires_at,
      extended: extending,
      ...(source !== undefined ? { source } : {}),
    });

    if (noAnswer !== undefined) {
      throw new TimedActionError(`${noAnswer}. It will be put back at the deadline`, 502);
    }
    return this.toView(row);
  }

  /** One order at a time: a press during the wait would be a second impulse. */
  private async send(
    equipmentId: string,
    alias: string,
    value: unknown,
    source: OrderSource | undefined,
  ): Promise<OrderResult> {
    this.refuseWhileSending(equipmentId);
    this.sending.add(equipmentId);
    try {
      return await this.equipmentManager.executeOrder(equipmentId, alias, value, source);
    } finally {
      this.sending.delete(equipmentId);
    }
  }

  private refuseWhileSending(equipmentId: string): void {
    if (this.sending.has(equipmentId)) {
      throw new TimedActionError("An order is already on its way: wait for its answer", 409);
    }
  }

  // ── Disarming ────────────────────────────────────────────────

  /** Drop the deadline without sending anything. */
  disarm(equipmentId: string, reason: string): boolean {
    const row = this.stmts.getOne.get(equipmentId) as TimedActionRow | undefined;
    if (!row) return false;
    this.clearTimer(equipmentId);
    this.stmts.remove.run(equipmentId);
    this.logger.info({ equipmentId, reason }, "Timed action disarmed");
    this.resolveFailed(`${equipmentId}:${row.alias}`);
    this.eventBus.emit({
      type: "equipment.timed_action.disarmed",
      equipmentId,
      equipmentName: this.equipmentManager.getById(equipmentId)?.name ?? equipmentId,
      orderAlias: row.alias,
      reason,
    });
    return true;
  }

  /**
   * Send the revert now and drop the deadline — the "I changed my mind" path.
   * Refused while the integration is not connected: the deadline stays, and
   * still puts the equipment back.
   */
  async revertNow(equipmentId: string, reason: string): Promise<boolean> {
    const row = this.stmts.getOne.get(equipmentId) as TimedActionRow | undefined;
    if (!row) return false;
    this.refuseWhileSending(equipmentId);
    // The user is asking and can see the equipment: judged as on time.
    const verdict = this.judge(row, undefined);
    if (verdict.kind === "hold") {
      throw new TimedActionError("The integration is not connected: nothing was sent", 503);
    }
    if (verdict.kind === "done") this.disarm(equipmentId, ALREADY_BACK);
    else await this.fire(row, reason);
    return true;
  }

  // ── Firing ───────────────────────────────────────────────────

  private schedule(row: TimedActionRow): void {
    this.clearTimer(row.equipment_id);
    const delay = Math.max(0, row.expires_at - Date.now());
    const timer = setTimeout(() => {
      this.timers.delete(row.equipment_id);
      void this.settle(row, "window elapsed");
    }, delay);
    timer.unref?.();
    this.timers.set(row.equipment_id, timer);
  }

  /** Ends the wait for the deadline, or the hold past it. */
  private clearTimer(equipmentId: string): void {
    this.held.delete(equipmentId);
    const timer = this.timers.get(equipmentId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(equipmentId);
    }
  }

  // ── At the deadline, and past it (#1698) ─────────────────────

  /** The deadline has come: send the revert, hold it back, or end the window. */
  private async settle(row: TimedActionRow, reason: string): Promise<void> {
    const equipmentId = row.equipment_id;
    // A new action is on its way: it replaces this window, or fails and leaves it.
    if (this.sending.has(equipmentId)) return this.lookAgain(row, reason);
    let verdict: Verdict;
    try {
      verdict = this.judge(row, this.held.get(equipmentId));
    } catch (err) {
      verdict = { kind: "give_up", error: err instanceof Error ? err.message : String(err) };
    }
    switch (verdict.kind) {
      case "send":
        return this.fire(row, reason);
      case "done":
        this.disarm(equipmentId, ALREADY_BACK);
        return;
      case "give_up":
        this.clearTimer(equipmentId);
        this.stmts.remove.run(equipmentId);
        this.fail(row, new Error(verdict.error));
        return;
      case "hold":
        this.hold(row, reason, verdict.why);
    }
  }

  /**
   * Whether the revert may go out. Decided BEFORE sending, from the state of the
   * integration: once an order has left, its outcome is unknown (rule 4).
   *
   * `held` is set when the deadline could not be honoured on time. The engine
   * was away, so a toggle then needs the gate to say where it is; an absolute
   * order (OFF, CLOSE) is safe whatever happened meanwhile.
   */
  private judge(row: TimedActionRow, held: HeldRevert | undefined): Verdict {
    const equipment = this.equipmentManager.getByIdWithDetails(row.equipment_id);
    if (!equipment) return { kind: "send" }; // refused by executeOrder, as any order
    const targets = equipment.orderBindings.filter((b) => b.alias === row.alias);
    // An annex's orders go through its own link and are never kept (spec 230).
    if (!equipment.annexId && !this.areConnected(targets)) {
      return { kind: "hold", why: "disconnected" };
    }
    const action = JSON.parse(row.action_value) as unknown;
    const revert = JSON.parse(row.revert_value) as unknown;
    if (!isToggle(equipment, row.alias, action, revert)) return { kind: "send" };

    const state =
      equipment.type === "gate"
        ? knownGateState(equipment, (id) => this.equipmentManager.isDeviceReachable(id))
        : null;
    if (!held) return { kind: state === "closed" ? "done" : "send" };

    const sensors =
      equipment.type === "gate" && !equipment.annexId ? gateSensors(equipment.dataBindings) : [];
    if (sensors.length === 0) {
      return {
        kind: "give_up",
        error: "the deadline was missed and nothing tells its position, check it",
      };
    }
    if (!this.areConnected(sensors)) return { kind: "hold", why: "disconnected" };
    // A device goes offline with its bridge, which repeats its cache on the way
    // back while the integration stays connected: start again from there.
    if (!sensors.every((s) => this.equipmentManager.isDeviceReachable(s.deviceId))) {
      outOfSight(held);
      return { kind: "hold", why: "state_unknown" };
    }

    const now = Date.now();
    const heardSince = (at: number): boolean =>
      sensors.every((s) => Date.parse(s.lastUpdated ?? "") >= at);
    if (held.heardAt === undefined) {
      if (heardSince(held.unseenUntil)) held.heardAt = wholeSecond(now);
    } else if (held.confirmedAt === undefined && heardSince(held.heardAt + GATE_CLOSE_WINDOW_MS)) {
      held.confirmedAt = now;
    }

    if (state === "closed" && (held.confirmedAt !== undefined || held.heardOpen)) {
      return { kind: "done" };
    }
    if (state === "open" && held.heardAt !== undefined) held.heardOpen = true;
    if (
      state === "open" &&
      held.confirmedAt !== undefined &&
      now - held.confirmedAt >= GATE_CLOSE_WINDOW_MS
    ) {
      return { kind: "send" };
    }

    // One travel for the first report, two for the next: a contact that repeats
    // itself every minute raises no alarm.
    const quietUntil =
      held.confirmedAt !== undefined
        ? held.confirmedAt + GATE_CLOSE_WINDOW_MS
        : held.heardAt !== undefined
          ? held.heardAt + 2 * GATE_CLOSE_WINDOW_MS
          : held.unseenUntil + GATE_CLOSE_WINDOW_MS;
    return { kind: "hold", why: now < quietUntil ? "settling" : "state_unknown" };
  }

  /** Whether the integration of every one of these devices is connected. */
  private areConnected(bindings: readonly { deviceId: string }[]): boolean {
    return bindings.every(({ deviceId }) => {
      const device = this.deviceManager.getById(deviceId);
      // Not a matter of connection: executeOrder skips or refuses these itself.
      if (!device || device.missingSince) return true;
      try {
        return this.integrationRegistry.getById(device.integrationId)?.getStatus() === "connected";
      } catch {
        return false;
      }
    });
  }

  /** Keep the row, look again shortly, and tell the user when it lasts. */
  private hold(
    row: TimedActionRow,
    reason: string,
    why: Extract<Verdict, { kind: "hold" }>["why"],
  ): void {
    const equipmentId = row.equipment_id;
    let held = this.held.get(equipmentId);
    if (!held) {
      held = heldFromNow();
      this.held.set(equipmentId, held);
      this.logger.warn({ equipmentId, alias: row.alias, why }, "Timed action revert held back");
    }
    if (why === "disconnected") outOfSight(held);

    // Said again once when the connection is back and the position is not: the
    // user has something else to do. Not the other way round, a link may flap.
    const news =
      held.alarmed === undefined || (held.alarmed === "disconnected" && why !== held.alarmed);
    if (why !== "settling" && news && Date.now() - held.heldSince >= HELD_ALARM_GRACE_MS) {
      held.alarmed = why;
      const name = this.equipmentManager.getById(equipmentId)?.name ?? equipmentId;
      this.raiseFailed(
        `${equipmentId}:${row.alias}`,
        why === "disconnected"
          ? `Timed action could not revert ${name} (${row.alias}) yet: its integration is not connected. Sowel tries again when it is`
          : `Timed action could not revert ${name} (${row.alias}) yet: its position is not confirmed since the outage. Sowel waits for its contact, check it`,
      );
    }

    this.lookAgain(row, reason);
  }

  private lookAgain(row: TimedActionRow, reason: string): void {
    const timer = setTimeout(() => {
      this.timers.delete(row.equipment_id);
      void this.settle(row, reason);
    }, HELD_RECHECK_MS);
    timer.unref?.();
    this.timers.set(row.equipment_id, timer);
  }

  /**
   * Dispatch the revert the engine owes.
   *
   * The row is dropped BEFORE the order goes out: the mirror binding is about
   * to report the revert value, and a row still standing would read that as a
   * hand-revert (rule 2) and log a disarm for something the engine did itself.
   */
  private async fire(row: TimedActionRow, reason: string): Promise<void> {
    const equipmentId = row.equipment_id;
    this.clearTimer(equipmentId);
    this.stmts.remove.run(equipmentId);

    const name = this.equipmentManager.getById(equipmentId)?.name ?? equipmentId;
    const revertValue = JSON.parse(row.revert_value) as unknown;
    const source: OrderSource = { kind: "external", channel: TIMED_ACTION_CHANNEL };

    try {
      const result = await this.send(equipmentId, row.alias, revertValue, source);
      if (!result.success) throw new Error(result.error ?? "dispatch failed");
      this.logger.info({ equipmentId, alias: row.alias, reason }, "Timed action reverted");
      this.resolveFailed(`${equipmentId}:${row.alias}`);
      this.eventBus.emit({
        type: "equipment.timed_action.reverted",
        equipmentId,
        equipmentName: name,
        orderAlias: row.alias,
        revertValue,
        reason,
      });
    } catch (err) {
      // Rule 4. The revert may have gone out, and the engine has no way to know
      // whether sending it again would put the equipment back or act on it a
      // second time. Alarm, and stop: a human decides.
      this.fail(row, err);
    }
  }

  /** The revert is given up: its row is gone, a human decides. */
  private fail(row: TimedActionRow, err: unknown): void {
    const equipmentId = row.equipment_id;
    const name = this.equipmentManager.getById(equipmentId)?.name ?? equipmentId;
    const message = err instanceof Error ? err.message : String(err);
    this.logger.error({ err, equipmentId, alias: row.alias }, "Timed action revert failed");
    this.eventBus.emit({
      type: "equipment.timed_action.failed",
      equipmentId,
      equipmentName: name,
      orderAlias: row.alias,
      revertValue: JSON.parse(row.revert_value) as unknown,
      error: message,
    });
    // Removed while the order was retried: nobody would ever end the alarm.
    if (!this.equipmentManager.getById(equipmentId)) return;
    this.raiseFailed(
      `${equipmentId}:${row.alias}`,
      `Timed action could not revert ${name} (${row.alias}): ${message}`,
    );
  }

  private raiseFailed(key: string, message: string): void {
    this.failedAlarms.add(key);
    this.eventBus.emit({
      type: "system.alarm.raised",
      alarmId: `timed-action-failed:${key}`,
      level: "warning",
      source: ALARM_SOURCE,
      message,
    });
  }

  private resolveFailed(key: string): void {
    if (!this.failedAlarms.delete(key)) return;
    this.eventBus.emit({
      type: "system.alarm.resolved",
      alarmId: `timed-action-failed:${key}`,
      source: ALARM_SOURCE,
      message: "Timed action is back in order",
    });
  }

  // ── Rule 2: somebody got there first ─────────────────────────

  private onDataChanged(equipmentId: string, alias: string, value: unknown): void {
    const row = this.stmts.getOne.get(equipmentId) as TimedActionRow | undefined;
    if (!row) return;
    // The mirror binding is the one that carries the order's own alias — the
    // same rule spec 141 confirms orders with. An equipment whose command has
    // no mirror (a gate's sequential impulse) simply never takes this path:
    // its state reading cannot say which of the two things the command did.
    if (alias !== row.alias) return;
    // #1713 — not a hand-revert before the action was seen: a plug that repeats
    // "off" has not carried it out yet, and may still do.
    if (this.unanswered.has(equipmentId)) {
      if (valuesMatch(JSON.parse(row.action_value), value)) this.unanswered.delete(equipmentId);
      return;
    }
    if (!valuesMatch(JSON.parse(row.revert_value), value)) return;
    this.disarm(equipmentId, "reverted by hand before the deadline");
  }
}

/**
 * Whether sending the revert twice would undo it: the revert is the same command
 * as the action, or an order that is never sent twice, like a gate impulse (the
 * shared rule of issue #1699).
 */
function isToggle(
  equipment: EquipmentWithDetails,
  alias: string,
  action: unknown,
  revert: unknown,
): boolean {
  if (valuesMatch(action, revert)) return true;
  return !mayRetry({
    equipmentType: equipment.type,
    bindings: equipment.orderBindings.filter((b) => b.alias === alias),
    value: revert,
  });
}
