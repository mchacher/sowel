import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  /** Pinned under the scrolling content (spec 196: the link to the equipment page). */
  footer?: ReactNode;
  /** Beside the title (spec 201: the mode of the recipe driving the equipment). */
  aside?: ReactNode;
  /** Up to 90 % of the screen instead of 60 %, for a panel made of controls (spec 256). */
  tall?: boolean;
}

/** Moves the released sheet to its place, from and to a [height, distance down] in pixels. */
function glide(
  sheet: HTMLElement,
  from: [number, number],
  to: [number, number],
  { bounce = false, done }: { bounce?: boolean; done?: () => void } = {},
): void {
  // The test DOM has no Web Animations.
  if (!sheet.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    done?.();
    return;
  }
  const frame = ([height, down]: [number, number]) => ({
    height: `${height}px`,
    maxHeight: "none",
    transform: `translateY(${down}px)`,
  });
  const animation = sheet.animate([frame(from), frame(to)], {
    duration: bounce ? 450 : 250,
    // The bounce goes a little past its place and comes back.
    easing: bounce ? "cubic-bezier(0.3, 1.7, 0.5, 1)" : "cubic-bezier(0.2, 0.8, 0.2, 1)",
    fill: done ? "forwards" : "none", // a closing sheet stays out until it is removed
  });
  if (done) animation.onfinish = done;
}

/**
 * Pulled up when already at its full height, the sheet stretches like a rubber band, 60 px at most.
 * A pull that makes it grow just stops there: the bounce only says "no further".
 */
function give({ delta, room }: { delta: number; room: number }): number {
  if (room > 0 || delta >= 0) return 0;
  return (60 * -delta) / (-delta + 110);
}

