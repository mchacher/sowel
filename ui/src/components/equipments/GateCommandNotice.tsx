import { RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { btnSecondarySm } from "../ui/buttons";

/**
 * Spec 267 — the command of this gate changes a setting of its module. It is
 * said, not repaired: once it works, every automation that has been sending it
 * for months moves a gate, and a person has to decide that.
 */
export function GateCommandNotice({ onRepair }: { onRepair?: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="note" className="card p-4 mb-6 flex items-start gap-3">
      <TriangleAlert
        size={18}
        strokeWidth={1.5}
        className="text-warning-ink flex-shrink-0 mt-0.5"
      />
      <div className="min-w-0">
        <h3 className="text-body font-semibold text-warning-ink">
          {t("equipments.gateCommand.title")}
        </h3>
        <p className="text-small text-text-secondary mt-1">
          {t(onRepair ? "equipments.gateCommand.repair" : "equipments.gateCommand.ask")}
        </p>
        {onRepair && (
          <button type="button" onClick={onRepair} className={`${btnSecondarySm} mt-3`}>
            <RefreshCw size={14} strokeWidth={1.5} /> {t("equipments.changeDevice")}
          </button>
        )}
      </div>
    </div>
  );
}
