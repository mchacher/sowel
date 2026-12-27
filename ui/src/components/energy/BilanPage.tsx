import "../../i18n/energy";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { getEnergyBilan } from "../../api";
import { formatNumber } from "../../lib/format";
import { localDateStr } from "../../lib/local-date";
import { HOME_BATTERY_COLOR } from "../../lib/home-battery";
import { dateLocale } from "../../lib/locale";
import { formatDateLabel } from "../../lib/period-label";
import { useEnergy } from "../../store/useEnergy";
import type { BilanPeriod, BilanUsageRow, EnergyBilanResponse } from "../../types";
import { BilanChart } from "./BilanChart";
import {
  arbiterTileText,
  averagePrice,
  billLabel,
  changeMarkers,
  comparisonLines,
  energyComparisonLines,
  energyLabel,
  energyLines,
  feeLines,
  methodSpans,
  showArbiterTile,
  type EnergyPart,
} from "./bilan-format";
import { statedWh } from "./battery-figures";
import { EnergyMobileNav } from "./EnergyMobileNav";
import { formatEur, formatWh } from "./format";
import { PeriodSelector } from "./PeriodSelector";
import { ColumnLabel } from "../ui/ColumnLabel";

// Spec 200 — Energy > Bilan: what electricity cost, what solar avoided, and
// what the arbiter earned, for a day, a month or a year.

const BILAN_PERIODS = ["day", "month", "year"] as const;
const PAID_COLOR = "var(--color-energy-hp)";
const HC_COLOR = "var(--color-energy-hc)";
const AVOIDED_COLOR = "var(--color-solar-auto)";
/** Spec 207 — the kWh bar's parts, in the chart colours. */
const PART_COLOR: Record<EnergyPart["key"], string> = {
  hp: PAID_COLOR,
  hc: HC_COLOR,
  battery: HOME_BATTERY_COLOR,
  solar: AVOIDED_COLOR,
};

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="inline-block w-2.5 h-2.5 rounded-xs flex-none"
      style={{ backgroundColor: color }}
    />
  );
}

/** A bar split into paid and avoided, as shares of `max`. */
function SplitBar({
  paid,
  avoided,
  avoidedColor,
  max,
  className,
  track = "bg-border-light",
  label,
}: {
  paid: number;
  avoided: number;
  avoidedColor: string;
  max: number;
  className: string;
  /** The background of the part that is neither paid nor avoided. */
  track?: string;
  label?: string;
}) {
  const pct = (v: number) => (max > 0 ? `${(v / max) * 100}%` : "0%");
  return (
    <div
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`flex overflow-hidden ${track} ${className}`}
    >
      <div style={{ width: pct(paid), backgroundColor: PAID_COLOR }} />
      <div style={{ width: pct(avoided), backgroundColor: avoidedColor }} />
    </div>
  );
}

export function BilanPage() {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const period = useEnergy((s) => s.period);
  const date = useEnergy((s) => s.date);
  const setPeriod = useEnergy((s) => s.setPeriod);
  const [data, setData] = useState<EnergyBilanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  // The page has no week: arriving with it selected reads the month around the date.
  useEffect(() => {
    if (period === "week") setPeriod("month");
  }, [period, setPeriod]);

  const bilanPeriod: BilanPeriod | null = period === "week" ? null : period;

  useEffect(() => {
    if (!bilanPeriod) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    getEnergyBilan(bilanPeriod, date)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setError(false);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bilanPeriod, date]);

  const today = localDateStr();

  return (
    <div className="p-4 sm:p-6">
      <EnergyMobileNav />
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-4 mb-4 sm:mb-6">
        <h1 className="hidden lg:block">{t("energy.bilan")}</h1>
        <PeriodSelector periods={BILAN_PERIODS} />
      </div>

      {error ? (
        <div className="card p-6 text-small text-text-secondary">{t("energy.bilan.error")}</div>
      ) : !data ? (
        <div className="flex items-center justify-center h-[300px] text-text-tertiary text-small">
          {t("common.loading")}
        </div>
      ) : !data.tariffConfigured ? (
        <div className="card p-6 flex flex-col gap-2 text-small text-text-secondary">
          <p>{t("energy.bilan.noTariff")}</p>
          <Link to="/contract" className="text-primary hover:underline self-start">
            {t("energy.bilan.noTariffLink")}
          </Link>
        </div>
      ) : (
        <div
          className={`flex flex-col gap-4 sm:gap-5 transition-opacity ${loading ? "opacity-50" : ""}`}
          aria-busy={loading}
        >
          <BillCard data={data} date={date} today={today} locale={locale} />
          <Tiles data={data} running={data.period === "day" && date === today} locale={locale} />
          <section className="card p-4 sm:p-6 flex flex-col gap-4">
            <h2 className="text-lead font-semibold text-text">
              {t(`energy.bilan.chart.${data.period}`)}
            </h2>
            <BilanChart
              points={data.points}
              period={data.period}
              showAvoided={data.hasProduction}
              changes={changeMarkers(data.period, data.priceSpans)}
              label={`${t(`energy.bilan.chart.${data.period}`)}, ${formatDateLabel(date, data.period, locale)}`}
              previousYear={
                data.period === "year" ? new Date(date + "T12:00:00").getFullYear() - 1 : null
              }
            />
          </section>
          {data.usage.length > 0 && <UsageCard data={data} locale={locale} />}
          <MethodCard data={data} locale={locale} />
        </div>
      )}
    </div>
  );
}

