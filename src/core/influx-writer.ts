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

/** A refused batch is logged at most this often per bucket, in ms. */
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
  /** `points` will never be written. */
  onLost(points: number): void;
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
  private rejectedLoggedAt = 0;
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
      writeSuccess: (lines) => {
        this.pending -= lines.length;
        this.events.onWritten(this, lines.length);
      },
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
   */
  async close(timeoutMs: number): Promise<number> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      // Rejects as soon as one batch fails: nothing more would pass.
      this.api.flush(true).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    clearTimeout(timer);
    this.closed = true;
    this.api.dispose();
    return this.pending;
  }

  /**
   * A returned promise means "handled here"; undefined leaves the batch to the
   * library, which keeps it and tries again.
   */
  private onWriteFailed(error: Error, lines: string[], expires: number): Promise<void> | void {
    // The client already counted these as lost.
    if (this.closed) return;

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
      this.lose(lines.length);
      if (batchOnly) this.logRejected(error, lines.length);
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

  private lose(points: number): void {
    this.pending -= points;
    this.events.onLost(points);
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

  private logRejected(err: Error, points: number): void {
    this.rejectedSinceLog += points;
    const now = Date.now();
    if (now - this.rejectedLoggedAt < REJECTED_LOG_INTERVAL_MS) return;
    this.logger.warn(
      { err, bucket: this.bucket, points: this.rejectedSinceLog },
      "InfluxDB rejected a batch of points, they are lost",
    );
    this.rejectedLoggedAt = now;
    this.rejectedSinceLog = 0;
  }
}
