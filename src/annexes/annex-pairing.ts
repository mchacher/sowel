// Spec 230 (FR2) — the pairing with a box, and its refusals in Sowel's words.
//
// The box's refusals are translated so that Sowel's interface never mistakes
// one for its own session ending: a 401 from Sowel's API logs the user out,
// and the box answers 401 to a wrong code.

import { annexFetch, AnnexUnreachableError } from "./annex-client.js";

/**
 * The box answers the pairing within this time, or Sowel says it got no answer.
 * The lookup of the box's name comes before and has its own time (#1374).
 */
export const PAIR_TIMEOUT_MS = 5_000;
/** The box keeps at most this many characters of the name and of the address Sowel gives. */
export const MAX_LINK_NAME_CHARS = 64;
export const MAX_LINK_URL_CHARS = 128;

const TOKEN_SHAPE = /^swl_[0-9a-f]{64}$/;

/** A refusal with the HTTP status Sowel answers. */
export class AnnexError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AnnexError";
  }
}

export interface PairResult {
  token: string;
  boxName: string;
  version: string | null;
}

/** The name sent to the box: printable, at most 64 characters (the box counts characters). */
export function linkName(homeName: string | undefined): string {
  // eslint-disable-next-line no-control-regex -- the box refuses control characters
  const clean = (homeName ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return Array.from(clean || "Sowel")
    .slice(0, MAX_LINK_NAME_CHARS)
    .join("");
}

/** Sowel's own address for the box, when it is a plain origin of 128 characters or fewer. */
export function linkUrl(origin: string | undefined): string | undefined {
  if (!origin || origin.length > MAX_LINK_URL_CHARS) return undefined;
  return /^https?:\/\/[^/\s?#@]+$/.test(origin) ? origin : undefined;
}

function errorText(body: unknown): string | null {
  const error = (body as { error?: unknown } | undefined)?.error;
  return typeof error === "string" ? error : null;
}

/** Posts the code to the box and returns its token, or throws the translated refusal. */
export async function pairWithBox(
  address: string,
  input: { code: string; name: string; url?: string },
): Promise<PairResult> {
  const body: Record<string, string> = { code: input.code, name: input.name };
  if (input.url) body.url = input.url;
  let res;
  try {
    res = await annexFetch(address, "POST", "/api/v1/system/sowel/pair", null, {
      body,
      timeoutMs: PAIR_TIMEOUT_MS,
    });
  } catch (err) {
    if (err instanceof AnnexUnreachableError) throw new AnnexError(err.message, 502);
    throw err;
  }
  const text = errorText(res.body);
  if (res.status === 200 || res.status === 201) {
    const answer = res.body as { token?: unknown; name?: unknown; version?: unknown } | undefined;
    if (
      typeof answer?.token === "string" &&
      TOKEN_SHAPE.test(answer.token) &&
      typeof answer.name === "string" &&
      answer.name.length > 0 &&
      answer.name.length <= 64
    ) {
      return {
        token: answer.token,
        boxName: answer.name,
        version: typeof answer.version === "string" ? answer.version : null,
      };
    }
  } else if (res.status === 401 && text !== null) {
    throw new AnnexError("Invalid pairing code", 400);
  } else if (res.status === 403 && text === "Setup required") {
    throw new AnnexError("The box has no account yet", 409);
  } else if (res.status === 403 && text !== null) {
    throw new AnnexError(REFUSES_ADDRESS, 502);
  } else if (res.status === 409 && text !== null) {
    throw new AnnexError("The box is already attached to a Sowel", 409);
  } else if (res.status === 429) {
    throw new AnnexError("Too many attempts, retry in 1 minute", 429);
  } else if (res.status === 400 && text === "Invalid name or url") {
    // The home's name or Sowel's address did not pass the box's rule (its
    // `link_text_ok`: printable, 64 and 128 characters): the box answered, it
    // is a Solite box, and the admin can change the home's name.
    throw new AnnexError(LINK_REFUSED, 502);
  } else if (res.status === 503 && text === SAFE_MODE_TEXT) {
    throw new AnnexError(SAFE_MODE, 503);
  } else if (REQUEST_REFUSED_STATUSES.has(res.status)) {
    // The box's own gate on the request (413 `Body too large`, 415
    // `Unsupported Media Type`, 411): a Solite box that did not take what
    // Sowel sent, which should not happen; its status says what.
    throw new AnnexError(`The box refused the pairing request (HTTP ${res.status})`, 502);
  }
  throw new AnnexError(`No Solite box answers at ${address}`, 502);
}

export const REFUSES_ADDRESS = "The box refuses this address: use its IP address";
export const LINK_REFUSED = "The box refused Sowel's name or address";
/** Only an older box refuses the pairing in safe mode; one with Solite PR #183 pairs in it. */
export const SAFE_MODE =
  "The box is in safe mode and refuses the pairing: update it, or restart it, then attach it";
/** The box's text (Solite `SAFE_MODE_MESSAGE`) when its engine is stopped. */
export const SAFE_MODE_TEXT = "Safe mode: the engine is stopped";
const REQUEST_REFUSED_STATUSES = new Set([411, 413, 415]);
