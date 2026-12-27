import type React from "react";

/**
 * The figure the Consumption and Production cards open on (spec 197,
 * FR-E6.1–2): the period total at 28 px, what it is measured against beside
 * it, and one sentence of what it is made of. It used to be the last line
 * under the chart, so the answer came after the picture.
 */
export function PeriodHeadline({
  value,
  context,
  sentence,
  note,
  aside,
  asideKeepsPlace = false,
  stale = false,
}: {
  /** The formatted total, unit included. */
  value: string;
  /** The period word or the forecast it is read against. */
  context: React.ReactNode;
  sentence?: React.ReactNode;
  /** A line of its own under the sentence (spec 258). */
  note?: React.ReactNode;
  /** Right-aligned slot, e.g. the Total / By usage switch. */
  aside?: React.ReactNode;
  /**
   * The aside stays where it is whatever the words beside it: a home with a
   * battery has two long lines in one view and none in the other, and the
   * switch moved from under the finger that had just used it (spec 258).
   */
  asideKeepsPlace?: boolean;
  /**
   * A fetch for the newly chosen period is under way: the figure is still the
   * previous period's while the label already names the new one, so dim it.
   */
  stale?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div
        className={`min-w-0 transition-opacity ${stale ? "opacity-50" : ""} ${asideKeepsPlace ? "max-sm:order-last max-sm:basis-full sm:flex-1 sm:basis-0" : ""}`}
        aria-busy={stale}
      >
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-display font-semibold text-text tabular-nums">{value}</span>
          <span className="text-small text-text-tertiary">{context}</span>
        </div>
        {sentence && <p className="text-small text-text-secondary tabular-nums">{sentence}</p>}
        {note && <p className="text-small text-text-secondary tabular-nums">{note}</p>}
      </div>
      {aside}
    </div>
  );
}
