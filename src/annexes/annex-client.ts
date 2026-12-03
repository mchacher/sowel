// Spec 230 (FR3) — the client of one Solite box: its live socket and its REST
// requests, with the token of this Sowel.
//
// Statuses, as the box makes them possible to tell apart:
// - connected: the socket is open (the box closes it with 4001 for a token it
//   does not know) AND `GET /api/v1/health` with the token answered a
//   `version` (that route never answers 401: for an unknown token it answers
//   200 without `version`).
// - unreachable: the socket closed, never opened, or stayed silent 45 s; a
//   request timed out; or the box had no live seat free (close 1013, or an
//   HTTP 503 on the upgrade from Solite's host program). Tried again every
//   10 s, without end.
// - detached: the box revoked the token (close 4001, or a 401 on any route but
//   the health). Nothing is tried until the annex is attached again.
//
// Requests go one at a time (the box takes 4 requests and 2 orders at once,
// shared with its own pages). A request answered 503 `Busy` is sent again
// once. Slices B (the mirror) and C (orders) use `request()` and `onEvents`;
// nothing in this file knows what the events mean.
//
// Every handler catches its errors: a box that sends anything at all never
// brings Sowel down. The token is never logged.

import WebSocket from "ws";
import type { Logger } from "../core/logger.js";
import type { AnnexStatus } from "../shared/types.js";

/** Time between two connection attempts. */
export const RECONNECT_DELAY_MS = 10_000;
/** No frame from the box (a ping or a message) for this long: the link is lost. The box pings every 30 s. */
export const SILENCE_TIMEOUT_MS = 45_000;
/** Each request's timeout. */
export const REQUEST_TIMEOUT_MS = 10_000;
/** Wait before the one retry of a read answered 503 `Busy`. */
export const BUSY_RETRY_MS = 1_000;
/** Largest frame accepted from the box; a larger one closes the socket (1009) and it is tried again. */
export const MAX_FRAME_BYTES = 1024 * 1024;

export const DETAIL_NO_SEAT = "The box has no live connection free";
export const DETAIL_DETACHED = "No longer attached: attach it again from the box, or remove it";
export const DETAIL_SILENT = "No sign of life from the box for 45 s";
export const DETAIL_NOT_CONFIRMED = "The box did not confirm the link";

const CLOSE_INVALID_TOKEN = 4001;
const CLOSE_TRY_AGAIN_LATER = 1013;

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
}

