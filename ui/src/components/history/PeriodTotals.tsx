import { useTranslation } from "react-i18next";
import { formatWithUnit } from "../../lib/format";

interface PeriodTotal {
  id: string;
  label: string;
  color: string;
  unit: string;
  /** Null when nothing was received for the period. */
  value: number | null;
  loading: boolean;
}

interface PeriodTotalsProps {
  totals: PeriodTotal[];
  /** Say which series each figure is: several of them, or curves on the chart too. */
  named: boolean;
}

/**
 * What the bars of the Analyse chart add up to (spec 277), above the chart: one
 * figure, or one per series, each named.
 */
export function PeriodTotals({ totals, named }: PeriodTotalsProps) {
  const { t } = useTranslation();
  return (
    <dl className="mb-3 flex flex-wrap gap-x-8 gap-y-2">
      {totals.map((total) => (
        <div key={total.id} className="min-w-0">
          <dt className="flex items-center gap-1.5 text-caption text-text-secondary">
            {named && (
              <span
                className="h-2 w-2 flex-shrink-0 rounded-full"
                style={{ backgroundColor: total.color }}
              />
            )}
            {named ? total.label : t("analyse.periodTotal")}
          </dt>
          <dd className="text-title font-semibold text-text tabular-nums">
            {total.loading ? "…" : formatWithUnit(total.value, total.unit)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
