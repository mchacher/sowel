import en from "./locales/en.json";
import fr from "./locales/fr.json";
import { MATTER_LOCALES } from "./matter";

/**
 * Every UI text, the first-load tables plus the ones loaded with their screen
 * (spec 236, `matter.*`): what the locale tests check, so a text split out of
 * the first load (#1187) keeps the same guards.
 */
export const ALL_EN: Record<string, string> = { ...en, ...MATTER_LOCALES.en };
export const ALL_FR: Record<string, string> = { ...fr, ...MATTER_LOCALES.fr };
