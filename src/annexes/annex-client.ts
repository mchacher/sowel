// Spec 230 (FR3) — the client of one Solite box: its live socket and its REST
// requests, with the token of this Sowel.
//
// Statuses, as the box makes them possible to tell apart:
// - connected: the socket is open (the box closes it with 4001 for a token it
//   does not know) AND `GET /api/v1/health` with the token answered a
//   `version` (that route never answers 401: for an unknown token it answers
//   200 without `version`).
// - unreachable: the socket closed, never opened, or stayed silent 45 s; a
//   request timed out or its connection failed; the box had no live seat free
//   (close 1013, also sent when Sowel read its events too slowly; or an HTTP
//   503 on the upgrade from Solite's host program); or the box refused the
//   address Sowel used (close 4003, its `Host` rule). Tried again every 10 s,
//   without end.
// - detached: the box revoked the token (close 4001, or a 401 on any route but
//   the health). Nothing is tried until the annex is attached again.
//
// Requests go one at a time (the box takes 4 requests and 2 orders at once,
// shared with its own pages). A request answered 503 `Busy` is sent again
// once. Every request is bound to the link it was queued on: queued before a
// loss, it fails unsent at its turn and never touches the next link. Slices B
// (the mirror) and C (orders) use `request()` and `onEvents`; nothing in this
// file knows what the events mean.
//
// Keep-alive: the box closes its least recently used connection when a 13th
// comes (its `MAX_OPEN_SOCKETS`), and Node keeps an idle connection to it for
// a few seconds; a read sent on one the box just purged fails before any
// byte of an answer. Such a read (a GET, a DELETE: nothing the box could do
// twice) is sent once more at once, on a fresh connection, before the link is
// held lost. `fetch` drops a `Connection: close` header (a forbidden header
// name), and `undici` is not a dependency of Sowel, so the retry is the way.
//
// Every handler catches its errors: a box that sends anything at all never
// brings Sowel down. The token is never logged.

import WebSocket from "ws";
import type { Logger } from "../core/logger.js";
import type { AnnexBoxMode, AnnexStatus } from "../shared/types.js";
import { resolveAnnexAddress } from "./annex-lookup.js";

/** Time between two connection attempts. */
export const RECONNECT_DELAY_MS = 10_000;
/** No frame from the box (a ping or a message) for this long: the link is lost. The box pings every 30 s. */
export const SILENCE_TIMEOUT_MS = 45_000;
/** Each request's timeout. */
export const REQUEST_TIMEOUT_MS = 10_000;
/** Wait before the one retry of a read answered 503 `Busy`. */
export const BUSY_RETRY_MS = 1_000;
/** Wait before the one retry of an order answered 503 `Busy` (FR11). */
export const ORDER_BUSY_RETRY_MS = 500;
/**
 * An order still waiting for its turn after this long is failed and never
 * sent (FR11, the 10 s of every request): a light switched long after the
 * tap is worse than a failure shown.
 */
export const ORDER_QUEUE_LIMIT_MS = 10_000;
/**
 * Each send of an order waits this long for the box's answer. Longer than the
 * 10 s of a read: the box answers an order once its radio did, within its own
 * deadline of 12 s plus 0.5 s (Solite `orders/queue.rs` DEADLINE_MS, `api/orders.rs`
 * WAIT_MS), and the firmware runs every request that is not a GET on one
 * script thread, one at a time, where an order can wait its 12.5 s behind
 * another (`http_server.rs`); a shorter wait would cut its own "device did
 * not answer" and drop the link for a slow radio.
 */
export const ORDER_TIMEOUT_MS = 15_000;
/**
 * A health that answered without `version` while the socket is open: the box
 * may be closing the socket with 4001 at that very moment (a token it revoked;
 * the health never says so). The close gets this long to arrive, so that
 * `detached` wins over `unreachable`.
 */
