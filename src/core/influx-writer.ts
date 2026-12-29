import { HttpError } from "@influxdata/influxdb-client";
import type { InfluxDB, Point, WriteApi } from "@influxdata/influxdb-client";
import type { Logger } from "./logger.js";

/**
 * Lines sent in one request, and the size of a batch kept during an outage. The
 * library retries batch by batch, so a full batch per request is what keeps the
 * backlog cheap: 200 000 waiting points are 400 batches, not the 13 000 or more
 * that one batch per 5 s flush would leave.
 */
const BATCH_LINES = 500;

/** Delay before a point that did not fill a batch is sent, in ms. */
const FLUSH_INTERVAL_MS = 5_000;

/** A waiting point is retried as long as the raw bucket would still take it (7 days). */
const MAX_RETRY_TIME_MS = 7 * 86_400_000;

/** In practice `MAX_RETRY_TIME_MS` and the buffer size decide, never the number of tries. */
const MAX_RETRIES = 1_000_000;

/** Rejected points are logged at most this often per bucket, in ms. */
const REJECTED_LOG_INTERVAL_MS = 60_000;

/** Timings, shortened by the tests. */
export interface InfluxWriterTuning {
  batchLines?: number;
  flushIntervalMs?: number;
  minRetryDelayMs?: number;
  maxRetryDelayMs?: number;
}

/**
 * Why writes fail. `unreachable`: no answer, or a temporary error; the points are
 * kept and sent again. `refused`: the token, the organization or the bucket is
 * wrong; sending again changes nothing and the points are lost.
 */
export type WriteFailure = { kind: "unreachable" } | { kind: "refused"; status: number };

/** What the client wants to know of its writers. */
export interface InfluxWriterEvents {
  /** The server accepted `points`. */
  onWritten(writer: InfluxWriter, points: number): void;
  /** One request failed. `failure` is null when only that batch was at fault. */
  onError(writer: InfluxWriter, err: Error, failure: WriteFailure | null): void;
  /** `points` will never be written. Comes after the `onError` of their request. */
  onLost(writer: InfluxWriter, points: number): void;
}

/**
 * Writer of one bucket (#1701).
 *
 * The queue and the retries are the library's; this class sets them for an outage
 * of hours, says which errors are worth a retry, and counts what the server
 * accepted. Points are stamped when they are buffered, so a late write lands at
 * the time of the measure.
 */
export class InfluxWriter {
  /** Points buffered here and neither accepted by the server nor lost. */
  pending = 0;

  private readonly api: WriteApi;
  private readonly logger: Logger;
  private readonly batchLines: number;
  private closed = false;
  private failures = 0;
  private rejectedTimer: ReturnType<typeof setTimeout> | null = null;
  private rejectedSinceLog = 0;
  private droppedSinceLog = 0;

  constructor(
    client: InfluxDB,
    org: string,
    readonly bucket: string,
    /** Most points kept while the server is away; past it the oldest are dropped. */
    maxBufferLines: number,
    private readonly events: InfluxWriterEvents,
    logger: Logger,
    tuning: InfluxWriterTuning = {},
  ) {
    this.logger = logger;
    this.batchLines = tuning.batchLines ?? BATCH_LINES;
    this.api = client.getWriteApi(org, bucket, "s", {
      batchSize: this.batchLines,
      flushInterval: tuning.flushIntervalMs ?? FLUSH_INTERVAL_MS,
      maxRetries: MAX_RETRIES,
      maxRetryTime: MAX_RETRY_TIME_MS,
      maxBufferLines,
      ...(tuning.minRetryDelayMs !== undefined ? { minRetryDelay: tuning.minRetryDelayMs } : {}),
      ...(tuning.maxRetryDelayMs !== undefined ? { maxRetryDelay: tuning.maxRetryDelayMs } : {}),
      writeSuccess: (lines) => this.written(lines.length),
      writeFailed: (error, lines, _attempt, expires) => this.onWriteFailed(error, lines, expires),
      writeRetrySkipped: ({ lines }) => {
        this.lose(lines.length);
        this.logDropped(lines.length, maxBufferLines);
      },
    });
  }

  /** Buffer a point. Throws on a value InfluxDB cannot store (NaN). */
  write(point: Point): void {
    this.api.writePoint(point);
    this.pending++;
  }

