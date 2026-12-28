/**
 * CapacityArbiter — spec 140.
 *
 * Single reader of the grid meter, arbitrating solar surplus between declared
 * flexible loads through reservation accounting: the release pass keys off the
 * SIGNED grid reading (`gridW − tolerances`) and the grant pass off the
 * live export plus each claim's own draw, so a drop in export
 * caused by its own grants never reads as "surplus gone" (the only honest
 * deficit signal is a real net import, per review decision 10).
 *
 * Spec 258: with a home battery, the export alone says nothing (the battery
 * holds it near zero). Every decision reads the balance `battery − grid` from
 * `arbiter-balance.ts`, on the load's side of the battery's rank. Without one
 * the balance IS the export.
 *
 * The user-facing "Surplus / déficit" figure (`availableSurplusW`, curve +
 * pill) is that signed balance `balanceW` (>0 surplus, <0 deficit)
 * — NOT a reservation-inflated total, which read as a phantom surplus equal to
 * production while importing (#563). The arbiter issues no orders in phase 1 — recipes act,
 * the arbiter decides — and everything it does lands in a bounded decision
 * journal ("why" first-class, FR-8).
 */

import { randomUUID } from "node:crypto";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { SettingsManager } from "../core/settings-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { ArbiterJournalStore } from "./arbiter-journal-store.js";
import type { ArbiterSurplusStore, SurplusSample } from "./arbiter-surplus-store.js";
import type { SunlightManager } from "../zones/sunlight-manager.js";
import {
  availableAt,
  balanceOf,
  engageToleranceW,
  excusedImportW,
  takeFrom,
  type ArbiterBalance,
  type BatterySide,
  type Headroom,
} from "./arbiter-balance.js";
import { buildLoadTimelines, sustainedAfter } from "./arbiter-timeline.js";
import { RETRY_CHANNEL } from "../equipments/order-confirmation-tracker.js";
import { findArbiterMeter } from "./household-inputs.js";
import {
  HOME_BATTERY_OFFLINE_GRACE_MS,
  readHomeBattery,
  type HomeBatteryReading,
} from "../shared/home-battery-contract.js";
import {
  arbiterOrder,
  findHomeBattery,
  isBelowHomeBattery,
  parseArbiterPriority,
  rankedLoads,
} from "../shared/home-battery-rank.js";
import { livePowerBindingOf } from "../shared/reading-freshness.js";
import type {
  ArbiterBatteryInfo,
  ArbiterDecision,
  ArbiterLoadInfo,
  ArbiterLoadState,
  ArbiterPublicState,
  ArbiterTimeline,
  ArbiterRunState,
  CapacityClaimHandle,
  CapacityClaimRequest,
  CapacityDenyReason,
  CapacityModulation,
  CapacityRevokeReason,
  CapacitySlack,
  EnergyLoadProfile,
  EngineEvent,
  OrderSource,
} from "../shared/types.js";

const SETTING_PREFIX = "energy.arbiter.";
const JOURNAL_CAP = 200;
// #543 — how far back start() scans the persisted journal for open unclaimed
// runs. The deepest timeline page ends 48h back (route depth cap), spans up
// to 12h, and getTimeline adds a 24h entering-state lookback — decisions up
// to 84h old can still paint a quarter.
const REHYDRATE_LOOKBACK_MS = (48 + 12 + 24) * 3_600_000;
const LIVE_DRAW_TAU_S = 30; // per-load EMA time constant
const LIVE_DRAW_FRESH_MS = 120_000; // tier-1 freshness window
const LEARN_SAMPLE_FLOOR = 0.25; // learner ignores samples below 25 % of nominal
const LEARN_MIN_SAMPLES = 3;
const LEARN_SAMPLE_CAP = 500;
const DIVERGENCE_RATIO = 0.3; // watts-divergence threshold vs declared nominal
// Below this, a load is not running: standby, a thermostat that has opened, a
// breaker left off. A fraction of the declared nominal, BOUNDED at both ends —
// unbounded, 10 % of a 5 kW load would read 400 W of real import as "idle" and
// hand the anti-cascade excuse away (review #733), while 10 % of a 100 W pump
// would never be reached. Used by the revoke watchdog, which must never accuse
// a load that draws nothing, and must never excuse one that still draws.
const IDLE_DRAW_RATIO = 0.1;
const IDLE_DRAW_FLOOR_W = 20;
const IDLE_DRAW_CEIL_W = 100;
// Spec 165 review — the status event coalesces on a 25 W-quantized surplus so
// it fires on a meaningful change, not on every meter sample. Dormancy is part
// of that same coalescing key, so it has to read the export through the SAME
// quantum: comparing the raw export to 0 flips `dormant` on the ±1 W jitter a
// battery home shows at night, which defeated the guard and made an open tab
// refetch (and flicker) on every sample.
const STATUS_QUANTUM_W = 25;
const quantizeW = (w: number): number => Math.round(w / STATUS_QUANTUM_W) * STATUS_QUANTUM_W;
const TICK_MS = 10_000;
// Spec 164 — how long a granted load's measured draw must contradict the state
// the ribbon is showing before the transition is journaled. Long enough that a
// thermostat cycling mid-run does not fill the journal, short enough to be
// visible at the ribbon's 15-min resolution.
const DRAW_CONFIRM_MS = 300_000;
// #1517 — the way back is quicker: a load that draws next to the words "not
// consuming" is a contradiction on screen, while the stop delay alone already
// bounds how often the pair can be journaled. Just over a minute, so a meter
// reporting once a minute has time for the second reading `restartConfirmed`
// asks for.
const DRAW_START_CONFIRM_MS = 75_000;
// Spec 270: a load that others were stopped for and that did not start has
// nothing stopped for it again before this long.
const HANDOVER_BACKOFF_MS = 30 * 60_000;
// Spec 270: the slowest usual reporting of a grid meter.
const METER_REPORT_S = 60;

interface ArbiterConfig {
  enabled: boolean;
  priority: string[];
  engageMarginW: number;
  engageHoldS: number;
  releaseHoldS: number;
  smoothingS: number;
  overrideTtlS: number;
  staleAfterS: number;
  divergenceConfirmS: number;
  /** Spec 185 — a raise waits for the target to hold this long. */
  modulationRaiseHoldS: number;
  /** Spec 185 — after a budget change, the meter and the load settle. */
  modulationSettleS: number;
  /** Spec 185 — journal coalescing for `budget-changed`. */
  budgetJournalStepW: number;
  budgetJournalMinS: number;
}

interface ClaimRecord {
  id: string;
  equipmentId: string;
  instanceId: string;
  watts: number;
  toleratedImportW: number;
  slack: CapacitySlack;
  note?: string;
  status: "pending" | "granted" | "denied" | "released";
  deniedReason?: CapacityDenyReason;
  grantedAt: number | null;
  engageSince: number | null;
  /** Spec 270: since when the surplus covers this claim, alone or with what the
   *  loads under it would free. Null when it does not. */
  coverableSince: number | null;
  divergenceJournaled: boolean;
  onGranted: () => void;
  onRevoked: (reason: CapacityRevokeReason) => void;
  /** Spec 185 — present only on a modulating claim; every branch that
   *  serves modulation tests it, so a binary claim takes the pre-185 path. */
  mod?: ModulationState;
}

/** Spec 185 — the runtime of a modulating claim. `watts` on the record is
 *  `range.minW`, so the binary engage/waiting/shortfall paths size it on the
 *  minimum without a branch of their own. */
interface ModulationState {
  range: CapacityModulation;
  onBudget?: (watts: number) => void;
  /** 0 while not granted. */
  budgetW: number;
  changedAt: number | null;
  /** Balance when the budget last moved down: a second decrease inside the
   *  settle window needs it to have worsened by a step (the meter EMA lags, so
   *  the first decrease has not shown yet). */
  balanceAtDecrease: number | null;
  raiseSince: number | null;
  journaledW: number | null;
  journaledAt: number | null;
}

/** Spec 258: the house's battery, as the arbiter reads it. */
interface BatteryState {
  equipmentId: string;
  /** Whether the owner turned its direction. */
  inverted: boolean;
  /** As of the last sample: at each report and each evaluation. */
  reading: HomeBatteryReading;
  /** Smoothed power, null while there is no fresh reading. */
  emaW: number | null;
  emaAt: number;
}

/** Spec 270: loads were stopped for a claim that has not started yet. */
interface Handover {
  claimId: string;
  equipmentId: string;
  /** The stopped loads, and what they drew. */
  stopped: string[];
  freedW: number;
  balanceAtStop: number;
  /** The freed watts are kept for the claim until then. */
  until: number;
}

interface RevokeWatchdog {
  equipmentId: string;
  at: number;
  expectedW: number;
  /** The balance at the revoke: the grid does not move when a battery absorbs
   *  the freed watts (spec 258). */
  balanceAtRevoke: number;
  /** Spec 185 — set on a budget-decrease watchdog (the claim stays granted). */
  budgetW?: number;
}

function isOnLike(value: unknown): boolean {
  return value === true || value === 1 || value === "on" || value === "ON";
}

function isOffLike(value: unknown): boolean {
  return value === false || value === 0 || value === "off" || value === "OFF";
}

/**
 * A genuine on/off STATE value, as opposed to a numeric measurement. Numbers
 * are deliberately excluded: a load's `current` / `voltage` / `power` binding
 * reading 0 (thermostat opened mid-run) must never be mistaken for a
 * wall-switch OFF (spec 140 review — the divergence detector must key off a
 * real state, not a value shape).
 */
function isBooleanState(value: unknown): boolean {
  return (
    value === true ||
    value === false ||
    value === "on" ||
    value === "ON" ||
    value === "off" ||
    value === "OFF"
  );
}

/** Spec 185 — a usable range: positive, ordered, finite. */
function isValidModulation(m: CapacityModulation): boolean {
  return (
    Number.isFinite(m.minW) &&
    Number.isFinite(m.maxW) &&
    Number.isFinite(m.stepW) &&
    m.minW > 0 &&
    m.maxW >= m.minW &&
    m.stepW > 0
  );
}

/** Spec 185 — a budget on the range's grid: minW + k·stepW, clamped. */
export function budgetOnGrid(m: CapacityModulation, watts: number): number {
  if (!(watts >= m.minW)) return m.minW;
  const steps = Math.floor((Math.min(watts, m.maxW) - m.minW) / m.stepW + 1e-9);
  return m.minW + steps * m.stepW;
}

/** Trimmed median: drop the top/bottom quarter, take the middle value. */
export function trimmedMedian(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const drop = Math.floor(sorted.length / 4);
  const kept = sorted.slice(drop, sorted.length - drop);
  return kept[Math.floor(kept.length / 2)];
}

export class CapacityArbiter {
  private logger: Logger;
  private eventBus: EventBus;
  private settings: SettingsManager;
  private equipments: EquipmentManager;

  private config: ArbiterConfig;
  private claims = new Map<string, ClaimRecord>(); // by claim id
  private journalEntries: ArbiterDecision[] = [];
  /** Spec 147 — optional persistence for the decision journal (history only,
   *  never the live control state). Undefined = in-memory only (pre-147). */
  private journalStore?: ArbiterJournalStore;
  /** Spec 148 — optional persistence for the signed surplus/deficit series. */
  private surplusStore?: ArbiterSurplusStore;
  /** Spec 165 — daylight source for the dormant flag (#577). Optional and
   *  read-only: a missing sun source never changes an arbitration decision,
   *  it only means the surface never reads as dormant. */
  private sunlight?: SunlightManager;

  // Meter
  private meterId: string | null = null;
  private meterAlias: string | null = null;
  private emaPowerW: number | null = null; // signed, +import / −export
  private lastMeterAt: number | null = null;

  /** Spec 258: the enabled home battery, null in a house without one. */
  private battery: BatteryState | null = null;
  /** The order the surplus is shared in: the user's list, completed with a
   *  battery (`arbiterOrder`). Read by every rank decision. */
  private order: string[];

  // Per-equipment runtime state
  private liveDraw = new Map<string, { ema: number; last: number; at: number }>();
  private lastRevokedAt = new Map<string, number>();
  private overridesUntil = new Map<string, number>();
  private unresponsiveUntil = new Map<string, number>();
  /** Spec 185 — a modulating load that did not follow a budget decrease: its
   *  excess over the budget is background until this time. */
  private budgetExcuseUntil = new Map<string, number>();
  private runSamples = new Map<string, number[]>();
  private unclaimedRunning = new Set<string>();
  private recipeWantsOn = new Map<string, boolean>();
  /** Last reported on/off STATE per profiled load, every class (#535). The
   *  confirm timing lives in `divergenceSince`, not here — this is only the
   *  current state to compare the grant expectation against, and the source
   *  of the `running` flag journaled on suspended/resumed. */
  private reportedOnOff = new Map<string, boolean>();
  /** When the current (grant-expectation vs reported-state) contradiction
   *  began — the confirm window is measured from here, NOT from the last
   *  state transition, so a load idle+OFF before it is granted does not read
   *  as "already diverged for minutes" the instant the grant lands. */
  private divergenceSince = new Map<string, number>();
  /** #958 — the observed run state a `wall-switch-on` suspension was armed by.
   *  A suspension answers an EVENT (someone flipped the switch), not a standing
   *  condition, so the same unchanged state must never arm a second one: the
   *  TTL would expire into an identical suspension, for ever, and the load
   *  could never be adopted back. Cleared when the load's own state changes. */
  private wallOnSuspendedWhile = new Map<string, boolean>();
  private recentComfortRevoke = new Map<string, { instanceId: string; at: number }>();
  /** Spec 164 — per granted load, the draw state the ribbon is CURRENTLY
   *  showing (true = consuming), and when the measurement started contradicting
   *  it. Absent = not observed: no grant, or no measurement seen yet. */
  private drawState = new Map<string, boolean>();
  private drawChangeSince = new Map<string, number>();
  /** Spec 166 — per granted load, what its claimant last declared about
   *  needing current. Consulted only when the load has no fresh measurement of
   *  its own; cleared with the draw state on every path out of a grant. */
  private declaredNeed = new Map<string, boolean>();
  /** Spec 166 — loads whose CURRENT draw state came from a declaration rather
   *  than from a measurement. The first fresh measurement to contradict one
   *  overturns it at once instead of serving the confirmation window. */
  private declarationDriven = new Set<string>();

  /** One release hold per side of the battery's rank (spec 258). Without a
   *  battery every load is "above". */
  private deficitSince: Record<BatterySide, number | null> = { above: null, below: null };
  private watchdogs: RevokeWatchdog[] = [];
  /** Spec 270: one at a time in the whole house. */
  private handover: Handover | null = null;
  /** Spec 270: by load, until when nothing is stopped for it. */
  private handoverBackoffUntil = new Map<string, number>();
  private lastStatus: {
    state: ArbiterRunState;
    availableSurplusW: number | null;
    dormant: boolean;
    /** #1262 — the claims serving their engage hold, and since when. */
    holding: string;
    /** Spec 258: what the roster shows of the battery, "" without one. */
    battery: string;
  } | null = null;
  /**
   * ~5 min samples of the signed grid surplus for the day-timeline curve
   * (FR-10). #563 — this holds balanceW (>0 surplus, <0 déficit), the true
   * balance, not the reservation availableW. The field keeps its `availableW`
   * name to match the persisted store / API shape.
   */
  private surplusSeries: SurplusSample[] = [];
  private lastSurplusSampleAt = 0;

  private tick: NodeJS.Timeout | null = null;
  /** #1262 — one pass at the earliest engage-hold deadline, so a covered
   *  claim is granted when its countdown reaches zero rather than at the next
   *  tick or meter sample. */
  private engageTimer: NodeJS.Timeout | null = null;
  private engageTimerAt: number | null = null;
  private unsubscribes: Array<() => void> = [];

  private readonly shadowMode: boolean;

