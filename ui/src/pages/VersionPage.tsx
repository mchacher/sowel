import { useTranslation } from "react-i18next";
import { VersionCard } from "../components/settings/VersionCard";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";

/** Administration > Version (spec 220): the running Sowel version, a check, the update. */
export function VersionPage() {
  const { t } = useTranslation();
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-3 lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("nav.version")}</h1>
      </div>
      <div className="max-w-[720px] space-y-6">
        <VersionCard />
      </div>
    </div>
  );
}
