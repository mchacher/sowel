import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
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
  const sheetRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dragStartY = useRef<number | null>(null);
  const dragCurrentY = useRef(0);

  // Prevent body scroll when open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = "";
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

  const handleTouchStart = (e: React.TouchEvent) => {
    // A finger that scrolls the content back up is not closing the sheet.
    const content = contentRef.current;
    if (content && content.scrollTop > 0 && content.contains(e.target as Node)) return;
    dragStartY.current = e.touches[0].clientY;
  };

  // The mouse drags the handle only: text, sliders and buttons below keep their own drag (#1764).
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStartY.current = e.clientY;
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
    if (dragStartY.current === null || !sheetRef.current) return;
    // Never above its place: dragged back up, the sheet stays open.
    const delta = Math.max(0, clientY - dragStartY.current);
    dragCurrentY.current = delta;
    sheetRef.current.style.transform = delta > 0 ? `translateY(${delta}px)` : "";
  };

  const endDrag = () => {
    if (!sheetRef.current) return;
    if (dragCurrentY.current > 100) {
      onClose();
    } else {
      sheetRef.current.style.transform = "";
    }
    dragStartY.current = null;
    dragCurrentY.current = 0;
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
          tall ? "max-h-[90dvh]" : "max-h-[60vh]"
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={(e) => moveDrag(e.touches[0].clientY)}
        onTouchEnd={endDrag}
      >
        {/* Drag handle */}
        <div
          data-testid="sheet-handle"
          className="flex justify-center pt-3 pb-1 select-none cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          <div className="w-10 h-1 bg-border rounded-full" />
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
        <div ref={contentRef} className="flex-1 overflow-y-auto px-5 pb-6">
          {children}
        </div>

        {footer && <div className="border-t border-border-light px-5 py-1">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