  constructor(
    eventBus: EventBus,
    settings: SettingsManager,
    equipments: EquipmentManager,
    logger: Logger,
    shadowMode = false, // spec 124 — a shadow instance never arbitrates
    journalStore?: ArbiterJournalStore, // spec 147 — persist the decision journal
    surplusStore?: ArbiterSurplusStore, // spec 148 — persist the signed surplus series
    sunlight?: SunlightManager, // spec 165 — daylight for the dormant flag
  ) {
    this.eventBus = eventBus;
    this.settings = settings;
    this.equipments = equipments;
    this.logger = logger.child({ module: "capacity-arbiter" });
    this.shadowMode = shadowMode;
    this.journalStore = journalStore;
    this.surplusStore = surplusStore;
    this.sunlight = sunlight;
    this.config = this.readConfig();
    this.order = this.config.priority;
  }

  // ── Lifecycle ───────────────────────────────────────────────

  start(): void {
    // Spec 147 — restore the decision journal from persisted history (oldest
    // first, matching the ring) so it survives a restart. History only: live
    // control state (claims, suspensions, surplus) is still rebuilt from events.
    if (this.journalStore && this.journalEntries.length === 0) {
      const recent = this.journalStore.loadRecent(JOURNAL_CAP);
      this.journalEntries.push(...recent);
      if (recent.length > 0) {
        this.logger.info({ count: recent.length }, "Arbiter decision journal restored from store");
      }
    }
    this.rehydrateUnclaimedRuns();
    this.closeStaleClaimTails();
    this.resolveMeter();
    this.resolveBattery();
    this.unsubscribes.push(
      this.eventBus.onType("equipment.created", () => {
        try {
          this.resolveBattery();
        } catch (err) {
          this.logger.error({ err }, "Arbiter creation handler failed");
        }
      }),
      this.eventBus.onType("equipment.data.changed", (e) => {
        try {
          this.onDataChanged(e.equipmentId, e.alias, e.value);
        } catch (err) {
          this.logger.error({ err }, "Arbiter data handler failed");
        }
      }),
      this.eventBus.onType("equipment.order.executed", (e) => {
        // The steps of a composite order already reached here (#1122).
        if (e.composite) return;
        try {
          this.onOrderExecuted(e.equipmentId, e.value, e.source);
        } catch (err) {
          this.logger.error({ err }, "Arbiter order handler failed");
        }
      }),
      this.eventBus.onType("equipment.updated", (e) => {
        try {
          this.onEquipmentUpdated(e.equipment.id);
        } catch (err) {
          this.logger.error({ err }, "Arbiter update handler failed");
        }
      }),
      this.eventBus.onType("equipment.removed", (e) => {
        try {
          this.onEquipmentRemoved(e.equipmentId);
        } catch (err) {
          this.logger.error({ err }, "Arbiter removal handler failed");
        }
      }),
      this.eventBus.onType("settings.changed", (e) => {
        if (e.keys.some((k) => k.startsWith(SETTING_PREFIX))) this.onSettingsChanged();
      }),
    );
    this.tick = setInterval(() => {
      try {
        this.evaluate();
      } catch (err) {
        this.logger.error({ err }, "Arbiter evaluation failed");
      }
    }, TICK_MS);
    this.logger.info({ enabled: this.config.enabled }, "Capacity arbiter started");
  }

  stop(): void {
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
    this.clearEngageTimer();
    for (const u of this.unsubscribes) u();
    this.unsubscribes = [];
  }

  // ── Configuration ───────────────────────────────────────────

  private readConfig(): ArbiterConfig {
    const num = (key: string, fallback: number): number => {
      const raw = this.settings.get(SETTING_PREFIX + key);
      const n = raw !== undefined ? Number(raw) : NaN;
      return Number.isFinite(n) ? n : fallback;
    };
    const priority = parseArbiterPriority(this.settings.get(SETTING_PREFIX + "priority"));
    if (priority === null) {
      this.logger.warn("Invalid energy.arbiter.priority setting, using empty list");
    }
    return {
      enabled: !this.shadowMode && this.settings.get(SETTING_PREFIX + "enabled") === "true",
      priority: priority ?? [],
      engageMarginW: num("engageMarginW", 100),
      engageHoldS: num("engageHoldS", 120),
      releaseHoldS: num("releaseHoldS", 600),
      smoothingS: num("smoothingS", 60),
      overrideTtlS: num("overrideTtlS", 7200),
      staleAfterS: num("staleAfterS", 300),
      divergenceConfirmS: num("divergenceConfirmS", 60),
      modulationRaiseHoldS: num("modulationRaiseHoldS", 60),
      modulationSettleS: num("modulationSettleS", 90),
      budgetJournalStepW: num("budgetJournalStepW", 1000),
      budgetJournalMinS: num("budgetJournalMinS", 900),
    };
  }

  private onSettingsChanged(): void {
    const wasEnabled = this.config.enabled;
    this.config = this.readConfig();
    this.resolveMeter();
    this.resolveBattery();
    if (wasEnabled && !this.config.enabled) {
      this.revokeAll("disabled");
      this.resetHolds();
      // The battery is no longer followed: its average is void.
      if (this.battery) this.battery.emaW = null;
      this.emitStatus();
    }
    if (!wasEnabled && this.config.enabled) {
      this.logger.info("Capacity arbiter enabled");
      this.sampleBattery(Date.now());
      this.emitStatus();
    }
  }

  private resolveMeter(): void {
    const meter = findArbiterMeter(this.equipments, this.settings);
    const nextId = meter?.id ?? null;
    if (nextId !== this.meterId) {
      this.meterId = nextId;
      this.meterAlias = null;
      this.emaPowerW = null;
      this.lastMeterAt = null;
    }
    if (this.meterId) {
      // Derived again each time: the meter's `power` binding may appear after
      // boot (device discovered late, or a half-hour average bound first), and
      // a stale alias would leave the arbiter silently `degraded`.
      const bindings = this.equipments.getDataBindingsWithValues(this.meterId);
      this.meterAlias = livePowerBindingOf(bindings)?.alias ?? "power";
    }
  }

  /**
   * Spec 258: the enabled home battery, looked up when an equipment or a setting
   * changes. The balance changes meaning when one appears or goes: what was
   * measured before (holds, watchdog baselines) says nothing about after.
   */
  private resolveBattery(): void {
    const all = this.equipments.getAll();
    const found = findHomeBattery(all);
    const id = found?.id ?? null;
    const inverted = found?.invertDirection === true;
    // Without a battery the order is the user's list, as it always was: a load
    // it does not hold has no rank of its own.
    this.order =
      id === null ? this.config.priority : arbiterOrder(this.config.priority, rankedLoads(all), id);
    if (
      id !== (this.battery?.equipmentId ?? null) ||
      inverted !== (this.battery?.inverted ?? false)
    ) {
      this.battery =
        id === null
          ? null
          : {
              equipmentId: id,
              inverted,
              reading: readHomeBattery(null, Date.now()),
              emaW: null,
              emaAt: 0,
            };
      this.resetHolds();
      this.logger.info({ equipmentId: id }, "Arbiter home battery changed");
    }
    this.readBattery(Date.now());
  }

  /** Read the battery's last reported values, without advancing the average. */
  private readBattery(now: number): void {
    const b = this.battery;
    if (!b) return;
    const dataBindings = this.equipments.getDataBindingsWithValues(b.equipmentId);
    b.reading = readHomeBattery({ dataBindings }, now, HOME_BATTERY_OFFLINE_GRACE_MS, true);
  }

  /**
   * Advance the battery's average with its last fresh reading, on each report AND
   * at each evaluation: the battery and the grid do not report together, and an
   * average that waits for the next report would keep a charge that has stopped.
   */
  private sampleBattery(now: number): void {
    const b = this.battery;
    if (!b) return;
    this.readBattery(now);
    if (!b.reading.fresh) {
      b.emaW = null;
      return;
    }
    const value = b.reading.powerW as number;
    if (b.emaW === null) {
      b.emaW = value;
    } else {
      const dt = Math.max(0, (now - b.emaAt) / 1000);
      b.emaW += (1 - Math.exp(-dt / Math.max(1, this.config.smoothingS))) * (value - b.emaW);
    }
    b.emaAt = now;
  }

  /** Drop every hold and baseline built on readings that no longer continue. */
  private resetHolds(): void {
    this.deficitSince = { above: null, below: null };
    // Drop watchdogs: their `at` would otherwise freeze through the outage
    // and fire a spurious `revoke-not-honored` the instant data returns
    // (review #9). A stale meter revoked everything anyway.
    this.watchdogs = [];
    // #1262 — a hold proves the surplus lasted; through an outage nothing
    // does. Left armed, the roster froze at 0:00 for the whole outage and
    // the first sample back granted at once on a pre-outage surplus.
    for (const c of this.claims.values()) {
      if (c.status !== "pending") continue;
      c.engageSince = null;
      c.coverableSince = null;
    }
    this.endHandover("readings lost");
    this.clearEngageTimer();
  }

  /** Which side of the battery's rank a load is on, "above" without one. */
  private sideOf(equipmentId: string): BatterySide {
    if (!this.battery) return "above";
    return isBelowHomeBattery(this.order, this.battery.equipmentId, equipmentId)
      ? "below"
      : "above";
  }

  /**
   * Spec 140 review #3 — an admin turning OFF an equipment's energy profile
   * while it holds a grant must release it; otherwise the arbiter keeps
   * reserving capacity for a load that is no longer flexible. `equipment.updated`
   * is also where a late-appearing meter binding is picked up (resolveMeter).
   */
  private onEquipmentUpdated(equipmentId: string): void {
    this.resolveMeter();
    this.resolveBattery();
    if (!this.profileOf(equipmentId)) {
      for (const claim of [...this.claims.values()]) {
        if (claim.equipmentId !== equipmentId) continue;
        if (claim.status === "granted") this.revoke(claim, "disabled");
        this.claims.delete(claim.id);
      }
    }
  }

  // ── Event handlers ──────────────────────────────────────────

  private onDataChanged(equipmentId: string, alias: string, value: unknown): void {
    const now = Date.now();

    // Meter sample → signed EMA (time-aware alpha).
    if (equipmentId === this.meterId && alias === this.meterAlias) {
      if (typeof value === "number" && Number.isFinite(value)) {
        if (this.emaPowerW === null || this.lastMeterAt === null) {
          this.emaPowerW = value;
        } else {
          const dt = Math.max(0.001, (now - this.lastMeterAt) / 1000);
          const alpha = 1 - Math.exp(-dt / Math.max(1, this.config.smoothingS));
          this.emaPowerW += alpha * (value - this.emaPowerW);
        }
        this.lastMeterAt = now;
        this.evaluate();
      }
      return;
    }

    if (this.battery && equipmentId === this.battery.equipmentId) {
      if (!this.config.enabled) return; // the public state reads it when asked
      const known = this.battery.reading.alias;
      if (known === null || alias === known) this.sampleBattery(now);
      return;
    }

    if (!this.config.enabled) return;
    const profile = this.profileOf(equipmentId);
    if (!profile) return;

    // Profiled load's own power binding → tier-1 live draw + learner samples.
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      this.isPowerAlias(equipmentId, alias)
    ) {
      const prev = this.liveDraw.get(equipmentId);
      if (!prev) {
        this.liveDraw.set(equipmentId, { ema: value, last: value, at: now });
      } else {
        const dt = Math.max(0.001, (now - prev.at) / 1000);
        const alpha = 1 - Math.exp(-dt / LIVE_DRAW_TAU_S);
        this.liveDraw.set(equipmentId, {
          ema: prev.ema + alpha * (value - prev.ema),
          last: value,
          at: now,
        });
      }
      const granted = this.grantedClaimFor(equipmentId);
      // Spec 185 — a modulating load draws what its budget says: a median of
      // that is not a rating, and would feed the roster and watts-divergence.
      const running =
        (granted !== undefined && !granted.mod) || this.unclaimedRunning.has(equipmentId);
      // Sub-threshold samples are excluded (review decision 17): a thermostatic
      // load cycling to zero must not teach the learner its off periods.
      if (running && value >= profile.nominalPowerW * LEARN_SAMPLE_FLOOR) {
        const samples = this.runSamples.get(equipmentId) ?? [];
        if (samples.length < LEARN_SAMPLE_CAP) samples.push(value);
        this.runSamples.set(equipmentId, samples);
      }
      return;
    }

