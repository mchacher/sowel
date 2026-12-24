// The texts on new versions (spec 249), kept out of the first load (#1187):
// imported for its effect by the components that show them.
import i18n from "./index";
import en from "./locales/updates.en.json";
import fr from "./locales/updates.fr.json";

i18n.addResourceBundle("en", "translation", en);
i18n.addResourceBundle("fr", "translation", fr);
