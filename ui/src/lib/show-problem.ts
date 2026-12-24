import { useEffect, type RefObject } from "react";

/** In the middle: at the bottom, the bar of a phone would cover it. */
function show(element: HTMLElement): void {
  element.scrollIntoView?.({ block: "center" });
  element.focus({ preventScroll: true });
}

/** Leads to the first field of a form that is not right, once it is marked. */
export function showProblem(form: HTMLElement | null): void {
  setTimeout(() => {
    const wrong = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (wrong) show(wrong);
  });
}

/** For a question that comes up after a form was sent. */
export function useShown(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (ref.current) show(ref.current);
  }, [ref]);
}
