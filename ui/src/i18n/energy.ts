// The texts of a home battery on the Consumption, Production and Costs pages
// (spec 258), kept out of the first load (#1187): imported for its effect by
// these lazy pages.
import i18n from "./index";
import en from "./locales/energy.en.json";
import fr from "./locales/energy.fr.json";

i18n.addResourceBundle("en", "translation", en);
i18n.addResourceBundle("fr", "translation", fr);
