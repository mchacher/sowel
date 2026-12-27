// Every text of the UI, whatever file it is loaded from. For the tests only:
// importing it in the app would put all the texts back in the first load.
import enMain from "./locales/en.json";
import frMain from "./locales/fr.json";
import enConnections from "./locales/connections.en.json";
import frConnections from "./locales/connections.fr.json";
import enEnergy from "./locales/energy.en.json";
import frEnergy from "./locales/energy.fr.json";
import enEquipment from "./locales/equipment.en.json";
import frEquipment from "./locales/equipment.fr.json";
import enRecipes from "./locales/recipes.en.json";
import frRecipes from "./locales/recipes.fr.json";
import enServices from "./locales/services.en.json";
import frServices from "./locales/services.fr.json";
import enUpdates from "./locales/updates.en.json";
import frUpdates from "./locales/updates.fr.json";

export const en = {
  ...enMain,
  ...enConnections,
  ...enEnergy,
  ...enEquipment,
  ...enRecipes,
  ...enServices,
  ...enUpdates,
};
export const fr = {
  ...frMain,
  ...frConnections,
  ...frEnergy,
  ...frEquipment,
  ...frRecipes,
  ...frServices,
  ...frUpdates,
};