/** A request that got no answer (refused, timed out, aborted). */
export class AnnexUnreachableError extends Error {
  constructor(message: string) {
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
  /** Called on every change of status, and when the box's version is read. */
  onStatus: (status: AnnexStatus, detail: string | null, version: string | null) => void;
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
}

export const DEFAULT_TIMINGS: AnnexTimings = {
  reconnectMs: RECONNECT_DELAY_MS,
  silenceMs: SILENCE_TIMEOUT_MS,
  requestTimeoutMs: REQUEST_TIMEOUT_MS,
  busyRetryMs: BUSY_RETRY_MS,
};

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

/** Why a fetch got no answer, in plain words. */
function noAnswer(address: string): AnnexUnreachableError {
  return new AnnexUnreachableError(`No answer from ${address}`);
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
  const send = async (): Promise<AnnexResponse> => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await fetch(`${address}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
        redirect: "manual",
      });
    } catch {
      throw noAnswer(address);
    }
    try {
      return { status: res.status, body: await readBody(res) };
    } catch {
      throw noAnswer(address);
    }
  };
  const first = await send();
  if (!isBusy(first)) return first;
  await new Promise((resolve) => setTimeout(resolve, options.busyRetryMs ?? BUSY_RETRY_MS));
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
  /** The tail of the request queue: each request starts when the previous one settled. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly timings: AnnexTimings;
  /**
   * Bumped by every stop (and so every restart): a request, a health or a
   * timer of an earlier link that settles late changes nothing of the
   * current one (a timeout at the old address does not drop the socket to the
   * new one; a 401 for the old token does not detach the new one).
   */
  private generation = 0;

  constructor(private readonly options: AnnexClientOptions) {
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.address = options.address;
    this.token = options.token;
    this.logger = options.logger.child({ module: "annex-client", annexId: options.annexId });
  }

  getStatus(): { status: AnnexStatus; statusDetail: string | null; version: string | null } {
    return { status: this.status, statusDetail: this.detail, version: this.version };
  }

  /** Opens the link; then keeps it, trying again every 10 s while it is lost. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.revoked = false;
    this.setStatus("connecting", null);
    this.connect();
  }

  /** Closes the socket and every timer. Requests already queued still settle. */
  stop(): void {
    this.generation += 1;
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
   * One request to the box, after the ones before it. A 401 on any route but
   * the health means the box revoked the token: the annex turns detached. No
   * answer in time means the link is lost: the socket is closed and the
   * connection tried again.
   */
  request(method: string, path: string, options: AnnexRequestOptions = {}): Promise<AnnexResponse> {
    const run = async (): Promise<AnnexResponse> => {
      const generation = this.generation;
      let res: AnnexResponse;
      try {
        res = await annexFetch(this.address, method, path, this.token, {
          ...options,
          timeoutMs: options.timeoutMs ?? this.timings.requestTimeoutMs,
          busyRetryMs: options.busyRetryMs ?? this.timings.busyRetryMs,
        });
      } catch (err) {
        if (err instanceof AnnexUnreachableError && generation === this.generation) {
          this.lost(err.message);
        }
        throw err;
      }
      if (res.status === 401 && path !== "/api/v1/health" && generation === this.generation) {
        this.markRevoked();
      }
      return res;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The box's version when it knows the token, null when it does not (the health never answers 401). */
  async health(): Promise<string | null> {
    const res = await this.request("GET", "/api/v1/health");
    const version = (res.body as { version?: unknown } | undefined)?.version;
    return res.status === 200 && typeof version === "string" ? version : null;
  }

  /** Asks the box to revoke this Sowel's token (`DELETE /api/v1/system/sowel`). */
  async detach(timeoutMs?: number): Promise<AnnexResponse> {
    return this.request("DELETE", "/api/v1/system/sowel", { timeoutMs });
  }

  // ── The live socket ────────────────────────────────────────

  private connect(): void {
    if (!this.running || this.revoked || this.socket) return;
    this.clearReconnect();
    let socket: WebSocket;
    try {
      // No `Origin` header: the `ws` client sends none unless asked (`origin`
      // option), and the box accepts a client without one (spec 230, open point 6).
      socket = new WebSocket(`${this.address.replace(/^http/, "ws")}/ws`, {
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
        const detail =
          refusedDetail ??
          (code === CLOSE_TRY_AGAIN_LATER
            ? DETAIL_NO_SEAT
            : this.status === "connected"
              ? `Connection lost (code ${code})`
              : `No answer from ${this.address}`);
        this.lost(detail);
      } catch (err) {
        this.logger.warn({ err }, "Annex socket close not handled");
      }
    });
  }

  /** The socket is open: the health with the token must give a version for the link to count. */
  private async confirm(socket: WebSocket): Promise<void> {
    const generation = this.generation;
    let version: string | null;
    try {
      version = await this.health();
    } catch {
      return; // lost() already ran
    }
    if (this.socket !== socket || !this.running || generation !== this.generation) return;
    if (version === null) {
      this.logger.warn("Annex health answered without a version: the token is not confirmed");
      this.dropSocket();
      this.lost(DETAIL_NOT_CONFIRMED);
      return;
    }
    this.version = version;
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
    this.clearSilence();
    this.dropSocket();
    this.setStatus("unreachable", detail);
    this.scheduleReconnect();
  }

  private markRevoked(): void {
    if (!this.running || this.revoked) return;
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
    // A connection always reports, as the version read with it may be new.
    if (!changed && status !== "connected") return;
    try {
      this.options.onStatus(status, detail, this.version);
    } catch (err) {
      this.logger.error({ err }, "Annex status handler failed");
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || !this.running || this.revoked) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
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
