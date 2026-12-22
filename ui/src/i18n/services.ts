// The texts of the managed services (spec 238), kept out of the first load
// (#1187): imported for its effect by the lazy modules that show them, so the
// texts are there before the first render of those modules.
import i18n from "./index";
import en from "./locales/services.en.json";
import fr from "./locales/services.fr.json";

i18n.addResourceBundle("en", "translation", en);
i18n.addResourceBundle("fr", "translation", fr);
