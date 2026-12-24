// The texts of the Connections pages (spec 243), kept out of the first load
// (#1187): imported for its effect by the lazy modules that show them.
import i18n from "./index";
import en from "./locales/connections.en.json";
import fr from "./locales/connections.fr.json";

i18n.addResourceBundle("en", "translation", en);
i18n.addResourceBundle("fr", "translation", fr);
