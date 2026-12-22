import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { PluginIcon } from "../plugins/PluginIcon";

/** The right-hand panel of the services: the integrations' one, with a footer. */
export function SidePanel({
  icon,
  title,
  subtitle,
  onClose,
  footer,
  children,
}: {
  icon: string;
  title: string;
  subtitle: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // It may lie over the integration's panel, which listens on `window`.
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="absolute inset-y-0 right-0 w-full sm:w-[480px] bg-surface border-l border-border shadow-xl flex flex-col animate-slide-in-right focus:outline-none"
      >
        <div className="flex items-center gap-3 p-5 border-b border-border">
          <div className="w-9 h-9 bg-border-light rounded-md flex items-center justify-center shrink-0">
            <PluginIcon name={icon} size={18} strokeWidth={1.5} className="text-text-secondary" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lead font-semibold text-text">{title}</h2>
            <p className="text-caption text-text-tertiary">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="w-8 h-8 flex items-center justify-center rounded-sm hover:bg-border-light transition-colors cursor-pointer shrink-0"
          >
            <X size={18} strokeWidth={1.5} className="text-text-secondary" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
        {footer && (
          <div className="flex items-center flex-wrap gap-2 px-5 py-4 border-t border-border">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
