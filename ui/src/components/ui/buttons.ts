/**
 * The buttons of Sowel (spec 247, design-system/components/button.md). One
 * level says how much a button asks for, and nothing else draws one:
 *
 * - `btnPrimary`: sends a form or repairs a fault. One per screen, often none.
 * - `btnAdd`: adds to what the page lists. One per page, in its header.
 * - `btnSecondary`: everything else.
 * - `btnText`: a small change beside what it changes.
 * - `btnDanger`: opens what removes, cuts off or overwrites; `btnDangerFill`
 *   confirms it, in its dialog.
 *
 * 36 px in a page or a form, 32 px in a row (`Sm`), 40 px on a phone. To hide
 * one at a width use `max-sm:hidden` or `sm:hidden`: they set `display` here.
 */
const SHAPE =
  "inline-flex items-center justify-center gap-1.5 text-small rounded-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default";
const PAGE = `${SHAPE} min-h-10 sm:min-h-9 px-4 py-1`;
const ROW = `${SHAPE} min-h-10 sm:min-h-8 px-3 py-1`;

const FILL = "font-medium text-white bg-primary-fill hover:bg-primary-fill-hover";
const OUTLINE = "font-medium text-text bg-surface border border-border hover:bg-border-light";
const RED = "font-medium text-error border border-error/40 hover:bg-error/10";

export const btnPrimary = `${PAGE} ${FILL}`;
export const btnPrimarySm = `${ROW} ${FILL}`;
export const btnAdd = `${PAGE} font-semibold text-primary bg-surface border border-primary hover:bg-primary-light`;
export const btnSecondary = `${PAGE} ${OUTLINE}`;
export const btnSecondarySm = `${ROW} ${OUTLINE}`;
export const btnText =
  "inline-flex items-center gap-1.5 py-2 text-small font-medium text-primary hover:underline underline-offset-2 disabled:opacity-50 cursor-pointer disabled:cursor-default";
export const btnDanger = `${PAGE} ${RED}`;
export const btnDangerSm = `${ROW} ${RED}`;
export const btnDangerFill = `${PAGE} font-medium text-on-status bg-error hover:bg-error/80`;
export const iconBtn =
  "p-1.5 rounded-sm text-text-tertiary hover:text-text hover:bg-border-light transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-default";

/** The chosen value among a few (language, period, speed): a choice, not a button. */
export const chosen = "bg-choice text-choice-ink";

/** The same for options apart from each other: a border tells them on any ground. */
export const choiceOn = `${chosen} border border-choice-ink/40`;
export const choiceOff = "bg-surface text-text-secondary border border-border hover:border-primary";