export function BottomSheet({
  open,
  onClose,
  title,
  icon,
  children,
  footer,
  aside,
  tall = false,
}: BottomSheetProps) {
  const { t } = useTranslation();
  const sheetRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    startY: number;
    delta: number;
    /** Pixels per millisecond at the last move, and when it was: a quick flick needs no long drag. */
    speed: number;
    movedAt: number | null;
    height: number;
    /** How much taller the sheet can get: 90 % of the screen, or all its content. */
    room: number;
    /** How much an expanded sheet shrinks before it starts to slide out. */
    extra: number;
    onHandle: boolean;
  } | null>(null);
  /** The pointer went away from where it was pressed: the click that follows is not one. */
  const moved = useRef(false);
  const [expanded, setExpanded] = useState(false);

  // Prevent body scroll when open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = "";
        // Opened again, it starts at its usual height, without the drag that Escape cut short.
        setExpanded(false);
        drag.current = null;
      };
    }
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const measure = () => {
    const sheet = sheetRef.current;
    const content = contentRef.current;
    if (!sheet || !content) return null;
    sheet.getAnimations?.().forEach((a) => a.cancel()); // grabbed while still moving
    const height = sheet.offsetHeight;
    const full = height + content.scrollHeight - content.clientHeight;
    return {
      height,
      room: Math.max(0, Math.floor(Math.min(window.innerHeight * 0.9, full) - height)),
      extra: expanded ? Math.max(0, height - window.innerHeight * 0.6) : 0,
    };
  };

  const startDrag = (clientY: number, onHandle: boolean) => {
    const size = measure();
    if (!size) return;
    moved.current = false;
    drag.current = { startY: clientY, delta: 0, speed: 0, movedAt: null, onHandle, ...size };
  };

  /** Without a drag: a click on the handle, or the keyboard (#1766). */
  const resize = (expand: boolean) => {
    const size = measure();
    if (!size || expand === expanded || (expand && size.room === 0)) return;
    setExpanded(expand);
    const to = size.height + (expand ? size.room : -size.extra);
    glide(sheetRef.current!, [size.height, 0], [to, 0]);
  };

  const handleClick = (e: React.MouseEvent) => {
    // Enter and Space also click, with a detail of 0.
    if (e.detail === 0 || !moved.current) resize(!expanded);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    resize(e.key === "ArrowUp");
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    // A finger that scrolls the content back up is not closing the sheet.
    const content = contentRef.current;
    if (content && content.scrollTop > 0 && content.contains(e.target as Node)) return;
    startDrag(e.touches[0].clientY, !!handleRef.current?.contains(e.target as Node));
  };

  // The mouse drags the handle only: text, sliders and buttons below keep their own drag (#1764).
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    startDrag(e.clientY, true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    if (e.buttons & 1) moveDrag(e.clientY);
    else endDrag(); // the release never came (a context menu took it): hovering must not drag
  };

  const handlePointerEnd = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") endDrag();
  };

  const moveDrag = (clientY: number) => {
    const d = drag.current;
    if (!d || !sheetRef.current) return;
    // Only the handle grows the sheet: a finger moving up the content scrolls it (#1766).
    const delta = d.onHandle ? clientY - d.startY : Math.max(0, clientY - d.startY);
    const now = performance.now();
    d.speed = d.movedAt === null ? 0 : (delta - d.delta) / Math.max(1, now - d.movedAt);
    d.movedAt = now;
    d.delta = delta;
    if (Math.abs(delta) > 8) moved.current = true;
    const style = sheetRef.current.style;
    // Up grows the sheet, then gives a little. min-height wins over the max-height class.
    style.minHeight = d.delta < 0 ? `${d.height + Math.min(-d.delta, d.room) + give(d)}px` : "";
    // Down shrinks an expanded sheet to its usual height, then slides it out.
    const shrink = Math.max(0, Math.min(d.delta, d.extra));
    const slide = Math.max(0, d.delta - d.extra);
    style.maxHeight = shrink ? `${d.height - shrink}px` : "";
    style.transform = slide ? `translateY(${slide}px)` : "";
  };

  const endDrag = () => {
    const d = drag.current;
    const sheet = sheetRef.current;
    drag.current = null;
    if (!d || !sheet) return;
    const from = sheet.offsetHeight;
    const slide = Math.max(0, d.delta - d.extra);
    // Held still before the release, it is not a flick.
    const speed = performance.now() - (d.movedAt ?? 0) < 80 ? d.speed : 0;
    const flickUp = speed < -0.5;
    const flickDown = speed > 0.5;
    sheet.style.transform = "";
    sheet.style.maxHeight = "";
    sheet.style.minHeight = "";

    if (!flickUp && slide > (flickDown ? 20 : 100)) {
      glide(sheet, [from, slide], [from, from], { done: () => sheet.isConnected && onClose() });
      return;
    }
    let to = d.height;
    if (!flickDown && d.room > 0 && -d.delta >= Math.min(flickUp ? 20 : 100, d.room)) {
      to += d.room;
      setExpanded(true);
    } else if (!flickUp && d.extra > 0 && d.delta >= Math.min(flickDown ? 20 : 100, d.extra)) {
      to -= d.extra;
      setExpanded(false);
    }
    glide(sheet, [from, slide], [to, 0], { bounce: give(d) > 0 });
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/40 transition-opacity" onClick={onClose} />

      {/* Sheet */}
      <div
        ref={sheetRef}
        className={`absolute bottom-0 left-0 right-0 bg-surface rounded-t-lg shadow-lg flex flex-col animate-slide-up ${
          tall || expanded ? "max-h-[90dvh]" : "max-h-[60vh]"
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={(e) => moveDrag(e.touches[0].clientY)}
        onTouchEnd={endDrag}
      >
        {/* Drag handle */}
        <div
          ref={handleRef}
          data-testid="sheet-handle"
          className="flex justify-center pt-3 pb-1 select-none touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
        >
          {tall ? (
            <div className="w-10 h-1 bg-border rounded-full" />
          ) : (
            <button
              type="button"
              aria-label={t("dashboard.enlargePanel")}
              aria-expanded={expanded}
              className="w-10 h-1 bg-border rounded-full cursor-[inherit] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          )}
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            {icon && (
              <div className="w-8 h-8 shrink-0 flex items-center justify-center">{icon}</div>
            )}
            <h2 className="text-lead font-semibold text-text">{title}</h2>
            {/* A badge and a mode stack when they do not fit side by side (#1585). */}
            {aside && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{aside}</div>}
          </div>
          <button
            onClick={onClose}
            className="shrink-0 p-1.5 rounded-sm text-text-tertiary hover:text-text-secondary hover:bg-border-light transition-colors cursor-pointer"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Content */}
        {/* The scrollbar keeps its room, or the content rescales when it comes and goes. */}
        <div
          ref={contentRef}
          className="flex-1 overflow-y-auto [scrollbar-gutter:stable] px-5 pb-6"
        >
          {children}
        </div>

        {footer && <div className="border-t border-border-light px-5 py-1">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