    // Reported on/off state, tracked for EVERY profiled load (#535 review):
    // comfort loads (the PAC) stop on their own regulation too, and that state
    // report is the only signal the arbiter gets — no order is emitted. The
    // wall-switch divergence REACTION (FR-6) stays deferrable-only in
    // checkStateDivergence; only the observation is class-wide. Two gates keep
    // the observation honest: `isBooleanState` accepts boolean / "on"|"off"
    // strings and rejects numbers (measurement bindings report numeric 0 when
    // a thermostat opens mid-run, which must NOT read as a wall-switch OFF),
    // and `isStateAlias` pins the equipment's actual state binding (a load can
    // expose other boolean aliases — window detection, child lock — that must
    // not be read as its run state).
    if (isBooleanState(value) && this.isStateAlias(equipmentId, alias)) {
      const on = isOnLike(value);
      // #958 — a genuine change of state re-arms the wall detector: whatever it
      // suspended for last time is over, this is a new event.
      if (this.reportedOnOff.get(equipmentId) !== on) {
        this.wallOnSuspendedWhile.delete(equipmentId);
      }
      this.reportedOnOff.set(equipmentId, on);
      // Closed on the FIRST OFF report, no confirm window (decision): a
      // boolean state report is authoritative, unlike a power reading — and
      // keeping the span open was exactly issue #535. A stale retained OFF
      // replayed on reconnect closes the span early; the next recipe ON
      // order simply opens a fresh unclaimed run.
      if (!on) this.endUnclaimedRun(equipmentId);
    }
  }

  private onOrderExecuted(
    equipmentId: string,
    value: unknown,
    source: OrderSource | undefined,
  ): void {
    if (!this.config.enabled) return;
    const profile = this.profileOf(equipmentId);
    if (!profile) return;
    const now = Date.now();

    // A human (manual/button) or an external system taking control backs the
    // arbiter off for overrideTtlS so it does not fight them. The delivery-retry
    // channel is excluded: that is the order-confirmation tracker re-sending
    // Sowel's OWN last unconfirmed order after a device reconnect (typically a
    // recipe order), not a person — counting it as a manual override spuriously
    // suspended flexible loads on flaky links (#420).
    // An unclaimed run ends on ANY observed OFF order, whatever its source:
    // only the recipe branch used to close it, so a manual OFF (which returns
    // through the suspend path below) left the load painted "on outside
    // arbitration" on the timeline indefinitely (#535).
    if (isOffLike(value)) this.endUnclaimedRun(equipmentId);

    if (
      source?.kind === "manual" ||
      source?.kind === "button" ||
      (source?.kind === "external" && source.channel !== RETRY_CHANNEL)
    ) {
      // The order value tells the resulting on/off state; an order that is
      // neither (e.g. a setpoint) falls back to the last observed state.
      const running = isOnLike(value)
        ? true
        : isOffLike(value)
          ? false
          : this.observedRunning(equipmentId);
      this.suspend(equipmentId, "user-order", running);
      return;
    }

    if (source?.kind === "recipe") {
      if (isOnLike(value)) this.recipeWantsOn.set(equipmentId, true);
      if (isOffLike(value)) this.recipeWantsOn.set(equipmentId, false);

      // comfort-off-after-revoke (FR-9): the claiming recipe switches a
      // comfort-class equipment OFF right after losing its grant.
      const recent = this.recentComfortRevoke.get(equipmentId);
      if (
        profile.class === "comfort" &&
        isOffLike(value) &&
        recent &&
        recent.instanceId === source.instanceId &&
        now - recent.at <= this.config.releaseHoldS * 1000
      ) {
        this.journal({
          kind: "comfort-off-after-revoke",
          equipmentId,
          reason: "recipe switched a comfort load off on revocation",
        });
      }

      // unclaimed-run (FR-9, author rule 5): a recipe runs a profiled load
      // with no grant — legitimate must-run fallback, journaled once.
      if (isOnLike(value) && !this.grantedClaimFor(equipmentId)) {
        this.onTakenBack(equipmentId);
        if (!this.unclaimedRunning.has(equipmentId)) {
          this.unclaimedRunning.add(equipmentId);
          this.journal({
            kind: "unclaimed-run",
            equipmentId,
            reason: "recipe-driven run outside arbitration",
          });
        }
      }
      // The unclaimed-run END is handled above for orders of every source, not
      // just recipes (#535).
    }
  }

  /**
   * Rebuild the open unclaimed runs from the persisted journal (#543): the
   * Set is live control state and starts empty after a restart, so without
   * this the first observed OFF early-returns in endUnclaimedRun and the
   * matching `unclaimed-run-ended` is never journaled — the timeline keeps
   * painting the load "unmanaged" until its next full run cycle.
   *
   * Scans the store, not the in-memory ring: the ring is capped at
   * JOURNAL_CAP entries and a chatty journal can evict the opening entry
   * while the timeline (which reads the store directly) still paints it.
   * Journals nothing — it only refills the Set.
   */
  private rehydrateUnclaimedRuns(): void {
    const now = Date.now();
    // Accepted degradation: range() returns [] on a DB error (it never
    // throws), and the ring is NOT used as a fallback then — it may hold
    // entries older than the lookback, which must not rehydrate.
    const decisions =
      this.journalStore?.range(
        new Date(now - REHYDRATE_LOOKBACK_MS).toISOString(),
        new Date(now).toISOString(),
      ) ?? this.journalEntries;
    const open = new Set<string>();
    for (const d of decisions) {
      if (!d.equipmentId) continue;
      switch (d.kind) {
        case "unclaimed-run":
          open.add(d.equipmentId);
          break;
        case "unclaimed-run-ended":
          open.delete(d.equipmentId);
          break;
        // Deliberate divergence from live semantics (grant() leaves the Set
        // untouched): after a `granted` the timeline paints the load as
        // managed anyway, and a stale open flag would only suppress the
        // journaling of its next genuine unclaimed run.
        case "granted":
          open.delete(d.equipmentId);
          break;
        // An OFF-triggered suspension left the load stopped (#536). Rows
        // written before v1.48.1 carry it WITHOUT a preceding
        // `unclaimed-run-ended` — without this case the scan would rehydrate
        // a load that is known off.
        case "suspended":
          if (d.running === false) open.delete(d.equipmentId);
          break;
        // Same reasoning for a TTL/manual resume observed with the load OFF:
        // the timeline already paints it idle, so a stale open flag would
        // only suppress the journaling of the next genuine unclaimed run.
        // #1154 — and a resume observed with the load ON reopens it: rows
        // written before the fix carry no `unclaimed-run` after the hand-back.
        case "resumed":
          if (d.running === true) open.add(d.equipmentId);
          else if (d.running === false) open.delete(d.equipmentId);
          break;
        default:
          break;
      }
    }
    for (const id of open) {
      // Deleted since the entry was journaled — mirror forgetEquipment.
      if (!this.equipments.getById(id)) continue;
      this.unclaimedRunning.add(id);
    }
    if (this.unclaimedRunning.size > 0) {
      this.logger.info(
        { count: this.unclaimedRunning.size },
        "Open unclaimed runs rehydrated from journal",
      );
    }
  }

  /**
   * #604 — close a phantom claim span left open by a restart. Live claim state
   * is rebuilt from scratch on startup (not persisted), so a grant/pending claim
   * that was live at shutdown has no closing event in the journal: the timeline
   * replay would paint its `granted`/`granted-idle`/`pending` state forward to
   * now. For every equipment whose last *sustained* journal state is
   * granted/granted-idle/pending yet has no live claim, journal a `reset`
   * (stamped now, i.e. the restart boundary) so
   * the span closes there instead of running to the present. Runs after
   * `rehydrateUnclaimedRuns` so `unmanaged` runs are owned by that scan, not
   * this one (we only touch claim-derived states).
   */
  private closeStaleClaimTails(): void {
    const lastState = new Map<string, ReturnType<typeof sustainedAfter>>();
    for (const d of this.journalEntries) {
      if (!d.equipmentId) continue;
      const s = sustainedAfter(d.kind, d.running);
      if (s) lastState.set(d.equipmentId, s);
    }
    let closed = 0;
    for (const [equipmentId, state] of lastState) {
      // Spec 164 — `granted-idle` is a grant too (a tail ending on a
      // `draw-stopped`), so it needs the same closing `reset`: left out, the
      // ribbon would paint the muted green forward to now for ever and
      // `grantedS` would bill the whole gap.
      if (state !== "granted" && state !== "granted-idle" && state !== "pending") continue;
      // A live claim (rebuilt by a recipe that already re-claimed) means the tail
      // is genuine — leave it. At startup this is normally empty.
      if (this.grantedClaimFor(equipmentId) || this.pendingClaimFor(equipmentId)) continue;
      if (!this.equipments.getById(equipmentId)) continue; // deleted since
      this.journal({ kind: "reset", equipmentId, reason: "engine restart" });
      closed += 1;
    }
    if (closed > 0) {
      this.logger.info({ count: closed }, "Stale arbiter claim tails closed on startup");
    }
  }

  /**
   * Close an unclaimed run (#535): journaled so the run reads as a span on the
   * timeline — without an end the lane could only ever show where it started,
   * which says nothing about how long the load held power outside arbitration.
   * Called on any observed OFF: an order from any source, or a reported OFF
   * state (a load stopping on its own regulation never emits an order).
   */
  private endUnclaimedRun(equipmentId: string): void {
    if (!this.unclaimedRunning.has(equipmentId)) return;
    this.unclaimedRunning.delete(equipmentId);
    this.journal({
      kind: "unclaimed-run-ended",
      equipmentId,
      reason: "run outside arbitration finished",
    });
    this.finishLearnerRun(equipmentId);
    // #584 — the unclaimed run overlaid the lane as "unmanaged"; its end resets
    // the sustained state to "idle" in buildLoadTimelines. If a pending surplus
    // claim is still held underneath (e.g. the pump kept claiming surplus while
    // it ran on an off-peak slot), re-open its "waiting" span so the timeline
    // keeps showing the load waiting for surplus instead of falsely idle.
    const pending = this.pendingClaimFor(equipmentId);
    if (pending) {
      this.journal({ kind: "waiting", equipmentId, watts: pending.watts });
    }
  }

  /**
   * #1154 — a load handed back while it is still running, with no grant, IS
   * running outside arbitration: the ribbon already paints it so from the
   * `resumed{running:true}` entry. Left out of the live set, the roster read
   * it "at rest", and its OFF early-returned in endUnclaimedRun, so the span
   * never closed. Shared by the TTL expiry and the manual resume.
   */
  private adoptRunningOnResume(equipmentId: string, running: boolean | undefined): void {
    if (running !== true || this.grantedClaimFor(equipmentId) !== undefined) return;
    if (this.unclaimedRunning.has(equipmentId)) return;
    this.unclaimedRunning.add(equipmentId);
    this.journal({ kind: "unclaimed-run", equipmentId, reason: "running outside arbitration" });
  }

  /**
   * Best-effort on/off state of a load as the arbiter knows it (#535): a
   * granted claim or an unclaimed run means ON; otherwise the last reported
   * boolean state (undefined if never seen).
   */
  private observedRunning(equipmentId: string): boolean | undefined {
    if (this.grantedClaimFor(equipmentId) !== undefined) return true;
    if (this.unclaimedRunning.has(equipmentId)) return true;
    return this.reportedOnOff.get(equipmentId);
  }

  private onEquipmentRemoved(equipmentId: string): void {
    for (const claim of [...this.claims.values()]) {
      if (claim.equipmentId !== equipmentId) continue;
      if (claim.status === "granted") this.revoke(claim, "disabled");
      this.claims.delete(claim.id);
    }
    this.forgetEquipment(equipmentId);
    if (equipmentId === this.meterId) this.resolveMeter();
    // Whatever it was: the battery itself, or the charger it stands before.
    this.resolveBattery();
  }

  /** Drop all per-equipment runtime state (review #5 — otherwise these maps
   *  grow unbounded over the process lifetime and could mis-inform logic if a
   *  UUID is ever reused). */
  private forgetEquipment(equipmentId: string): void {
    this.liveDraw.delete(equipmentId);
    this.lastRevokedAt.delete(equipmentId);
    this.overridesUntil.delete(equipmentId);
    this.unresponsiveUntil.delete(equipmentId);
    this.budgetExcuseUntil.delete(equipmentId);
    this.runSamples.delete(equipmentId);
    this.unclaimedRunning.delete(equipmentId);
    this.recipeWantsOn.delete(equipmentId);
    this.reportedOnOff.delete(equipmentId);
    this.divergenceSince.delete(equipmentId);
    this.wallOnSuspendedWhile.delete(equipmentId);
    this.recentComfortRevoke.delete(equipmentId);
    this.handoverBackoffUntil.delete(equipmentId);
    this.clearDrawState(equipmentId);
  }

  // ── Claim API (recipe-manager + tests) ──────────────────────

  claim(instanceId: string, req: CapacityClaimRequest): CapacityClaimHandle {
    const denied = (reason: CapacityDenyReason): CapacityClaimHandle => {
      this.journal({ kind: "denied", equipmentId: req.equipmentId, reason });
      this.emitEvent({
        type: "energy.capacity.denied",
        equipmentId: req.equipmentId,
        instanceId,
        reason,
      });
      return {
        id: randomUUID(),
        status: () => "denied",
        deniedReason: reason,
        release: () => {},
        reportNeed: () => {},
        budgetW: () => null,
      };
    };

    if (!this.config.enabled) return denied("arbiter-disabled");
    if (req.modulation !== undefined && !isValidModulation(req.modulation)) {
      return denied("invalid-modulation");
    }
    const profile = this.profileOf(req.equipmentId);
    if (!profile) return denied("not-profiled");
    if (this.isSuspended(req.equipmentId)) return denied("override-active");
    for (const other of this.claims.values()) {
      if (
        other.equipmentId === req.equipmentId &&
        (other.status === "pending" || other.status === "granted")
      ) {
        return denied("equipment-already-claimed");
      }
    }

    const record: ClaimRecord = {
      id: randomUUID(),
      equipmentId: req.equipmentId,
      instanceId,
      watts: req.watts ?? profile.nominalPowerW,
      // #550 — the tolerance is a property of the load: the claim may override
      // it, but the equipment's energyProfile is the default source of truth
      // (mirrors how `watts` falls back to nominalPowerW above).
      toleratedImportW: Math.max(0, req.toleratedImportW ?? profile.toleratedImportW ?? 0),
      slack: req.slack ?? "none",
      note: req.note,
      status: "pending",
      grantedAt: null,
      engageSince: null,
      coverableSince: null,
      divergenceJournaled: false,
      onGranted: req.onGranted,
      onRevoked: req.onRevoked,
    };
    if (req.modulation) {
      // Spec 185 — sized on the minimum for every binary-shaped path.
      record.watts = req.modulation.minW;
      record.mod = {
        range: { ...req.modulation },
        onBudget: req.onBudget,
        budgetW: 0,
        changedAt: null,
        balanceAtDecrease: null,
        raiseSince: null,
        journaledW: null,
        journaledAt: null,
      };
    }
    this.claims.set(record.id, record);
    this.evaluate();

    // #561 — a claim still pending after the first evaluation is waiting for
    // surplus. Journal it once so the timeline can paint a "pending" span (and
    // the roster's read model reflects a live claim). A claim granted straight
    // away by the evaluate above already journaled `granted` and is skipped.
    if (record.status === "pending") {
      this.journal({ kind: "waiting", equipmentId: record.equipmentId, watts: record.watts });
    }

    return {
      id: record.id,
      status: () => record.status,
      release: () => this.release(record),
      // Spec 166 — only a granted claim describes a load that is drawing (or
      // not). A declaration on a pending or released claim says nothing the
      // surface could render, and must not linger to be picked up by a later
      // grant, so it is dropped rather than stored.
      reportNeed: (need: boolean) => {
        if (record.status !== "granted") return;
        this.declaredNeed.set(record.equipmentId, need);
      },
      budgetW: () => (record.status === "granted" && record.mod ? record.mod.budgetW : null),
    };
  }

  releaseAllFor(instanceId: string): void {
    for (const claim of [...this.claims.values()]) {
      if (
        claim.instanceId === instanceId &&
        (claim.status === "pending" || claim.status === "granted")
      ) {
        this.release(claim);
      }
    }
  }

  resumeEquipment(equipmentId: string): boolean {
    if (!this.overridesUntil.has(equipmentId)) return false;
    this.overridesUntil.delete(equipmentId);
    // Also drop any half-armed divergence timer, so a resume never re-suspends
    // on a contradiction that started before the manual override was lifted.
    this.divergenceSince.delete(equipmentId);
    // #958 — "resume control now" is a decision to take this load back. Arming
    // the wall detector again on the state it is already in would undo that in
    // `divergenceConfirmS`, which is exactly what it did: resume at 11:32:26,
    // suspended again at 11:33:28, every time.
    this.wallOnSuspendedWhile.set(equipmentId, this.reportedOnOff.get(equipmentId) ?? false);
    const running = this.observedRunning(equipmentId);
    this.journal({ kind: "resumed", equipmentId, reason: "resume control", running });
    this.adoptRunningOnResume(equipmentId, running);
    this.forceStatusEmit(); // let the UI drop the "Manual until…" chip live
    this.evaluate();
    return true;
  }

  /** Emit an `energy.arbiter.status` even if the coarse value is unchanged —
   *  used when suspensions change (which the status value does not capture) so
   *  the UI refetches the full read model. */
  private forceStatusEmit(): void {
    this.lastStatus = null;
    this.emitStatus();
  }

  // ── Public read model (route + UI + recipe state) ───────────

  /**
   * Spec 148 (Phase B) — the arbitrage timeline for a window ending at `endMs`
   * spanning `hours` hours, at `stepMin` steps: per-load quarter states
   * reconstructed from the (persisted) decision journal, the signed surplus
   * series, and the in-window journal for the cell → journal link.
   */
  getTimeline(endMs: number, hours: number, stepMin = 15): ArbiterTimeline {
    const stepMs = stepMin * 60_000;
    // Quantize the window edge to a step boundary so the quarter cells fall
    // on clock ticks (:00/:15/:30/:45); the UI's hour labels and hour-edge
    // markers key off `getMinutes() === 0`, which only lands right when the
    // cells are clock-aligned (spec 148 review #4).
    // Spec 197 (DV-03) — UP, not down: rounded down, the live window ended at
    // the last completed quarter, so the quarter under way was never drawn
    // and the samples of the last 0-15 min were cut, leaving the curve up to
    // 20 min behind the headline. Rounded up, the last cell is the current
    // quarter (it shows the state reached so far) and every sample up to now
    // is in. A paged window ends at `now − k·hours`, so the pages still tile
    // without a gap or an overlap.
    const windowEnd = Math.ceil(endMs / stepMs) * stepMs;
    const windowStart = windowEnd - hours * 3_600_000;
    const lookback = windowStart - 24 * 3_600_000; // enough to know the entering state
    // Spec 165 review — the same roster the read model builds, so a load
    // claimed before an admin ever opened the settings page gets a ribbon lane
    // under its roster row instead of a row with nothing beneath it.
    const loads = this.rosterIds().map((id) => ({ equipmentId: id, name: this.nameOf(id) }));

    // Decisions: prefer the persisted store; fall back to the in-memory ring.
    let decisions =
      this.journalStore?.range(
        new Date(lookback).toISOString(),
        new Date(windowEnd).toISOString(),
      ) ?? [];
    if (decisions.length === 0) {
      decisions = this.journalEntries.filter((d) => {
        const t = Date.parse(d.atIso);
        return t >= lookback && t <= windowEnd;
      });
    }

    // Spec 165 — dormancy reads the CURRENT waiting claim as at rest, matching
    // the roster pill. It applies only when the window actually ends now: a
    // page scrolled back to yesterday afternoon must not have its last cell
    // rewritten by tonight's sunset.
    // With the end rounded up, the live window is the only one that reaches
    // now, so this still never touches a page of history.
    const dormant = windowEnd >= Date.now() && this.isDormant();

    // Surplus: prefer the persisted store; fall back to the in-memory 24h ring.
    let surplus = this.surplusStore?.range(windowStart, windowEnd) ?? [];
    if (surplus.length === 0) {
      surplus = this.surplusSeries.filter((s) => s.at >= windowStart && s.at <= windowEnd);
    }

    const timelines = buildLoadTimelines(
      decisions,
      loads,
      windowStart,
      windowEnd,
      stepMin,
      dormant,
      this.dormantOver(surplus),
    );

    const journal = decisions
      .filter((d) => {
        const t = Date.parse(d.atIso);
        return t >= windowStart && t <= windowEnd;
      })
      .reverse(); // newest first

    return {
      windowStartIso: new Date(windowStart).toISOString(),
      windowEndIso: new Date(windowEnd).toISOString(),
      stepMin,
      loads: timelines,
      surplus: surplus.map((s) => ({
        atIso: new Date(s.at).toISOString(),
        availableW: s.availableW,
      })),
      journal,
    };
  }

  /**
   * Spec 197 (FR-E5.4) — was the arbiter dormant over a past quarter? The same
   * rule as `isDormant`, read from history: the sun was down at both ends of
   * the quarter (sunset and sunrise offsets included) and no surplus sample in
   * it shows an export. A battery exporting at night keeps the quarter active,
   * as it keeps the live state active. No sun source means never dormant.
   * Returns undefined when there is no sun source, so the timeline skips it.
   *
   * Completed quarters only: the quarter under way is the live state, decided
   * by `isDormant` (run state and live headroom included) through the
   * timeline's `dormant` flag, so the roster pill and the ribbon's current
   * cell keep one source (spec 165). Read from samples, a quarter a few
   * minutes old holds none yet and would read dormant beside a battery
   * exporting at night, or a stale meter.
   */
  private dormantOver(
    surplus: { at: number; availableW: number }[],
  ): ((qStart: number, qEnd: number) => boolean) | undefined {
    const sunlight = this.sunlight;
    if (!sunlight) return undefined;
    const now = Date.now();
    return (qStart, qEnd) => {
      if (qEnd > now) return false;
      if (sunlight.isDaylightAt(qStart) !== false) return false;
      if (sunlight.isDaylightAt(qEnd - 1) !== false) return false; // [qStart, qEnd)
      return !surplus.some((s) => s.at >= qStart && s.at < qEnd && quantizeW(s.availableW) > 0);
    };
  }

  /**
   * Spec 165 (#577) — the arbiter is *dormant*: the sun is down and there is no
   * surplus to distribute. Published in the read model so the roster pill and
   * the ribbon's current cell read a waiting claim the same way; before, the
   * roster computed this alone and the ribbon painted "en attente" all night.
   *
   * No sun source (not injected, or no home coordinates) means never dormant —
   * the pre-165 fallback, unchanged. A battery Sowel does not know, exporting at
   * night, keeps a positive surplus, which is real capacity to arbitrate, so it
   * stays active. A declared one does not: its discharge is a deficit (spec 258).
   */
  private isDormant(balanceW?: number): boolean {
    const isDaylight = this.sunlight?.getSunlightData().isDaylight ?? null;
    if (isDaylight !== false) return false;
    if (this.runState() !== "active") return false;
    return quantizeW(balanceW ?? this.accounting().balanceW) <= 0;
  }

  /**
   * Spec 165 — the state of one load right now, in the union the ribbon uses.
   * This is the ONLY place a current state is decided; the UI renders it.
   *
   * Branch order is the pre-165 behaviour, preserved:
   *  - suspension first, because a suspended load cannot be granted (`evaluate`
   *    skips it), so the suspension is its truthful dominant state even when a
   *    pending claim lingers behind it;
   *  - `unmanaged` before `pending` and before dormancy, because a load that is
   *    drawing power is never "waiting" and never "at rest", whatever the hour
   *    and whatever claim sits behind it (#491).
   *
   * The granted split reads `drawState` (spec 164), NOT the live measurement:
   * `drawState` is what the ribbon currently shows, so the two halves cannot
   * disagree, and a reading the ribbon has not yet accepted cannot flicker the
   * pill.
   */
  private resolveLoadState(equipmentId: string, dormant: boolean): ArbiterLoadState {
    if (this.isSuspended(equipmentId)) return "suspended";
    if (this.grantedClaimFor(equipmentId) !== undefined) {
      return this.drawState.get(equipmentId) === false ? "granted-idle" : "granted";
    }
    if (this.unclaimedRunning.has(equipmentId)) return "unmanaged";
    if (this.pendingClaimFor(equipmentId) !== undefined) return dormant ? "idle" : "pending";
    return "idle";
  }

  /**
   * Spec 165 — the equipment ids the surface shows, in the order it shows them:
   * the configured priority first, then any load holding a claim or a
   * suspension without being in that list. A load whose profile was dropped
   * keeps its place only while it still holds a claim or a suspension,
   * otherwise there is nothing left to show.
   *
   * Spec 258: a home battery is in the priority list for its rank. It has no
   * profile and claims nothing, so it is not in here.
   *
   * Spec 165 review — the read model roster and the timeline ribbon BOTH read
   * this. Building the ribbon lanes from `config.priority` alone put a
   * "Granted" roster row on screen with no lane under it, which is exactly the
   * roster/ribbon divergence this spec exists to remove.
   */
  private rosterIds(): string[] {
    const claimedOrSuspended = [
      ...new Set([
        ...[...this.claims.values()]
          .filter((c) => c.status === "granted" || c.status === "pending")
          .map((c) => c.equipmentId),
        ...[...this.overridesUntil.keys()].filter((id) => this.isSuspended(id)),
      ]),
    ];
    const listed = this.config.priority;
    // Spec 258: with a battery `order` also holds the loads the list does not.
    // Which ones the surface shows does not change, only where.
    const ordered = this.order.filter(
      (id) => listed.includes(id) || claimedOrSuspended.includes(id),
    );
    return [...ordered, ...claimedOrSuspended.filter((id) => !ordered.includes(id))].filter(
      (id) =>
        this.profileOf(id) !== undefined ||
        this.grantedClaimFor(id) !== undefined ||
        this.pendingClaimFor(id) !== undefined ||
        this.isSuspended(id),
    );
  }

  /**
   * Spec 165 — the roster, resolved engine-side: every load `rosterIds()` lists,
   * each with its state and its figures. This is the single source the UI
   * renders; it decides nothing on its own.
   */
  private buildLoads(dormant: boolean, balance: ArbiterBalance): ArbiterLoadInfo[] {
    const shortfalls = this.simulateShortfalls(balance);
    return this.rosterIds().map((id) => {
      const state = this.resolveLoadState(id, dormant);
      const profile = this.profileOf(id);
      // Pending, unmanaged and at rest all show what the load draws. A
      // pending claim knows its own figure; anything else falls back to the
      // live draw while it runs unmanaged, else its rating (#561: a metered
      // load that is off reports ~0 W, which would misread as "0 W" rather
      // than "what it draws when it runs").
      const pendingClaim = this.pendingClaimFor(id);
      const grantedClaim = this.grantedClaimFor(id);
      // #550 — a claim may override the profile's tolerance, and the arbiter
      // gates it on ITS figure. Resolved before the state chain because a
      // granted row, and a pending one reading as at rest at night, both
      // reach the fall-through branches (#807: the tolerance now feeds the
      // need too, so taking the profile's would misstate two columns).
      const claimTolerance = (pendingClaim ?? grantedClaim)?.toleratedImportW;
      const info: ArbiterLoadInfo = {
        equipmentId: id,
        equipmentName: this.nameOf(id),
        state,
        watts: null,
        needW: null,
        shortfallW: null,
        toleratedImportW:
          claimTolerance ?? (profile ? Math.max(0, profile.toleratedImportW ?? 0) : null),
      };
      if (state === "granted" || state === "granted-idle") {
        info.watts = grantedClaim ? Math.round(this.effectiveWatts(grantedClaim)) : null;
        info.sinceIso = new Date(grantedClaim?.grantedAt ?? Date.now()).toISOString();
        info.instanceId = grantedClaim?.instanceId;
        info.note = grantedClaim?.note;
        if (grantedClaim?.mod) {
          info.budgetW = grantedClaim.mod.budgetW;
          info.modulation = { ...grantedClaim.mod.range };
        }
      } else if (state === "suspended") {
        info.untilIso = new Date(this.overridesUntil.get(id) ?? Date.now()).toISOString();
      } else if (pendingClaim && state === "pending") {
        info.watts = pendingClaim.watts;
        info.shortfallW = shortfalls.get(id) ?? 0;
        info.reasonWaiting = this.pendingReason(pendingClaim, balance);
        info.engageAtIso = this.engageAt(pendingClaim);
        info.instanceId = pendingClaim.instanceId;
        if (pendingClaim.mod) info.modulation = { ...pendingClaim.mod.range };
      } else if (this.unclaimedRunning.has(id)) {
        info.watts = Math.round(this.drawEstimate(id));
      } else if (pendingClaim) {
        info.watts = pendingClaim.watts;
      } else if (profile) {
        info.watts = Math.round(profile.learned?.watts ?? profile.nominalPowerW);
      }
      // #807 — the need is a property of the LOAD, not of its state, so every
      // row that has watts gets one. It is derived HERE, from the watts the
      // roster is about to show, which keeps one invariant true on every row —
      // `need = watts + margin - tolerated` — so a reader can check the
      // arithmetic against the other two columns rather than take it on faith.
      // That basis is the row's own: the reserved/measured draw of a grant,
      // the claim's figure while waiting, the rating at rest. A granted load
      // measured near zero therefore reads a near-zero need, which is what its
      // Load column says beside it; the figure describes the row, not a
      // hypothetical restart. A suspended row keeps its null watts and
      // therefore no need, like the figures beside it.
      // Spec 258: with a home battery the tolerance does not lower the need, so
      // `need = watts + margin`.
      // Deliberately NOT floored at 0: a load tolerating more import than it
      // draws has a negative need (it starts without any surplus), and the
      // gate at `engageNeedW` does not floor it either. Presentation decides
      // how to render that, the read model stays truthful.
      if (info.watts !== null) {
        info.needW = Math.round(
          info.watts +
            this.config.engageMarginW -
            engageToleranceW(this.battery !== null, info.toleratedImportW ?? 0),
        );
      }
      return info;
    });
  }

  /**
   * #807 — what each pending claim is short of right now, keyed by equipment.
   *
   * This walks the claims rather than dividing the global headroom per row,
   * because a grant spends watts the claims behind it will never see. A per-row
   * `need - headroom` would tell the last claimant it was nearly there while
   * the loads ahead of it were about to take everything.
   *
   * The order is engage maturity first, the pass's own order as tiebreak. That
   * is who `runEvaluate` actually serves first: a covered claim is granted when
   * ITS hold elapses, so a claim holding since before another one wins even at
   * lower priority — there is a test pinning exactly that. Walking by priority
   * alone painted an amber gap on a load the engine was seconds from starting,
   * and the roster's reason line then contradicted the engine.
   */
  private simulateShortfalls(balance: ArbiterBalance): Map<string, number> {
    const now = Date.now();
    const out = new Map<string, number>();
    const running: Headroom = { aboveW: balance.aboveW, belowW: balance.belowW };
    // `engageSince` is null until a claim is covered, which is also when it
    // stops reserving anything: nulls sort last, priority order breaks ties.
    const ordered = this.pendingOrdered()
      .map((claim, rank) => ({ claim, rank }))
      .sort(
        (a, b) =>
          (a.claim.engageSince ?? Number.MAX_SAFE_INTEGER) -
            (b.claim.engageSince ?? Number.MAX_SAFE_INTEGER) || a.rank - b.rank,
      );
    for (const { claim } of ordered) {
      const eq = claim.equipmentId;
      const ownDrawW = this.freshLiveDraw(eq) ?? 0;
      // Spec 185 FR17 — mirrors the grant pass: lower modulating grants yield.
      const shortfallW =
        this.engageNeedW(claim) -
        availableAt(this.sideOf(eq), running) -
        ownDrawW -
        this.yieldableBelow(eq);
      out.set(eq, Math.max(0, Math.round(shortfallW)));
      // Blocked by something other than surplus: `evaluate` skips the claim
      // without spending headroom, so the ones behind it still see it all.
      // The pass prunes expired unresponsive entries before reading them, so
      // this display path has to compare against `now` itself.
      const unresponsiveUntil = this.unresponsiveUntil.get(eq);
      if (this.isSuspended(eq) || (unresponsiveUntil !== undefined && unresponsiveUntil > now)) {
        continue;
      }
      const revokedAt = this.lastRevokedAt.get(eq);
      if (revokedAt !== undefined && now - revokedAt < this.minOffMs(eq)) continue;
      if (this.isBehindHandover(claim)) continue;
      if (shortfallW <= 0) takeFrom(running, Math.max(0, claim.watts - ownDrawW));
    }
    return out;
  }

  /**
   * Spec 258: the battery's row. `rank` is its place in the roster, counted from
   * 1, `powerW` its last reading (the figure the Live page shows).
   */
  private batteryInfo(now: number): ArbiterBatteryInfo | null {
    this.readBattery(now);
    const b = this.battery;
    if (!b) return null;
    const { equipmentId, reading } = b;
    return {
      equipmentId,
      name: this.nameOf(equipmentId),
      rank: this.rosterIds().filter((id) => this.sideOf(id) === "above").length + 1,
      powerW: reading.powerW === null ? null : Math.round(reading.powerW),
      level: reading.level,
      fresh: reading.fresh,
      contradicted: reading.contradicted,
    };
  }

  getPublicState(): ArbiterPublicState {
    const now = Date.now();
    const battery = this.batteryInfo(now);
    const state = this.runState();
    const accounting = this.accounting();
    const dormant = this.isDormant();
    const grants = [...this.claims.values()]
      .filter((c) => c.status === "granted")
      .map((c) => ({
        equipmentId: c.equipmentId,
        equipmentName: this.nameOf(c.equipmentId),
        instanceId: c.instanceId,
        watts: Math.round(this.effectiveWatts(c)),
        sinceIso: new Date(c.grantedAt ?? now).toISOString(),
        note: c.note,
        ...(c.mod ? { budgetW: c.mod.budgetW, modulation: { ...c.mod.range } } : {}),
      }));
    const suspensions = [...this.overridesUntil.entries()]
      .filter(([, until]) => until > now)
      .map(([equipmentId, until]) => ({
        equipmentId,
        equipmentName: this.nameOf(equipmentId),
        untilIso: new Date(until).toISOString(),
      }));
    const suspendedIds = new Set(suspensions.map((s) => s.equipmentId));
    // A load can hold a pending claim (created before a manual override) AND be
    // suspended at the same time: `suspend()` revokes only a GRANTED claim, so a
    // claim that was still `pending` when the wall-switch-on / user-order
    // override fired lingers. It cannot be granted while suspended (`evaluate`
    // skips suspended loads), so it is dormant — the suspension is the truthful
    // dominant state. Excluding suspended IDs here (mirroring `idle` below)
    // stops the same equipment surfacing twice: once "En attente
    // (override-active)" and once "Suspendu".
    const pending = [...this.claims.values()]
      .filter((c) => c.status === "pending" && !suspendedIds.has(c.equipmentId))
      .map((c) => ({
        equipmentId: c.equipmentId,
        equipmentName: this.nameOf(c.equipmentId),
        instanceId: c.instanceId,
        watts: c.watts,
        needW: Math.round(this.engageNeedW(c)),
        toleratedImportW: c.toleratedImportW,
        reasonWaiting: this.pendingReason(c, accounting),
        // A pending claim whose load a recipe is already running as a must-run
        // fallback (tracked in unclaimedRunning) is drawing power, not idle —
        // the UI relabels it "running (no surplus)" instead of "waiting" (#491).
        running: this.unclaimedRunning.has(c.equipmentId),
      }));
    // #561 — declared flexible loads (priority order) that hold no claim and are
    // not suspended: neither granted nor pending. They have a timeline lane but
    // were absent from the read model, so the UI could not show them "at rest".
    const claimedIds = new Set(
      [...this.claims.values()]
        .filter((c) => c.status === "granted" || c.status === "pending")
        .map((c) => c.equipmentId),
    );
    const idle = this.config.priority
      .filter((id) => !claimedIds.has(id) && !suspendedIds.has(id))
      // Still declared flexible and still present (profile dropped / deleted →
      // no longer part of the roster).
      .filter((id) => this.profileOf(id) !== undefined)
      .map((id) => {
        const profile = this.profileOf(id) as EnergyLoadProfile;
        const runningUnmanaged = this.unclaimedRunning.has(id);
        // At rest, show the load's RATING (learned, else nominal), not its live
        // draw: a metered load that is off reports ~0 W on its power binding, and
        // `drawEstimate` would surface that 0 W and misrepresent the load as "0 W"
        // rather than "what it draws when it runs" (#561). When it is actually
        // running outside arbitration, the live draw is the honest figure.
        const watts = runningUnmanaged
          ? Math.round(this.drawEstimate(id))
          : Math.round(profile.learned?.watts ?? profile.nominalPowerW);
        return {
          equipmentId: id,
          equipmentName: this.nameOf(id),
          watts,
          toleratedImportW: Math.max(0, profile.toleratedImportW ?? 0),
          runningUnmanaged,
        };
      });
    return {
      // Display flag — reflects the configured setting, NOT the control gate.
      // On a shadow instance `config.enabled` is forced false so the arbiter
      // never acts (spec 124), but spec 124 also promises the shadow is "fully
      // usable as a UI: everything that reads state still works". Gating the
      // read-only arbitration surface on the control flag would hide it on
      // shadow, breaking that promise and making the surface impossible to QA.
      // Control paths still gate on `config.enabled`; this is display only.
      enabled: this.settings.get(SETTING_PREFIX + "enabled") === "true",
      state,
      // Spec 165 — the roster, resolved here rather than in the browser.
      loads: this.buildLoads(dormant, accounting),
      // #807 - the roster spells out `need = watts + margin - tolerated` under
      // the table; the margin appears in no other user-facing place.
      engageMarginW: this.config.engageMarginW,
      // #1262 — the roster draws the hold's progress against its length.
      engageHoldS: this.config.engageHoldS,
      dormant,
      battery,
      // #563 — the user-facing figure is the TRUE signed balance
      // (>0 surplus, <0 deficit; the export without a battery), NOT the
      // reservation-inflated availableW. A home importing while its managed
      // loads soak up production must read as a deficit, not a phantom surplus
      // equal to production. Reservation accounting stays internal to the
      // grant/revoke passes (it keeps a grant from reading "surplus gone").
      availableSurplusW: state === "active" ? Math.round(accounting.balanceW) : null,
      productionDetected: this.equipments
        .getAll()
        .some((e) => e.type === "energy_production_meter" || e.type === "solar_panel"),
      grants,
      pending,
      suspensions,
      idle,
      // #616 — surface the configured order (highest first) so the roster table
      // can list loads by priority like the timeline, not grouped by state.
      priority: [...this.config.priority],
      journal: [...this.journalEntries].reverse(),
      surplusSeries: this.surplusSeries.map((s) => ({
        atIso: new Date(s.at).toISOString(),
        availableW: s.availableW,
      })),
    };
  }

  // ── Core evaluation ─────────────────────────────────────────

  /**
   * Re-entrancy guard. `grant()` / `revoke()` invoke recipe callbacks
   * synchronously, and a callback may `claimCapacity()` (which calls
   * `evaluate()`) or `release()` a sibling. Without this, a nested pass would
   * grant against a headroom the outer pass has not yet spent (double
   * spend). We coalesce: a re-entrant call is deferred and re-run once after
   * the current pass unwinds. The per-loop `status` guards below handle
   * sibling mutation within a single pass.
   */
  private evaluating = false;
  private reevalQueued = false;

  private evaluate(): void {
    if (this.evaluating) {
      this.reevalQueued = true;
      return;
    }
    this.evaluating = true;
    try {
      // Loop rather than recurse: a coalesced re-entrant call re-runs the
      // pass without adding a stack frame per round (converges in 1-2 passes).
      do {
        this.reevalQueued = false;
        this.runEvaluate();
      } while (this.reevalQueued);
    } finally {
      this.evaluating = false;
    }
  }

  private runEvaluate(): void {
    if (!this.config.enabled) {
      this.clearEngageTimer();
      return;
    }
    const now = Date.now();

    // Expire suspensions. Journaled (#535): a silent lapse left the timeline
    // painting the pre-expiry state indefinitely — the hand-back must be an
    // event the timeline can key on, exactly like an explicit resume.
    for (const [eq, until] of this.overridesUntil) {
      if (until <= now) {
        this.overridesUntil.delete(eq);
        const running = this.observedRunning(eq);
        this.journal({ kind: "resumed", equipmentId: eq, reason: "override-expired", running });
        this.adoptRunningOnResume(eq, running);
      }
    }
    for (const [eq, until] of this.unresponsiveUntil) {
      if (until <= now) this.unresponsiveUntil.delete(eq);
    }
    for (const [eq, until] of this.budgetExcuseUntil) {
      if (until <= now) this.budgetExcuseUntil.delete(eq);
    }
    for (const [eq, until] of this.handoverBackoffUntil) {
      if (until <= now) this.handoverBackoffUntil.delete(eq);
    }

    this.sampleBattery(now);

    // Stale meter → revoke everything, degrade, wait for data (FR-7). Spec 258:
    // a silent battery is the same case, the balance needs both readings.
    const stale = this.staleReading(now);
    if (stale) {
      if (this.hasGrants()) this.revokeAll("meter-stale", stale);
      this.resetHolds();
      this.emitStatus();
      return;
    }

    this.checkStateDivergence(now);
    this.checkWatchdogs(now);
    this.checkGrantDraw(now);
    this.checkHandover(now);

    const balance = this.accounting();
    const { balanceW } = balance;

    // ── Release pass (bottom-up). deficit ≡ signed import − tolerances −
    // the known draw of unresponsive equipments (excused as background). ──
    const toleratedSum = this.grantedClaims().reduce((s, c) => s + c.toleratedImportW, 0);
    const unresponsiveDraw = [...this.unresponsiveUntil.keys()].reduce(
      (s, eq) => s + this.drawEstimate(eq),
      0,
    );
    const excusedW = excusedImportW(balance, toleratedSum);
    // Spec 258: loads ranked below the battery first, on the deficit seen from
    // there, then the loads above on what is left of theirs. Without a battery
    // every load is above.
    let freedW = 0;
    let revokedAny = false;
    const sides: BatterySide[] = this.battery ? ["below", "above"] : ["above"];
    for (const side of sides) {
      const granted = () =>
        this.grantedBottomUp().filter((c) => this.sideOf(c.equipmentId) === side);
      const deficitW =
        -availableAt(side, balance) - excusedW - unresponsiveDraw - this.budgetExcessW() - freedW;
      if (!(deficitW > 0) || granted().length === 0) {
        this.deficitSince[side] = null;
        continue;
      }
      const since = (this.deficitSince[side] ??= now);
      if (now - since < this.config.releaseHoldS * 1000) continue;
      let remaining = deficitW;
      // Spec 185 FR6 — lower modulating budgets (lowest priority first)
      // before shedding anyone. No modulating grant: nothing happens here.
      for (const claim of granted()) {
        if (remaining <= 0) break;
        if (!claim.mod || claim.status !== "granted") continue;
        const freed = this.lowerBudgetBy(claim, remaining, now, balanceW);
        if (freed > 0) {
          remaining -= freed;
          revokedAny = true;
        }
      }
      for (const claim of granted()) {
        if (remaining <= 0) break;
        if (claim.status !== "granted") continue; // a callback released it mid-loop
        if (claim.grantedAt !== null && now - claim.grantedAt < this.minOnMs(claim.equipmentId)) {
          continue; // anti short-cycle: an unresolvable deficit simply waits
        }
        if (this.unresponsiveUntil.has(claim.equipmentId)) continue;
        remaining -= this.effectiveWatts(claim);
        this.revoke(claim, "surplus-deficit");
        revokedAny = true;
      }
      freedW += deficitW - remaining;
    }
    // Only a pass that actually revoked re-arms the hold. When every
    // remaining grant is inside its minOnS, the deficit "simply waits"
    // (architecture) — the hold stays armed and the pass retries each
    // tick until a grant ages out of its minimum-on window. Both sides: the
    // meters still show what this pass freed, and it must not be paid twice.
    if (revokedAny) {
      this.deficitSince = { above: null, below: null };
      this.resetCoverable();
    }

    // ── Grant pass (top-down, slack "none" first), then preemption. ──
    const headroom: Headroom = { aboveW: balance.aboveW, belowW: balance.belowW };
    const pendingOrdered = this.pendingOrdered();
    // Spec 258: an offline battery is lent its last power for a moment. Enough to
    // keep what runs, not to start or raise anything on it.
    const batteryOffline = this.battery?.reading.offline ?? false;
    let grantedAny = false;
    for (const claim of pendingOrdered) {
      if (claim.status !== "pending") continue; // a callback released/denied it mid-loop
      const eq = claim.equipmentId;
      const revokedAt = this.lastRevokedAt.get(eq);
      if (
        batteryOffline ||
        this.isSuspended(eq) ||
        this.unresponsiveUntil.has(eq) ||
        (revokedAt !== undefined && now - revokedAt < this.minOffMs(eq)) ||
        // Spec 270: the surplus is kept for the claim loads were stopped for.
        this.isBehindHandover(claim)
      ) {
        claim.engageSince = null;
        claim.coverableSince = null;
        continue;
      }
      const ownDrawW = this.freshLiveDraw(eq) ?? 0;
      const side = this.sideOf(eq);
      // No floor at 0 (review #6): a claim whose toleratedImportW exceeds
      // watts+margin is explicitly willing to run while importing that much,
      // which is the whole point of the tolerance (FR-3). Flooring needW would
      // silently refuse it during any import.
      const needW = this.engageNeedW(claim);
      // Spec 185 FR9 — what lower-priority modulating grants hold above their
      // minimum is available to this claim. 0 without modulating grants.
      const yieldableW = this.yieldableBelow(eq);
      if (availableAt(side, headroom) + ownDrawW + yieldableW >= needW) {
        claim.engageSince ??= now;
        claim.coverableSince ??= now;
        if (now - claim.engageSince >= this.config.engageHoldS * 1000) {
          const missingW = needW - availableAt(side, headroom) - ownDrawW;
          if (missingW > 0) {
            // Baseline for the decrease watchdogs: the balance once this
            // claim draws what it is granted.
            const yieldedW = this.yieldBelow(
              eq,
              missingW,
              now,
              balanceW - Math.max(0, claim.watts - ownDrawW),
            );
            takeFrom(headroom, -yieldedW);
          }
          if (claim.mod) {
            const initial = budgetOnGrid(
              claim.mod.range,
              // No tolerance above the minimum (spec 185 FR3b): the import a
              // load tolerates buys its start and its stay at minW, not a
              // budget that imports all along.
              availableAt(side, headroom) + ownDrawW - this.config.engageMarginW,
            );
            this.grant(claim, initial);
            takeFrom(headroom, Math.max(0, initial - ownDrawW));
          } else {
            this.grant(claim);
            takeFrom(headroom, Math.max(0, claim.watts - ownDrawW));
          }
          grantedAny = true;
        }
      } else {
        claim.engageSince = null;
        // Preemption: a pending "none"-slack claim that outranks granted loads
        // may have some stopped; it is then served on a later pass, once the
        // freed watts show up in the export (spec 270).
        // Spec 258: not between two loads below the battery, which would absorb
        // the freed watts first. The claim would still not start.
        if (claim.slack === "none" && side === "above") {
          const shortfallW = needW - availableAt(side, headroom) - ownDrawW - yieldableW;
          this.makeRoomFor(claim, shortfallW, balanceW, now);
        }
      }
    }
    // The meters do not show yet what these grants will draw.
    if (grantedAny) this.resetCoverable();

    // Spec 185 — budgets of the granted modulating claims, priority order.
    this.budgetPass(headroom, balanceW, now);

    // watts-divergence (FR-9): transparency when reality disagrees with the
    // declared nominal — the books already follow the measurement.
    for (const claim of this.grantedClaims()) {
      if (claim.divergenceJournaled) continue;
      const profile = this.profileOf(claim.equipmentId);
      if (!profile) continue;
      // Spec 185 FR11 — a modulating load is compared with its budget, once it
      // has had the settle window to follow it.
      if (claim.mod) {
        const live = this.freshLiveDraw(claim.equipmentId);
        const settling =
          claim.mod.changedAt !== null &&
          now - claim.mod.changedAt < this.config.modulationSettleS * 1000;
        if (live === null || settling) continue;
        if (live > claim.mod.budgetW * (1 + DIVERGENCE_RATIO)) {
          claim.divergenceJournaled = true;
          this.journal({
            kind: "watts-divergence",
            equipmentId: claim.equipmentId,
            watts: Math.round(live),
            reason: `budget ${claim.mod.budgetW} W`,
          });
        }
        continue;
      }
      const basis = this.freshLiveDraw(claim.equipmentId) ?? profile.learned?.watts;
      if (basis === undefined) continue;
      if (Math.abs(basis - profile.nominalPowerW) > DIVERGENCE_RATIO * profile.nominalPowerW) {
        claim.divergenceJournaled = true;
        this.journal({
          kind: "watts-divergence",
          equipmentId: claim.equipmentId,
          watts: Math.round(basis),
          reason: `declared ${profile.nominalPowerW} W`,
        });
      }
    }

    // Day-timeline curve sample (FR-10): ~5 min cadence, bounded to 24 h.
    // #563 — persist the TRUE signed balance (balanceW: >0 surplus, <0
    // déficit), matching the "Surplus / déficit" axis. The reservation
    // availableW would keep the curve positive while importing (a grant does
    // not dent it), which read as a phantom surplus equal to production.
    if (now - this.lastSurplusSampleAt >= 5 * 60_000) {
      this.lastSurplusSampleAt = now;
      const sample: SurplusSample = { at: now, availableW: Math.round(balanceW) };
      // Spec 258: the daily metrics tell a surplus nobody took from one the
      // battery was storing.
      if (balance.batteryW !== null) sample.batteryW = Math.round(balance.batteryW);
      this.surplusSeries.push(sample);
      this.surplusStore?.insert(sample); // spec 148 — persist for the 48h timeline
      const dayAgo = now - 24 * 3_600_000;
      while (this.surplusSeries.length > 0 && this.surplusSeries[0].at < dayAgo) {
        this.surplusSeries.shift();
      }
    }

    this.armEngageTimer(now);
    this.emitStatus(balanceW);
  }

  /**
   * #1262 — the grant pass only runs on a tick or a meter sample, so a claim
   * whose hold matured between two of them waited up to `TICK_MS` past the
   * countdown the roster shows. Arm one timeout at the earliest deadline;
   * the pass it runs re-arms for the next one. A deadline that no longer
   * holds (surplus gone, claim granted or released) costs one idle pass.
   */
  private armEngageTimer(now: number): void {
    let at: number | null = null;
    for (const c of this.claims.values()) {
      if (c.status !== "pending" || c.engageSince === null) continue;
      const due = c.engageSince + this.config.engageHoldS * 1000;
      if (at === null || due < at) at = due;
    }
    if (at === this.engageTimerAt) return;
    this.clearEngageTimer();
    if (at === null) return;
    this.engageTimerAt = at;
    this.engageTimer = setTimeout(
      () => {
        this.engageTimer = null;
        this.engageTimerAt = null;
        try {
          this.evaluate();
        } catch (err) {
          this.logger.error({ err }, "Arbiter evaluation failed");
        }
      },
      Math.max(0, at - now),
    );
  }

  private clearEngageTimer(): void {
    if (this.engageTimer) clearTimeout(this.engageTimer);
    this.engageTimer = null;
    this.engageTimerAt = null;
  }

  /** #1262 — when a covered claim's engage hold ends, or undefined when the
   *  claim is not serving one (not covered, or blocked by something else). */
  private engageAt(claim: ClaimRecord): string | undefined {
    if (claim.status !== "pending" || claim.engageSince === null) return undefined;
    return new Date(claim.engageSince + this.config.engageHoldS * 1000).toISOString();
  }

  // ── Handover (spec 270) ─────────────────────────────────────

  /**
   * Stop loads ranked below `claim` once what they free has been enough for the
   * engage hold, then keep those watts for it. `shortfallW` is what it misses
   * now. A claim ranked above the one being served takes its place, and counts
   * what the loads already stopped have not given yet.
   */
  private makeRoomFor(claim: ClaimRecord, shortfallW: number, balanceW: number, now: number): void {
    const running = this.handover;
    if (running?.claimId === claim.id) return; // its watts are on their way
    const inFlightW = running
      ? Math.min(running.freedW, Math.max(0, running.freedW - (balanceW - running.balanceAtStop)))
      : 0;
    const victims = this.loadsToStop(claim.equipmentId, shortfallW - inFlightW, now);
    if (victims === null) {
      claim.coverableSince = null;
      return;
    }
    claim.coverableSince ??= now;
    if (now - claim.coverableSince < this.config.engageHoldS * 1000) return;
    if (this.handoverBackoffUntil.has(claim.equipmentId)) return;

    if (running) this.endHandover("a load above took its place");
    const stopped = victims.map((v) => v.equipmentId);
    const delayS = Math.max(0, ...stopped.map((id) => this.profileOf(id)?.releaseDelayS ?? 0));
    this.handover = {
      claimId: claim.id,
      equipmentId: claim.equipmentId,
      stopped: [...(running?.stopped ?? []), ...stopped],
      freedW: inFlightW + victims.reduce((s, v) => s + this.effectiveWatts(v), 0),
      balanceAtStop: balanceW,
      until: Math.max(running?.until ?? 0, now + delayS * 1000 + this.handoverWaitMs()),
    };
    claim.coverableSince = null;
    this.logger.info({ equipmentId: claim.equipmentId, stopped }, "Arbiter handover started");
    for (const v of victims) this.revoke(v, "priority-preempted");
  }

  /**
   * The granted loads ranked below `equipmentId` to stop to free `missingW`: the
   * lowest one that is enough alone, else several from the bottom of the list,
   * less those the others make useless. Null when all of them would not do.
   */
  private loadsToStop(equipmentId: string, missingW: number, now: number): ClaimRecord[] | null {
    if (missingW <= 0) return [];
    const rank = this.priorityRank(equipmentId);
    const loads = this.grantedBottomUp()
      .filter(
        (g) =>
          this.priorityRank(g.equipmentId) > rank &&
          !(g.grantedAt !== null && now - g.grantedAt < this.minOnMs(g.equipmentId)) &&
          !this.unresponsiveUntil.has(g.equipmentId),
      )
      .map((claim) => ({ claim, watts: this.effectiveWatts(claim) - this.yieldableOf(claim) }));
    const alone = loads.find((l) => l.watts >= missingW);
    if (alone) return [alone.claim];
    let sum = loads.reduce((s, l) => s + l.watts, 0);
    if (sum < missingW) return null;
    // Spare what is not needed, the highest ranks first.
    const kept = [...loads].reverse().filter((l) => {
      if (sum - l.watts < missingW) return true;
      sum -= l.watts;
      return false;
    });
    return kept.reverse().map((l) => l.claim);
  }

  /** How long the freed watts are kept once the loads have stopped: the release
   *  hold, which a passing cloud fits in, and never less than they take to reach
   *  the smoothed meter. */
  private handoverWaitMs(): number {
    return Math.max(this.config.releaseHoldS, 3 * this.config.smoothingS + METER_REPORT_S) * 1000;
  }

  /** End a handover whose claim is gone or blocked, or whose time is over. */
  private checkHandover(now: number): void {
    const h = this.handover;
    if (!h) return;
    const claim = this.claims.get(h.claimId);
    if (
      claim?.status !== "pending" ||
      this.isSuspended(h.equipmentId) ||
      this.sideOf(h.equipmentId) === "below"
    ) {
      this.endHandover("the load no longer asks");
      return;
    }
    // They have stopped for sure: no need to wait for their declared delay.
    if (h.stopped.every((id) => this.notDrawing(id))) {
      h.until = Math.min(h.until, now + this.handoverWaitMs());
    }
    // Not while the surplus covers the claim: its hold is running.
    if (now >= h.until && claim.engageSince === null) this.endHandover("the surplus did not come");
  }

  /** The load did not start: nothing is stopped for it again for a while. */
  private endHandover(why: string): void {
    const h = this.handover;
    if (!h) return;
    this.handover = null;
    this.handoverBackoffUntil.set(h.equipmentId, Date.now() + HANDOVER_BACKOFF_MS);
    this.logger.info({ equipmentId: h.equipmentId, why }, "Arbiter handover ended without a start");
  }

  /** A load stopped for another one is started again outside arbitration: its
   *  watts will not come. */
  private onTakenBack(equipmentId: string): void {
    if (this.handover?.stopped.includes(equipmentId)) this.endHandover("a stopped load runs again");
  }

  /** Whether the grant pass serves `claim` after the one loads were stopped for. */
  private isBehindHandover(claim: ClaimRecord): boolean {
    const owner = this.handover && this.claims.get(this.handover.claimId);
    return !!owner && owner.id !== claim.id && this.compareClaims(owner, claim) <= 0;
  }

  /** What a claim could count on has just changed, before the meters show it. */
  private resetCoverable(): void {
    for (const c of this.claims.values()) c.coverableSince = null;
  }

  // ── Accounting helpers ──────────────────────────────────────

  private accounting(): ArbiterBalance {
    // #563 — decisions key off the signed readings directly: the release
    // pass on the deficit minus tolerances, the grant pass on what is available
    // plus each claim's own draw. The reservation is applied per-claim through
    // `effectiveWatts` in those passes; there is no longer a summed
    // `availableW`/`reservedW`, which used to feed the display only and made a
    // grant read as phantom surplus while importing.
    return balanceOf(this.emaPowerW ?? 0, this.battery ? (this.battery.emaW ?? 0) : null);
  }

  /** FR-2 three-tier effective watts: live draw → learned → claim watts. */
  private effectiveWatts(claim: ClaimRecord): number {
    const live = this.freshLiveDraw(claim.equipmentId);
    if (live !== null && live !== undefined) return live;
    // Spec 185 FR11 — a granted modulating load is booked at its budget.
    if (claim.mod && claim.mod.budgetW > 0) return claim.mod.budgetW;
    const learned = this.profileOf(claim.equipmentId)?.learned?.watts;
    if (learned !== undefined) return learned;
    return claim.watts;
  }

  private drawEstimate(equipmentId: string): number {
    const live = this.freshLiveDraw(equipmentId);
    if (live !== null && live !== undefined) return live;
    const granted = this.grantedClaimFor(equipmentId);
    if (granted?.mod && granted.mod.budgetW > 0) return granted.mod.budgetW;
    const profile = this.profileOf(equipmentId);
    return profile?.learned?.watts ?? profile?.nominalPowerW ?? 0;
  }

  /**
   * Direct evidence that a load is NOT consuming right now (#732).
   *
   * Measurement first — a fresh own-power reading below the idle threshold is
   * proof, whatever the relay reports.
   *
   * Failing that, the load's own reported on/off STATE, but ONLY for a load
   * that declares no shutdown inertia (review #733). `releaseDelayS` exists
   * for the appliance whose contact opens — reporting itself OFF — while its
   * heat pump keeps drawing for half an hour (#631); on such a load the state
   * report says nothing about the current, and trusting it would hand back the
   * anti-cascade excuse exactly when the tail needs it.
   *
   * A load with neither (no power binding, never reported a state, or an
   * inertial load with no measurement) is unknown, and callers fall back to
   * the grid-export proxy.
   */
  private notDrawing(equipmentId: string): boolean {
    const measured = this.measuredIdle(equipmentId);
    if (measured !== null) return measured;
    if ((this.profileOf(equipmentId)?.releaseDelayS ?? 0) > 0) return false;
    const reportedOn = this.reportedOnOff.get(equipmentId);
    if (reportedOn !== undefined) return !reportedOn;
    return false;
  }

  /**
   * Idleness as the load's OWN meter reports it — `null` when there is no fresh
   * reading, which callers must treat as "unknown", never as "idle" (spec 164
   * FR-2/FR-5: the ribbon may not claim knowledge the arbiter does not have).
   */
  private measuredIdle(equipmentId: string): boolean | null {
    const live = this.freshLiveDraw(equipmentId);
    if (live === null) return null;
    return live < this.idleThresholdW(equipmentId);
  }

  private idleThresholdW(equipmentId: string): number {
    const nominal = this.profileOf(equipmentId)?.nominalPowerW ?? 0;
    return Math.min(IDLE_DRAW_CEIL_W, Math.max(IDLE_DRAW_FLOOR_W, nominal * IDLE_DRAW_RATIO));
  }

  private freshLiveDraw(equipmentId: string): number | null {
    const entry = this.liveDraw.get(equipmentId);
    if (!entry) return null;
    if (Date.now() - entry.at > LIVE_DRAW_FRESH_MS) return null;
    // Clamp to ≥ 0: a bidirectional clamp or EMA noise can report a slightly
    // negative draw, which would understate reservedW and, worse, INCREASE the
    // deficit when a negative-draw load is "revoked" (remaining -= watts).
    return Math.max(0, entry.ema);
  }

  // ── Grant / revoke / release ────────────────────────────────

  private grant(claim: ClaimRecord, initialBudgetW?: number): void {
    if (claim.status !== "pending") return; // released/denied by a re-entrant callback
    claim.status = "granted";
    claim.grantedAt = Date.now();
    claim.engageSince = null;
    claim.coverableSince = null;
    if (this.handover?.claimId === claim.id) this.handover = null;
    claim.divergenceJournaled = false;
    const mod = claim.mod;
    const watts = mod ? (initialBudgetW ?? mod.range.minW) : claim.watts;
    if (mod) {
      mod.budgetW = watts;
      mod.changedAt = claim.grantedAt;
      mod.raiseSince = null;
      mod.balanceAtDecrease = null;
      mod.journaledW = watts;
      mod.journaledAt = claim.grantedAt;
    }
    this.journal({
      kind: "granted",
      equipmentId: claim.equipmentId,
      watts,
      note: claim.note,
    });
    this.emitEvent({
      type: "energy.capacity.granted",
      equipmentId: claim.equipmentId,
      instanceId: claim.instanceId,
      watts,
      note: claim.note,
    });
    this.guarded(claim.onGranted, claim, "onGranted");
    // Spec 185 — the first budget, right after the grant (FR1).
    if (mod?.onBudget && claim.status === "granted") {
      const onBudget = mod.onBudget;
      this.guarded(() => onBudget(watts), claim, "onBudget");
    }
  }

  /** `journalReason` says more than the claimant is told: which reading went
   *  silent (spec 258), where recipes only know `meter-stale`. */
  private revoke(
    claim: ClaimRecord,
    reason: CapacityRevokeReason,
    journalReason: string = reason,
  ): void {
    if (claim.status !== "granted") return; // released by a re-entrant callback
    const watts = Math.round(this.effectiveWatts(claim));
    claim.status = "pending";
    claim.grantedAt = null;
    claim.engageSince = null;
    claim.coverableSince = null;
    this.resetModulation(claim);
    this.clearDrawState(claim.equipmentId);
    this.lastRevokedAt.set(claim.equipmentId, Date.now());
    this.finishLearnerRun(claim.equipmentId);
    const profile = this.profileOf(claim.equipmentId);
    if (profile?.class === "comfort") {
      this.recentComfortRevoke.set(claim.equipmentId, {
        instanceId: claim.instanceId,
        at: Date.now(),
      });
    }
    // Arm the watchdog only when there is something to honor (#732). A load
    // that was drawing nothing at the revoke — physically off, breaker open,
    // thermostat satisfied — cannot make the export "recover", so the proxy
    // below would accuse it the moment the sun drops or another load starts.
    // `watts <= 0` is the same case seen through the effective-watts tier: a
    // 0 W threshold makes any noise dip read as unhonored.
    if (
      (reason === "surplus-deficit" || reason === "priority-preempted") &&
      watts > 0 &&
      !this.notDrawing(claim.equipmentId)
    ) {
      this.watchdogs.push({
        equipmentId: claim.equipmentId,
        at: Date.now(),
        expectedW: watts,
        balanceAtRevoke: this.accounting().balanceW,
      });
    }
    this.journal({
      kind: "revoked",
      equipmentId: claim.equipmentId,
      watts,
      reason: journalReason,
    });
    this.emitEvent({
      type: "energy.capacity.revoked",
      equipmentId: claim.equipmentId,
      instanceId: claim.instanceId,
      watts,
      reason,
    });
    this.guarded(() => claim.onRevoked(reason), claim, "onRevoked");
    // #561 — a revoke for a genuine surplus reason returns the claim to
    // pending. Unless the recipe released it in the onRevoked callback above,
    // the load is now waiting for surplus again: journal it so the timeline
    // reopens a "pending" span right after the "revoked" cell. Disabled /
    // meter-stale / manual-override revokes are excluded — those are not a
    // "still wants it, waiting" situation.
    if (
      (reason === "surplus-deficit" || reason === "priority-preempted") &&
      claim.status === "pending"
    ) {
      this.journal({ kind: "waiting", equipmentId: claim.equipmentId, watts: claim.watts });
    }
  }

  private release(claim: ClaimRecord): void {
    if (claim.status === "denied" || claim.status === "released") return;
    const wasGranted = claim.status === "granted";
    const wasPending = claim.status === "pending";
    claim.status = "released";
    this.resetModulation(claim);
    if (wasGranted) {
      this.finishLearnerRun(claim.equipmentId);
      this.clearDrawState(claim.equipmentId);
    }
    // #584 — close the timeline span for a pending claim too, not only a
    // granted one. `claimCapacity` journals `waiting` when a claim stays
    // pending (#561); without a matching close, a claim released while still
    // pending leaves its "en attente" span open to the window edge in
    // buildLoadTimelines (the "PAC en attente toute la nuit" bug).
    if (wasGranted || wasPending) {
      this.journal({ kind: "released", equipmentId: claim.equipmentId });
      this.emitEvent({
        type: "energy.capacity.released",
        equipmentId: claim.equipmentId,
        instanceId: claim.instanceId,
      });
    }
    this.claims.delete(claim.id);
  }

  private revokeAll(reason: CapacityRevokeReason, journalReason?: string): void {
    for (const claim of this.grantedClaims()) this.revoke(claim, reason, journalReason);
  }

  private suspend(equipmentId: string, why: string, running?: boolean): void {
    this.clearDrawState(equipmentId);
    // #958 — remember the standing state this suspension answers, so the same
    // unchanged state cannot arm another one when the TTL expires. Written for
    // EVERY suspension of a load that is on, not only wall events: a manual
    // order suspended a running load for its TTL and the detector then added a
    // phantom `wall-switch-on` 61 s later, doubling one button press into four
    // hours. `running === false` (a wall-off, a manual off) writes nothing —
    // the load is not running, so there is no standing contradiction to hold.
    const observedOn = running ?? this.reportedOnOff.get(equipmentId);
    if (observedOn === true) this.wallOnSuspendedWhile.set(equipmentId, true);
    const until = Date.now() + this.config.overrideTtlS * 1000;
    this.overridesUntil.set(equipmentId, until);
    if (running === true) this.onTakenBack(equipmentId);
    const granted = this.grantedClaimFor(equipmentId);
    if (granted) this.revoke(granted, "manual-override");
    // `running` reaches the journal so the timeline can tell an OFF-triggered
    // suspension (load stopped → idle) from a takeover that left it on (#535).
    this.journal({ kind: "suspended", equipmentId, reason: why, running });
    this.logger.info({ equipmentId, why }, "Arbitration suspended (manual override)");
    // Force a status event: suspending an IDLE (ungranted) load revokes
    // nothing, so without this the UI (which refreshes on energy.* events)
    // would not learn about the new suspension until the next full fetch —
    // and the "Manual until HH:MM" chip + Resume would not appear.
    this.forceStatusEmit();
  }

  // ── Modulation (spec 185) ───────────────────────────────────

  private resetModulation(claim: ClaimRecord): void {
    if (!claim.mod) return;
    claim.mod.budgetW = 0;
    claim.mod.changedAt = null;
    claim.mod.raiseSince = null;
    claim.mod.balanceAtDecrease = null;
    claim.mod.journaledW = null;
    claim.mod.journaledAt = null;
    this.budgetExcuseUntil.delete(claim.equipmentId);
  }

  /** Granted modulating claims, highest priority first. */
  private modulatingTopDown(): ClaimRecord[] {
    return this.grantedBottomUp()
      .filter((c) => c.mod !== undefined)
      .reverse();
  }

  /** FR12 — the excess of loads that did not follow a budget decrease. */
  private budgetExcessW(): number {
    let sum = 0;
    for (const eq of this.budgetExcuseUntil.keys()) {
      const claim = this.grantedClaimFor(eq);
      if (!claim?.mod) continue;
      const draw = this.freshLiveDraw(eq) ?? claim.mod.budgetW;
      sum += Math.max(0, draw - claim.mod.budgetW);
    }
    return sum;
  }

  /** FR9 — what modulating grants ranked below `equipmentId` hold above their minimum.
   *  Nothing between two loads below the battery (spec 258): it would absorb the
   *  freed watts first. */
  private yieldableBelow(equipmentId: string): number {
    if (this.sideOf(equipmentId) === "below") return 0;
    const rank = this.priorityRank(equipmentId);
    let sum = 0;
    for (const g of this.grantedClaims()) {
      if (!g.mod || g.equipmentId === equipmentId) continue;
      if (this.priorityRank(g.equipmentId) <= rank) continue;
      sum += this.yieldableOf(g);
    }
    return sum;
  }

  /** What a granted load gives without stopping, 0 for a binary one. */
  private yieldableOf(g: ClaimRecord): number {
    if (!g.mod) return 0;
    // What it really holds: a load drawing less than its budget (a car
    // tapering) cannot give back what the export already shows (review).
    const holds = Math.min(g.mod.budgetW, this.freshLiveDraw(g.equipmentId) ?? g.mod.budgetW);
    return Math.max(0, holds - g.mod.range.minW);
  }

  /** FR9 — lower modulating grants ranked below `equipmentId`, lowest first,
   *  until `neededW` is freed. Returns what was freed. */
  private yieldBelow(equipmentId: string, neededW: number, now: number, balanceW: number): number {
    const rank = this.priorityRank(equipmentId);
    let freed = 0;
    for (const g of this.grantedBottomUp()) {
      if (freed >= neededW) break;
      if (!g.mod || g.equipmentId === equipmentId) continue;
      if (this.priorityRank(g.equipmentId) <= rank) continue;
      freed += this.lowerBudgetBy(g, neededW - freed, now, balanceW);
    }
    return freed;
  }

  /** Lower a modulating budget by at least `watts` (on its grid), not below
   *  minW. Returns what was freed. */
  private lowerBudgetBy(claim: ClaimRecord, watts: number, now: number, balanceW: number): number {
    const mod = claim.mod;
    if (!mod || claim.status !== "granted") return 0;
    const room = mod.budgetW - mod.range.minW;
    if (room <= 0 || watts <= 0) return 0;
    const steps = Math.ceil(Math.min(watts, room) / mod.range.stepW);
    const next = Math.max(mod.range.minW, mod.budgetW - steps * mod.range.stepW);
    const freed = mod.budgetW - next;
    this.setBudget(claim, next, now, balanceW);
    return freed;
  }

  /**
   * FR3–FR7 — follow the surplus. `headroom` is what the grant pass left;
   * each claim's own draw is added back so it never reads as surplus gone.
   *
   * Raise slowly: the target must hold a step above for `modulationRaiseHoldS`
   * and the previous change must have settled. Lower fast, with one guard: the
   * meter is an EMA, so right after a decrease the balance still shows the old
   * draw; a second decrease inside the settle window needs it to have
   * worsened by a step, or the same deficit would be paid twice.
   */
  private budgetPass(headroom: Headroom, balanceW: number, now: number): void {
    const settleMs = this.config.modulationSettleS * 1000;
    const holdMs = this.config.modulationRaiseHoldS * 1000;
    for (const claim of this.modulatingTopDown()) {
      const mod = claim.mod;
      if (!mod || claim.status !== "granted") continue;
      const budget = mod.budgetW;
      const step = mod.range.stepW;
      const settling = mod.changedAt !== null && now - mod.changedAt < settleMs;
      // While a change settles, the load (and the meter's EMA) has not caught
      // up: book it at its budget, which is also what the grant pass took off
      // the headroom. Once settled, what it really draws.
      const draw = settling ? budget : (this.freshLiveDraw(claim.equipmentId) ?? budget);
      // Unfloored: the hysteresis below is measured on it, not on the grid.
      // FR3b — the tolerated import is spent at the minimum only: it lets the
      // load start (engage need) and stay at minW through a dip (release
      // pass), but the budget above minW follows the real surplus.
      const ideal =
        draw + availableAt(this.sideOf(claim.equipmentId), headroom) - this.config.engageMarginW;
      let next = budget;
      // Hysteresis of half a step each way (review): with a floored target the
      // budget sat on the opposite threshold after every change and toggled a
      // step every few minutes on a steady surplus.
      if (ideal < budget - step / 2) {
        mod.raiseSince = null;
        const repeated =
          settling && mod.balanceAtDecrease !== null && balanceW >= mod.balanceAtDecrease - step;
        if (!repeated) next = budgetOnGrid(mod.range, ideal);
      } else if (ideal >= budget + step + step / 2 && budget < mod.range.maxW) {
        // The hold only counts once the previous change has settled: counted
        // during it, the meter EMA still shows part of the last step as
        // surplus, and the raise overshot and came back (review).
        // Spec 270: nor with the watts kept for the claim loads were stopped
        // for, whatever this one's rank: they are not a surplus.
        if (settling || this.handover || this.battery?.reading.offline) mod.raiseSince = null;
        else {
          mod.raiseSince ??= now;
          if (now - mod.raiseSince >= holdMs) next = budgetOnGrid(mod.range, ideal);
        }
      } else {
        mod.raiseSince = null;
      }
      if (next !== budget) this.setBudget(claim, next, now, balanceW);
      else this.journalSettledBudget(claim, now);
      takeFrom(headroom, mod.budgetW - draw);
    }
  }

  /** FR14 — the last value of a run of small changes reaches the journal once
   *  the coalescing window has passed, not only on the next change. */
  private journalSettledBudget(claim: ClaimRecord, now: number): void {
    const mod = claim.mod;
    if (!mod || mod.journaledW === null || mod.journaledW === mod.budgetW) return;
    if (mod.journaledAt !== null && now - mod.journaledAt < this.config.budgetJournalMinS * 1000) {
      return;
    }
    mod.journaledW = mod.budgetW;
    mod.journaledAt = now;
    this.journal({ kind: "budget-changed", equipmentId: claim.equipmentId, watts: mod.budgetW });
  }

  private setBudget(claim: ClaimRecord, watts: number, now: number, balanceW: number): void {
    const mod = claim.mod;
    if (!mod || claim.status !== "granted" || watts === mod.budgetW) return;
    const previous = mod.budgetW;
    mod.budgetW = watts;
    mod.changedAt = now;
    mod.raiseSince = null;
    if (watts < previous) {
      mod.balanceAtDecrease = balanceW;
      // FR12 — watch the decrease, unless the load already draws within it.
      this.watchdogs = this.watchdogs.filter(
        (w) => !(w.budgetW !== undefined && w.equipmentId === claim.equipmentId),
      );
      const live = this.freshLiveDraw(claim.equipmentId);
      if (live === null || live > watts + mod.range.stepW / 2) {
        this.watchdogs.push({
          equipmentId: claim.equipmentId,
          at: now,
          expectedW: previous - watts,
          balanceAtRevoke: balanceW,
          budgetW: watts,
        });
      }
    } else {
      mod.balanceAtDecrease = null;
    }
    this.emitEvent({
      type: "energy.capacity.budget",
      equipmentId: claim.equipmentId,
      instanceId: claim.instanceId,
      watts,
    });
    // FR14 — coalesced: a step change per minute would flush the 200-entry
    // ring and the decision table.
    const moved =
      mod.journaledW === null || Math.abs(watts - mod.journaledW) >= this.config.budgetJournalStepW;
    const aged =
      mod.journaledAt === null || now - mod.journaledAt >= this.config.budgetJournalMinS * 1000;
    if (moved || aged) {
      mod.journaledW = watts;
      mod.journaledAt = now;
      this.journal({ kind: "budget-changed", equipmentId: claim.equipmentId, watts });
    }
    if (mod.onBudget) {
      const onBudget = mod.onBudget;
      this.guarded(() => onBudget(watts), claim, "onBudget");
    }
  }

  /** FR12 — a budget decrease: honoured when the load draws within it, or
   *  the export recovered by half the decrease; otherwise its excess becomes
   *  background after `releaseHoldS`, so the next load is not shed for it. */
  private checkBudgetWatchdog(
    w: RevokeWatchdog,
    now: number,
    balanceNow: number,
    holdMs: number,
  ): boolean {
    const claim = this.grantedClaimFor(w.equipmentId);
    if (!claim?.mod || w.budgetW === undefined) return false;
    if (claim.mod.budgetW > w.budgetW) return false; // raised since: moot
    const live = this.freshLiveDraw(w.equipmentId);
    if (live !== null && live <= w.budgetW + claim.mod.range.stepW / 2) {
      this.budgetExcuseUntil.delete(w.equipmentId);
      return false;
    }
    if (balanceNow - w.balanceAtRevoke >= 0.5 * w.expectedW) return false;
    if (now - w.at >= holdMs) {
      this.budgetExcuseUntil.set(w.equipmentId, now + 2 * holdMs);
      this.journal({
        kind: "budget-not-honored",
        equipmentId: w.equipmentId,
        watts: w.budgetW,
        reason: "export did not recover after a budget decrease",
      });
      return false;
    }
    return true;
  }

  // ── Watchdogs & divergence ──────────────────────────────────

  private checkWatchdogs(now: number): void {
    // After a revoke the load has a grace window to actually stop (export to
    // return). Two effects, deliberately DECOUPLED (#631):
    //
    //  - at the GLOBAL releaseHoldS, a still-drawing load is excused as
    //    background (`unresponsive`) so the deficit pass does not cascade onto
    //    the next load down (FR-9 + review decision 12, acceptance "revokes
    //    nobody else"). This stays prompt whatever the declared inertia — the
    //    anti-cascade guarantee must not be delayed.
    //  - `revoke-not-honored` is JOURNALLED only once the load is genuinely
    //    OVERDUE: past its declared shutdown inertia `energyProfile.releaseDelayS`
    //    (default 0 → the global hold). An inertial load (e.g. a thermodynamic
    //    water heater whose heat pump runs ~30 min after its solar contact
    //    opens) thus stops emitting a benign, expected signal while the other
    //    loads keep the tight global grace.
    //
    // The `unresponsive` excuse lasts 2 × the per-load grace so it spans the
    // whole declared shutdown window.
    const holdMs = this.config.releaseHoldS * 1000;
    const balanceNow = this.accounting().balanceW;
    this.watchdogs = this.watchdogs.filter((w) => {
      if (w.budgetW !== undefined) return this.checkBudgetWatchdog(w, now, balanceNow, holdMs);
      if (this.grantedClaimFor(w.equipmentId)) return false; // re-granted, moot
      // Honored, by direct evidence (#732): the load's own measurement (or, for
      // a load declaring no inertia, its reported state) says it has stopped.
      // This outranks the export proxy, which never recovers when the
      // production falls or another load picks up the slack in the same window
      // — an evening revoke used to be flagged unhonored for that reason alone.
      // Drop the background excuse with it: a load that has genuinely stopped
      // must be back in the release pass, and grantable again.
      if (this.notDrawing(w.equipmentId)) {
        this.unresponsiveUntil.delete(w.equipmentId);
        return false;
      }
      // NOT lifting `unresponsiveUntil` here is deliberate (review #733): an
      // export that rose can be the sun coming back or a sibling stopping, so
      // this branch closes the watchdog without claiming the load is idle.
      if (balanceNow - w.balanceAtRevoke >= 0.5 * w.expectedW) return false; // honored
      const graceMs =
        Math.max(this.config.releaseHoldS, this.profileOf(w.equipmentId)?.releaseDelayS ?? 0) *
        1000;
      // Excuse the draw promptly (global hold) to keep the deficit pass from
      // shedding the next load — independent of the declared inertia.
      if (now - w.at >= holdMs && !this.unresponsiveUntil.has(w.equipmentId)) {
        this.unresponsiveUntil.set(w.equipmentId, now + 2 * graceMs);
      }
      // Flag as unhonored only once genuinely overdue (past the declared inertia).
      if (now - w.at >= graceMs) {
        this.journal({
          kind: "revoke-not-honored",
          equipmentId: w.equipmentId,
          watts: w.expectedW,
          reason: "export did not recover (a cloud can mask this)",
        });
        return false;
      }
      return true;
    });
  }

  /**
   * Spec 164 — does the surplus a load was granted actually go anywhere?
   *
   * Audit-only, like the watchdog above: it journals what the load's own meter
   * says and changes no decision. The ribbon paints a grant green; this tells
   * it when that green is describing an allocation nothing consumed (a water
   * heater whose breaker is open, a pump that never started).
   *
   * `drawState` holds what the RIBBON currently shows, not the last reading —
   * a grant paints the consuming green, so the first observation on a grant
   * seeds `true` whatever the meter says, and a load idle from the start flips
   * once, one confirmation window in, instead of being taken for
   * already-journaled.
   */
  private checkGrantDraw(now: number): void {
    for (const claim of this.grantedClaims()) {
      const eq = claim.equipmentId;
      const idle = this.measuredIdle(eq);
      if (idle === null) {
        // Spec 164 — no fresh measurement: a stale window must not mature into
        // a transition when the data comes back (FR-5).
        this.drawChangeSince.delete(eq);
        // Spec 166 — a state the METER set is held through staleness, exactly
        // as spec 164 holds it. An intent must not overwrite an observation
        // because the device went quiet for a minute: on a load reporting
        // slower than LIVE_DRAW_FRESH_MS the two would take turns, and the
        // ribbon (and its journal) would flap once per reporting gap.
        if (this.drawState.has(eq) && !this.declarationDriven.has(eq)) continue;
        // What is left is a grant no measurement has ever described, which is
        // the case this spec exists for: a load with no meter of its own.
        const declared = this.declaredNeed.get(eq);
        // Nothing measured and nothing declared: hold what the ribbon shows.
        if (declared === undefined) continue;
        // Compare against what the ribbon is ACTUALLY showing: an unobserved
        // grant renders as drawing (`resolveLoadState` only tests `=== false`),
        // so declaring `true` first thing changes nothing and must not journal
        // a transition that never happened.
        const shown = this.drawState.get(eq) ?? true;
        this.drawState.set(eq, declared);
        this.declarationDriven.add(eq);
        if (shown === declared) continue;
        // A declaration is a statement, not a noisy sample, so it applies at
        // once — DRAW_CONFIRM_MS exists to absorb measurement jitter and has
        // nothing to absorb here.
        this.journal({
          kind: declared ? "draw-started" : "draw-stopped",
          equipmentId: eq,
          watts: 0,
        });
        continue;
      }
      if (!this.drawState.has(eq)) {
        this.drawState.set(eq, true);
        continue;
      }
      const drawing = !idle;
      if (this.drawState.get(eq) === drawing) {
        this.declarationDriven.delete(eq);
        this.drawChangeSince.delete(eq);
        continue;
      }
      // Spec 166 — the ribbon is showing what a claimant declared, and the
      // first fresh measurement to contradict it wins immediately. The
      // confirmation window absorbs measurement jitter; a declaration is not a
      // measurement, so there is nothing to absorb, and waiting would be worse
      // than useless: on a load whose meter reports slower than
      // LIVE_DRAW_FRESH_MS, the stale ticks in between reset `drawChangeSince`
      // on every pass, so the window could never mature and a load drawing
      // 2 kW would read "granted, consuming nothing" for ever.
      if (this.declarationDriven.has(eq)) {
        this.declarationDriven.delete(eq);
        this.drawChangeSince.delete(eq);
        this.drawState.set(eq, drawing);
        this.journal({
          kind: drawing ? "draw-started" : "draw-stopped",
          equipmentId: eq,
          watts: Math.round(this.freshLiveDraw(eq) ?? 0),
        });
        continue;
      }
      // Measure how long the contradiction has HELD, from its onset.
      const since = this.drawChangeSince.get(eq) ?? now;
      this.drawChangeSince.set(eq, since);
      if (drawing) {
        const restart = this.restartConfirmed(eq, since);
        if (restart === null) this.drawChangeSince.delete(eq);
        if (!restart || now - since < DRAW_START_CONFIRM_MS) continue;
      } else if (now - since < DRAW_CONFIRM_MS) continue;
      this.drawState.set(eq, drawing);
      this.drawChangeSince.delete(eq);
      this.journal({
        kind: drawing ? "draw-started" : "draw-stopped",
        equipmentId: eq,
        watts: Math.round(this.freshLiveDraw(eq) ?? 0),
      });
    }
  }

  /**
   * #1517 — does the load's meter itself back a restart first seen at `since`?
   * The smoothed draw is not enough over so short a window: one spike keeps it
   * above the idle threshold for longer than that, zeros following or not.
   * `true` once a later reading is above the threshold too, `false` while none
   * has come, `null` when the latest one is back under it: a blip.
   */
  private restartConfirmed(equipmentId: string, since: number): boolean | null {
    const entry = this.liveDraw.get(equipmentId);
    if (!entry || entry.last < this.idleThresholdW(equipmentId)) return null;
    return entry.at > since;
  }

  /** Spec 164 — every path out of a grant ends the draw observation. Spec 166:
   *  the claimant's declaration goes with it, so it cannot survive into a later
   *  grant and describe a load from what a previous claim wanted. */
  private clearDrawState(equipmentId: string): void {
    this.drawState.delete(equipmentId);
    this.drawChangeSince.delete(equipmentId);
    this.declaredNeed.delete(equipmentId);
    this.declarationDriven.delete(equipmentId);
  }

  private checkStateDivergence(now: number): void {
    const confirmMs = this.config.divergenceConfirmS * 1000;
    for (const [equipmentId, reportedOn] of this.reportedOnOff) {
      // FR-6 reacts on deferrable loads only: a comfort load (thermostat-led)
      // legitimately switches itself on and off, so a mismatch with the
      // arbiter's book is regulation, not a human at a wall switch. Its state
      // is still OBSERVED above for #535 (unclaimed-run end, `running`).
      if (this.profileOf(equipmentId)?.class !== "deferrable") continue;
      // An EV charger's on/off reading follows the CAR, not a hand at a wall
      // switch: a sleeping car keeps a charger that was switched on reading
      // off (the dé reports "drawing", not its own switch). Read as a wall
      // event, that suspended the charger for two hours right after a recipe
      // started it (owner's installation, 2026-10-04). People's orders still
      // suspend it through onOrderExecuted.
      if (this.equipments.getById(equipmentId)?.type === "ev_charger") {
        this.divergenceSince.delete(equipmentId);
        continue;
      }
      if (this.isSuspended(equipmentId)) {
        this.divergenceSince.delete(equipmentId);
        continue;
      }
      const granted = this.grantedClaimFor(equipmentId) !== undefined;
      const recipeOn = this.recipeWantsOn.get(equipmentId);
      // A recipe's own order is never a wall event: a granted load the recipe
      // turned on but that reports off (recipeOn === true) is the actuation lag
      // the confirm window exists to absorb, not a divergence to punish.
      const wallOff = granted && !reportedOn && recipeOn !== false;
      // #958 — a suspension answers an EVENT, not the standing state it leaves
      // behind. The same unchanged state must never arm a second one: the TTL
      // expired into an identical suspension a minute later, for ever, so the
      // load could never be adopted back, and "resume control now" was undone
      // 62 s after every press.
      //
      // Deliberately NOT also skipped while something is claiming the load. A
      // recipe that claims through the whole solar day would leave a load a
      // person switched on unprotected for the day, and the arbiter would
      // revoke it out from under them on the first deficit — the exact fight
      // this detector exists to avoid. The protection is deferred by one TTL,
      // never removed.
      const wallOnRaw = !granted && reportedOn && recipeOn !== true;
      const alreadySuspendedForThis = this.wallOnSuspendedWhile.get(equipmentId) === reportedOn;
      const wallOn = wallOnRaw && !alreadySuspendedForThis;
      // Past its one suspension the load IS running outside arbitration, and
      // nothing else says so: `unclaimedRunning` is fed by recipe ON orders
      // only, so a load somebody started by hand left the surface painting it
      // "en attente" — or nothing at all — while it drew from the grid.
      if (wallOnRaw && alreadySuspendedForThis && !this.unclaimedRunning.has(equipmentId)) {
        this.unclaimedRunning.add(equipmentId);
        this.journal({
          kind: "unclaimed-run",
          equipmentId,
          reason: "running outside arbitration",
        });
      }
      if (!wallOff && !wallOn) {
        this.divergenceSince.delete(equipmentId);
        continue;
      }
      // Arm from onset: measure how long the contradiction has HELD, not how
      // long ago the device last changed state (which may predate the grant).
      const since = this.divergenceSince.get(equipmentId) ?? now;
      this.divergenceSince.set(equipmentId, since);
      if (now - since < confirmMs) continue;
      this.divergenceSince.delete(equipmentId);
      // Stable codes (not free text) so the UI journal can translate them.
      // wallOn ⇔ the load is on: exactly one of wallOff/wallOn holds here.
      this.suspend(equipmentId, wallOff ? "wall-switch-off" : "wall-switch-on", wallOn);
    }
  }

  // ── Learner (FR-2 middle tier) ──────────────────────────────

  private finishLearnerRun(equipmentId: string): void {
    const samples = this.runSamples.get(equipmentId);
    this.runSamples.delete(equipmentId);
    if (!samples || samples.length < LEARN_MIN_SAMPLES) return;
    const profile = this.profileOf(equipmentId);
    if (!profile) return;
    const watts = Math.round(trimmedMedian(samples));
    const runs = (profile.learned?.runs ?? 0) + 1;
    this.equipments.setEnergyProfileLearned(equipmentId, {
      watts,
      atIso: new Date().toISOString(),
      runs,
    });
  }

  // ── Small helpers ───────────────────────────────────────────

  private profileOf(equipmentId: string): EnergyLoadProfile | undefined {
    return this.equipments.getById(equipmentId)?.energyProfile;
  }

  private nameOf(equipmentId: string): string {
    return this.equipments.getById(equipmentId)?.name ?? equipmentId;
  }

  private isPowerAlias(equipmentId: string, alias: string): boolean {
    return (
      livePowerBindingOf(this.equipments.getDataBindingsWithValues(equipmentId))?.alias === alias
    );
  }

  /**
   * Whether `alias` is the equipment's on/off STATE binding (#535 review):
   * mirrors isPowerAlias — prefer a state-categorised binding, fall back to
   * the conventional "state" alias (plugs/switches categorise as generic),
   * then to a BOOLEAN-valued "power" alias: cloud-API loads (the Panasonic
   * PAC) expose their on/off switch under "power" — a wattmeter binding reads
   * numeric there and never matches `isBooleanState`.
   */
  private isStateAlias(equipmentId: string, alias: string): boolean {
    const bindings = this.equipments.getDataBindingsWithValues(equipmentId);
    const type = this.equipments.getById(equipmentId)?.type;
    // What the load says of itself: a machine's state, a charger's on/off, the
    // mode of a pool heat pump.
    const isOwn = ({ category }: { category: string }) =>
      category === "appliance_state" ||
      (type === "ev_charger" && category === "on_off_state") ||
      (type === "pool_heat_pump" && category === "operation_mode");
    const stateBinding =
      // Its own state, not the relay of a plug beside it.
      bindings.find((b) => b.alias === "state" && isOwn(b)) ??
      // eslint-disable-next-line no-restricted-syntax -- whichever of the two comes first, on purpose
      bindings.find((b) => isOwn(b) || b.category === "on_off_state") ??
      bindings.find((b) => b.alias === "state") ??
      bindings.find((b) => b.alias === "power" && isBooleanState(b.value));
    return stateBinding?.alias === alias;
  }

  private grantedClaims(): ClaimRecord[] {
    return [...this.claims.values()].filter((c) => c.status === "granted");
  }

  private hasGrants(): boolean {
    return this.grantedClaims().length > 0;
  }

  private grantedClaimFor(equipmentId: string): ClaimRecord | undefined {
    return this.grantedClaims().find((c) => c.equipmentId === equipmentId);
  }

  private pendingClaimFor(equipmentId: string): ClaimRecord | undefined {
    return [...this.claims.values()].find(
      (c) => c.equipmentId === equipmentId && c.status === "pending",
    );
  }

  private priorityRank(equipmentId: string): number {
    const idx = this.order.indexOf(equipmentId);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  }

  private grantedBottomUp(): ClaimRecord[] {
    return this.grantedClaims().sort(
      (a, b) => this.priorityRank(b.equipmentId) - this.priorityRank(a.equipmentId),
    );
  }

  private pendingOrdered(): ClaimRecord[] {
    return [...this.claims.values()]
      .filter((c) => c.status === "pending")
      .sort((a, b) => this.compareClaims(a, b));
  }

  /** The order the grant pass serves claims in: slack, then the list. */
  private compareClaims(a: ClaimRecord, b: ClaimRecord): number {
    const slackRank: Record<CapacitySlack, number> = { none: 0, some: 1, high: 2 };
    return (
      slackRank[a.slack] - slackRank[b.slack] ||
      this.priorityRank(a.equipmentId) - this.priorityRank(b.equipmentId)
    );
  }

  private minOnMs(equipmentId: string): number {
    return (this.profileOf(equipmentId)?.minOnS ?? 900) * 1000;
  }

  private minOffMs(equipmentId: string): number {
    return (this.profileOf(equipmentId)?.minOffS ?? 300) * 1000;
  }

  private isSuspended(equipmentId: string): boolean {
    const until = this.overridesUntil.get(equipmentId);
    return until !== undefined && until > Date.now();
  }

  /**
   * Surplus this claim has to see before it can engage.
   *
   * No floor at 0 (review #6): a claim whose `toleratedImportW` exceeds
   * `watts + engageMarginW` is explicitly willing to run while importing that
   * much, so a negative need is meaningful and must survive to the caller.
   * With a home battery the tolerance does not count (spec 258): the watts it
   * excuses would come from the battery.
   */
  private engageNeedW(claim: ClaimRecord): number {
    return (
      claim.watts +
      this.config.engageMarginW -
      engageToleranceW(this.battery !== null, claim.toleratedImportW)
    );
  }

  private pendingReason(claim: ClaimRecord, balance: ArbiterBalance): string {
    if (this.isSuspended(claim.equipmentId)) return "override-active";
    // Compared against `now`: only the pass prunes expired entries, and this
    // runs from `getPublicState` between passes (#807 review).
    const unresponsiveUntil = this.unresponsiveUntil.get(claim.equipmentId);
    if (unresponsiveUntil !== undefined && unresponsiveUntil > Date.now()) return "unresponsive";
    const revokedAt = this.lastRevokedAt.get(claim.equipmentId);
    if (revokedAt !== undefined && Date.now() - revokedAt < this.minOffMs(claim.equipmentId)) {
      return "min-off-cooldown";
    }
    if (this.isBehindHandover(claim)) return "handover";
    const availableW = availableAt(this.sideOf(claim.equipmentId), balance);
    return `insufficient-surplus:${Math.max(0, Math.round(availableW))}`;
  }

  private runState(): ArbiterRunState {
    if (!this.config.enabled) return "disabled";
    return this.staleReading(Date.now()) ? "degraded" : "active";
  }

  /** The reading the balance misses, as the journal names it, or null. */
  private staleReading(
    now: number,
  ): "meter-stale" | "battery-stale" | "battery-contradicted" | null {
    if (this.isMeterStale(now)) return "meter-stale";
    if (!this.battery || this.battery.reading.fresh) return null;
    return this.battery.reading.contradicted ? "battery-contradicted" : "battery-stale";
  }

  private isMeterStale(now: number): boolean {
    return this.lastMeterAt === null || now - this.lastMeterAt > this.config.staleAfterS * 1000;
  }

  /** Spec 258: a change of the battery's row, on the same quantum. */
  private batteryStatusKey(): string {
    const b = this.battery;
    if (!b) return "";
    return [b.equipmentId, quantizeW(b.emaW ?? 0), Math.round(b.reading.level ?? -1)].join("|");
  }

  private emitStatus(signedSurplusW?: number): void {
    const state = this.runState();
    // Coarsen to the nearest 25 W so the status event fires on a meaningful
    // change, not on every meter sample (the raw surplus jitters by >1 W
    // almost continuously — review #7; the architecture wants "on change").
    // #563 — the emitted figure is the TRUE signed balance, consistent with the pill in getPublicState.
    const raw = signedSurplusW ?? this.accounting().balanceW;
    const quantized = quantizeW(raw);
    const availableSurplusW = state === "active" ? quantized : null;
    // Spec 165 — dormancy is part of what the surface shows and it flips on
    // sunset alone, with no meter change behind it. Without it here, an open
    // tab keeps the deficit sticker (and its loads "waiting") until the next
    // 25 W move, which after sunset can be minutes away.
    const dormant = this.isDormant(quantized);
    // #1262 — a claim starting or dropping its engage hold changes the
    // roster's countdown with no 25 W move behind it, so it counts as a change.
    const holding = [...this.claims.values()]
      .filter((c) => c.status === "pending" && c.engageSince !== null)
      .map((c) => `${c.equipmentId}@${c.engageSince}`)
      .sort()
      .join(",");
    const battery = this.batteryStatusKey();
    const prev = this.lastStatus;
    if (
      prev &&
      prev.state === state &&
      prev.availableSurplusW === availableSurplusW &&
      prev.dormant === dormant &&
      prev.holding === holding &&
      prev.battery === battery
    ) {
      return;
    }
    this.lastStatus = { state, availableSurplusW, dormant, holding, battery };
    this.emitEvent({ type: "energy.arbiter.status", state, availableSurplusW });
  }

  private journal(
    entry: Omit<ArbiterDecision, "atIso" | "equipmentName"> & { equipmentId?: string },
  ): void {
    const full: ArbiterDecision = {
      atIso: new Date().toISOString(),
      equipmentName: entry.equipmentId ? this.nameOf(entry.equipmentId) : undefined,
      ...entry,
    };
    this.journalEntries.push(full);
    if (this.journalEntries.length > JOURNAL_CAP) this.journalEntries.shift();
    // Spec 147 — persist so the journal survives a restart (never throws).
    this.journalStore?.insert(full);
    const { kind, ...ctx } = full;
    this.logger.info({ decision: kind, ...ctx }, `Arbiter decision: ${kind}`);
  }

  private emitEvent(event: EngineEvent): void {
    this.eventBus.emit(event);
  }

  private guarded(fn: () => void, claim: ClaimRecord, which: string): void {
    try {
      fn();
    } catch (err) {
      this.logger.error(
        { err, equipmentId: claim.equipmentId, instanceId: claim.instanceId, callback: which },
        "Recipe claim callback threw",
      );
    }
  }
}
