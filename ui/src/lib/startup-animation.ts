import type { UserPreferences } from "../types";

/**
 * Spec 276: this device's copy of the account's « Opening animation » choice.
 * public/splash.js reads it before the first paint, when nobody is signed in
 * yet, so the key and its value are repeated there.
 */
export const STARTUP_ANIMATION_KEY = "sowel_startup_animation";

export function rememberStartupAnimation(preferences: UserPreferences | undefined): void {
  try {
    if (preferences?.startupAnimation === false) localStorage.setItem(STARTUP_ANIMATION_KEY, "off");
    else localStorage.removeItem(STARTUP_ANIMATION_KEY);
  } catch {
    // no storage: the splash shows, as before
  }
}
