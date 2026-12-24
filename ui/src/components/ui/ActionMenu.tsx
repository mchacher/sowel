import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { BottomSheet } from "../dashboard/BottomSheet";

export interface ActionItem {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

const WIDTH = 224;
const ROW = 36;

/**
 * The « ⋯ » button of a row and its actions, in words: a menu beside the button,
 * or a sheet from the bottom of the screen on a phone.
 */
export function ActionMenu({
  label,
  title,
  items,
  disabled,
}: {
  /** Names the button for a screen reader: which row it is about. */
  label: string;
  title: string;
  items: ActionItem[];
  disabled?: boolean;
}) {
  const mobile = useIsMobile();
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const floating = anchor !== null && !mobile;

  useLayoutEffect(() => {
    if (floating) menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
  }, [floating]);

  useEffect(() => {
    if (!floating) return;
    const close = () => setAnchor(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        close();
        button.current?.focus();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    };
    // Placed once from the button: what moves the button closes it.
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [floating]);

  if (items.length === 0) return null;

  const open = () => {
    const rect = button.current!.getBoundingClientRect();
    const height = items.length * ROW + 10;
    const below = rect.bottom + 4;
    setAnchor({
      left: Math.max(8, rect.right - WIDTH),
      top: below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - 4 - height),
    });
  };
  const select = (item: ActionItem) => {
    setAnchor(null);
    // Before the action: a dialog it opens gives the focus back to this button.
    button.current?.focus();
    item.onSelect();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup={mobile ? "dialog" : "menu"}
        aria-expanded={anchor !== null}
        disabled={disabled}
        onClick={open}
        className={`w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center shrink-0 rounded-sm hover:bg-border-light hover:text-text transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default ${
          anchor ? "bg-border-light text-text" : "text-text-secondary"
        }`}
      >
        <Ellipsis size={18} strokeWidth={1.5} />
      </button>
      {mobile && (
        <BottomSheet open={anchor !== null} onClose={() => setAnchor(null)} title={title}>
          <ul className="-mx-2">
            {items.map((item) => (
              <li key={item.label}>
                <Item item={item} onSelect={select} />
              </li>
            ))}
          </ul>
        </BottomSheet>
      )}
      {floating &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setAnchor(null)} />
            <div
              ref={menu}
              role="menu"
              aria-label={label}
              style={{ ...anchor, width: WIDTH }}
              className="fixed z-50 bg-surface border border-border rounded-md shadow-lg py-1"
            >
              {items.map((item) => (
                <Item key={item.label} item={item} onSelect={select} role="menuitem" />
              ))}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

function Item({
  item,
  onSelect,
  role,
}: {
  item: ActionItem;
  onSelect: (item: ActionItem) => void;
  role?: "menuitem";
}) {
  const { icon: Icon, label } = item;
  return (
    <button
      type="button"
      role={role}
      onClick={() => onSelect(item)}
      className="w-full flex items-center gap-3 px-3 min-h-12 sm:min-h-9 text-left text-body sm:text-small text-text hover:bg-border-light cursor-pointer"
    >
      <Icon size={16} strokeWidth={1.5} className="text-text-secondary shrink-0" />
      {label}
    </button>
  );
}