export const CONFIRM_GRACE_MS = 2_000;
/** Largest frame accepted from the box; a larger one closes the socket (1009) and it is tried again. */
export const MAX_FRAME_BYTES = 1024 * 1024;

/** An HTTP 503 before the upgrade (Solite's host program): every seat taken. */
export const DETAIL_NO_SEAT = "The box has no live connection free";
/** Close 1013: the box has no seat free, or it closed a client that read its events too slowly. */
export const DETAIL_TRY_AGAIN_LATER =
  "The box has no live connection free, or sent too many events; retrying";
/** Close 4003: the box's `Host` rule (or its `Origin` rule) refused the address Sowel used. */
export const DETAIL_FORBIDDEN_HOST = "The box refuses this address: use its IP address";
export const DETAIL_DETACHED = "No longer attached: attach it again from the box, or remove it";
export const DETAIL_SILENT = "No sign of life from the box for 45 s";
export const DETAIL_NOT_CONFIRMED = "The box did not confirm the link";
/** An order whose turn did not come in time (ORDER_QUEUE_LIMIT_MS): failed, never sent. */
export const ORDER_NOT_SENT = "Annex busy: the order was not sent";
/** An order sent that got no answer within ORDER_TIMEOUT_MS: its fate is unknown. */
export const ORDER_NO_ANSWER = "No answer from the annex: the order may still be carried out";

const CLOSE_INVALID_TOKEN = 4001;
const CLOSE_FORBIDDEN = 4003;
const CLOSE_TRY_AGAIN_LATER = 1013;

/**
 * The `cause.code` of a `fetch` whose connection could not be made: refused,
 * no route, no name, the connect timed out. Nothing of the request left Sowel.
 */
const CONNECT_FAILURE_CODES = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EHOSTDOWN",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);
/**
 * The `cause.code` of a `fetch` whose connection was cut before any byte of
 * an answer (`UND_ERR_SOCKET` is undici's "other side closed", raised once the
 * request was written). A kept-alive connection the box purged does that: a
 * read is sent once more. For an order the request may have reached the box:
 * it counts as reached (its fate unknown, the link kept).
 */
const RESET_CODES = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET"]);
/** The methods the box can be sent twice without doing anything twice. */
const IDEMPOTENT = new Set(["GET", "HEAD", "DELETE"]);

/** The answer of a request: its status and its body, parsed when it was JSON. */
export interface AnnexResponse {
  status: number;
  /** The parsed body, or undefined when there was none or it was not JSON. */
  body: unknown;
}

export interface AnnexRequestOptions {
  body?: unknown;
  /** Defaults to REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Wait before the one retry of a 503 `Busy`. Defaults to BUSY_RETRY_MS (orders use 500 ms, slice C). */
  busyRetryMs?: number;
  /**
   * Checked before each send (the first, and the retry of a `Busy`): a throw
   * fails the request unsent (an order whose link changed or that waited too
   * long, FR11). It must not throw an AnnexUnreachableError, which would drop
   * the current link.
   */
  beforeSend?: () => void;
  /**
   * No answer in time does not drop the link (an order: the box may still be
   * carrying it out, and the silence timer watches the link itself). A
   * connection that failed before any byte (`reached` false) drops it all
   * the same: nothing left Sowel.
   */
  keepLinkOnTimeout?: boolean;
  /** One send only: no retry of a `Busy`, none of a cut connection (the detach on removal). */
  once?: boolean;
}

/** A request that got no answer (refused, timed out, aborted). */
export class AnnexUnreachableError extends Error {
  constructor(
    message: string,
    /**
     * True when the request left Sowel and may have reached the box (no answer
     * in time, an answer cut short); false when the connection itself failed
     * before any byte of an answer (refused, no route, reset): nothing left.
     */
    public readonly reached: boolean,
    /** The `cause.code` of the failed `fetch`, when it had one. */
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = "AnnexUnreachableError";
  }
}

