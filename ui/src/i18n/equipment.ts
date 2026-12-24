// The texts of the panels only the equipment's page shows, kept out of the
// first load (#1187): imported for its effect by each of these panels, so the
// texts are there before their first render.
import i18n from "./index";
import en from "./locales/equipment.en.json";
import fr from "./locales/equipment.fr.json";

i18n.addResourceBundle("en", "translation", en);
i18n.addResourceBundle("fr", "translation", fr);
