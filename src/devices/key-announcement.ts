/**
 * Spec 265 — how long a key stays unannounced before its bindings say so. A
 * plugin may announce a device in two steps (`smart_life`: the cloud first, then
 * what only the local network gives) or answer in part while it starts.
 */
export const GONE_KEY_AFTER_MS = 24 * 3600_000;

/**
 * Whether the device stopped announcing this key long enough ago. `announcement`
 * is the column of `device_data` and `device_orders`: a date when the key is not
 * announced any more, a word or nothing otherwise (migration 061).
 */
export function isKeyGone(announcement: string | null): boolean {
  return Date.now() - Date.parse(announcement ?? "") >= GONE_KEY_AFTER_MS;
}
