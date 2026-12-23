import { useTranslation } from "react-i18next";
import type { ServiceCatalogItem } from "../../types";
import { useServices } from "../../store/useServices";
import { Notice } from "../services/ServiceBits";
import { btnSecondary } from "../shared-access/ui";

/** An install that stopped once its panel was closed: nothing else would tell. */
export function InstallFailure({ services }: { services: ServiceCatalogItem[] }) {
  const { t } = useTranslation();
  const install = useServices((s) => s.install);
  const clearInstall = useServices((s) => s.clearInstall);
  const service =
    install?.status === "failed" &&
    services.find((s) => s.id === install.serviceIds[install.current]);
  if (!service) return null;
  return (
    <Notice
      kind="error"
      title={t("services.install.failedOf", { name: service.name })}
      actions={
        <button type="button" className={btnSecondary} onClick={clearInstall}>
          {t("common.close")}
        </button>
      }
    >
      {install.refusal ?? t("services.install.noReason")}
    </Notice>
  );
}