export interface AnnexClientOptions {
  annexId: string;
  address: string;
  token: string;
  logger: Logger;
  /** Topics subscribed to after the box's `connected` message. Slice A: `system`. */
  topics: string[];
  /** Called on every change of status, and when the box's version and mode are read. */
  onStatus: (
    status: AnnexStatus,
    detail: string | null,
    version: string | null,
    mode: AnnexBoxMode,
  ) => void;
  /** Called with each array of events the box sends (slice B reads them). */
  onEvents?: (events: Record<string, unknown>[]) => void;
  /** Shorter delays for the tests; production uses the constants above. */
  timings?: Partial<AnnexTimings>;
}

export interface AnnexTimings {
  reconnectMs: number;
  silenceMs: number;
  requestTimeoutMs: number;
  busyRetryMs: number;
  orderBusyRetryMs: number;
  orderQueueLimitMs: number;
  orderTimeoutMs: number;
  confirmGraceMs: number;
}

export const DEFAULT_TIMINGS: AnnexTimings = {
  reconnectMs: RECONNECT_DELAY_MS,
  silenceMs: SILENCE_TIMEOUT_MS,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
  busyRetryMs: BUSY_RETRY_MS,
  orderBusyRetryMs: ORDER_BUSY_RETRY_MS,
  orderQueueLimitMs: ORDER_QUEUE_LIMIT_MS,
  orderTimeoutMs: ORDER_TIMEOUT_MS,
  confirmGraceMs: CONFIRM_GRACE_MS,
};

/** An order failed before it was sent (its turn came too late). Not a lost link. */
export class AnnexOrderNotSentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnnexOrderNotSentError";
  }
}

/**
 * A request not sent because the link it was queued on is gone (an order:
 * FR11, never sent on the next link; a read: the next link reads the box
 * again by itself). Not a lost link: the current one is untouched.
 */
export class AnnexLinkChangedError extends Error {
  constructor(message = "Link lost before the request was sent") {
    super(message);
    this.name = "AnnexLinkChangedError";
  }
}

/** An order sent that got no answer in time: the box may still carry it out. */
export class AnnexOrderNoAnswerError extends Error {
  constructor() {
    super(ORDER_NO_ANSWER);
    this.name = "AnnexOrderNoAnswerError";
  }
}

