import { useState, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Download, Upload, Loader2, RotateCcw, HardDrive } from "lucide-react";
import { exportBackup, importBackup, listLocalBackups, restoreLocalBackup } from "../api";
import type { LocalBackup, RestoreAccepted, RestoreStatus } from "../api";
import { useWebSocket } from "../store/useWebSocket";
import { localDateStr } from "../lib/local-date";
import { currentLocale, formatBytes } from "../lib/format";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { btnDangerFill, btnDangerSm, btnSecondary } from "../components/ui/buttons";

export function BackupPage() {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [localBackups, setLocalBackups] = useState<LocalBackup[]>([]);
  const [restore, setRestore] = useState<RestoreStatus | null>(null);
  const setRestoreInProgress = useWebSocket((s) => s.setRestoreInProgress);
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [restoringLocal, setRestoringLocal] = useState<string | null>(null);
  /** What waits for the confirmation: a local backup, or a file chosen here (#1712). */
  const [confirmRestore, setConfirmRestore] = useState<LocalBackup | File | null>(null);
  const restoring = importing || restoringLocal !== null;

  const loadLocalBackups = useCallback(async () => {
    setLoadingLocal(true);
    try {
      const data = await listLocalBackups();
      setLocalBackups(data.backups);
      setRestore(data.restore);
    } catch {
      // ignore — section just stays empty
    } finally {
      setLoadingLocal(false);
    }
  }, []);

  useEffect(() => {
    loadLocalBackups();
  }, [loadLocalBackups]);

  // Sowel restores as it starts (#1703): wait for it to come back when it
  // restarts by itself, otherwise show the notice that asks for the restart.
  const handleAccepted = async ({ restarting }: RestoreAccepted) => {
    if (restarting) setRestoreInProgress(true);
    else await loadLocalBackups();
  };

  const handleExport = async () => {
    setError("");
    setSuccess("");
    setExporting(true);
    try {
      const resp = await exportBackup();
      const url = URL.createObjectURL(resp.blob);
      const a = document.createElement("a");
      a.href = url;
      const dateStr = localDateStr();
      a.download = `sowel-backup-${dateStr}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setSuccess(t("backup.exported"));
      setTimeout(() => setSuccess(""), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setExporting(false);
    }
  };

  const handleFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Emptied at once: the same file can then be chosen again after a cancel.
    e.target.value = "";
    if (file) setConfirmRestore(file);
  };

  const handleImport = async (file: File) => {
    setError("");
    setSuccess("");
    setImporting(true);
    try {
      await handleAccepted(await importBackup(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setImporting(false);
      setConfirmRestore(null);
    }
  };

  const handleRestoreLocal = async (backup: LocalBackup) => {
    setError("");
    setSuccess("");
    setRestoringLocal(backup.filename);
    try {
      await handleAccepted(await restoreLocalBackup(backup.filename));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setRestoringLocal(null);
      setConfirmRestore(null);
    }
  };

  const formatSize = (bytes: number): string => formatBytes(bytes);

  const formatDate = (iso: string): string => {
    return new Date(iso).toLocaleString(currentLocale());
  };

  return (
    <div className="p-4 sm:p-6">
      {/* Page header */}
      <div className="lg:mb-6">
        <h1 className={TOP_LEVEL_H1}>{t("backup.title")}</h1>
      </div>

      <div className="max-w-xl space-y-6">
        {/* Manual export / import */}
        <section className="card p-5">
          <h2 className="text-body font-semibold text-text mb-4">{t("backup.title")}</h2>

          {error && (
            <div className="mb-4 p-3 bg-error/10 border border-error/30 rounded-sm">
              <p className="text-small text-error">{error}</p>
            </div>
          )}
          {success && (
            <div className="mb-4 p-3 bg-success/10 border border-success/30 rounded-sm">
              <p className="text-small text-success">{success}</p>
            </div>
          )}

          {restore?.pending && (
            <div className="mb-4 p-3 bg-warning/10 border border-warning/30 rounded-sm">
              <p className="text-small text-text">{t("backup.pending")}</p>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button onClick={handleExport} disabled={exporting} className={btnSecondary}>
              {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              {t("backup.export")}
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className={btnSecondary}
            >
              {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {t("backup.import")}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip"
              onChange={handleFileChosen}
              className="hidden"
            />
          </div>

          {restore?.last && !restore.pending && (
            <div className="mt-4 text-caption text-text-tertiary">
              <p className={restore.last.status === "restored" ? undefined : "text-error"}>
                {t(`backup.last.${restore.last.status}`, {
                  date: formatDate(restore.last.finishedAt),
                })}
              </p>
              {restore.last.error && <p className="mt-0.5">{restore.last.error}</p>}
            </div>
          )}
        </section>

        {/* Local backups (auto-created before updates) */}
        <section className="card p-5">
          <div className="flex items-center gap-2 mb-1">
            <HardDrive size={16} className="text-text-secondary" />
            <h2 className="text-body font-semibold text-text">{t("backup.localTitle")}</h2>
          </div>
          <p className="text-caption text-text-tertiary mb-4">{t("backup.localDescription")}</p>

          {loadingLocal ? (
            <div className="py-4 text-center">
              <Loader2 size={18} className="animate-spin mx-auto text-text-tertiary" />
            </div>
          ) : localBackups.length === 0 ? (
            <p className="text-small text-text-tertiary py-3 text-center">
              {t("backup.localEmpty")}
            </p>
          ) : (
            <ul className="space-y-2">
              {localBackups.map((backup) => (
                <li
                  key={backup.filename}
                  className="flex items-center justify-between gap-3 p-3 bg-background rounded-md"
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-small font-mono text-text truncate"
                      title={backup.filename}
                    >
                      {backup.filename}
                    </div>
                    <div className="text-micro text-text-tertiary mt-0.5">
                      {formatDate(backup.createdAt)} • {formatSize(backup.size)}
                    </div>
                  </div>
                  <button
                    onClick={() => setConfirmRestore(backup)}
                    disabled={restoringLocal !== null}
                    className={btnDangerSm}
                  >
                    {restoringLocal === backup.filename ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <RotateCcw size={12} />
                    )}
                    {t("backup.restore")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Confirm restore modal */}
      {confirmRestore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !restoring && setConfirmRestore(null)}
        >
          <div
            className="bg-surface rounded-lg p-6 max-w-md w-full shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lead font-semibold text-text mb-2">
              {t("backup.confirmRestoreTitle")}
            </h3>
            <p className="text-small text-text-secondary mb-4">
              {t("backup.confirmRestoreMessage", {
                filename:
                  confirmRestore instanceof File ? confirmRestore.name : confirmRestore.filename,
              })}
            </p>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setConfirmRestore(null)}
                disabled={restoring}
                className={btnSecondary}
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() =>
                  confirmRestore instanceof File
                    ? handleImport(confirmRestore)
                    : handleRestoreLocal(confirmRestore)
                }
                disabled={restoring}
                className={btnDangerFill}
              >
                {restoring && <Loader2 size={14} className="animate-spin" />}
                {t("backup.restore")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
