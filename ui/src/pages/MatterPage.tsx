import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Check, Copy, Loader2 } from "lucide-react";
import { resetMatterPairing, setMatterEnabled } from "../api";
import type { MatterBridgeState, MatterExposureView, MatterStatus } from "../types";
import { useMatter } from "../store/useMatter";
import { apiErrorText } from "../lib/api-error";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { Switch } from "../components/ui/Switch";
import { Dialog, Refusal, btnDanger, btnSecondary } from "../components/shared-access/ui";

const STATE_TONE: Record<MatterBridgeState, string> = {
  disabled: "bg-border-light text-text-secondary",
  starting: "bg-info/10 text-info",
  waiting_pairing: "bg-warning/10 text-warning-ink",
  paired: "bg-success/10 text-success",
  error: "bg-error/10 text-error",
};

/** `12345678901` shown as `1234-567-8901`, the way a Matter controller prints it. */
function groupManualCode(code: string): string {
  return code.length === 11 ? `${code.slice(0, 4)}-${code.slice(4, 7)}-${code.slice(7)}` : code;
}

/**
 * Spec 236 — Administration, « Matter »: switch the local Matter bridge on,
 * pair it from a voice assistant's app, see what is exposed, and reset the
 * pairing. What to expose is set on each equipment's page.
 */
