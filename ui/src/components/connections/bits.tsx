import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Check, ChevronLeft, ChevronRight, Copy, Loader2 } from "lucide-react";
import { PluginIcon } from "../plugins/PluginIcon";
import { Notice } from "../services/ServiceBits";
import { btnSecondary } from "../shared-access/ui";
import { copyToClipboard } from "../../lib/clipboard";
import { useServices } from "../../store/useServices";
import { reloadHouse } from "./house-store";

/** The frame of a page under the list: a way back, then its content or why it is not there. */
export function SubPage({
  back,
  ready,
  error,
  children,
}: {
  back: { to: string; label: string };
  ready: boolean;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <div className="p-4 sm:p-6 max-w-[680px]">
      <Link
        to={back.to}
        className="inline-flex items-center gap-1 mb-3 text-small text-primary hover:underline"
      >
        <ChevronLeft size={14} strokeWidth={1.5} />
        {back.label}
      </Link>
      {ready && error && (
        <div className="mb-4">
          <Waiting error={error} />
        </div>
      )}
      {ready ? children : <Waiting error={error} />}
    </div>
  );
}

const readAgain = () => {
  const { refresh, loadCatalog } = useServices.getState();
  void Promise.all([reloadHouse(), refresh(), loadCatalog()]);
};

export function Waiting({ error }: { error: string | null }) {
  const { t } = useTranslation();
  if (!error) return <Loader2 size={20} className="animate-spin text-text-tertiary" />;
  return (
    <Notice
      kind="error"
      title={error}
      actions={
        <button type="button" className={btnSecondary} onClick={readAgain}>
          {t("common.retry")}
        </button>
      }
    />
  );
}

export function Lines({ children }: { children: ReactNode }) {
  return <ul className="card divide-y divide-border-light overflow-hidden">{children}</ul>;
}

const ROW =
  "w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-border-light/50 transition-colors";

/** One line of a list: the whole of it opens its page, or its panel. */
export function Line({
  to,
  onClick,
  icon,
  name,
  badge,
  notes = [],
  aside,
  asideBelow = false,
  dim = false,
  disabled = false,
}: {
  to?: string;
  onClick?: () => void;
  icon: string;
  name: string;
  badge?: ReactNode;
  notes?: { text: string; loud?: boolean }[];
  aside?: ReactNode;
  /** On a phone, the aside goes under the text: the names keep the whole width. */
  asideBelow?: boolean;
  dim?: boolean;
  disabled?: boolean;
}) {
  const content = (
    <>
      <PluginIcon
        name={icon}
        size={18}
        strokeWidth={1.5}
        className={`shrink-0 ${dim ? "text-text-tertiary" : "text-text-secondary"}`}
      />
      <span
        className={`min-w-0 flex-1 flex ${asideBelow ? "flex-col sm:flex-row sm:items-center sm:gap-3" : "items-center gap-3"}`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2">
            <span
              className={`min-w-0 text-body font-medium break-words ${dim ? "text-text-tertiary" : "text-text"}`}
            >
              {name}
            </span>
            {badge}
          </span>
          {notes.map(({ text, loud }) => (
            <span
              key={text}
              className={`block text-caption ${loud ? "text-warning-ink" : "text-text-tertiary"}`}
            >
              {text}
            </span>
          ))}
        </span>
        {aside && (
          <span
            className={`text-text-secondary tabular-nums shrink-0 ${asideBelow ? "text-caption sm:text-small sm:text-right sm:max-w-[45%]" : "text-small text-right max-w-[60%]"}`}
          >
            {aside}
          </span>
        )}
      </span>
      <ChevronRight size={16} strokeWidth={1.5} className="text-text-tertiary shrink-0" />
    </>
  );
  return (
    <li>
      {to ? (
        <Link to={to} className={ROW}>
          {content}
        </Link>
      ) : (
        <button
          type="button"
          className={`${ROW} cursor-pointer disabled:cursor-default disabled:opacity-60`}
          disabled={disabled}
          onClick={onClick}
        >
          {content}
        </button>
      )}
    </li>
  );
}

/** A label and its value. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5 text-small">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="text-text text-right min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** A value to copy onto a device. */
export function CopyLine({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<boolean | null>(null);
  const Icon = copied ? Check : Copy;
  return (
    <div className="flex items-center gap-3 py-1.5 text-small">
      <dt className="w-28 text-text-secondary shrink-0">{label}</dt>
      <dd className="min-w-0 flex-1 text-text break-all">
        {value}
        {copied === false && (
          <span role="status" className="block text-caption text-warning-ink">
            {t("connections.copyFailed")}
          </span>
        )}
      </dd>
      <button
        type="button"
        aria-label={t("connections.copy", { label })}
        className="p-1.5 rounded-sm text-text-tertiary hover:text-text hover:bg-border-light cursor-pointer"
        onClick={() => {
          void copyToClipboard(value).then((done) => {
            setCopied(done);
            if (done) setTimeout(() => setCopied(null), 1500);
          });
        }}
      >
        <Icon size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}

export function Links({ links }: { links: { to: string; name: string }[] }) {
  return (
    <>
      {links.map((l, i) => (
        <span key={l.to}>
          {i > 0 && ", "}
          <Link to={l.to} className="text-primary hover:underline">
            {l.name}
          </Link>
        </span>
      ))}
    </>
  );
}
