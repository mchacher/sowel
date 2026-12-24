import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Info, Loader2, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ServiceProgress, ServiceState } from "../../types";
import { serviceTone, type ServiceTone } from "../../lib/service-text";

/** The link-like button of the services screens. */
export const btnLink =
  "py-2 text-small font-medium text-primary hover:underline underline-offset-2 disabled:opacity-50 cursor-pointer disabled:cursor-default";

const DOT: Record<ServiceTone, string> = {
  ok: "bg-success",
  off: "bg-text-tertiary",
  wait: "bg-primary",
  warn: "bg-warning",
  error: "bg-error",
};
const INK: Record<ServiceTone, string> = {
  ok: "text-success",
  off: "text-text-tertiary",
  wait: "text-primary",
  warn: "text-warning-ink",
  error: "text-error",
};

export function ToneLabel({
  tone,
  quiet,
  children,
}: {
  tone: ServiceTone;
  /** In a list: only what is not as it should be takes a colour. */
  quiet?: boolean;
  children: ReactNode;
}) {
  const ink = quiet && tone === "ok" ? "text-text-tertiary" : INK[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 text-caption ${ink}`}>
      {quiet && tone === "wait" ? (
        <Loader2 size={12} strokeWidth={2} className="animate-spin shrink-0" />
      ) : (
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT[tone]}`} />
      )}
      {children}
    </span>
  );
}

export function ServiceStateLabel({ state }: { state: ServiceState }) {
  const { t } = useTranslation();
  return <ToneLabel tone={serviceTone(state)}>{t(`services.state.${state}`)}</ToneLabel>;
}

const NOTICE: Record<"info" | "warn" | "error", { icon: LucideIcon; ink: string }> = {
  info: { icon: Info, ink: "text-primary" },
  warn: { icon: TriangleAlert, ink: "text-warning-ink" },
  error: { icon: TriangleAlert, ink: "text-error" },
};

/** One thing to know, and the buttons that settle it. */
export function Notice({
  kind,
  icon,
  title,
  children,
  actions,
  inset,
}: {
  kind: "info" | "warn" | "error";
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** Inside a panel: a tint instead of a card. */
  inset?: boolean;
}) {
  const Icon = icon ?? NOTICE[kind].icon;
  return (
    <div
      role={kind === "info" ? undefined : "status"}
      className={`flex gap-3 px-4 py-3 ${inset ? "bg-background rounded-md" : "card"}`}
    >
      <Icon size={16} strokeWidth={1.5} className={`mt-0.5 shrink-0 ${NOTICE[kind].ink}`} />
      <div className="min-w-0 flex-1 text-small text-text-secondary break-words">
        <span className="font-semibold text-text">{title}</span>
        {children && <> {children}</>}
        {actions && <div className="flex flex-wrap items-center gap-2 mt-2">{actions}</div>}
      </div>
    </div>
  );
}

/** The steps an operation has gone through, the current one last. */
export function OperationSteps({ steps }: { steps: ServiceProgress[] }) {
  const { t } = useTranslation();
  return (
    <ol className="flex flex-col gap-3" aria-live="polite">
      {steps.map(({ step, status, percent, message }) => (
        <li key={step} className="flex gap-3">
          {status === "done" ? (
            <CircleCheck size={18} strokeWidth={1.5} className="text-success shrink-0" />
          ) : status === "failed" ? (
            <CircleX size={18} strokeWidth={1.5} className="text-error shrink-0" />
          ) : (
            <Loader2 size={18} strokeWidth={1.5} className="text-primary shrink-0 animate-spin" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium text-text">{t(`services.step.${step}`)}</p>
            {status === "running" && percent !== undefined && (
              <div
                role="progressbar"
                aria-valuenow={Math.round(percent)}
                className="h-1 mt-2 rounded-full bg-border-light overflow-hidden"
              >
                <div className="h-full bg-primary-fill" style={{ width: `${percent}%` }} />
              </div>
            )}
            {status === "running" && step === "health" && (
              <p className="text-caption text-text-tertiary">{t("services.step.healthHint")}</p>
            )}
            {status === "failed" && message && (
              <pre className="mt-1 p-2 max-h-40 overflow-auto whitespace-pre-wrap break-words bg-background rounded-sm font-mono text-micro text-text-secondary">
                {message}
              </pre>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
