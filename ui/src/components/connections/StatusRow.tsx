import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CircleArrowUp, Loader2 } from "lucide-react";
import type { ServiceTone } from "../../lib/service-text";
import { PluginIcon } from "../plugins/PluginIcon";
import { ToneLabel } from "../services/ServiceBits";
import { btnSecondary } from "../shared-access/ui";
import { ActionMenu, type ActionItem } from "../ui/ActionMenu";

export interface RowNote {
  text: string;
  /** `update`: a newer version, which can wait. */
  kind: "plain" | "update" | "warn" | "error";
}
export interface RowButton {
  label: string;
  busy?: boolean;
  disabled?: boolean;
  /** One or the other: it acts, or opens the page that does. */
  onClick?: () => void;
  to?: string;
}

const NOTE: Record<RowNote["kind"], string> = {
  plain: "text-text-tertiary",
  update: "text-primary",
  warn: "text-warning-ink",
  error: "text-error",
};

/**
 * One line of what runs in the house: its state, what is to know about it, the
 * button that settles it and the other actions. The rest of the line opens its page.
 */
export function StatusRow({
  to,
  icon,
  name,
  state,
  detail,
  notes = [],
  dim = false,
  button,
  menu,
}: {
  to: string;
  icon: string;
  name: string;
  state?: { tone: ServiceTone; text: string };
  detail?: ReactNode;
  notes?: RowNote[];
  dim?: boolean;
  button?: RowButton | null;
  menu?: { label: string; items: ActionItem[]; disabled?: boolean };
}) {
  const buttonCls = `${btnSecondary} h-10 sm:h-8 py-0 inline-flex items-center justify-center gap-1.5 w-full sm:w-auto bg-surface`;
  return (
    <li className="relative flex flex-wrap items-center gap-x-3 px-4 py-3 hover:bg-border-light/50 transition-colors">
      <PluginIcon
        name={icon}
        size={18}
        strokeWidth={1.5}
        className={`shrink-0 ${dim ? "text-text-tertiary" : "text-text-secondary"}`}
      />
      {/* Its ::after covers the line: all of it opens the page, under the buttons. */}
      <Link
        to={to}
        className="min-w-0 flex-1 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary"
      >
        <span
          className={`block text-body font-medium break-words ${dim ? "text-text-tertiary" : "text-text"}`}
        >
          {name}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 text-caption text-text-tertiary tabular-nums">
          {state && (
            <ToneLabel tone={state.tone} quiet>
              {state.text}
            </ToneLabel>
          )}
          {detail && <span>{detail}</span>}
        </span>
        {notes.map(({ text, kind }) => (
          <span key={text} className={`flex gap-1.5 text-caption ${NOTE[kind]}`}>
            {kind === "update" && (
              <CircleArrowUp size={14} strokeWidth={1.5} className="shrink-0 mt-px" />
            )}
            <span className="min-w-0 break-words">{text}</span>
          </span>
        ))}
      </Link>
      {button && (
        <span className="relative z-10 order-last sm:order-none w-full sm:w-auto pl-[30px] sm:pl-0 mt-2.5 sm:mt-0">
          {button.to ? (
            <Link to={button.to} className={buttonCls}>
              {button.label}
            </Link>
          ) : (
            <button
              type="button"
              className={buttonCls}
              disabled={button.busy === true || button.disabled === true}
              onClick={button.onClick}
            >
              {button.busy && <Loader2 size={14} className="animate-spin" />}
              {button.label}
            </button>
          )}
        </span>
      )}
      {menu && menu.items.length > 0 && (
        <span className="relative z-10 -mr-2">
          <ActionMenu title={name} {...menu} />
        </span>
      )}
    </li>
  );
}
