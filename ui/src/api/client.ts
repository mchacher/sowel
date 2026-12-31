// Shared HTTP client for the api/* domain modules: base URL, access-token
// state, the authenticated (`fetchJSON`) and public (`fetchPublic`) fetch
// wrappers, and the 401-refresh / 429-retry logic.

export const API_BASE = "/api/v1";

// Token management — used by the useAuth store
let _accessToken: string | null = null;
let _onUnauthorized: (() => Promise<boolean>) | null = null;
let _refreshing: Promise<boolean> | null = null;

export function setAccessToken(token: string | null): void {
  _accessToken = token;
}

export function setOnUnauthorized(handler: () => Promise<boolean>): void {
  _onUnauthorized = handler;
}

/**
 * Run the 401 handler (refresh the session, or log out when it cannot be), one
 * call at a time however many callers hit a 401 together. Resolves true when a
 * fresh token is stored. Also used by the WebSocket when its handshake is
 * refused (issue #1307), so a socket and a request recover the same way.
 */
export function recoverSession(): Promise<boolean> {
  if (!_onUnauthorized) return Promise.resolve(false);
  if (!_refreshing) {
    _refreshing = _onUnauthorized().finally(() => {
      _refreshing = null;
    });
  }
  return _refreshing;
}

/** Current access token — for endpoints that build their own request (media proxy, downloads). */
export function getAccessToken(): string | null {
  return _accessToken;
}

/**
 * An HTTP failure with its status code, so a caller can tell a busy server (429) from a
 * missing record (404) or a dropped connection (0). The message is the server's own text,
 * exactly as the plain `Error` used to carry it, so callers that read `err.message` keep
 * working.
 *
 * Issue #1141 — `fromServer` is false when the client wrote the message itself (« Session
 * expired », `HTTP 403: Forbidden` when the body carried no `error`): that text is English
 * and not meant for the user, so `apiErrorMessage` translates by status instead.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fromServer: boolean;
  /** The answer's other fields: a stable `code`, what the user has to choose from. */
  readonly body: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    options?: { cause?: unknown; fromServer?: boolean; body?: Record<string, unknown> },
  ) {
    super(message, options);
    this.name = "ApiError";
    this.status = status;
    this.fromServer = options?.fromServer ?? true;
    this.body = options?.body ?? {};
  }
}

/** `fetch` itself rejects when the request never got an answer (offline, DNS, reset). */
async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    // An abort is the caller's own decision, not a network failure.
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new ApiError(0, err instanceof Error ? err.message : String(err), { cause: err });
  }
}

async function failure(response: Response): Promise<ApiError> {
  const body = await response.json().catch(() => ({}));
  const serverText = (body as { error?: unknown }).error;
  if (typeof serverText === "string" && serverText) {
    return new ApiError(response.status, serverText, { body: body as Record<string, unknown> });
  }
  return new ApiError(response.status, `HTTP ${response.status}: ${response.statusText}`, {
    fromServer: false,
  });
}

/** Server-side global rate limit is 300 req/min per IP — a burst can 429 a legitimate read. */
const RATE_LIMIT_MAX_WAIT_MS = 5000;

function parseRetryAfter(header: string | null): number {
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds <= 0) return 1000;
  return Math.min(seconds * 1000, RATE_LIMIT_MAX_WAIT_MS);
}

/** The authenticated request, once it succeeded. */
async function fetchOk(
  url: string,
  options?: RequestInit,
  isRetry = false,
  rateLimitRetried = false,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (_accessToken) {
    headers["Authorization"] = `Bearer ${_accessToken}`;
  }
  if (options?.body) {
    headers["Content-Type"] = "application/json";
  }

  const response = await send(url, {
    headers,
    ...options,
  });

  // Rate limited (429): retry reads once after the server-advertised delay. Only GETs are
  // retried — replaying a mutation blindly could apply it twice.
  const method = (options?.method ?? "GET").toUpperCase();
  if (response.status === 429 && !rateLimitRetried && method === "GET") {
    await new Promise((resolve) =>
      setTimeout(resolve, parseRetryAfter(response.headers.get("retry-after"))),
    );
    return fetchOk(url, options, isRetry, true);
  }

  if (response.status === 401 && _onUnauthorized && !isRetry) {
    const success = await recoverSession();
    if (success) {
      // Retry with new token
      return fetchOk(url, options, true);
    }
    throw new ApiError(401, "Session expired", { fromServer: false });
  }

  if (!response.ok) throw await failure(response);
  return response;
}

/**
 * Reads sent in the current run of code, by address. The effects of one React
 * commit run together, so the layout and the page asking for the same list
 * share a request (spec 276). Forgotten in a microtask, before the answer to
 * anything sent earlier can be handled: a read that follows a write is always
 * a new one.
 */
const sharedReads = new Map<string, Promise<unknown>>();

export function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  if (options) return requestJSON<T>(url, options);
  const shared = sharedReads.get(url);
  if (shared) return shared as Promise<T>;
  if (sharedReads.size === 0) queueMicrotask(() => sharedReads.clear());
  const read = requestJSON<T>(url);
  sharedReads.set(url, read);
  return read;
}

async function requestJSON<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetchOk(url, options);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

/** For an answer in plain text (a log). */
export async function fetchText(url: string): Promise<string> {
  return (await fetchOk(url)).text();
}

// Unauthenticated fetch (for auth endpoints)
export async function fetchPublic<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body) {
    headers["Content-Type"] = "application/json";
  }

  const response = await send(url, { headers, ...options });
  if (!response.ok) throw await failure(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