export function MatterPage() {
  const { t } = useTranslation();
  const status = useMatter((s) => s.status);
  const exposures = useMatter((s) => s.exposures);
  const loadError = useMatter((s) => s.error);
  const refresh = useMatter((s) => s.refresh);
  const setStatus = useMatter((s) => s.setStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const exposed = exposures.filter((v) => v.exposed);

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await setMatterEnabled(enabled));
    } catch (err) {
      setError(apiErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await resetMatterPairing());
      setConfirmReset(false);
    } catch (err) {
      setError(apiErrorText(err));
      setConfirmReset(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-4xl">
      <h1 className={`${TOP_LEVEL_H1} lg:mb-1`}>{t("matter.title")}</h1>
      <p className="text-small text-text-secondary mb-4">{t("matter.intro")}</p>

      {!status && (
        <div className="card p-4">
          {loadError ? (
            <p role="alert" className="text-small text-error">
              {loadError}
            </p>
          ) : (
            <Loader2 size={16} className="animate-spin text-text-tertiary" />
          )}
        </div>
      )}

      {status && (
        <div className="space-y-4">
          <div className="card divide-y divide-border-light">
            <BridgeHeader status={status} busy={busy} onToggle={(next) => void toggle(next)} />

            {status.shadowMode && (
              <p className="p-4 text-small text-text-secondary">{t("matter.shadow.text")}</p>
            )}

            {!status.enabled && !status.shadowMode && (
              <p className="p-4 text-small text-text-secondary">{t("matter.off.text")}</p>
            )}

            {status.state === "error" && (
              <div className="p-4">
                <p className="text-small font-medium text-error">{t("matter.error.title")}</p>
                {status.error && (
                  <p className="text-caption text-text-secondary mt-1">{status.error}</p>
                )}
              </div>
            )}

            {status.pairing && status.state !== "paired" && <PairingBlock status={status} />}

            {status.state === "paired" && (
              <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-caption text-text-tertiary">{t("matter.paired.with")}</p>
                  {status.fabrics.length === 0 ? (
                    <p className="text-body font-medium text-text">{t("matter.paired.unknown")}</p>
                  ) : (
                    status.fabrics.map((fabric) => (
                      <p
                        key={fabric.fabricIndex}
                        className="text-body font-medium text-text truncate"
                      >
                        {fabric.vendorName ?? (fabric.label || t("matter.paired.unknown"))}
                      </p>
                    ))
                  )}
                </div>
                <button
                  type="button"
                  className={btnDanger}
                  disabled={busy}
                  onClick={() => setConfirmReset(true)}
                >
                  {t("matter.reset.button")}
                </button>
              </div>
            )}

            {status.state === "waiting_pairing" && status.fabrics.length === 0 && (
              <div className="p-4">
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={busy}
                  onClick={() => setConfirmReset(true)}
                >
                  {t("matter.reset.button")}
                </button>
              </div>
            )}
          </div>

          {error && <Refusal>{error}</Refusal>}

          <ExposedList views={exposed} />

          <details className="card p-4 text-small text-text-secondary">
            <summary className="cursor-pointer font-semibold text-text">
              {t("matter.check.title")}
            </summary>
            <ul className="mt-2 list-disc pl-5 space-y-1">
              <li>{t("matter.check.host")}</li>
              <li>{t("matter.check.ports", { port: status.port })}</li>
              <li>{t("matter.check.ipv6")}</li>
            </ul>
          </details>
        </div>
      )}

      {confirmReset && (
        <Dialog title={t("matter.reset.title")} onClose={() => setConfirmReset(false)}>
          <p className="text-small text-text-secondary mb-4">{t("matter.reset.body")}</p>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={() => setConfirmReset(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={btnDanger}
              disabled={busy}
              onClick={() => void reset()}
            >
              {t("matter.reset.confirm")}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function BridgeHeader({
  status,
  busy,
  onToggle,
}: {
  status: MatterStatus;
  busy: boolean;
  onToggle: (next: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="p-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-body font-semibold text-text">{t("matter.bridge.title")}</h2>
        <p className="text-caption text-text-tertiary">
          {t("matter.bridge.meta", { port: status.port, count: status.exposedCount })}
        </p>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-caption font-medium ${STATE_TONE[status.state]}`}
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full bg-current ${status.state === "starting" ? "animate-pulse" : ""}`}
          />
          {t(`matter.state.${status.state}`)}
        </span>
        <Switch
          checked={status.enabled}
          disabled={busy || status.shadowMode}
          label={t("matter.bridge.toggle")}
          onChange={onToggle}
        />
      </div>
    </div>
  );
}

function PairingBlock({ status }: { status: MatterStatus }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const pairing = status.pairing;
  if (!pairing) return null;
  const shown = groupManualCode(pairing.manualPairingCode);
  // The SVG is drawn by the server; an <img> data URL keeps it from touching the page.
  const qrSrc = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pairing.qrSvg)}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pairing.manualPairingCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (insecure origin): the code stays readable and selectable.
    }
  };

  return (
    <div className="p-4 flex flex-wrap items-start gap-5">
      <img
        src={qrSrc}
        alt={t("matter.pair.qrLabel")}
        className="w-40 h-40 bg-white border border-border-light rounded-sm p-1.5"
      />
      <div className="min-w-[220px] flex-1 space-y-3">
        <div>
          <p className="text-caption text-text-tertiary">{t("matter.pair.codeLabel")}</p>
          <div className="flex items-center gap-2">
            <span className="font-mono text-lead tracking-wider text-text select-all">{shown}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 px-2 py-1 text-small text-primary rounded-sm hover:bg-border-light cursor-pointer"
              onClick={() => void copy()}
            >
              {copied ? (
                <Check size={14} strokeWidth={1.5} />
              ) : (
                <Copy size={14} strokeWidth={1.5} />
              )}
              {copied ? t("matter.pair.copied") : t("matter.pair.copy")}
            </button>
          </div>
        </div>
        <ol className="list-decimal pl-5 space-y-1 text-small text-text-secondary">
          <li>{t("matter.pair.step1")}</li>
          <li>{t("matter.pair.step2")}</li>
          <li>{t("matter.pair.step3")}</li>
        </ol>
      </div>
    </div>
  );
}

function ExposedList({ views }: { views: MatterExposureView[] }) {
  const { t } = useTranslation();
  return (
    <div className="card">
      <div className="p-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-text">{t("matter.list.title")}</h2>
        <span className="text-caption text-text-tertiary">{t("matter.list.hint")}</span>
      </div>
      {views.length === 0 ? (
        <p className="px-4 pb-4 text-small text-text-secondary">{t("matter.list.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-small">
            <thead>
              <tr className="text-left text-caption text-text-tertiary">
                <th className="px-4 py-2 font-medium">{t("matter.list.equipment")}</th>
                <th className="px-4 py-2 font-medium">{t("matter.list.zone")}</th>
                <th className="px-4 py-2 font-medium">{t("matter.list.voiceName")}</th>
                <th className="px-4 py-2 font-medium">{t("matter.list.state")}</th>
              </tr>
            </thead>
            <tbody>
              {views.map((view) => (
                <tr key={view.equipmentId} className="border-t border-border-light">
                  <td className="px-4 py-2 max-w-[16rem] truncate">
                    <Link to={`/equipments/${view.equipmentId}`} className="text-primary">
                      {view.equipmentName}
                    </Link>
                    {view.annexName && (
                      <span className="block text-caption text-text-tertiary">
                        {view.annexName}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-text-secondary">{view.zoneName}</td>
                  <td className="px-4 py-2 text-text-secondary">{view.effectiveName}</td>
                  <td className="px-4 py-2">
                    <ExposureState view={view} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ExposureState({ view }: { view: MatterExposureView }) {
  const { t } = useTranslation();
  if (!view.eligible) return <span className="text-error">{t("matter.list.ineligible")}</span>;
  if (view.collisionWith) {
    return (
      <span className="text-warning-ink">
        {t("matter.list.collision", { name: view.collisionWith })}
      </span>
    );
  }
  return view.reachable ? (
    <span className="text-success">{t("matter.list.reachable")}</span>
  ) : (
    <span className="text-text-tertiary">{t("matter.list.unreachable")}</span>
  );
}
