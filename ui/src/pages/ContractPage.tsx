import { useTranslation } from "react-i18next";
import { TariffSettings } from "../components/settings/TariffSettings";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";

/** Administration > Contract (spec 220): the energy tariff and its dated prices. */
export function ContractPage() {
  const { t } = useTranslation();
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-3 lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("nav.contract")}</h1>
      </div>
      <div className="max-w-[720px] space-y-6">
        <TariffSettings />
      </div>
    </div>
  );
}
