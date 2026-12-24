import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import type { ServiceInstanceView } from "../../types";
import { serviceReasonText, serviceTone } from "../../lib/service-text";
import { ServiceBanner } from "../services/ServiceBanner";
import { Notice } from "../services/ServiceBits";
import { useServiceActions } from "../services/useServiceActions";
import { btnPrimary, Refusal } from "../shared-access/ui";
import { listNames } from "./texts";

/** A service that does not run, and that nothing is under way to bring back. */
const isDown = (service: ServiceInstanceView): boolean =>
  !service.busy && ["off", "warn", "error"].includes(serviceTone(service.state));

/** Why a service does not run, who waits for it, and the button that brings it back. */
export function ServiceTrouble({
  service,
  onEdit,
  waiting = [],
}: {
  service: ServiceInstanceView;
  onEdit: () => void;
  /** Names of the integrations it stops. */
  waiting?: string[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { running, error, act } = useServiceActions(service.id);
  const page = `/connections/services/${service.id}`;
  if (!isDown(service)) return null;
  const who = waiting.length > 0 && (
    <p className="text-small text-text-secondary">
      {t("connections.waiting", { count: waiting.length, names: listNames(waiting, t) })}
    </p>
  );
  if (service.state !== "stopped" || service.pendingUpdate) {
    return (
      <div className="space-y-1.5">
        <ServiceBanner
          instance={service}
          onEdit={onEdit}
          onUpdate={() => navigate(page)}
          onShowLogs={() => navigate(page)}
        />
        {who}
      </div>
    );
  }
  return (
    <div>
      <Notice
        kind="error"
        title={serviceReasonText(service, null, t)}
        actions={
          <button
            type="button"
            className={`${btnPrimary} inline-flex items-center gap-2`}
            disabled={running !== null}
            onClick={() => void act("start")}
          >
            {running && <Loader2 size={14} className="animate-spin" />}
            {t("services.action.start")}
          </button>
        }
      >
        {waiting.length > 0 &&
          t("connections.waiting", { count: waiting.length, names: listNames(waiting, t) })}
      </Notice>
      {error && <Refusal>{error}</Refusal>}
    </div>
  );
}
