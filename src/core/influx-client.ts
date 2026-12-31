import { InfluxDB, Point, setLogger } from "@influxdata/influxdb-client";
import type { EventBus } from "./event-bus.js";
import { InfluxWriter } from "./influx-writer.js";
import type { InfluxWriterEvents, InfluxWriterTuning, WriteFailure } from "./influx-writer.js";
import type { Logger } from "../core/logger.js";
import { houseTimezone } from "./timezone.js";

export interface InfluxConfig {
  url: string;
  token: string;
  org: string;
  bucket: string;
}

/** Default retention durations in seconds. */
export const DEFAULT_RETENTION = {
  raw: 7 * 86_400, // 7 days
  hourly: 90 * 86_400, // 90 days
  daily: 5 * 365 * 86_400, // 5 years
} as const;

/** Energy-specific retention — longer than general sensors. */
export const ENERGY_RETENTION = {
  hourly: 2 * 365 * 86_400, // 2 years
  daily: 10 * 365 * 86_400, // 10 years
} as const;

/**
 * Hourly rain kept for a year (spec 186). Rain is summed from the hourly
 * bucket, which keeps 90 days (the daily bucket only stores means). A
 * dedicated bucket keeps the same hourly points for a year so "last rain" can
 * be looked up 6 months back. It stores hours, not days: days are cut at local
 * midnight when queried, so nothing stored depends on the time zone.
 */
export const RAIN_HOURLY_RETENTION = 365 * 86_400;
/** Spec 275: a home battery's reports, long enough to compare a winter and a summer. */
export const BATTERY_RETENTION = 365 * 86_400;

/**
 * How far back the startup backfill copies, one day inside the retention: a
 * point older than the retention would be dropped and fail the write.
 */
const RAIN_BACKFILL_DAYS = 364;

/**
 * Most points kept in memory per bucket while InfluxDB is away (#1701). One
 * point takes about 280 bytes, so the raw bucket's bound is about 55 MB and
 * the four writers together stay under 75 MB. A normal house writes 1 to 3
 * points a second: 200 000 points are 18 hours or more. Past the bound the
 * library drops the oldest 30 %.
 */
export const MAX_BUFFERED_POINTS = { raw: 200_000, other: 20_000 } as const;

/**
 * How long writes must have failed before the alarm. Long enough for InfluxDB
 * to restart, be updated, or start after Sowel on a slow machine.
 */
export const WRITE_ALARM_GRACE_MS = 5 * 60_000;

/** Time given to the last flush, inside the 8 s of the whole shutdown. */
const DISCONNECT_FLUSH_MS = 2_000;

/** An unstable InfluxDB is logged at most this often per bucket, in ms. */
const FAILING_LOG_INTERVAL_MS = 60_000;

/** Named in the viewer's language by the UI, like the other core sources. */
const HISTORY_ALARM_SOURCE = "history";

/** Timings and bounds, shortened by the tests. */
export interface InfluxClientTuning extends InfluxWriterTuning {
  maxBufferedPoints?: number;
  alarmGraceMs?: number;
}

/** A writer whose last request failed. */
interface FailingWriter {
  /** Monotonic: a clock set at boot must not count as an outage. */
  sinceMs: number;
  failure: WriteFailure;
  lost: number;
  /** It failed for longer than the grace: it holds the alarm of its kind. */
  alarmed: boolean;
  logged: boolean;
}

export interface RetentionStatus {
  buckets: {
    raw: { name: string; retentionSeconds: number } | null;
    hourly: { name: string; retentionSeconds: number } | null;
    daily: { name: string; retentionSeconds: number } | null;
  };
  tasks: {
    hourly: { id: string; status: string; lastRunAt?: string } | null;
    daily: { id: string; status: string; lastRunAt?: string } | null;
  };
  setupComplete: boolean;
}

/**
 * Thin wrapper around the InfluxDB 2.x client.
 * Provides connect, disconnect, health check, and buffered write.
 */
export class InfluxClient {
  private logger: Logger;
  private client: InfluxDB | null = null;
  /** One long-lived writer per bucket written to, opened at its first point. */
  private writers = new Map<string, InfluxWriter>();
  private config: InfluxConfig | null = null;
  private _connected = false;

  /** Counters for /api/v1/history/status */
  private pointsWritten24h = 0;
  private errors24h = 0;
  private counterResetAt = Date.now();

  /** Writers whose last request failed, and the alarms raised for them (#1701). */
  private failing = new Map<InfluxWriter, FailingWriter>();
  private alarms = new Map<WriteFailure["kind"], { bucket: string; lost: number }>();
  private failingLoggedAt = new Map<string, number>();

  private readonly writerEvents: InfluxWriterEvents = {
    onWritten: (writer, points) => {
      this.maybeResetCounters();
      this.pointsWritten24h += points;
      this.onWriteRecovered(writer);
    },
    onError: (writer, err, failure) => {
      this.tickError();
      if (failure) this.onWriteFailing(writer, err, failure);
    },
    onLost: (writer, points) => {
      const state = this.failing.get(writer);
      if (state) state.lost += points;
    },
  };

