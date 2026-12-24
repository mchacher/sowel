/* eslint-disable react-refresh/only-export-components -- small shared kit: class names and helpers beside the components */
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { SharedAccessStatus } from "../../types";
import { useDialogFocus } from "../../lib/use-dialog-focus";
import { FIELD_LABEL } from "../ui/text-roles";

// ============================================================
// Spec 181 — the few pieces every shared-access screen shares, in Sowel's
// own visual language (Settings forms, MFA modals, mode switches).
// ============================================================

export const inputCls =
  "px-3 py-2 text-body bg-background border border-border rounded-sm text-text placeholder:text-text-tertiary focus:outline-none focus:border-primary disabled:opacity-50";
export const inputBadCls =
  "px-3 py-2 text-body bg-background border border-error rounded-sm text-text placeholder:text-text-tertiary focus:outline-none";
export const labelCls = FIELD_LABEL;
export const btnPrimary =
  "px-4 py-2 text-small font-medium bg-primary-fill text-white rounded-sm hover:bg-primary-fill-hover transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-default";
export const btnSecondary =
  "px-3 py-2 text-small font-medium text-text-secondary border border-border rounded-sm hover:bg-border-light transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-default";
export const btnDanger =
  "px-3 py-2 text-small font-medium text-error border border-error/40 rounded-sm hover:bg-error/10 transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-default";
/** Only in the dialog that asks to confirm. */
export const btnDangerFill =
  "px-4 py-2 text-small font-medium bg-error text-on-status rounded-sm hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer disabled:cursor-default";
/** The one button of a page that adds something to it. */
export const btnAdd =
  "inline-flex items-center justify-center gap-2 text-small font-semibold text-primary bg-surface border border-primary rounded-sm hover:bg-primary-light transition-colors disabled:opacity-50 cursor-pointer disabled:cursor-default";
export const iconBtn =
  "p-1.5 rounded-sm text-text-tertiary hover:text-text hover:bg-border-light transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-default";

/** A server refusal code (`{ error }` of a 4xx), in words. */
export function useRefusalText(): (code: string) => string {
  const { t } = useTranslation();
  return useCallback(
    (code: string) =>
      t(`sharedAccess.error.${code}`, {
        defaultValue: t("sharedAccess.error.generic", { code }),
      }),
    [t],
  );
}

export function errorCode(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A refusal shown next to the control it is about. */
export function Refusal({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-caption text-error bg-error/10 rounded-sm px-2.5 py-1.5 mt-2">
      {children}
    </p>
  );
}

/**
 * The modal shell. The card carries `m-auto` on purpose: Tailwind's preflight
 * zeroes every margin, and a dialog that relied on the browser's own
 * `margin: auto` ended up pinned to the top-left corner. The flex overlay
 * centres it as well; `m-auto` keeps it centred if the overlay ever scrolls.
 *
 * It is rendered into `document.body`: a dialog opened from a row would
 * otherwise inherit that row's opacity and stacking, and a later row could
 * paint over it.
 */
export function Dialog({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/50 p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`m-auto focus:outline-none bg-surface rounded-lg p-4 sm:p-6 w-full shadow-lg ${
          wide ? "max-w-[640px]" : "max-w-md"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 mb-4">
          <h3 className="text-lead font-semibold text-text">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className={`${iconBtn} ml-auto`}
            aria-label={t("common.close")}
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** The app-wide on/off switch (spec 196: one drawing, primary when on). */
export { Switch } from "../ui/Switch";

/** Two choices side by side (« Tout le temps » / « Du … au … »). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex border border-border rounded-sm overflow-hidden">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 text-small transition-colors cursor-pointer disabled:cursor-default ${
            i > 0 ? "border-l border-border" : ""
          } ${
            value === o.value
              ? "bg-primary-light text-primary font-semibold"
              : "bg-surface text-text-secondary hover:bg-border-light"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const STATUS_CLS: Record<SharedAccessStatus, string> = {
  live: "bg-success/10 text-success",
  outside_hours: "bg-warning/10 text-warning-ink",
  not_yet: "bg-primary-light text-primary",
  ended: "bg-border-light text-text-tertiary",
  suspended: "bg-warning/10 text-warning-ink",
  revoked: "bg-border-light text-text-tertiary",
  no_gate: "bg-error/10 text-error",
};

export function StatusBadge({ status }: { status: SharedAccessStatus }) {
  const { t } = useTranslation();
  return (
    <span
      className={`text-caption font-medium rounded-full px-2 py-0.5 whitespace-nowrap ${STATUS_CLS[status]}`}
    >
      {t(`sharedAccess.status.${status}`)}
    </span>
  );
}

/** What a press sends, in words (`open` → « ouvrir »); unknown values stay raw. */
export function useValueLabel(): (value: string) => string {
  const { t } = useTranslation();
  return (value: string) => t(`sharedAccess.value.${value}`, { defaultValue: value });
}
