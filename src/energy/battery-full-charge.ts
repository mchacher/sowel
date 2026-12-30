/**
 * Spec 275, FR4: when a battery must be charged to 100 % from the grid.
 *
 * A battery sets its level right only when it is full. The sun does it most of
 * the year: this one acts when it has not for a number of days, in the longest
 * off-peak period. Pure: no clock, no sending; `save` keeps what must outlive a
 * restart.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MINUTE_MS = 60_000;
/** Periods it may take before it is given up until the next date. */
export const MAX_TRIES = 3;
/** Asked to charge, it takes nothing for this long: full for itself, or too cold. */
export const STUCK_MS = 15 * MINUTE_MS;
/** Under this a full charge is not worth starting, nor its silence a sign. */
export const LEAST_CHARGE_W = 100;
/** It says 100 % for this long: a level that jumps is not a full battery. */
export const FULL_FOR_MS = 2 * MINUTE_MS;
const STUCK_TAKES_W = 25;

export interface FullChargeMemory {
  /** When it last said 100 % (ms). */
  lastAt: number | null;
  /** When a charge was given up (ms): the days count from there. */
  missedAt: number | null;
  /** Periods started since it is due, and the end of the last one (ms). */
  tries: number;
  until: number | null;
  /** In that period it stopped taking power before 100 %. */
  stuck: boolean;
}

const NOTHING: FullChargeMemory = {
  lastAt: null,
  missedAt: null,
  tries: 0,
  until: null,
  stuck: false,
};

export interface FullChargeInput {
  now: number;
  /** Null when it cannot be trusted. */
  level: number | null;
  /** Between two full charges, null for never. */
  days: number | null;
  isCheap: (at: number) => boolean;
}

export function parseFullCharge(raw: string | undefined): FullChargeMemory {
  let read: unknown = null;
  try {
    read = JSON.parse(raw ?? "null");
  } catch {
    // A broken text is one never written.
  }
  if (typeof read !== "object" || read === null) return NOTHING;
  const stored = read as Partial<Record<keyof FullChargeMemory, unknown>>;
  const date = (v: unknown) => {
    const at = typeof v === "string" ? Date.parse(v) : NaN;
    return Number.isFinite(at) ? at : null;
  };
  return {
    lastAt: date(stored.lastAt),
    missedAt: date(stored.missedAt),
    tries: typeof stored.tries === "number" ? stored.tries : 0,
    until: date(stored.until),
    stuck: stored.stuck === true,
  };
}

export function formatFullCharge(memory: FullChargeMemory): string {
  const date = (at: number | null) => (at === null ? null : new Date(at).toISOString());
  return JSON.stringify({
    ...memory,
    lastAt: date(memory.lastAt),
    missedAt: date(memory.missedAt),
    until: date(memory.until),
  });
}

/** When the next one is due (ms), null when it is at once, or never. */
export function fullChargeDueAt(
  { lastAt, missedAt }: Pick<FullChargeMemory, "lastAt" | "missedAt">,
  days: number | null,
): number | null {
  const from = Math.max(lastAt ?? 0, missedAt ?? 0);
  return days === null || from === 0 ? null : from + days * DAY_MS;
}

/**
 * The cheap period of `now`, when it is the longest one within a day of it. Two
 * of the same length: the night's, the other one is the sun's.
 */
export function longestCheapPeriod(
  now: number,
  isCheap: (at: number) => boolean,
): { start: number; end: number } | null {
  const from = Math.floor(now / MINUTE_MS) * MINUTE_MS;
  if (!isCheap(from)) return null;
  const periods: { start: number; end: number }[] = [];
  let start: number | null = null;
  for (let at = from - DAY_MS; at <= from + DAY_MS; at += MINUTE_MS) {
    const cheap = at < from + DAY_MS && isCheap(at);
    if (cheap) start ??= at;
    else if (start !== null) {
      periods.push({ start, end: at });
      start = null;
    }
  }
  const worth = (p: { start: number; end: number }) => {
    const hour = new Date(p.start).getHours();
    return p.end - p.start + (hour >= 20 || hour < 6 ? 1 : 0);
  };
  const mine = periods.find((p) => p.start <= from && from < p.end)!;
  return periods.every((p) => worth(p) <= worth(mine)) ? mine : null;
}

