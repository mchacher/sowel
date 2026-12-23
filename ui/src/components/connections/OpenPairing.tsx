import { useTranslation } from "react-i18next";
import type { ServiceInstanceView } from "../../types";
import { useServiceActions } from "../services/useServiceActions";
import { btnPrimary, Refusal } from "../shared-access/ui";

/** Pairing is opened in the interface of the service that does it. */
export function OpenPairing({ service }: { service: ServiceInstanceView }) {
  const { t } = useTranslation();
  const { running, error, openUi } = useServiceActions(service.id);
  if (!service.hasUi) return null;
  return (
    <div className="mt-1 text-small text-text-secondary">
      <p>{t("connections.noDevice.pairing", { name: service.name })}</p>
      <button
        type="button"
        className={`${btnPrimary} my-2`}
        disabled={running !== null}
        onClick={() => void openUi()}
      >
        {t("connections.page.open", { name: service.name })}
      </button>
      {error && <Refusal>{error}</Refusal>}
    </div>
  );
}
