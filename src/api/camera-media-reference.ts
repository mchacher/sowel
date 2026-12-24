import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

// Issue #1528: a rewritten HLS manifest names each segment by a reference only
// this process can read, so the browser never sees the camera's address.
// A reference dies with the process: the player reads the manifest again.

const KEY = randomBytes(32);
const IV_KEY = randomBytes(32);
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/**
 * The same address always gives the same reference: a player compares the
 * init segment of two manifests to know whether to load it again. The IV is
 * drawn from the content, so it repeats only for that same content.
 */
export function sealMediaUrl(equipmentId: string, url: string): string {
  const iv = createHmac("sha256", IV_KEY)
    .update(`${equipmentId}\n${url}`)
    .digest()
    .subarray(0, IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  cipher.setAAD(Buffer.from(equipmentId));
  const sealed = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
}

/** The address behind a reference, or null when it was not made here for this camera. */
export function openMediaUrl(equipmentId: string, reference: string): string | null {
  const raw = Buffer.from(reference, "base64url");
  if (raw.length <= IV_LENGTH + TAG_LENGTH) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", KEY, raw.subarray(0, IV_LENGTH), {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAAD(Buffer.from(equipmentId));
    decipher.setAuthTag(raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH));
    const sealed = raw.subarray(IV_LENGTH + TAG_LENGTH);
    return Buffer.concat([decipher.update(sealed), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