export class FullCharge {
  private memory: FullChargeMemory;
  private stuckSince: number | null = null;
  private fullSince: number | null = null;
  /** The minute the periods were last looked at: it costs, and changes nothing sooner. */
  private lookedAt = 0;

  constructor(
    raw: string | undefined,
    private readonly save: (raw: string) => void,
  ) {
    this.memory = parseFullCharge(raw);
  }

  get state(): Readonly<FullChargeMemory> {
    return this.memory;
  }

  /**
   * Whether the grid charges it now. Outside such a period it serves the house
   * as usual, even when the last one was too short: held until the next, it
   * would be of no use for days.
   */
  isCharging({ now, level, days, isCheap }: FullChargeInput): boolean {
    this.forgetTheFuture(now);
    const { lastAt, tries, until, stuck } = this.memory;
    this.fullSince = level !== null && level >= 100 ? (this.fullSince ?? now) : null;
    if (this.fullSince !== null && now - this.fullSince >= FULL_FOR_MS) {
      // Written once an hour while it stays full.
      if (tries > 0 || lastAt === null || now - lastAt >= HOUR_MS) {
        this.keep({ ...NOTHING, lastAt: now });
      }
      return false;
    }
    if (days === null) return false;
    if (until !== null && now < until) return !stuck && isCheap(now);
    if (tries >= MAX_TRIES) {
      this.keep({ ...NOTHING, lastAt, missedAt: now });
      return false;
    }
    const period = this.period(now, fullChargeDueAt(this.memory, days), isCheap);
    if (!period) return false;
    this.keep({ ...this.memory, tries: tries + 1, until: period.end, stuck: false });
    return true;
  }

  /** What it takes while it is asked to charge, `askedW` being what it accepted. */
  watch(now: number, askedW: number, powerW: number): void {
    if (askedW < LEAST_CHARGE_W || powerW >= STUCK_TAKES_W) {
      this.stuckSince = null;
      return;
    }
    this.stuckSince ??= now;
    if (now - this.stuckSince < STUCK_MS) return;
    this.stuckSince = null;
    this.keep({ ...this.memory, stuck: true });
  }

  /** Its readings stopped, or the clock moved: nothing seen before counts. */
  restart(): void {
    this.stuckSince = null;
    this.fullSince = null;
    this.lookedAt = 0;
  }

  /** Due before the period ends, and with enough of it left to be worth a try. */
  private period(
    now: number,
    dueAt: number | null,
    isCheap: (at: number) => boolean,
  ): { end: number } | null {
    if (dueAt !== null && dueAt >= now + DAY_MS) return null;
    if (now - this.lookedAt < MINUTE_MS) return null;
    this.lookedAt = now;
    const period = longestCheapPeriod(now, isCheap);
    if (!period || (dueAt !== null && dueAt >= period.end)) return null;
    const enough = Math.min(HOUR_MS, (period.end - period.start) / 2);
    return period.end - now >= enough ? period : null;
  }

  /** Dates written before the clock was set back. */
  private forgetTheFuture(now: number): void {
    const { lastAt, missedAt, until } = this.memory;
    const ahead = (at: number | null, by: number) => at !== null && at > now + by;
    if (!ahead(lastAt, MINUTE_MS) && !ahead(missedAt, MINUTE_MS) && !ahead(until, DAY_MS + HOUR_MS))
      return;
    this.lookedAt = 0;
    this.keep({
      ...this.memory,
      lastAt: ahead(lastAt, 0) ? now : lastAt,
      missedAt: ahead(missedAt, 0) ? now : missedAt,
      until: ahead(until, DAY_MS + HOUR_MS) ? now : until,
    });
  }

  private keep(memory: FullChargeMemory): void {
    this.memory = memory;
    this.save(formatFullCharge(memory));
  }
}
