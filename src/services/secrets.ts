import { pbkdf2Sync, randomBytes } from "node:crypto";
import type { ServiceManifest } from "../shared/types.js";

const MOSQUITTO_ITERATIONS = 101;

/** A line-ready password hash in Mosquitto 2's `$7$` format (PBKDF2-SHA512). */
export function mosquittoHash(password: string, salt: Buffer = randomBytes(12)): string {
  const hash = pbkdf2Sync(password, salt, MOSQUITTO_ITERATIONS, 64, "sha512");
  return `$7$${MOSQUITTO_ITERATIONS}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

/**
 * The secrets a manifest declares, `<key>` and `<key>.hash`. Those already
 * there are kept: a password must survive a reconfigure and an update.
 */
export function generateSecrets(
  manifest: Pick<ServiceManifest, "secrets">,
  existing: Record<string, string> = {},
): Record<string, string> {
  const secrets = { ...existing };
  for (const { key, hash } of manifest.secrets) {
    // URL-safe on purpose: some services put it in a connection string.
    secrets[key] ??= randomBytes(24).toString("base64url");
    if (hash === "mosquitto") secrets[`${key}.hash`] ??= mosquittoHash(secrets[key]);
  }
  return secrets;
}

/**
 * Keys of an instance's secrets that are Sowel's own (its API token, spec 269). A manifest
 * cannot declare a `$` key, and nothing shows or templates them.
 */
export const SOWEL_TOKEN = "$sowel.token";
export const SOWEL_TOKEN_ID = "$sowel.tokenId";
export const SOWEL_TOKEN_USER = "$sowel.tokenUser";

const pick = (secrets: Record<string, string>, sowels: boolean): Record<string, string> =>
  Object.fromEntries(Object.entries(secrets).filter(([key]) => key.startsWith("$") === sowels));

/** Without Sowel's own keys. */
export const serviceSecrets = (secrets: Record<string, string>) => pick(secrets, false);
/** Only Sowel's own keys. */
export const sowelSecrets = (secrets: Record<string, string>) => pick(secrets, true);
