import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The last control used. The one that opened a dialog may have lost the focus by
 * then: it was disabled while the server answered, or Safari never gave it.
 */
let lastUsed: HTMLElement | null = null;
const remember = (e: Event) => {
  const control = e.target instanceof Element ? e.target.closest<HTMLElement>(FOCUSABLE) : null;
  if (control) lastUsed = control;
};
document.addEventListener("focusin", remember);
document.addEventListener("pointerdown", remember);

/** A dialog takes the focus, keeps it while it is open, and gives it back. */
export function useDialogFocus(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const previous = active === document.body ? lastUsed : active;
    const box = ref.current;
    // A field with `autoFocus` already has it.
    if (box && !box.contains(document.activeElement)) box.focus();
    return () => previous?.focus?.();
  }, [ref]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const box = ref.current;
      if (e.key !== "Tab" || !box) return;
      const inside = box.querySelectorAll<HTMLElement>(FOCUSABLE);
      // The button that had it is gone, with the form it was in: back inside.
      if (document.activeElement === document.body && inside.length > 0) {
        e.preventDefault();
        inside[0].focus();
        return;
      }
      // Another dialog opened over this one has the focus: it keeps it.
      if (!box.contains(document.activeElement)) return;
      if (inside.length === 0) return;
      const [first, last] = [inside[0], inside[inside.length - 1]];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === box)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ref]);
}
