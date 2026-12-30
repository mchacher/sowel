import { useTranslation } from "react-i18next";
import { SolarInstallationSettings } from "../components/settings/SolarInstallationSettings";
import { BatteryControlSettings } from "../components/settings/BatteryControlSettings";
import { ArbiterSettings } from "../components/settings/ArbiterSettings";
import { useWsSubscription } from "../hooks/useWsSubscription";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";

/** Administration > Solar installation (spec 220, from spec 206): the installation, the home battery
 *  Sowel runs (spec 273), then the surplus arbiter. */
export function SolarPage() {
  const { t } = useTranslation();
  // What Sowel does with the battery changes while the page is open (spec 273).
  useWsSubscription(["energy"]);
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-3 lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("nav.solar")}</h1>
      </div>
      <div className="max-w-[720px] space-y-6">
        <SolarInstallationSettings />
        <BatteryControlSettings />
        <ArbiterSettings />
      </div>
    </div>
  );
}