function BillCard({
  data,
  date,
  today,
  locale,
}: {
  data: EnergyBilanResponse;
  date: string;
  today: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const comparison = comparisonLines(data.comparison, date, locale, t);
  // Spec 205 — the fixed fee, apart from the consumption the headline states.
  const fee = data.fee ? feeLines(data.fee, data.bill.total, locale, t) : null;
  // Spec 207 — the kWh lines, and the average price, which the euro column states.
  const lines = energyLines(data.energy, data.hasProduction, locale, t);
  const price = averagePrice(data.bill.total, data.energy, data.fee, locale, t);
  const cols = PART_COLS[lines.parts.length];
  const billParts: BarPart[] = [
    {
      key: "hp",
      label: t("energy.bilan.energy.peak"),
      value: formatEur(data.bill.hp, locale),
      amount: data.bill.hp,
      color: PAID_COLOR,
    },
    {
      key: "hc",
      label: t("energy.bilan.energy.offPeak"),
      value: formatEur(data.bill.hc, locale),
      amount: data.bill.hc,
      color: HC_COLOR,
    },
  ];
  // Euros on the left, kWh on the right: two cards on a phone, the two columns
  // of one card from lg. The columns mirror each other (label, figure, bar,
  // parts, sentence, subscription, comparison) and share the card's seven rows
  // through a subgrid, so each row starts at the same height on both sides.
  return (
    <div className="flex flex-col gap-4 sm:gap-5 lg:card lg:grid lg:grid-cols-2 lg:grid-rows-[repeat(5,auto)_1fr_auto] lg:gap-x-0 lg:gap-y-2 lg:p-7">
      <section data-testid="bilan-bill" className={`${COLUMN} lg:pr-8`}>
        <span className={`${ROW[1]} text-small font-medium text-text-secondary`}>
          {billLabel(data.period, date, today, locale, t)}
        </span>
        <span className={`${ROW[2]} text-value font-semibold text-text tabular-nums leading-tight`}>
          {formatEur(data.bill.total, locale)}
        </span>
        <PartBar parts={billParts} testId="bilan-bill" />
        <PartGrid
          parts={billParts}
          // Two amounts keep their two halves on a phone, where the cards stack.
          cols={lines.parts.length === 4 ? "grid-cols-2 sm:grid-cols-4" : cols}
        />
        {price && (
          <span className={`${ROW[5]} text-caption text-text-tertiary tabular-nums`}>{price}</span>
        )}
        {fee && (
          <div
            data-testid="bilan-fee"
            className={`${ROW[6]} mt-2 pt-3.5 border-t border-border flex flex-col gap-2.5 lg:self-start`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-small font-medium text-text">{fee.label}</span>
                <span className="text-caption text-text-tertiary tabular-nums">
                  {fee.caption}
                  {fee.missing && (
                    <>
                      {" "}
                      <Link to="/contract" className="text-primary hover:underline">
                        {t("energy.bilan.method.tariffLink")}
                      </Link>
                    </>
                  )}
                </span>
              </div>
              <span className="text-lead font-semibold text-text tabular-nums">{fee.amount}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-small font-medium text-text">
                {t("energy.bilan.fee.total")}
              </span>
              <span className="text-title font-semibold text-text tabular-nums">{fee.total}</span>
            </div>
          </div>
        )}
        {comparison && (
          <div className={`${ROW[7]} ${BOX}`}>
            <span className="text-small text-text tabular-nums">{comparison.main}</span>
            {comparison.sub && (
              <span className="text-caption text-text-tertiary tabular-nums">{comparison.sub}</span>
            )}
            {fee && (
              <span className="text-caption text-text-tertiary">
                {t("energy.bilan.fee.comparison")}
              </span>
            )}
          </div>
        )}
      </section>
      <EnergyColumn
        data={data}
        lines={lines}
        cols={cols}
        date={date}
        today={today}
        locale={locale}
      />
    </div>
  );
}

/** The columns under the bars: one per part of the kWh, four with sun and battery. */
const PART_COLS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-[repeat(4,auto)] sm:grid-cols-4",
};
/** A column of the bill card: a card of its own on a phone, a subgrid of the card's rows from lg. */
const COLUMN =
  "max-lg:card p-5 sm:p-7 lg:p-0 flex flex-col gap-2 min-w-0 lg:grid lg:grid-rows-subgrid lg:row-span-7";
/** The row each piece takes from lg, the same on both sides (a piece left out leaves its row empty). */
const ROW: Record<number, string> = {
  1: "lg:row-start-1",
  2: "lg:row-start-2",
  3: "lg:row-start-3",
  4: "lg:row-start-4",
  5: "lg:row-start-5",
  6: "lg:row-start-6",
  7: "lg:row-start-7",
};
const BOX = "mt-1.5 rounded-sm bg-background px-3.5 py-3 flex flex-col gap-1";

interface BarPart {
  key: string;
  label: string;
  value: string;
  amount: number;
  color: string;
  valueClass?: string;
}

/**
 * The thin bar of a column, each part a share of their sum. Beside a battery's
 * part, 2 px between them: in dark, violet and off-peak blue are as light.
 */
function PartBar({ parts, testId }: { parts: BarPart[]; testId: string }) {
  const max = parts.reduce((s, p) => s + Math.max(0, p.amount), 0);
  const apart = parts.some((p) => p.key === "battery");
  return (
    <div
      role="img"
      aria-label={parts.map((p) => `${p.label} ${p.value}`).join(", ")}
      className={`${ROW[3]} mt-1 flex h-3 overflow-hidden rounded-sm bg-border-light ${apart ? "gap-0.5" : ""}`}
    >
      {(apart ? parts.filter((p) => p.amount > 0) : parts).map((p) => (
        <div
          key={p.key}
          data-testid={`${testId}-${p.key}`}
          style={{
            width: max > 0 ? `${(Math.max(0, p.amount) / max) * 100}%` : "0%",
            backgroundColor: p.color,
          }}
        />
      ))}
    </div>
  );
}

/**
 * The parts under the bar. Labels on one row, values on the next: a wrapped
 * label never pushes its value out of line with the others. Both columns use
 * the same column count, so their parts line up. Four figures take a smaller
 * type on a phone, where « 9,44 kWh » four times fills the row.
 */
function PartGrid({ parts, cols }: { parts: BarPart[]; cols: string }) {
  return (
    <div
      className={`${ROW[4]} mt-1 grid grid-flow-col grid-rows-[auto_auto] gap-x-2 sm:gap-x-3 gap-y-0.5 ${cols}`}
    >
      {parts.flatMap((p) => [
        <span
          key={`${p.key}-label`}
          className="flex items-start gap-1.5 text-caption text-text-tertiary min-w-0"
        >
          <span className="flex h-4.5 items-center">
            <Swatch color={p.color} />
          </span>
          {p.label}
        </span>,
        <span
          key={`${p.key}-value`}
          className={`${parts.length === 4 ? "text-body sm:text-lead" : "text-lead"} font-semibold tabular-nums ${p.valueClass ?? "text-text"}`}
        >
          {p.value}
        </span>,
      ])}
    </div>
  );
}

/** Spec 207 FR3 — what the period consumed, in kWh. */
function EnergyColumn({
  data,
  lines,
  cols,
  date,
  today,
  locale,
}: {
  data: EnergyBilanResponse;
  lines: ReturnType<typeof energyLines>;
  cols: string;
  date: string;
  today: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const gridWh = data.energy.gridHpWh + data.energy.gridHcWh;
  const comparison = energyComparisonLines(data.comparison, gridWh, date, today, locale, t);
  const parts: BarPart[] = lines.parts.map((p) => ({
    key: p.key,
    label: p.label,
    value: p.value,
    amount: p.wh,
    color: PART_COLOR[p.key],
    valueClass: p.key === "solar" ? "text-solar-ink" : undefined,
  }));
  return (
    <section
      data-testid="bilan-energy"
      className={`${COLUMN} lg:pl-8 lg:border-l lg:border-border`}
    >
      <span className={`${ROW[1]} text-small font-medium text-text-secondary`}>
        {energyLabel(data.period, date, today, locale, t)}
      </span>
      <span
        className={`${ROW[2]} text-display lg:text-value font-semibold text-text tabular-nums leading-tight`}
      >
        {lines.total}
      </span>
      <PartBar parts={parts} testId="bilan-energy" />
      <PartGrid parts={parts} cols={cols} />
      <span className={`${ROW[5]} text-caption text-text-tertiary tabular-nums`}>
        {lines.sentence}
      </span>
      {comparison && (
        <div className={`${ROW[7]} ${BOX}`}>
          <span className="text-small text-text tabular-nums">{comparison.main}</span>
          {comparison.sub && (
            <span className="text-caption text-text-tertiary tabular-nums">{comparison.sub}</span>
          )}
        </div>
      )}
    </section>
  );
}

function Tiles({
  data,
  running,
  locale,
}: {
  data: EnergyBilanResponse;
  /** The period is today, not over. */
  running: boolean;
  locale: string;
}) {
  const { t } = useTranslation();
  const showArbiter = showArbiterTile(data.arbiter);
  // Spec 258: undefined without a battery. A period where it only charged
  // from the grid costs more than it saves, and says so.
  const battery = data.batteryAvoided;
  const showBattery = battery !== undefined;
  if (!data.hasProduction && !showArbiter && !showBattery) return null;
  const boughtWh = statedWh(data.energy.batteryFromGridWh);
  const three = data.hasProduction && showBattery && showArbiter;
  const arbiter = arbiterTileText(data.arbiter, locale, t);
  const without = `energy.bilan.solar.withoutSolar${showBattery ? "Battery" : ""}`;
  const withoutSolar = formatEur(data.bill.total + data.avoided + (battery ?? 0), locale);
  return (
    <div
      className={`grid grid-cols-2 gap-3 sm:gap-5 ${three ? "sm:grid-cols-3 max-sm:[&>*:last-child]:col-span-2" : ""}`}
    >
      {data.hasProduction && (
        <section className="card p-4 sm:px-6 sm:py-5 flex flex-col gap-1 sm:gap-1.5 min-w-0">
          <span className="text-caption sm:text-small font-medium text-text-secondary">
            {t("energy.bilan.solar.title")}
          </span>
          <span className="text-title sm:text-display font-semibold text-solar-ink tabular-nums">
            {formatEur(data.avoided, locale)}
          </span>
          {/* Spec 207 FR4 — the bill without panels; its kWh moved to the kWh column. */}
          <span className="hidden sm:block text-caption text-text-tertiary tabular-nums">
            {t(without, { amount: withoutSolar })}
          </span>
          <span className="sm:hidden text-micro text-text-tertiary tabular-nums">
            {t(`${without}Short`, { amount: withoutSolar })}
          </span>
        </section>
      )}
      {showBattery && (
        <section
          data-testid="bilan-battery"
          className="card p-4 sm:px-6 sm:py-5 flex flex-col gap-1 sm:gap-1.5 min-w-0"
        >
          <span className="text-caption sm:text-small font-medium text-text-secondary">
            {t("energy.bilan.battery.title")}
          </span>
          <span className="text-title sm:text-display font-semibold text-text tabular-nums">
            {formatEur(battery, locale)}
          </span>
          <span className="text-micro sm:text-caption text-text-tertiary tabular-nums">
            {t("energy.bilan.battery.caption", {
              wh: formatWh(data.energy.batteryWh ?? 0, locale),
            })}
          </span>
          {boughtWh !== null && (
            <span className="text-micro sm:text-caption text-text-tertiary tabular-nums">
              {t("energy.bilan.battery.bought", { wh: formatWh(boughtWh, locale) })}
            </span>
          )}
          {battery <= -0.005 && (
            <span className="text-micro sm:text-caption text-text-tertiary">
              {t(running ? "energy.bilan.battery.later" : "energy.bilan.battery.negative")}
            </span>
          )}
        </section>
      )}
      {showArbiter && (
        <section className="card p-4 sm:px-6 sm:py-5 flex flex-col gap-1 sm:gap-1.5 min-w-0">
          <span className="text-caption sm:text-small font-medium text-text-secondary">
            {t("energy.bilan.arbiter.title")}
          </span>
          {arbiter.value ? (
            <span className="text-title sm:text-display font-semibold text-text tabular-nums">
              {arbiter.value}
            </span>
          ) : (
            <span className="text-lead sm:text-title font-semibold text-text-tertiary">
              {t("energy.bilan.arbiter.notMeasured")}
            </span>
          )}
          <span className="text-micro sm:text-caption text-text-tertiary tabular-nums">
            {arbiter.caption}
          </span>
          {arbiter.note && (
            <span className="text-micro sm:text-caption text-text-tertiary">{arbiter.note}</span>
          )}
        </section>
      )}
    </div>
  );
}

function usageName(row: BilanUsageRow, t: (k: string) => string): string {
  return row.id === null ? t("energy.bilan.usage.other") : row.name;
}

function UsageCard({ data, locale }: { data: EnergyBilanResponse; locale: string }) {
  const { t } = useTranslation();
  const max = Math.max(...data.usage.map((u) => u.paid + u.avoided), 0);
  // Spec 258: a usage avoids its share of what the sun and the battery fed.
  const battery = data.batteryAvoided !== undefined;
  const own = data.hasProduction || battery;
  const avoidedColor = data.hasProduction ? AVOIDED_COLOR : HOME_BATTERY_COLOR;
  const avoidedInk = data.hasProduction ? "text-solar-ink" : "text-text";
  const avoidedTitle = !battery
    ? "avoided"
    : data.hasProduction
      ? "avoidedSolarBattery"
      : "batteryAvoided";
  return (
    <section className="card p-4 sm:p-6 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lead font-semibold text-text">{t("energy.bilan.usage.title")}</h2>
        <span className="text-caption text-text-tertiary">{t("energy.bilan.usage.sorted")}</span>
        {battery && (
          <div className="basis-full flex flex-wrap gap-x-4 gap-y-1 text-caption text-text-secondary">
            <span className="flex items-center gap-1.5">
              <Swatch color={PAID_COLOR} />
              {t("energy.bilan.usage.paid")}
            </span>
            <span className="flex items-center gap-1.5">
              <Swatch color={avoidedColor} />
              {t(
                data.hasProduction
                  ? "energy.bilan.usage.avoidedTogether"
                  : "energy.bilan.chart.avoidedBattery",
              )}
            </span>
          </div>
        )}
      </div>

      {/* Desktop and tablet: a table. */}
      <table className="hidden sm:table w-full text-small tabular-nums">
        <thead>
          <tr className="text-left text-micro font-semibold uppercase tracking-wide text-text-tertiary">
            <th scope="col" className="py-2 font-semibold w-[22%]">
              {t("energy.bilan.usage.usage")}
            </th>
            <th scope="col" className="py-2 font-semibold text-right w-[10%]">
              <ColumnLabel text={t("energy.bilan.usage.energy")} />
            </th>
            <th scope="col" className="py-2 font-semibold text-right w-[12%]">
              {t("energy.bilan.usage.paid")}
            </th>
            {own && (
              <th scope="col" className="py-2 font-semibold text-right w-[14%]">
                {t(`energy.bilan.usage.${avoidedTitle}`)}
              </th>
            )}
            <th scope="col" className="py-2 pl-8 font-semibold">
              {t("energy.bilan.usage.share")}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.usage.map((u) => (
            <tr key={u.id ?? "other"} className="border-t border-border-light">
              <td className="py-2.5 font-medium text-text">{usageName(u, t)}</td>
              <td className="py-2.5 text-right text-text-secondary">
                {formatNumber(u.wh / 1000, { maxDecimals: 1, locale })}
              </td>
              <td className="py-2.5 text-right font-semibold text-text">
                {formatEur(u.paid, locale)}
              </td>
              {own && (
                <td className={`py-2.5 text-right ${avoidedInk}`}>
                  {u.avoided > 0.004 ? formatEur(u.avoided, locale) : "–"}
                </td>
              )}
              <td className="py-2.5 pl-8">
                <SplitBar
                  paid={u.paid}
                  avoided={own ? u.avoided : 0}
                  avoidedColor={avoidedColor}
                  max={max}
                  className="h-2.5 rounded-xs"
                  track="bg-background"
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Phone: one row per usage. */}
      <ul className="sm:hidden flex flex-col">
        {data.usage.map((u) => (
          <li
            key={u.id ?? "other"}
            className="border-t border-border-light py-2.5 flex flex-col gap-1.5"
          >
            <div className="flex items-baseline justify-between gap-2 text-small">
              <span className="font-medium text-text">{usageName(u, t)}</span>
              <span className="font-semibold text-text tabular-nums">
                {formatEur(u.paid, locale)}
              </span>
            </div>
            <SplitBar
              paid={u.paid}
              avoided={own ? u.avoided : 0}
              avoidedColor={avoidedColor}
              max={max}
              className="h-2 rounded-xs"
              track="bg-background"
            />
            <div className="flex justify-between text-micro text-text-tertiary tabular-nums">
              <span>{formatWh(u.wh, locale)}</span>
              {own && u.avoided > 0.004 && (
                <span className={avoidedInk}>
                  {t("energy.bilan.usage.avoidedShort", { amount: formatEur(u.avoided, locale) })}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MethodText({ data, locale }: { data: EnergyBilanResponse; locale: string }) {
  const { t } = useTranslation();
  // Spec 205 — one sentence for one version, else one item per span.
  const battery = data.batteryAvoided !== undefined;
  const prices = methodSpans(data.priceSpans, data.prices, locale, t);
  return (
    <>
      <p>
        {prices.intro}{" "}
        <Link to="/contract" className="text-primary hover:underline">
          {t("energy.bilan.method.tariffLink")}
        </Link>
      </p>
      {prices.items.length > 0 && (
        <ul className="list-disc pl-4.5 flex flex-col gap-0.5">
          {prices.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
      {data.fee && <p>{t("energy.bilan.method.fee")}</p>}
      <p>{t(`energy.bilan.method.rule${battery ? "Battery" : ""}`)}</p>
      {battery && <p>{t("energy.bilan.method.battery")}</p>}
      {data.usage.length > 0 && (
        <p>{t(`energy.bilan.method.${data.period}${battery ? "Battery" : ""}`)}</p>
      )}
    </>
  );
}

function MethodCard({ data, locale }: { data: EnergyBilanResponse; locale: string }) {
  const { t } = useTranslation();
  return (
    <>
      <section className="hidden lg:flex card px-7 py-5 flex-col gap-1.5 text-caption text-text-secondary">
        <h2 className="text-small font-semibold text-text">{t("energy.bilan.method.title")}</h2>
        <MethodText data={data} locale={locale} />
      </section>
      <details className="lg:hidden card px-4 py-3.5 text-caption text-text-secondary">
        <summary className="text-small font-semibold text-text cursor-pointer min-h-6">
          {t("energy.bilan.method.title")}
        </summary>
        <div className="mt-2.5 flex flex-col gap-1.5">
          <MethodText data={data} locale={locale} />
        </div>
      </details>
    </>
  );
}