  /**
   * Send what is waiting, for `timeoutMs` at most, then stop. Returns how many
   * points were not written. Never throws.
   *
   * The library's flush knows nothing of the request already on its way, so this
   * goes on until nothing is pending: that request may pass, or give its points
   * back. The second failure ends it, InfluxDB being away.
   */
  async close(timeoutMs: number): Promise<number> {
    const deadline = performance.now() + timeoutMs;
    const giveUpAt = this.failures + 2;
    while (this.pending > 0 && this.failures < giveUpAt && performance.now() < deadline) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.api.flush(true).catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, deadline - performance.now());
        }),
      ]);
      clearTimeout(timer);
      if (this.pending > 0) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    this.closed = true;
    this.api.dispose();
    this.logRejectedRest();
    return this.pending;
  }

  /**
   * A returned promise means "handled here"; undefined leaves the batch to the
   * library, which keeps it and tries again.
   */
  private onWriteFailed(error: Error, lines: string[], expires: number): Promise<void> | void {
    // The client already counted these as lost.
    if (this.closed) return;
    this.failures++;

    if (expires <= Date.now()) {
      this.lose(lines.length);
      this.logger.warn(
        { bucket: this.bucket, points: lines.length },
        "Points waited too long for InfluxDB, dropped",
      );
      return Promise.resolve();
    }

    // Below 429 the server read the request and said no: the same request would
    // get the same answer (the library's own rule).
    if (error instanceof HttpError && error.statusCode < 429) {
      const status = error.statusCode;
      // 400, 413, 422: this batch is at fault, the next one may pass.
      const batchOnly = status === 400 || status === 413 || status === 422;
      this.events.onError(this, error, batchOnly ? null : { kind: "refused", status });
      // InfluxDB stores the valid points of a partial write, and says how many it left out.
      const dropped = /partial write.*dropped=(\d+)/.exec(error.message)?.[1];
      const lost = dropped ? Math.min(Number(dropped), lines.length) : lines.length;
      this.lose(lost);
      if (batchOnly) this.logRejected(error, lost);
      if (lost < lines.length) this.written(lines.length - lost);
      return Promise.resolve();
    }

    this.events.onError(this, error, { kind: "unreachable" });

    // Join the next points until the batch is full. Handed over as it is, every
    // 5 s flush of an outage would be one more batch to retry on its own.
    if (lines.length < this.batchLines) {
      this.api.writeRecords(lines);
      return Promise.resolve();
    }
    // The library reads a `Retry-After` in seconds as milliseconds, and would
    // send again in a loop. Its growing delay applies instead.
    Object.assign(error, { retryAfter: () => 0 });
  }

  private written(points: number): void {
    this.pending -= points;
    this.events.onWritten(this, points);
  }

  private lose(points: number): void {
    this.pending -= points;
    this.events.onLost(this, points);
  }

  /** The library drops many batches in a row when the buffer is full: one line for all. */
  private logDropped(points: number, maxBufferLines: number): void {
    this.droppedSinceLog += points;
    if (this.droppedSinceLog > points) return;
    queueMicrotask(() => {
      this.logger.warn(
        { bucket: this.bucket, points: this.droppedSinceLog, maxBufferLines },
        "Too many points waiting for InfluxDB, the oldest are dropped",
      );
      this.droppedSinceLog = 0;
    });
  }

  /** The first rejection is logged at once, those of the next minute together. */
  private logRejected(err: Error, points: number): void {
    this.rejectedSinceLog += points;
    if (this.rejectedTimer) return;
    this.logger.warn(
      { err, bucket: this.bucket, points: this.rejectedSinceLog },
      "InfluxDB rejected points, they are lost",
    );
    this.rejectedSinceLog = 0;
    this.rejectedTimer = setTimeout(() => this.logRejectedRest(), REJECTED_LOG_INTERVAL_MS);
    this.rejectedTimer.unref();
  }

  private logRejectedRest(): void {
    if (this.rejectedTimer) clearTimeout(this.rejectedTimer);
    this.rejectedTimer = null;
    if (this.rejectedSinceLog === 0) return;
    this.logger.warn(
      { bucket: this.bucket, points: this.rejectedSinceLog },
      "InfluxDB rejected more points, they are lost",
    );
    this.rejectedSinceLog = 0;
  }
}
