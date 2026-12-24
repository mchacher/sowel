// The texts of the Recipes pages (spec 242), kept out of the first load
// (#1187): imported for its effect by the two lazy pages, so the texts are
// there before their first render. Those the rest of the UI shows stay in the
// main files.
import i18n from "./index";
import en from "./locales/recipes.en.json";
import fr from "./locales/recipes.fr.json";

i18n.addResourceBundle("en", "translation", en);
i18n.addResourceBundle("fr", "translation", fr);