/** True for a body `{ error: "Busy" }`, the box's answer when its request seats are taken. */
export function isBusy(res: AnnexResponse): boolean {
  return (
    res.status === 503 &&
    typeof res.body === "object" &&
    res.body !== null &&
    (res.body as { error?: unknown }).error === "Busy"
  );
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The `cause.code` of a failed `fetch` (Node's `TypeError: fetch failed` carries the socket error). */
function causeCode(err: unknown): string | null {
  const cause = (err as { cause?: unknown } | null)?.cause;
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

/**
 * Why a fetch got no answer, in plain words. The text is the same whether the
 * connection failed or the answer did not come: the spec's `No answer from
 * <address>`; `reached` tells them apart.
 */
function noAnswer(address: string, method: string, err: unknown): AnnexUnreachableError {
  const code = causeCode(err);
  const notReached =
    code !== null &&
    (CONNECT_FAILURE_CODES.has(code) || (RESET_CODES.has(code) && IDEMPOTENT.has(method)));
  return new AnnexUnreachableError(`No answer from ${address}`, !notReached, code);
}

/** The box's name gave no IPv4 address: nothing left Sowel, and its IP address may still work. */
function nameNotFound(address: string): AnnexUnreachableError {
  const host = new URL(address).hostname;
  return new AnnexUnreachableError(
    `The name ${host} was not found: try the box's IP address`,
    false,
    "ENOTFOUND",
  );
}

/**
 * One HTTP exchange with a box, outside any queue: the pairing uses it before
 * an annex exists, the client below inside its queue.
 */
export async function annexFetch(
  address: string,
  method: string,
  path: string,
  token: string | null,
  options: AnnexRequestOptions = {},
): Promise<AnnexResponse> {
  // Before any timeout starts: a slow lookup is not the box's silence (#1374).
  // Before `beforeSend` too, so that nothing waits between its check and the send.
  const target = await resolveAnnexAddress(address);
  if (target === null) throw nameNotFound(address);
  const send = async (): Promise<AnnexResponse> => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await fetch(`${target}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
        redirect: "manual",
      });
    } catch (err) {
      throw noAnswer(address, method, err);
    }
    try {
      return { status: res.status, body: await readBody(res) };
    } catch {
      // The box answered, then the answer was cut: the request reached it.
      throw new AnnexUnreachableError(`No answer from ${address}`, true);
    }
  };
  options.beforeSend?.();
  let first: AnnexResponse;
  try {
    first = await send();
  } catch (err) {
    // A kept-alive connection the box purged (see the top of the file): once
    // more, on a fresh connection. Never an order, which the box could do twice.
    const purged =
      err instanceof AnnexUnreachableError &&
      !err.reached &&
      err.code !== null &&
      RESET_CODES.has(err.code) &&
      IDEMPOTENT.has(method);
    if (!purged || options.once) throw err;
    options.beforeSend?.();
    first = await send();
  }
  if (!isBusy(first) || options.once) return first;
  await new Promise((resolve) => setTimeout(resolve, options.busyRetryMs ?? BUSY_RETRY_MS));
  options.beforeSend?.();
  return send();
}

export class AnnexClient {
  private readonly logger: Logger;
  private address: string;
  private token: string;
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  /** Set once the box revoked the token: nothing is tried until `restart`. */
  private revoked = false;
  private status: AnnexStatus = "connecting";
  private detail: string | null = null;
  private version: string | null = null;
  /** From the health of the last connection: a box enters safe mode only through a reboot. */
  private mode: AnnexBoxMode = "normal";
  /** The tail of the request queue: each request starts when the previous one settled. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly timings: AnnexTimings;
  /**
   * Bumped by every stop (and so every restart): a confirmation of an earlier
   * link that settles late changes nothing of the current one.
   */
  private generation = 0;
  /**
   * Bumped whenever the link ends (lost, revoked, stopped): a request queued
   * on one link is never sent on the next (an order: FR11), and one in flight
   * when the link ended changes nothing of the next (a timeout at the old
   * address does not drop the socket to the new one; a 401 for the old token
   * does not detach the new one).
   */
  private linkEpoch = 0;

  constructor(private readonly options: AnnexClientOptions) {
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.address = options.address;
    this.token = options.token;
    this.logger = options.logger.child({ module: "annex-client", annexId: options.annexId });
  }

  getStatus(): {
    status: AnnexStatus;
    statusDetail: string | null;
    version: string | null;
    mode: AnnexBoxMode;
  } {
    return {
      status: this.status,
      statusDetail: this.detail,
      version: this.version,
      mode: this.mode,
    };
  }

  /** Opens the link; then keeps it, trying again every 10 s while it is lost. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.revoked = false;
    this.setStatus("connecting", null);
    void this.connect();
  }

  /** Closes the socket and every timer. Requests already queued still settle. */
  stop(): void {
    this.generation += 1;
    this.linkEpoch += 1;
    this.running = false;
    this.clearReconnect();
    this.clearSilence();
    this.dropSocket();
  }

  /** A new address or a new token (the same box attached again): the link starts over at once. */
  restart(address: string, token: string): void {
    this.stop();
    this.address = address;
    this.token = token;
    this.start();
  }

  /**
   * One request to the box, after the ones before it, on the link it was
   * queued on: if that link is gone when its turn comes (lost, revoked,
   * restarted), it fails unsent (AnnexLinkChangedError) and the current link
   * is untouched. A 401 on any route but the health means the box revoked
   * the token: the annex turns detached. No answer in time, or no connection,
   * means the link is lost: the socket is closed and the connection tried
   * again.
   */
  request(method: string, path: string, options: AnnexRequestOptions = {}): Promise<AnnexResponse> {
    const epoch = this.linkEpoch;
    const run = async (): Promise<AnnexResponse> => {
      if (epoch !== this.linkEpoch) throw new AnnexLinkChangedError();
      let res: AnnexResponse;
      try {
        res = await annexFetch(this.address, method, path, this.token, {
          ...options,
          timeoutMs: options.timeoutMs ?? this.timings.requestTimeoutMs,
          busyRetryMs: options.busyRetryMs ?? this.timings.busyRetryMs,
          beforeSend: () => {
            // A retry (of a `Busy`, of a cut connection) of a link that ended
            // meanwhile: not sent, the request settles at once.
            if (epoch !== this.linkEpoch) throw new AnnexLinkChangedError();
            options.beforeSend?.();
          },
        });
      } catch (err) {
        if (
          err instanceof AnnexUnreachableError &&
          epoch === this.linkEpoch &&
          (!options.keepLinkOnTimeout || !err.reached)
        ) {
          this.lost(err.message);
        }
        throw err;
      }
      if (res.status === 401 && path !== "/api/v1/health" && epoch === this.linkEpoch) {
        this.markRevoked();
      }
      return res;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * Spec 230 (FR11) — an order on one of the box's equipments, after the
   * requests before it (one at a time, in order). Refused at once, unsent,
   * while the link is not connected (AnnexUnreachableError). Never sent later:
   * if, at its turn or at its Busy retry, the link it was given to is gone
   * (lost, or a new one) it fails unsent (AnnexLinkChangedError); if its turn
   * has not come within the queue limit it fails at that moment
   * (AnnexOrderNotSentError) and is dropped. A 503 `Busy` is sent again once,
   * after 500 ms. Sent and not answered in time: AnnexOrderNoAnswerError, and
   * the link is kept (the box may still carry the order out). No connection
   * at all (refused, no route, reset before any byte): nothing left Sowel,
   * AnnexUnreachableError, and the link is lost.
   */
  sendOrder(path: string, value: unknown): Promise<AnnexResponse> {
    if (this.status !== "connected") {
      return Promise.reject(new AnnexUnreachableError("Link not connected", false));
    }
    const epoch = this.linkEpoch;
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sent = this.request("POST", path, {
      body: { value },
      timeoutMs: this.timings.orderTimeoutMs,
      busyRetryMs: this.timings.orderBusyRetryMs,
      beforeSend: () => {
        if (timer) clearTimeout(timer);
        if (expired) throw new AnnexOrderNotSentError(ORDER_NOT_SENT);
        if (epoch !== this.linkEpoch || this.status !== "connected") {
          throw new AnnexLinkChangedError();
        }
      },
      keepLinkOnTimeout: true,
    }).catch((err: unknown) => {
      // Sent, no answer in time: not a lost link, and not "nothing reached
      // the box" either. The silence timer and the pings watch the link. A
      // connection that failed is the other case: unreachable, link lost.
      if (err instanceof AnnexUnreachableError && err.reached) throw new AnnexOrderNoAnswerError();
      throw err;
    });
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new AnnexOrderNotSentError(ORDER_NOT_SENT));
      }, this.timings.orderQueueLimitMs);
    });
    // Whichever settles first; the other is dropped (the request, once
    // expired, refuses itself unsent at its turn).
    return Promise.race([sent, late]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  /**
   * The box's version when it knows the token, null when it does not (the
   * health never answers 401), and its mode: `safe` only when it says so (an
   * older box sends no `mode`).
   */
  async health(): Promise<{ version: string | null; mode: AnnexBoxMode }> {
    const res = await this.request("GET", "/api/v1/health");
    const body = res.body as { version?: unknown; mode?: unknown } | undefined;
    const ok = res.status === 200;
    return {
      version: ok && typeof body?.version === "string" ? body.version : null,
      mode: ok && body?.mode === "safe" ? "safe" : "normal",
    };
  }

  // ── The live socket ────────────────────────────────────────

  /** Finds the box, then opens the socket, unless the link ended meanwhile. Never throws. */
  private async connect(): Promise<void> {
    if (!this.running || this.revoked || this.socket) return;
    this.clearReconnect();
    const epoch = this.linkEpoch;
    try {
      const target = await resolveAnnexAddress(this.address);
      if (epoch !== this.linkEpoch) return;
      if (target === null) this.lost(nameNotFound(this.address).message);
      else this.openSocket(target);
    } catch (err) {
      this.logger.error({ err }, "Annex connection failed");
      if (epoch === this.linkEpoch) this.lost(`No answer from ${this.address}`);
    }
  }

  /** `target`: the box's address, its host as an IPv4 address. */
  private openSocket(target: string): void {
    let socket: WebSocket;
    try {
      // No `Origin` header: the `ws` client sends none unless asked (`origin`
      // option), and the box accepts a client without one (spec 230, open point 6).
      socket = new WebSocket(`${target.replace(/^http/, "ws")}/ws`, {
        headers: { Authorization: `Bearer ${this.token}` },
        handshakeTimeout: this.timings.requestTimeoutMs,
        maxPayload: MAX_FRAME_BYTES,
        followRedirects: false,
      });
    } catch (err) {
      this.logger.warn({ err }, "Annex socket could not be created");
      this.lost(`No answer from ${this.address}`);
      return;
    }
    this.socket = socket;
    let refusedDetail: string | null = null;
    let refusedToken = false;

    socket.on("unexpected-response", (_req, res) => {
      try {
        // A 401 before the upgrade says what a close 4001 says (FR3: a 401 on
        // any route but the health).
        refusedToken = res.statusCode === 401;
        refusedDetail =
          res.statusCode === 503
            ? DETAIL_NO_SEAT
            : `The box refused the live connection (HTTP ${res.statusCode})`;
        res.resume();
        socket.terminate();
      } catch (err) {
        this.logger.warn({ err }, "Annex upgrade refusal not handled");
      }
    });
    socket.on("open", () => {
      try {
        if (this.socket !== socket) return;
        this.armSilence();
        void this.confirm(socket);
      } catch (err) {
        this.logger.warn({ err }, "Annex socket open not handled");
      }
    });
    socket.on("message", (data, isBinary) => {
      try {
        if (this.socket !== socket) return;
        this.armSilence();
        if (isBinary) return;
        this.onMessage(socket, data.toString());
      } catch (err) {
        this.logger.warn({ err }, "Annex message not handled");
      }
    });
    socket.on("ping", () => {
      // `ws` answers the ping by itself; it only proves the box is alive.
      if (this.socket === socket) this.armSilence();
    });
    socket.on("pong", () => {
      if (this.socket === socket) this.armSilence();
    });
    socket.on("error", (err) => {
      // `close` follows; the reason is decided there.
      this.logger.debug({ err: { message: err.message } }, "Annex socket error");
    });
    socket.on("close", (code) => {
      try {
        if (this.socket !== socket) return;
        this.socket = null;
        this.clearSilence();
        if (code === CLOSE_INVALID_TOKEN || refusedToken) {
          this.markRevoked();
          return;
        }
        this.lost(refusedDetail ?? this.closeDetail(code));
      } catch (err) {
        this.logger.warn({ err }, "Annex socket close not handled");
      }
    });
  }

  /**
   * Why the box closed the socket, in plain words. The firmware's codes after
   * the 101 (`live_ws.rs`, `live/mod.rs`): 4003 for a `Host` or `Origin` it
   * refuses (the admin will give the box's IP address: tried again as a
   * loss), 1013 for no seat free or a client that read its events too slowly
   * (the queue is emptied, the next link reads the box again).
   */
  private closeDetail(code: number): string {
    if (code === CLOSE_FORBIDDEN) return DETAIL_FORBIDDEN_HOST;
    if (code === CLOSE_TRY_AGAIN_LATER) return DETAIL_TRY_AGAIN_LATER;
    return this.status === "connected"
      ? `Connection lost (code ${code})`
      : `No answer from ${this.address}`;
  }

  /** The socket is open: the health with the token must give a version for the link to count. */
  private async confirm(socket: WebSocket): Promise<void> {
    const generation = this.generation;
    let version: string | null;
    let mode: AnnexBoxMode;
    try {
      ({ version, mode } = await this.health());
    } catch {
      return; // lost() already ran, or the link changed meanwhile
    }
    if (this.socket !== socket || !this.running || generation !== this.generation) return;
    if (version === null) {
      // A token the box revoked: it closes the socket with 4001, which may
      // still be on its way. Give it the grace; a 4001 meanwhile turned the
      // annex detached (the close handler), and there is nothing left to do.
      await new Promise((resolve) => setTimeout(resolve, this.timings.confirmGraceMs));
      if (this.socket !== socket || !this.running || generation !== this.generation) return;
      this.logger.warn("Annex health answered without a version: the token is not confirmed");
      this.dropSocket();
      this.lost(DETAIL_NOT_CONFIRMED);
      return;
    }
    this.version = version;
    this.mode = mode;
    this.setStatus("connected", null);
  }

  private onMessage(socket: WebSocket, text: string): void {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      this.logger.warn({ bytes: text.length }, "Annex sent a frame that is not JSON; ignored");
      return;
    }
    if (Array.isArray(message)) {
      const events = message.filter(
        (e): e is Record<string, unknown> =>
          typeof e === "object" && e !== null && typeof (e as { type?: unknown }).type === "string",
      );
      if (events.length > 0) this.options.onEvents?.(events);
      return;
    }
    const type = (message as { type?: unknown } | null)?.type;
    if (type === "connected") {
      socket.send(JSON.stringify({ type: "subscribe", topics: this.options.topics }));
      return;
    }
    this.logger.debug({ type: typeof type === "string" ? type : null }, "Annex message ignored");
  }

  // ── State changes ──────────────────────────────────────────

  /** The link is lost: unreachable, and one attempt scheduled in 10 s. */
  private lost(detail: string): void {
    if (!this.running || this.revoked) return;
    this.linkEpoch += 1;
    this.clearSilence();
    this.dropSocket();
    this.setStatus("unreachable", detail);
    this.scheduleReconnect();
  }

  private markRevoked(): void {
    if (!this.running || this.revoked) return;
    this.linkEpoch += 1;
    this.revoked = true;
    this.clearReconnect();
    this.clearSilence();
    this.dropSocket();
    this.setStatus("detached", DETAIL_DETACHED);
  }

  private setStatus(status: AnnexStatus, detail: string | null): void {
    const changed = status !== this.status || detail !== this.detail;
    this.status = status;
    this.detail = detail;
    // A connection always reports, as the version and mode read with it may be new.
    if (!changed && status !== "connected") return;
    try {
      this.options.onStatus(status, detail, this.version, this.mode);
    } catch (err) {
      this.logger.error({ err }, "Annex status handler failed");
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || !this.running || this.revoked) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, this.timings.reconnectMs);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private armSilence(): void {
    this.clearSilence();
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      this.logger.warn("Annex silent too long: closing the socket");
      this.lost(DETAIL_SILENT);
    }, this.timings.silenceMs);
  }

  private clearSilence(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
  }

  /** Closes the current socket without letting its `close` handler act on it. */
  private dropSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    try {
      socket.removeAllListeners("open");
      socket.removeAllListeners("message");
      socket.on("error", () => undefined);
      socket.terminate();
    } catch (err) {
      this.logger.debug({ err }, "Annex socket close failed");
    }
  }
}
