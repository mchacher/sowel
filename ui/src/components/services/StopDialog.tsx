import { useTranslation } from "react-i18next";
import { Dialog } from "../shared-access/ui";
import { btnDangerFill, btnSecondary } from "../ui/buttons";

/** Before stopping a service that integrations rely on: which of them it cuts off. */
export function StopDialog({
  name,
  users,
  onClose,
  onStop,
}: {
  name: string;
  /** The names, as a sentence reads them, and how many they are. */
  users: { names: string; count: number };
  onClose: () => void;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog title={t("services.stop.title", { name })} onClose={onClose}>
      <p className="text-body text-text">{t("services.stop.text", users)}</p>
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" className={btnSecondary} onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className={btnDangerFill}
          onClick={() => {
            onClose();
            onStop();
          }}
        >
          {t("services.action.stop")}
        </button>
      </div>
    </Dialog>
  );
}
