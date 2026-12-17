import i18n from "./index";
import en from "./locales/matter.en.json";
import fr from "./locales/matter.fr.json";

/**
 * Spec 236 — the Matter screens' texts (`matter.*`), kept out of the first load
 * (#1187): they are added to i18n when the Matter store's chunk loads, which
 * happens before the Matter page or an equipment's voice-assistant row renders.
 * The locale tests read them through `all-locales.ts`, with the main tables.
 */
export const MATTER_LOCALES = { en, fr };

for (const [lang, table] of Object.entries(MATTER_LOCALES)) {
  i18n.addResourceBundle(lang, "translation", table, true, false);
}