  constructor(
    logger: Logger,
    private readonly eventBus: EventBus | null = null,
    private readonly tuning: InfluxClientTuning = {},
  ) {
    this.logger = logger.child({ module: "influx-client" });
    // The library writes to the console by default. What matters is logged by
    // the writers; the rest, one line per failed try, is for debugging.
    setLogger({
      error: (message, err) => this.logger.debug({ err }, message),
      warn: (message, err) => this.logger.debug({ err }, message),
    });
  }

  /**
   * Connect to InfluxDB with the given config.
   */
  connect(config: InfluxConfig): void {
    this.disconnect();

    this.config = config;
    this.client = new InfluxDB({
      url: config.url,
      token: config.token,
    });

    this._connected = true;
    this.logger.info(
      { url: config.url, org: config.org, bucket: config.bucket },
      "InfluxDB client connected",
    );
  }

  /** Flush pending writes and close the client. */
  async disconnect(): Promise<void> {
    // Every field is cleared BEFORE the first await, and the flush happens after.
    // `connect()` is synchronous and calls this without awaiting, so anything
    // left after an await runs as a microtask — after `connect()` has installed
    // the new config — and would null the config it had just set. That is not
    // hypothetical: it happened here, and the symptom was every bucket and
    // downsampling task failing at startup with "cannot read properties of null".
    const writers = [...this.writers.values()];
    this.writers.clear();
    this.failing.clear();
    this.client = null;
    this._connected = false;
    this.config = null;

    // All at once and bounded: with InfluxDB down, a stop must not wait for it.
    await Promise.all(
      writers.map(async (writer) => {
        const lost = await writer.close(DISCONNECT_FLUSH_MS);
        if (lost > 0) {
          this.logger.warn(
            { bucket: writer.bucket, points: lost },
            "Points still waiting for InfluxDB at the disconnect are lost",
          );
        }
      }),
    );
  }

  isConnected(): boolean {
    return this._connected;
  }

  /**
   * Health check: ping InfluxDB and validate token.
   * Returns { reachable, authenticated } so the caller can report specific errors.
   */
  async ping(): Promise<boolean> {
    const detail = await this.pingDetail();
    return detail.reachable && detail.authenticated;
  }

  /**
   * Detailed health check with separate reachability and auth status.
   */
  async pingDetail(): Promise<{ reachable: boolean; authenticated: boolean }> {
    if (!this.config) return { reachable: false, authenticated: false };
    try {
      // 1. Check reachability (unauthenticated)
      const pingResp = await fetch(`${this.config.url}/ping`);
      if (!pingResp.ok && pingResp.status !== 204) {
        return { reachable: false, authenticated: false };
      }

      // 2. Validate token by querying orgs
      const authResp = await fetch(
        `${this.config.url}/api/v2/orgs?org=${encodeURIComponent(this.config.org)}`,
        { headers: { Authorization: `Token ${this.config.token}` } },
      );
      return { reachable: true, authenticated: authResp.ok };
    } catch {
      return { reachable: false, authenticated: false };
    }
  }

