import { useTranslation } from "react-i18next";
import { AlertTriangle, Download, Loader2 } from "lucide-react";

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-surface rounded-lg max-w-md w-full p-6 space-y-4 shadow-lg">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-full bg-warning/10 flex items-center justify-center shrink-0">
            <AlertTriangle size={20} className="text-warning-ink" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h3 className="text-lead font-semibold text-text">
              {t("plugins.community.modal.title")}
            </h3>
            <p className="text-small text-text-secondary mt-1">
              {t("plugins.community.modal.body", { owner })}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2 text-small font-medium text-text-secondary hover:bg-border-light rounded-sm transition-colors disabled:opacity-50"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="px-4 py-2 text-small font-medium text-on-status bg-warning-ink hover:opacity-90 rounded-sm transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {t("plugins.community.modal.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
