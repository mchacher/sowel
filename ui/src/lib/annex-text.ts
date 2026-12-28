import type { TFunction } from "i18next";
import { ApiError } from "../api/client";
import { apiErrorText } from "./api-error";

// Spec 230 — the server words annex refusals and link details in English
// (they also reach the logs); the page shows them in the user's language.
// An unknown text is shown as it came.

const REFUSALS: Record<string, string> = {
  "Invalid address": "annexes.error.invalidAddress",
  "Invalid pairing code": "annexes.error.invalidCode",
  "The box has no account yet": "annexes.error.noAccount",
  "The box is already attached to a Sowel": "annexes.error.alreadyAttached",
  "Too many attempts, retry in 1 minute": "annexes.error.tooMany",
  "The box refuses this address: use its IP address": "annexes.error.refusesAddress",
  "The box refused Sowel's name or address": "annexes.error.linkRefused",
  "The box is in safe mode and refuses the pairing: update it, or restart it, then attach it":
    "annexes.error.safeMode",
  "Annex not found": "annexes.error.notFound",
  "The name must have 1 to 64 characters": "annexes.error.name",
  "Parent zone not found": "annexes.error.parentZoneNotFound",
  "The parent zone cannot be an annex's zone": "annexes.error.parentZoneAnnex",
};

const DETAILS: Record<string, string> = {
  "The box has no live connection free": "annexes.detail.noSeat",
  "The box has no live connection free, or sent too many events; retrying":
    "annexes.detail.tryAgainLater",
  "The box refuses this address: use its IP address": "annexes.error.refusesAddress",
  "No longer attached: attach it again from the box, or remove it": "annexes.detail.detached",
  "No sign of life from the box for 45 s": "annexes.detail.silent",
  "The box did not confirm the link": "annexes.detail.notConfirmed",
};

/** Texts that carry a value: the prefix, the key, the name of the value. */
const PREFIXED: [RegExp, string, string][] = [
  [/^No answer from (.+)$/, "annexes.error.noAnswer", "address"],
  [/^The name (.+) was not found: try the box's IP address$/, "annexes.error.nameNotFound", "name"],
  [/^No Solite box answers at (.+)$/, "annexes.error.notSolite", "address"],
  [/^The box refused the pairing request \(HTTP (\d+)\)$/, "annexes.error.pairRefused", "status"],
  [/^Annex limit reached \((\d+)\)$/, "annexes.error.limit", "max"],
  [/^Connection lost \(code (\d+)\)$/, "annexes.detail.lost", "code"],
  [/^The box refused the live connection \(HTTP (\d+)\)$/, "annexes.detail.refused", "status"],
  [/^Managed by the annex "(.+)": change it on the box$/, "annexes.managed", "name"],
];

function translate(text: string, t: TFunction, table: Record<string, string>): string {
  const key = table[text];
  if (key) return t(key);
  for (const [re, prefixedKey, name] of PREFIXED) {
    const m = re.exec(text);
    if (m) return t(prefixedKey, { [name]: m[1] });
  }
  return text;
}

/** A refusal of the annex routes, in words. */
export function annexErrorText(err: unknown, t: TFunction): string {
  if (err instanceof ApiError && err.fromServer) return translate(err.message, t, REFUSALS);
  return apiErrorText(err, t);
}

/** Why an annex is not connected, in words. */
export function annexDetailText(detail: string, t: TFunction): string {
  return translate(detail, t, DETAILS);
}