  /**
   * Wait until InfluxDB answers the org lookup the setup methods start with.
   *
   * On a fresh `docker compose up`, `depends_on` only waits for the container to
   * start: Sowel boots a few seconds before InfluxDB accepts requests, every
   * `ensure*` call then finds no org and skips, and nothing retries (#1284).
   * Returns true as soon as the org resolves, false once `timeoutMs` has passed.
   * Never throws.
   */
  async waitUntilReady(
    options: { timeoutMs?: number; intervalMs?: number } = {},
  ): Promise<boolean> {
    const timeoutMs = options.timeoutMs ?? 120_000;
    const intervalMs = options.intervalMs ?? 2_000;
    const deadline = Date.now() + timeoutMs;
    let waiting = false;
    for (;;) {
      if (!this.config) return false;
      if ((await this.getOrgId()) !== null) {
        if (waiting) this.logger.info("InfluxDB is ready");
        return true;
      }
      if (Date.now() + intervalMs > deadline) return false;
      if (!waiting) {
        waiting = true;
        this.logger.info("Waiting for InfluxDB to accept requests before the bucket setup");
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  /** Buffer a single data point. Non-blocking, fire-and-forget. */
  writePoint(point: Point): void {
    if (!this.config) {
      this.logger.debug("writePoint called but InfluxDB is not connected, skipping");
      return;
    }
    this.buffer(this.config.bucket, point);
  }

  /** Get the current config (org/bucket needed by query builder). */
  getConfig(): InfluxConfig | null {
    return this.config;
  }

  /** Get underlying InfluxDB client instance (for queries). */
  getClient(): InfluxDB | null {
    return this.client;
  }

  /**
   * 24h stats (auto-resets after 24h): points InfluxDB accepted, and write
   * requests that failed, retries included.
   */
  getStats(): { pointsWritten24h: number; errors24h: number } {
    this.maybeResetCounters();
    return { pointsWritten24h: this.pointsWritten24h, errors24h: this.errors24h };
  }

  // ============================================================
  // Bucket & Task Management (IT5: Retention & Downsampling)
  // ============================================================

  /**
   * Ensure downsampling buckets exist with correct retention.
   * Idempotent: skips creation if bucket already exists.
   */
  async ensureBuckets(retention?: {
    rawSeconds?: number;
    hourlySeconds?: number;
    dailySeconds?: number;
  }): Promise<void> {
    if (!this.config) return;

    const rawRetention = retention?.rawSeconds ?? DEFAULT_RETENTION.raw;
    const hourlyRetention = retention?.hourlySeconds ?? DEFAULT_RETENTION.hourly;
    const dailyRetention = retention?.dailySeconds ?? DEFAULT_RETENTION.daily;

    try {
      const orgId = await this.getOrgId();
      if (!orgId) {
        this.logger.warn("Could not resolve InfluxDB org ID — skipping bucket setup");
        return;
      }

      // Ensure hourly and daily buckets exist
      await this.ensureBucket(`${this.config.bucket}-hourly`, hourlyRetention, orgId);
      await this.ensureBucket(`${this.config.bucket}-daily`, dailyRetention, orgId);

      // Update raw bucket retention (if currently 0 = infinite)
      await this.updateBucketRetention(this.config.bucket, rawRetention, orgId);

      this.logger.info(
        {
          rawDays: rawRetention / 86_400,
          hourlyDays: hourlyRetention / 86_400,
          dailyDays: dailyRetention / 86_400,
        },
        "Downsampling buckets configured",
      );
    } catch (err) {
      this.logger.warn(
        { err },
        "Failed to ensure downsampling buckets — continuing without retention management",
      );
    }
  }

  /**
   * Ensure downsampling Flux tasks exist.
   * Creates two tasks: hourly (raw→hourly) and daily (hourly→daily).
   * Idempotent: skips creation if task with same name already exists.
   */
  async ensureDownsamplingTasks(): Promise<void> {
    if (!this.config) return;

    try {
      const orgId = await this.getOrgId();
      if (!orgId) {
        this.logger.warn("Could not resolve InfluxDB org ID — skipping task setup");
        return;
      }

      const rawBucket = this.config.bucket;
      const hourlyBucket = `${rawBucket}-hourly`;
      const dailyBucket = `${rawBucket}-daily`;
      const org = this.config.org;

      // Hourly downsampling task
      const hourlyFlux = buildDownsampleHourlyFlux(rawBucket, hourlyBucket, org);
      await this.ensureTask("sowel-downsample-hourly", hourlyFlux, orgId);

      // Daily downsampling task
      const dailyFlux = buildDownsampleDailyFlux(hourlyBucket, dailyBucket, org);
      await this.ensureTask("sowel-downsample-daily", dailyFlux, orgId);

      this.logger.info("Downsampling tasks configured");
    } catch (err) {
      this.logger.warn(
        { err },
        "Failed to ensure downsampling tasks — continuing without auto-downsampling",
      );
    }
  }

  /**
   * Get current retention & downsampling status for the API.
   */
  async getRetentionStatus(): Promise<RetentionStatus> {
    const empty: RetentionStatus = {
      buckets: { raw: null, hourly: null, daily: null },
      tasks: { hourly: null, daily: null },
      setupComplete: false,
    };
    if (!this.config) return empty;

    try {
      const [buckets, tasks] = await Promise.all([this.listBuckets(), this.listTasks()]);

      const rawBucket = buckets.find((b) => b.name === this.config!.bucket);
      const hourlyBucket = buckets.find((b) => b.name === `${this.config!.bucket}-hourly`);
      const dailyBucket = buckets.find((b) => b.name === `${this.config!.bucket}-daily`);

      const hourlyTask = tasks.find((t) => t.name === "sowel-downsample-hourly");
      const dailyTask = tasks.find((t) => t.name === "sowel-downsample-daily");

      const result: RetentionStatus = {
        buckets: {
          raw: rawBucket
            ? { name: rawBucket.name, retentionSeconds: rawBucket.retentionSeconds }
            : null,
          hourly: hourlyBucket
            ? { name: hourlyBucket.name, retentionSeconds: hourlyBucket.retentionSeconds }
            : null,
          daily: dailyBucket
            ? { name: dailyBucket.name, retentionSeconds: dailyBucket.retentionSeconds }
            : null,
        },
        tasks: {
          hourly: hourlyTask
            ? {
                id: hourlyTask.id,
                status: hourlyTask.status,
                lastRunAt: hourlyTask.latestCompleted,
              }
            : null,
          daily: dailyTask
            ? { id: dailyTask.id, status: dailyTask.status, lastRunAt: dailyTask.latestCompleted }
            : null,
        },
        setupComplete: !!hourlyBucket && !!dailyBucket && !!hourlyTask && !!dailyTask,
      };

      return result;
    } catch (err) {
      this.logger.debug({ err }, "Failed to fetch retention status");
      return empty;
    }
  }

  // ============================================================
  // Energy Buckets & Tasks
  // ============================================================

  /**
   * Ensure energy-specific buckets and sum aggregation tasks exist.
   * Energy needs sum (not mean) aggregation and longer retention.
   *
   * True once the daily task is known to cut its days in `tz`.
   */
  async ensureEnergyBuckets(tz: string = houseTimezone()): Promise<boolean> {
    if (!this.config) return false;

    try {
      const orgId = await this.getOrgId();
      if (!orgId) {
        this.logger.warn("Could not resolve InfluxDB org ID — skipping energy bucket setup");
        return false;
      }

      const rawBucket = this.config.bucket;
      const energyHourly = `${rawBucket}-energy-hourly`;
      const energyDaily = `${rawBucket}-energy-daily`;

      // Create energy buckets with extended retention
      await this.ensureBucket(energyHourly, ENERGY_RETENTION.hourly, orgId);
      await this.ensureBucket(energyDaily, ENERGY_RETENTION.daily, orgId);

      // Create energy sum aggregation tasks (raw → hourly, hourly → daily)
      const hourlyFlux = buildEnergySumHourlyFlux(rawBucket, energyHourly, this.config.org);
      await this.ensureTask("sowel-energy-sum-hourly", hourlyFlux, orgId);

      // Kept up to date, unlike the others: its text carries the time zone (#1750).
      const known = await this.knowsTimezone(tz);
      const dailyFlux = buildEnergySumDailyFlux(
        energyHourly,
        energyDaily,
        this.config.org,
        known ? tz : "UTC",
      );
      const dailyReady = await this.ensureTask("sowel-energy-sum-daily", dailyFlux, orgId, {
        update: known,
      });

      this.logger.info(
        {
          hourlyRetentionYears: ENERGY_RETENTION.hourly / (365 * 86_400),
          dailyRetentionYears: ENERGY_RETENTION.daily / (365 * 86_400),
        },
        "Energy buckets and sum aggregation tasks configured",
      );
      return known && dailyReady;
    } catch (err) {
      this.logger.warn(
        { err },
        "Failed to ensure energy buckets — continuing without energy aggregation",
      );
      return false;
    }
  }

  /**
   * Whether InfluxDB can cut days in a zone. It takes a task with any zone, then
   * fails at each run, and its list is not Node's (`europe/paris` is in one only).
   */
  private async knowsTimezone(tz: string): Promise<boolean> {
    try {
      await this.query(`import "array"
import "timezone"

array.from(rows: [{_time: 2026-01-01T00:00:00Z, _value: 1.0}])
  |> range(start: 2026-01-01T00:00:00Z, stop: 2026-01-02T00:00:00Z)
  |> aggregateWindow(every: 1d, fn: sum, location: timezone.location(name: "${tz}"))`);
      return true;
    } catch (err) {
      this.logger.warn({ err, tz }, "InfluxDB cannot cut the energy days in this time zone");
      return false;
    }
  }

  /** The rows of a Flux query. Rejects when InfluxDB does not answer or refuses. */
  async query(flux: string): Promise<Record<string, unknown>[]> {
    if (!this.config || !this.client) throw new Error("InfluxDB is not connected");
    return this.client.getQueryApi(this.config.org).collectRows(flux);
  }

  /** Delete the `equipment_data` points of `[start, stop)`. Rejects when refused. */
  async deletePoints(bucket: string, start: Date, stop: Date): Promise<void> {
    if (!this.config) throw new Error("InfluxDB is not connected");
    const params = new URLSearchParams({ org: this.config.org, bucket });
    const resp = await fetch(`${this.config.url}/api/v2/delete?${params.toString()}`, {
      method: "POST",
      headers: {
        Authorization: `Token ${this.config.token}`,
        "Content-Type": "application/json",
      },
      // The API takes `stop` as included, to the nanosecond.
      body: JSON.stringify({
        start: start.toISOString(),
        stop: new Date(stop.getTime() - 1).toISOString(),
        predicate: `_measurement="equipment_data"`,
      }),
    });
    if (!resp.ok) throw new Error(`InfluxDB delete failed: ${resp.status} ${await resp.text()}`);
  }

  /**
   * Ensure the rain-hourly bucket and its copy task exist, then copy the
   * hourly bucket's rain into it (spec 186). The backfill runs on every start:
   * a copied point keeps its tags and timestamp, so copying it again rewrites
   * the same point, and it seeds the bucket on an instance that already has up
   * to 90 days of hourly rain.
   */
  async ensureRainBuckets(options: { backfill?: boolean } = {}): Promise<void> {
    if (!this.config || !this.client) return;

    try {
      const orgId = await this.getOrgId();
      if (!orgId) {
        this.logger.warn("Could not resolve InfluxDB org ID — skipping rain bucket setup");
        return;
      }

      const rawBucket = this.config.bucket;
      const params = {
        hourlyBucket: `${rawBucket}-hourly`,
        rainHourlyBucket: `${rawBucket}-rain-hourly`,
        org: this.config.org,
      };

      await this.ensureBucket(params.rainHourlyBucket, RAIN_HOURLY_RETENTION, orgId);
      await this.ensureTask(
        "sowel-rain-copy-hourly",
        buildRainCopyHourlyFlux({ ...params, task: true }),
        orgId,
      );

      if (options.backfill === false) {
        this.logger.info("Rain hourly bucket configured");
        return;
      }
      const backfill = buildRainCopyHourlyFlux(params);
      const rows = await this.client.getQueryApi(this.config.org).collectRows(backfill);
      this.logger.info({ points: rows.length }, "Rain hourly bucket configured and backfilled");
    } catch (err) {
      this.logger.warn(
        { err },
        "Failed to ensure rain hourly bucket — rain history stays at 90 days",
      );
    }
  }

  /**
   * The bucket of a home battery's reports (spec 275). Created by its first
   * report, so a home without a battery never has it. False when it could not
   * be: the caller tries again later. Never throws.
   */
  async ensureBatteryBucket(): Promise<boolean> {
    if (!this.config) return false;
    const name = `${this.config.bucket}-battery`;
    try {
      const orgId = await this.getOrgId();
      if (!orgId) return false;
      await this.ensureBucket(name, BATTERY_RETENTION, orgId);
      return (await this.listBuckets()).some((b) => b.name === name);
    } catch (err) {
      this.logger.warn({ err, bucket: name }, "Failed to ensure the home battery's bucket");
      return false;
    }
  }

  /** Buffer a report of the home battery (spec 275). */
  writeBatteryPoint(point: Point): void {
    if (!this.config) return;
    this.buffer(`${this.config.bucket}-battery`, point);
  }

  /**
   * Buffer a point into the energy-hourly bucket (spec 160).
   *
   * The raw bucket keeps 7 days and no downsampling task copies a bespoke
   * measurement across, so anything written there that must survive longer —
   * the PV forecast, whose whole point is to be compared with reality weeks
   * later — has to go to the 2-year bucket directly.
   */
  writeEnergyHourlyPoint(point: Point): void {
    if (!this.config) return;
    this.buffer(`${this.config.bucket}-energy-hourly`, point);
  }

  /**
   * Write a rain hour that arrived after the hourly downsample passed it
   * (#1036): a late hour, a corrected one, a plugin's backfill. The downsample
   * only ever reads the hour that just ended, so such an hour would otherwise
   * stay in the raw bucket and never reach the history. `point` is the hour's
   * downsampled form (fields `mean`/`min`/`max`), stamped at the hour's END like
   * the downsample stamps it. It goes to the hourly and the rain-hourly bucket,
   * each only within its retention: an older point would fail the write.
   */
  writeLateRainHour(point: Point, hourEndSeconds: number, nowMs: number = Date.now()): void {
    if (!this.config) return;
    const { bucket } = this.config;
    // One hour of margin: a point right at the edge may expire before the flush.
    const ageSeconds = nowMs / 1000 - hourEndSeconds;
    if (ageSeconds < DEFAULT_RETENTION.hourly - 3600) this.buffer(`${bucket}-hourly`, point);
    if (ageSeconds < RAIN_HOURLY_RETENTION - 3600) this.buffer(`${bucket}-rain-hourly`, point);
  }

  // ============================================================
  // Private: writers and their health (#1701)
  // ============================================================

  private buffer(bucket: string, point: Point): void {
    try {
      this.writer(bucket)?.write(point);
    } catch (err) {
      this.tickError();
      this.logger.warn({ err, bucket }, "Error buffering InfluxDB point");
    }
  }

  private writer(bucket: string): InfluxWriter | null {
    if (!this.client || !this.config) return null;
    let writer = this.writers.get(bucket);
    if (!writer) {
      const bound = bucket === this.config.bucket ? "raw" : "other";
      writer = new InfluxWriter(
        this.client,
        this.config.org,
        bucket,
        this.tuning.maxBufferedPoints ?? MAX_BUFFERED_POINTS[bound],
        this.writerEvents,
        this.logger,
        this.tuning,
      );
      this.writers.set(bucket, writer);
    }
    return writer;
  }

  /**
   * A request failed for a reason that will fail the next one too. Checked when
   * a failure happens, without a timer: a writer that waits for the server tries
   * every few seconds, and one that has nothing to write misses nothing.
   */
  private onWriteFailing(writer: InfluxWriter, err: Error, failure: WriteFailure): void {
    const now = performance.now();
    const { bucket } = writer;
    let state = this.failing.get(writer);
    if (state && state.failure.kind !== failure.kind) {
      this.stopFailing([[writer, state]], failure.kind);
      state = undefined;
    }
    if (!state) {
      state = { sinceMs: now, failure, lost: 0, alarmed: false, logged: false };
      this.failing.set(writer, state);
    }
    // Once per failure, and not at each turn of an InfluxDB that comes and goes.
    const loggedAt = this.failingLoggedAt.get(bucket) ?? -Infinity;
    if (!state.logged && now - loggedAt >= FAILING_LOG_INTERVAL_MS) {
      state.logged = true;
      this.failingLoggedAt.set(bucket, now);
      this.logger.warn(
        { err, bucket, ...failure },
        failure.kind === "refused"
          ? "InfluxDB refuses the writes, the points are lost"
          : "InfluxDB does not take the writes, the points are kept and sent again",
      );
    }
    if (state.alarmed) return;
    if (now - state.sinceMs < (this.tuning.alarmGraceMs ?? WRITE_ALARM_GRACE_MS)) return;
    state.alarmed = true;
    // One alarm per kind for all the buckets. Said again only when the main
    // bucket is refused after a side one.
    const standing = this.alarms.get(failure.kind);
    if (standing) {
      if (failure.kind === "unreachable" || bucket !== this.config?.bucket) return;
      standing.bucket = bucket;
    } else {
      this.alarms.set(failure.kind, { bucket, lost: 0 });
    }
    this.raiseAlarm(bucket, failure);
  }

  private raiseAlarm(bucket: string, failure: WriteFailure): void {
    this.eventBus?.emit({
      type: "system.alarm.raised",
      alarmId: `history-writes:${failure.kind}`,
      source: HISTORY_ALARM_SOURCE,
      ...(failure.kind === "refused"
        ? {
            level: "error",
            message: `The history database (InfluxDB) refuses what Sowel writes to its bucket ${bucket} (error ${failure.status}). What goes there is no longer recorded. Check the token, the organization and the bucket.`,
            messageKey: "alarms.history.refused",
            messageParams: { bucket, status: failure.status },
          }
        : {
            level: "warning",
            message:
              "The history database (InfluxDB) does not answer. Measures and energy wait in memory and are saved when it is back. Restarting Sowel would lose them.",
            messageKey: "alarms.history.unreachable",
          }),
    });
  }

  private onWriteRecovered(writer: InfluxWriter): void {
    const state = this.failing.get(writer);
    if (!state) return;
    // A refused writer does not try again by itself. The same refusal is taken
    // as repaired everywhere (a token, most often); if not, it starts over.
    const { failure } = state;
    this.stopFailing(
      failure.kind === "unreachable"
        ? [[writer, state]]
        : [...this.failing].filter(
            ([, s]) => s.failure.kind === "refused" && s.failure.status === failure.status,
          ),
    );
    if (state.logged || state.lost > 0) {
      this.logger.info(
        {
          bucket: writer.bucket,
          failedForS: Math.round((performance.now() - state.sinceMs) / 1000),
          waiting: writer.pending,
          lost: state.lost,
        },
        "InfluxDB takes the writes again",
      );
    }
  }

  /**
   * Forget failures of one kind, and end its alarm with the last writer that
   * held it. `next` is the failure that takes over, when it is not a recovery.
   */
  private stopFailing(ended: [InfluxWriter, FailingWriter][], next?: WriteFailure["kind"]): void {
    for (const [writer] of ended) this.failing.delete(writer);
    const held = ended.filter(([, s]) => s.alarmed);
    if (!held[0]) return;
    const { kind } = held[0][1].failure;
    const alarm = this.alarms.get(kind);
    if (!alarm) return;
    for (const [, s] of held) alarm.lost += s.lost;
    const holder = [...this.failing].find(([, s]) => s.alarmed && s.failure.kind === kind);
    if (holder) {
      // The text names a bucket: not one that works again.
      if (kind === "refused" && held.some(([w]) => w.bucket === alarm.bucket)) {
        alarm.bucket = holder[0].bucket;
        this.raiseAlarm(alarm.bucket, holder[1].failure);
      }
      return;
    }
    this.alarms.delete(kind);
    const lost =
      alarm.lost > 0
        ? ` ${alarm.lost} measures could not be kept and are missing from the history.`
        : "";
    this.eventBus?.emit({
      type: "system.alarm.resolved",
      alarmId: `history-writes:${kind}`,
      source: HISTORY_ALARM_SOURCE,
      message:
        next === "unreachable"
          ? `The history database no longer answers, Sowel will see if it still refuses once it is back.${lost}`
          : kind === "refused"
            ? `The history database accepts what Sowel writes again.${lost}`
            : `The history database answers again.${lost}`,
    });
  }

  // ============================================================
  // Private: InfluxDB v2 HTTP API helpers
  // ============================================================

  private async getOrgId(): Promise<string | null> {
    if (!this.config) return null;
    try {
      const resp = await fetch(
        `${this.config.url}/api/v2/orgs?org=${encodeURIComponent(this.config.org)}`,
        {
          headers: { Authorization: `Token ${this.config.token}` },
        },
      );
      if (!resp.ok) return null;
      const body = (await resp.json()) as { orgs?: Array<{ id: string }> };
      return body.orgs?.[0]?.id ?? null;
    } catch {
      return null;
    }
  }

  private async listBuckets(): Promise<
    Array<{ id: string; name: string; retentionSeconds: number }>
  > {
    if (!this.config) return [];
    try {
      const resp = await fetch(`${this.config.url}/api/v2/buckets?limit=100`, {
        headers: { Authorization: `Token ${this.config.token}` },
      });
      if (!resp.ok) return [];
      const body = (await resp.json()) as {
        buckets?: Array<{
          id: string;
          name: string;
          retentionRules?: Array<{ everySeconds: number }>;
        }>;
      };
      return (body.buckets ?? []).map((b) => ({
        id: b.id,
        name: b.name,
        retentionSeconds: b.retentionRules?.[0]?.everySeconds ?? 0,
      }));
    } catch {
      return [];
    }
  }

  private async ensureBucket(name: string, retentionSeconds: number, orgId: string): Promise<void> {
    if (!this.config) return;

    // Check if already exists
    const existing = await this.listBuckets();
    const found = existing.find((b) => b.name === name);
    if (found) {
      // Update retention if different
      if (found.retentionSeconds !== retentionSeconds) {
        await this.updateBucketRetentionById(found.id, retentionSeconds);
        this.logger.debug({ bucket: name, retentionSeconds }, "Updated bucket retention");
      }
      return;
    }

    // Create bucket
    const resp = await fetch(`${this.config.url}/api/v2/buckets`, {
      method: "POST",
      headers: {
        Authorization: `Token ${this.config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name,
        orgID: orgId,
        retentionRules: [{ type: "expire", everySeconds: retentionSeconds }],
      }),
    });

    if (!resp.ok) {
      const text = await resp.text();
      this.logger.warn(
        { bucket: name, status: resp.status, body: text },
        "Failed to create bucket",
      );
      return;
    }

    this.logger.info({ bucket: name, retentionDays: retentionSeconds / 86_400 }, "Bucket created");
  }

  private async updateBucketRetention(
    name: string,
    retentionSeconds: number,
    orgId: string,
  ): Promise<void> {
    if (!this.config) return;
    // Find bucket by name
    const buckets = await this.listBuckets();
    const bucket = buckets.find((b) => b.name === name);
    if (!bucket) {
      this.logger.debug({ bucket: name, orgId }, "Bucket not found for retention update");
      return;
    }
    if (bucket.retentionSeconds === retentionSeconds) return; // Already correct
    await this.updateBucketRetentionById(bucket.id, retentionSeconds);
    this.logger.debug({ bucket: name, retentionSeconds }, "Updated raw bucket retention");
  }

  private async updateBucketRetentionById(
    bucketId: string,
    retentionSeconds: number,
  ): Promise<void> {
    if (!this.config) return;
    await fetch(`${this.config.url}/api/v2/buckets/${bucketId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Token ${this.config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        retentionRules: [{ type: "expire", everySeconds: retentionSeconds }],
      }),
    });
  }

  private async listTasks(): Promise<
    Array<{ id: string; name: string; status: string; flux?: string; latestCompleted?: string }>
  > {
    if (!this.config) return [];
    try {
      const resp = await fetch(`${this.config.url}/api/v2/tasks?limit=100`, {
        headers: { Authorization: `Token ${this.config.token}` },
      });
      if (!resp.ok) return [];
      const body = (await resp.json()) as {
        tasks?: Array<{
          id: string;
          name: string;
          status: string;
          flux?: string;
          latestCompleted?: string;
        }>;
      };
      return body.tasks ?? [];
    } catch {
      return [];
    }
  }

  /**
   * Create a task when it is missing. With `update`, also give an existing one
   * its new text. False when InfluxDB refused.
   */
  private async ensureTask(
    name: string,
    flux: string,
    orgId: string,
    { update = false }: { update?: boolean } = {},
  ): Promise<boolean> {
    if (!this.config) return false;

    // Check if already exists
    const tasks = await this.listTasks();
    const existing = tasks.filter((t) => t.name === name);
    if (existing.length > 0) {
      // Every task of that name: a second one with the old text would undo the first.
      const outdated = update ? existing.filter((t) => t.flux !== flux) : [];
      let ok = true;
      for (const task of outdated) ok = (await this.updateTask(task.id, name, flux)) && ok;
      if (outdated.length === 0) {
        this.logger.debug({ task: name }, "Downsampling task already exists");
      }
      return ok;
    }

    const resp = await fetch(`${this.config.url}/api/v2/tasks`, {
      method: "POST",
      headers: {
        Authorization: `Token ${this.config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        orgID: orgId,
        flux,
        status: "active",
      }),
    });

    if (!resp.ok) {
      const text = await resp.text();
      this.logger.warn(
        { task: name, status: resp.status, body: text },
        "Failed to create downsampling task",
      );
      return false;
    }

    this.logger.info({ task: name }, "Downsampling task created");
    return true;
  }

  private async updateTask(id: string, name: string, flux: string): Promise<boolean> {
    if (!this.config) return false;
    const resp = await fetch(`${this.config.url}/api/v2/tasks/${id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Token ${this.config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ flux }),
    });
    if (!resp.ok) {
      const text = await resp.text();
      this.logger.warn(
        { task: name, status: resp.status, body: text },
        "Failed to update downsampling task",
      );
      return false;
    }
    this.logger.info({ task: name }, "Downsampling task updated");
    return true;
  }

  // ============================================================
  // Private: counters
  // ============================================================

  private tickError(): void {
    this.maybeResetCounters();
    this.errors24h++;
  }

  private maybeResetCounters(): void {
    const now = Date.now();
    if (now - this.counterResetAt > 86_400_000) {
      this.pointsWritten24h = 0;
      this.errors24h = 0;
      this.counterResetAt = now;
    }
  }
}

// ============================================================
// Flux task definitions
// ============================================================

function buildDownsampleHourlyFlux(rawBucket: string, hourlyBucket: string, org: string): string {
  return `option task = {name: "sowel-downsample-hourly", every: 1h}

data = from(bucket: "${rawBucket}")
  |> range(start: -task.every)
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r._field == "value_number")

mean_data = data
  |> aggregateWindow(every: 1h, fn: mean, createEmpty: false)
  |> set(key: "_field", value: "mean")

min_data = data
  |> aggregateWindow(every: 1h, fn: min, createEmpty: false)
  |> set(key: "_field", value: "min")

max_data = data
  |> aggregateWindow(every: 1h, fn: max, createEmpty: false)
  |> set(key: "_field", value: "max")

union(tables: [mean_data, min_data, max_data])
  |> to(bucket: "${hourlyBucket}", org: "${org}")`;
}

function buildDownsampleDailyFlux(hourlyBucket: string, dailyBucket: string, org: string): string {
  return `option task = {name: "sowel-downsample-daily", every: 1d}

data = from(bucket: "${hourlyBucket}")
  |> range(start: -task.every)
  |> filter(fn: (r) => r._measurement == "equipment_data")

mean_data = data
  |> filter(fn: (r) => r._field == "mean")
  |> aggregateWindow(every: 1d, fn: mean, createEmpty: false)
  |> set(key: "_field", value: "mean")

min_data = data
  |> filter(fn: (r) => r._field == "min")
  |> aggregateWindow(every: 1d, fn: min, createEmpty: false)
  |> set(key: "_field", value: "min")

max_data = data
  |> filter(fn: (r) => r._field == "max")
  |> aggregateWindow(every: 1d, fn: max, createEmpty: false)
  |> set(key: "_field", value: "max")

union(tables: [mean_data, min_data, max_data])
  |> to(bucket: "${dailyBucket}", org: "${org}")`;
}

// ============================================================
// Energy sum aggregation Flux tasks
// ============================================================

export function buildEnergySumHourlyFlux(
  rawBucket: string,
  energyHourly: string,
  org: string,
): string {
  return `option task = {name: "sowel-energy-sum-hourly", every: 1h}

from(bucket: "${rawBucket}")
  |> range(start: -7h)
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(every: 1h, fn: sum, createEmpty: false, timeSrc: "_start")
  |> to(bucket: "${energyHourly}", org: "${org}")`;
}

/**
 * Sum the hourly energy of `[start, stop)` into one point per local day (#1750).
 *
 * `start` and `stop` are Flux times, and must both be a local midnight: a window
 * cut by the range would write a partial day over a complete one.
 */
export function buildEnergyDailySum(params: {
  energyHourly: string;
  energyDaily: string;
  org: string;
  tz: string;
  start: string;
  stop: string;
  /** Lines between the imports and the query, a task's option for one. */
  header?: string;
}): string {
  const { energyHourly, energyDaily, org, tz, start, stop, header } = params;
  return `import "date"
import "timezone"

${header ? `${header}\n\n` : ""}zone = timezone.location(name: "${tz}")

from(bucket: "${energyHourly}")
  |> range(start: ${start}, stop: ${stop})
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.category == "energy")
  |> filter(fn: (r) => r._field == "value_number")
  |> aggregateWindow(every: 1d, fn: sum, createEmpty: false, timeSrc: "_start", location: zone)
  |> to(bucket: "${energyDaily}", org: "${org}")`;
}

/**
 * The task that sums the last two complete local days.
 *
 * Every hour, not every day: InfluxDB schedules in UTC, and a day ends at its
 * local midnight. Ten minutes late, so that the hourly task has summed the last
 * hour. Two days back, truncated: 48 h before a midnight is not a midnight when
 * the clocks change in between.
 */
export function buildEnergySumDailyFlux(
  energyHourly: string,
  energyDaily: string,
  org: string,
  tz: string,
): string {
  const midnight = (t: string) => `date.truncate(t: ${t}, unit: 1d, location: zone)`;
  return buildEnergyDailySum({
    energyHourly,
    energyDaily,
    org,
    tz,
    header: `option task = {name: "sowel-energy-sum-daily", every: 1h, offset: 10m}`,
    start: midnight(`date.sub(d: 48h, from: ${midnight("now()")})`),
    stop: midnight("now()"),
  });
}

// ============================================================
// Rain hourly copy (spec 186)
// ============================================================

/**
 * Copy the hourly bucket's rain means, unchanged, into the rain-hourly bucket.
 * Same tags, same timestamps: copying a point twice rewrites it, so overlapping
 * runs are harmless and nothing here depends on the time zone.
 *
 * `task: true` builds the scheduled task. It runs 5 minutes after the hour, once
 * the hourly downsample has written the hour that just ended; that point is
 * stamped exactly at the scheduled time, which `range` would exclude as its
 * stop, hence the stop one minute later. A day of overlap absorbs skipped
 * runs and a downsample that caught up late, for a few dozen points per rain
 * series. Otherwise, a one-shot backfill of everything the hourly bucket still
 * holds.
 */
export function buildRainCopyHourlyFlux(params: {
  hourlyBucket: string;
  rainHourlyBucket: string;
  org: string;
  task?: boolean;
}): string {
  const head = params.task
    ? `import "date"

option task = {name: "sowel-rain-copy-hourly", every: 1h, offset: 5m}

`
    : "";
  const range = params.task
    ? "range(start: -1d, stop: date.add(d: 1m, to: now()))"
    : `range(start: -${RAIN_BACKFILL_DAYS}d)`;
  return `${head}from(bucket: "${params.hourlyBucket}")
  |> ${range}
  |> filter(fn: (r) => r._measurement == "equipment_data")
  |> filter(fn: (r) => r.category == "rain")
  |> filter(fn: (r) => r._field == "mean")
  |> to(bucket: "${params.rainHourlyBucket}", org: "${params.org}")`;
}

// Re-export Point for convenience
export { Point };
