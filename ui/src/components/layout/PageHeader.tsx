import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { TOP_LEVEL_H1 } from "./page-title";
import { btnAdd } from "../ui/buttons";

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Filters, buttons, counters. When they do not fit beside the title they wrap to a full-width row under it. */
  actions?: ReactNode;
  className?: string;
}

/**
 * Shared page header (spec 196, FR-1): title and optional subtitle on the left,
 * actions on the right. The row wraps, so on a phone the actions drop under the
 * title instead of pushing past the screen edge. Pages using it are top-level:
 * below lg the title is visually hidden, the compact top bar names the page
 * (FR-6). Without a subtitle the left block then takes no room at all.
 */
export function PageHeader({ title, subtitle, actions, className = "mb-6" }: PageHeaderProps) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 ${className}`}>
      <div
        className={
          subtitle !== undefined && subtitle !== null ? "min-w-0" : "min-w-0 max-lg:contents"
        }
      >
        <h1 className={TOP_LEVEL_H1}>{title}</h1>
        {subtitle !== undefined && subtitle !== null && (
          <p className="text-small text-text-secondary mt-0.5">{subtitle}</p>
        )}
      </div>
      {actions && (
        <div className="flex grow sm:grow-0 items-center justify-end gap-3">{actions}</div>
      )}
    </div>
  );
}

interface PageAddButtonProps {
  label: string;
  /** What it does, or the page it opens. */
  onClick?: () => void;
  to?: string;
  disabled?: boolean;
  title?: string;
  expanded?: boolean;
}

/**
 * The one button of a page that adds to what it lists (spec 247), at the right
 * of the header on every page. Below 640 px only the « + » shows, in a 40×40
 * button; the label stays as its accessible name.
 */
export function PageAddButton({
  label,
  onClick,
  to,
  disabled,
  title,
  expanded,
}: PageAddButtonProps) {
  const className = `${btnAdd} shrink-0 max-sm:w-10 max-sm:px-0`;
  const content = (
    <>
      <Plus size={16} strokeWidth={2} />
      <span className="hidden sm:inline">{label}</span>
    </>
  );
  return to ? (
    <Link to={to} aria-label={label} className={className}>
      {content}
    </Link>
  ) : (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={expanded}
      disabled={disabled}
      title={title}
      className={className}
    >
      {content}
    </button>
  );
}
