import { useTranslation } from "react-i18next";
import { HomeSettingsSection } from "../components/settings/HomeSettingsSection";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";

/** Administration > Property (spec 220): the home's name, location, sunlight offsets and timezone. */
export function HousePage() {
  const { t } = useTranslation();
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-3 lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("nav.house")}</h1>
      </div>
      <div className="max-w-[720px] space-y-6">
        <HomeSettingsSection />
      </div>
    </div>
  );
}
