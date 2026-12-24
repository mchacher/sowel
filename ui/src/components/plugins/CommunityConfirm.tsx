import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { btnPrimary, btnSecondary, Dialog } from "../shared-access/ui";

/** Community package confirmation (spec 089 C1), before its first install. */
export function CommunityConfirmModal({
  owner,
  busy,
  onCancel,
  onConfirm,
}: {
  owner: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog title={t("plugins.community.modal.title")} onClose={() => !busy && onCancel()}>
      <p className="text-small text-text-secondary">
        {t("plugins.community.modal.body", { owner })}
      </p>
      <div className="flex justify-end gap-3 mt-5">
        <button type="button" onClick={onCancel} disabled={busy} className={btnSecondary}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={`${btnPrimary} inline-flex items-center gap-2`}
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {t("plugins.community.modal.confirm")}
        </button>
      </div>
    </Dialog>
  );
}
