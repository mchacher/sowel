import "../../i18n/energy";
import { memo, useEffect, useState } from "react";
import type { ArbiterBatteryInfo, ArbiterLoadInfo, ArbiterLoadState } from "../../types";
import { useTranslation } from "react-i18next";
import { Moon } from "lucide-react";
import { SectionHeader } from "./SectionHeader";
import { ArbiterTimeline } from "./ArbiterTimeline";
import {
  surplusStickerColor,
  STICKER_INK,
  isDeficit,
  loadStateColor,
  loadStateInk,
  loadStatePillBg,
  displayState,
} from "./arbiterColors";
import { useArbiter } from "../../store/useArbiter";
import { useZoneAggregation } from "../../store/useZoneAggregation";
import { ROOT_ZONE_ID } from "../../lib/constants";
import { formatPercent, formatPower } from "../../lib/format";
import { homeBatteryStateWord } from "../../lib/home-battery";
import { homeBatteryActivity } from "../../lib/home-battery-contract";
import { formatRemaining, remainingMs } from "../../lib/timed-countdown";

/**
 * Spec 140 / FR-10 — the arbitration surface on Energy → Live. Two stacked
 * pieces: a roster table giving the live state of every declared flexible load
 * (#561 — at-rest loads included, previously invisible), then the redesigned
 * timeline (signed surplus/deficit curve + per-load ribbons + decision journal).
 * Renders nothing when the arbiter is disabled — a no-PV home never sees dead
 * arbitration UI.
 *
 * #807 — the columns drop by tier so a phone never scrolls sideways, and the
 * context panel sits beside the roster. #1518 — the roster takes whatever width
 * the card has left: the fixed cap #807 gave it cut its last column.
 *
 * Spec 258: a home battery has a row at its rank. Without one, nothing here
 * changes, down to the markup.
 */

/**
 * The table stays in watts even above a kilowatt (#807) — the differences that
 * decide anything here are a few hundred watts, which kW rounding would erase.
 * Thousands are grouped by `lib/format`: `1850 W` reads slower than `1 850 W`.
 */
function fmtW(v: number | null): string {
  return formatPower(v, { unit: "W" });
}

/**
 * #807 — a load tolerating more grid import than it draws has a NEGATIVE need:
 * it starts with no surplus at all. The engine keeps that figure truthful (the
 * grant pass does not floor it either); the column renders it as 0 W, and the
 * tolerated import written under it explains why.
 */
function fmtNeed(v: number | null): string {
  return v === null ? "–" : fmtW(Math.max(0, v));
}

/** `pendingReason` codes that are NOT about surplus, mapped to their word. */
const GAP_REASON_KEY: Record<string, string> = {
  "min-off-cooldown": "cooldown",
  unresponsive: "unresponsive",
  "override-active": "override",
  handover: "handover",
};

/**
 * #1262 — a covered claim serving its engage hold: the time left before the
 * grant pass serves it, and a bar of the hold already spent. Derived from the
 * engine's deadline on every tick, like `TimedCountdown` (spec 174), so a tab
 * that slept reads what is left, not what a local counter believes. At zero it
 * stops: the arbiter grants on the deadline and the roster refetches.
 */
function HoldCountdown({ engageAtIso, holdS }: { engageAtIso: string; holdS?: number }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (remainingMs(engageAtIso, at) <= 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [engageAtIso]);
  const left = remainingMs(engageAtIso, now);
  const spent = holdS && holdS > 0 ? Math.min(1, Math.max(0, 1 - left / (holdS * 1000))) : null;
  return (
    <span
      className="inline-flex flex-col items-end gap-1 align-middle"
      title={t("arbiter.gap.holdingHint")}
    >
      <span className="text-warning-ink font-semibold">{formatRemaining(left)}</span>
      {spent !== null && (
        <span
          className="block w-14 h-[3px] rounded-full bg-warning/20 overflow-hidden"
          aria-hidden="true"
        >
          <span className="block h-full bg-warning" style={{ width: `${spent * 100}%` }} />
        </span>
      )}
    </span>
  );
}

/**
 * Spec 165 — the state pill. Its label and colour come from the same two
 * sources the ribbon uses (`arbiter.loadState.*`, `loadStateColor`), so a state
 * cannot look one way here and another way three centimetres below.
 */
function StatePill({ state }: { state: ArbiterLoadState }) {
  const { t } = useTranslation();
  const color = loadStateColor(state);
  const label = t(`arbiter.loadState.${state}`);
  // #807, #1518 — three labels are too long for a phone's row. Below 640 px the
  // pill says the short word and the rest of the row carries the difference:
  // the dimmed dot for "Granted, idle", the "outside arbitration" of the gap
  // cell for "Running (unmanaged)", the blue for "Manual control".
  // Every other state is short enough to render once, which keeps its label
  // unique in the DOM for anything reading the row.
  const shortLabel =
    state === "granted-idle"
      ? t("arbiter.loadState.granted")
      : state === "unmanaged" || state === "suspended"
        ? t(`arbiter.loadStateShort.${state}`)
        : null;
  return (
    <span
      className="inline-flex items-center gap-1.5 text-micro font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ color: loadStateInk(state), background: loadStatePillBg(state) }}
    >
      <span className="w-2 h-2 rounded-full flex-none" style={{ backgroundColor: color }} />
      {shortLabel === null ? (
        label
      ) : (
        <>
          <span className="sm:hidden">{shortLabel}</span>
          <span className="hidden sm:inline">{label}</span>
        </>
      )}
    </span>
  );
}

/**
 * #807 — the gap column: what a load still waits for. A figure only while a
 * claim is genuinely short of surplus; every other state gets a word, never a
 * dash, because "nothing is missing" and "no data" are not the same statement.
 *
 * Spec 197 (FR-E2.4) — while the house imports, every waiting row is short by
 * the whole deficit plus its own need: five orange figures said the same
 * thing five times, in the attention colour. The word « déficit » says it
 * once per row, calmly; the watts come back as soon as there is a surplus.
 */
function GapCell({
  row,
  deficit,
  paused,
  holdS,
}: {
  row: ArbiterLoadInfo;
  /** The word of a deficit, null while there is none. */
  deficit: "deficit" | "noSurplus" | null;
  /** Spec 258: a silent battery pauses the arbiter, so nothing is on its way. */
  paused: boolean;
  holdS?: number;
}) {
  const { t } = useTranslation();
  const word = (key: string) => <span className="text-caption">{t(`arbiter.gap.${key}`)}</span>;
  switch (row.state) {
    case "granted":
    case "granted-idle":
      return word("covered");
    case "unmanaged":
      return word("unmanaged");
    case "suspended":
      return <span>–</span>;
    case "pending":
      if (paused) return <span>–</span>;
      if ((row.shortfallW ?? 0) > 0) {
        if (deficit) return word(deficit);
        return <span className="text-warning-ink font-semibold">{fmtW(row.shortfallW)}</span>;
      }
      // Covered, yet still not granted: the engage hold has not matured (the
      // engine says until when, #1262), or something other than surplus holds
      // it back. `reasonWaiting` knows which.
      if (row.engageAtIso) return <HoldCountdown engageAtIso={row.engageAtIso} holdS={holdS} />;
      return word(GAP_REASON_KEY[row.reasonWaiting?.split(":")[0] ?? ""] ?? "holding");
    default:
      return word("notRequested");
  }
}

/**
 * Spec 258: the battery in the roster, at its rank. It asks for nothing and is
 * never granted, so it has no state pill: its row says what it does. Its colour
 * paints the dot, never the word. Without a fresh reading it shows no figure.
 */
function BatteryRow({
  battery,
  rank,
  taking,
}: {
  battery: ArbiterBatteryInfo;
  rank: number;
  /** It is charging on a surplus, and takes what the loads above it leave. */
  taking: boolean;
}) {
  const { t } = useTranslation();
  const watts = battery.fresh ? battery.powerW : null;
  const word =
    watts === null
      ? t(battery.contradicted ? "arbiter.batteryIgnored" : "homeBattery.silent")
      : homeBatteryStateWord(homeBatteryActivity(watts), battery.level, t);
  return (
    <tr className="border-b border-border-light last:border-b-0 hover:bg-border-light/40 transition-colors duration-150">
      <td className="text-left py-2.5 pr-1.5 sm:pr-3 lg:pr-2.5">
        <div className="font-semibold text-text">
          <span className="inline-block w-[15px] tabular-nums text-micro font-medium text-text-tertiary">
            {rank}
          </span>
          {battery.name}
        </div>
      </td>
      <td className="text-left py-2.5 px-1.5 sm:px-3 lg:px-2.5">
        <span className="inline-flex items-center gap-1.5 text-micro font-semibold px-2 py-0.5 text-text-secondary whitespace-nowrap">
          <span
            className={`w-2 h-2 rounded-full flex-none ${watts === null ? "bg-text-tertiary" : "bg-energy-battery"}`}
          />
          <span className="tabular-nums">
            {word}
            {watts !== null && battery.level !== null && `, ${formatPercent(battery.level)}`}
          </span>
        </span>
      </td>
      <td className="text-right py-2.5 pl-1.5 sm:px-3 lg:px-2.5 text-caption text-text-tertiary">
        {taking ? t("arbiter.batteryTakes") : "–"}
      </td>
      <td className="hidden lg:table-cell text-right py-2.5 px-1.5 sm:px-3 lg:px-2.5 tabular-nums text-text-secondary whitespace-nowrap">
        {fmtW(watts === null ? null : Math.abs(watts))}
      </td>
      <td className="hidden sm:table-cell text-right py-2.5 pl-3 lg:pl-2.5 text-text-tertiary">
        –
      </td>
    </tr>
  );
}

/**
 * Memoised: the Live page renders again at every meter reading, and gives it
 * no props. What moves here comes from the stores it reads (arbiter, root
 * zone). What depends on the time of day needs a clock of its own.
 */
export const ArbitrationSurface = memo(function ArbitrationSurface() {
  const { t } = useTranslation();
  const state = useArbiter((s) => s.state);
  const fetch = useArbiter((s) => s.fetch);
  // Same sun source as the header SunlightBanner (root zone aggregation).
  const rootAgg = useZoneAggregation((s) => s.data[ROOT_ZONE_ID]);

  useEffect(() => {
    void fetch();
  }, [fetch]);

  if (!state || !state.enabled) return null;

  const available = state.availableSurplusW;

  // Issue #577 — at night there is structurally no surplus to arbitrate. The
  // engine now decides this (spec 165) so the ribbon reads it the same way.
  const dormant = state.dormant;
  const stickerColor = dormant ? "var(--color-slate)" : surplusStickerColor(available);
  // Spec 197 (FR-E2.2) — an active reading says what it is, « Déficit 4,8 kW »
  // or « Surplus 1,2 kW », where « Actif −4,8 kW » named the normal state and
  // left the sign to say the rest. Inactive and degraded stickers unchanged.
  const signedSticker = state.state === "active" && available !== null;

  // Spec 165 — the roster is the read model's `loads`, already resolved and
  // already in priority order (#616). The only presentation rule left here is
  // the dormant one, and it goes through the shared helper.
  const rows = state.loads.map((l) => ({
    ...l,
    state: displayState(l.state, dormant),
  }));

  // Spec 258: the battery takes a line among the loads, and shifts the rank of
  // those below it.
  const battery = state.battery ?? null;
  const lines: Array<(typeof rows)[number] | ArbiterBatteryInfo> = battery
    ? [...rows.slice(0, battery.rank - 1), battery, ...rows.slice(battery.rank - 1)]
    : rows;
  const degradedReason = t(
    !battery || battery.fresh
      ? "arbiter.degradedReason"
      : battery.contradicted
        ? "arbiter.degradedReasonContradicted"
        : battery.powerW === null
          ? "arbiter.degradedReasonBatteryNever"
          : "arbiter.degradedReasonBattery",
  );

  // Deficit context (FR-10a): when the meter is importing, no waiting load can
  // start — spell it out so an empty "need" column does not read as inaction.
  // Suppressed while dormant, which shows its own calm night line instead (#577).
  // Spec 197 (FR-E2.3) — the figure is in the sticker, so this line carries
  // none. #1162 — it is the one line between the header and the table, at
  // every width: the aside no longer repeats the sticker.
  const deficit = !dormant && state.state === "active" && isDeficit(available);
  // Spec 258: a battery that feeds the whole house is a deficit of sun, over a
  // Live card that reads « Autonome ». The words say there is no surplus, and
  // leave the figure out.
  const deficitWord = !deficit ? null : battery ? "noSurplus" : "deficit";
  // Spec 258: the surplus counts what charges the battery. Said under the title,
  // or « Surplus 2,5 kW » stands over a load that waits.
  const chargeW =
    battery?.fresh && signedSticker && !dormant ? Math.min(battery.powerW ?? 0, available) : 0;
  const batteryTakesW = homeBatteryActivity(chargeW) === "charging" ? chargeW : null;

  // #807 — the load the arbiter is working on next: the first waiting row, in
  // the priority order the roster is listed in. That is a good guess, not a
  // promise — the engine serves whichever covered claim matures first, and a
  // claim declaring no slack jumps ahead of one that does — so the panel says
  // what the load needs, never that it is guaranteed to be served first.
  // A claim whose surplus is already covered is included on purpose: it is
  // the closest thing to "about to happen" the roster has.
  // Spec 258: none while a silent battery pauses the arbiter. Nothing is about to
  // happen, and the last known surplus would still read "need covered".
  const pausedByBattery = state.state === "degraded" && battery !== null && !battery.fresh;
  const nextUp = pausedByBattery ? undefined : rows.find((r) => r.state === "pending");
  // Spec 258: below the battery a load waits for what the battery leaves. With
  // 2 kW in the sticker, all of it charging, "from 600 W of surplus" would read
  // as already met.
  const nextBelowBattery = battery && nextUp && rows.indexOf(nextUp) >= battery.rank - 1;

  return (
    <div className="card p-4 sm:p-6 mt-4">
      <SectionHeader
        title={t("arbiter.surfaceTitle")}
        aside={
          <span
            className="ml-auto flex items-center gap-1 text-micro font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap"
            style={{
              color: STICKER_INK,
              background: `color-mix(in srgb, ${stickerColor} 12%, transparent)`,
            }}
            title={state.state === "degraded" ? degradedReason : undefined}
          >
            {dormant ? (
              <>
                <Moon size={11} strokeWidth={2} />
                {t("arbiter.state.dormant")}
              </>
            ) : signedSticker ? (
              <>
                {t(
                  !isDeficit(available)
                    ? "arbiter.sticker.surplus"
                    : battery
                      ? "arbiter.sticker.noSurplus"
                      : "arbiter.sticker.deficit",
                )}
                {!(battery && isDeficit(available)) && (
                  <span className="tabular-nums">{formatPower(Math.abs(available))}</span>
                )}
              </>
            ) : (
              <>
                {t(`arbiter.state.${state.state}`)}
                {available !== null && (
                  <span className="tabular-nums">{formatPower(available)}</span>
                )}
              </>
            )}
          </span>
        }
      />
      {state.state === "degraded" && (
        <p className="text-caption text-warning-ink mb-2">{degradedReason}</p>
      )}
      {dormant && (
        <p className="text-caption text-slate mb-2 flex items-center gap-1.5">
          <Moon size={13} strokeWidth={1.5} className="flex-none" />
          <span>
            {t("arbiter.nightContext")}
            {rootAgg?.sunrise && <span className="tabular-nums"> ({rootAgg.sunrise})</span>}
          </span>
        </p>
      )}
      {deficit && (
        <p className="text-caption text-text-tertiary mb-2">
          {t(battery ? "arbiter.deficitContextBattery" : "arbiter.deficitContext")}
        </p>
      )}
      {batteryTakesW !== null && (
        <p className="text-caption text-text-tertiary mb-2 tabular-nums">
          {t("arbiter.surplusContextBattery", { power: formatPower(batteryTakesW) })}
        </p>
      )}

      {rows.length > 0 && (
        // #1518 — the "next load" panel sits beside the table only when the CARD
        // has room for both. The viewport cannot tell: the sidebar takes 260 px
        // of it, and at 1024 px the panel pushed three columns out of sight.
        <div className="@container">
          <div className="flex flex-col @4xl:flex-row @4xl:items-start gap-4 @4xl:gap-6">
            <div className="flex-1 min-w-0">
              <div className="overflow-x-auto">
                <table className="w-full text-caption border-collapse">
                  <thead>
                    <tr className="text-caption uppercase tracking-[0.04em] text-text-tertiary">
                      {/* Spec 197 (FR-E2.5) — the 1 to 5 before each name is the
                        rank. #1162 — said in this tooltip, not in a caption. */}
                      <th
                        className="text-left font-semibold pb-2 pr-1.5 sm:pr-3 lg:pr-2.5 border-b border-border"
                        title={t("arbiter.rosterHint.equipment")}
                      >
                        {t("arbiter.roster.equipment")}
                      </th>
                      <th
                        className="text-left font-semibold pb-2 px-1.5 sm:px-3 lg:px-2.5 border-b border-border"
                        title={t("arbiter.rosterHint.state")}
                      >
                        {t("arbiter.roster.state")}
                      </th>
                      <th
                        className="text-right font-semibold pb-2 pl-1.5 sm:px-3 lg:px-2.5 border-b border-border sm:whitespace-nowrap"
                        title={t("arbiter.rosterHint.gap")}
                      >
                        {t("arbiter.roster.gap")}
                      </th>
                      <th
                        className="hidden lg:table-cell text-right font-semibold pb-2 px-1.5 sm:px-3 lg:px-2.5 border-b border-border whitespace-nowrap"
                        title={t("arbiter.rosterHint.load")}
                      >
                        {t("arbiter.roster.load")}
                      </th>
                      <th
                        className="hidden sm:table-cell text-right font-semibold pb-2 pl-3 lg:pl-2.5 border-b border-border whitespace-nowrap"
                        title={t(
                          battery ? "arbiter.rosterHint.needBattery" : "arbiter.rosterHint.need",
                          {
                            margin: formatPower(state.engageMarginW),
                          },
                        )}
                      >
                        {t("arbiter.roster.need")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((r, i) => {
                      if ("powerW" in r) {
                        return (
                          <BatteryRow
                            key={r.equipmentId}
                            battery={r}
                            rank={i + 1}
                            taking={batteryTakesW !== null && r.rank > 1}
                          />
                        );
                      }
                      const atRest = r.state === "idle" || r.state === "suspended";
                      return (
                        <tr
                          key={r.equipmentId}
                          className="border-b border-border-light last:border-b-0 hover:bg-border-light/40 transition-colors duration-150"
                        >
                          <td className="text-left py-2.5 pr-1.5 sm:pr-3 lg:pr-2.5">
                            <div
                              className={`font-semibold ${atRest ? "text-text-secondary" : "text-text"}`}
                            >
                              {/* #807 — the roster has been priority-ordered since
                                #616 and nothing said so. On a phone, where the
                                numeric columns are gone, it is the only clue left. */}
                              <span className="inline-block w-[15px] tabular-nums text-micro font-medium text-text-tertiary">
                                {i + 1}
                              </span>
                              {r.equipmentName}
                            </div>
                          </td>
                          <td className="text-left py-2.5 px-1.5 sm:px-3 lg:px-2.5">
                            <StatePill state={r.state} />
                          </td>
                          {/* No `whitespace-nowrap`, unlike the figure columns: the
                              longest words ("outside arbitration") would push the table
                              into a sideways scroll, on a phone and at 1024 px. Wrapping
                              costs no height on a desktop, where the need cell already
                              takes two lines (#1518). */}
                          <td className="text-right py-2.5 pl-1.5 sm:px-3 lg:px-2.5 tabular-nums text-text-tertiary">
                            <GapCell
                              row={r}
                              deficit={deficitWord}
                              paused={pausedByBattery}
                              holdS={state.engageHoldS}
                            />
                          </td>
                          <td className="hidden lg:table-cell text-right py-2.5 px-1.5 sm:px-3 lg:px-2.5 tabular-nums text-text-secondary whitespace-nowrap">
                            {fmtW(r.state === "suspended" ? null : r.watts)}
                            {/* Spec 185 — a modulating load: the budget the
                              arbiter assigned, out of its maximum. */}
                            {r.modulation && r.budgetW !== undefined && r.state !== "suspended" && (
                              <div className="text-micro text-text-tertiary">
                                {t("arbiter.budget", {
                                  budget: fmtW(r.budgetW),
                                  max: fmtW(r.modulation.maxW),
                                })}
                              </div>
                            )}
                          </td>
                          <td className="hidden sm:table-cell text-right py-2.5 pl-3 lg:pl-2.5 tabular-nums text-text-secondary whitespace-nowrap">
                            {fmtNeed(r.state === "suspended" ? null : r.needW)}
                            {/* #1518 — the tolerated import is one term of this
                              figure: under it, not in a sixth column that
                              pushed this one out of the card. Spec 258: with a
                              battery it is not a term of it any more. */}
                            {!battery && r.toleratedImportW !== null && r.state !== "suspended" && (
                              <div
                                className="hidden lg:block text-micro text-text-tertiary"
                                title={t("arbiter.rosterHint.tolerates")}
                              >
                                {t("arbiter.tolerates", { watts: fmtW(r.toleratedImportW) })}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {!dormant && nextUp && (
              // #1162 — the next-up block only: the surplus figure it also held
              // repeated the header sticker.
              <aside className="@4xl:flex-none @4xl:w-[208px] border-t @4xl:border-t-0 @4xl:border-l border-border-light pt-3 @4xl:pt-0 @4xl:pl-5">
                {/* Spec 197 (FR-E2.6) — labelled at every width: on a phone
                  the name used to float under the table with no heading. */}
                <div className="text-caption text-text-tertiary">{t("arbiter.aside.next")}</div>
                <div className="text-small sm:text-lead leading-tight mt-0.5 text-text">
                  {nextUp.equipmentName}
                </div>
                <div className="text-caption text-text-tertiary mt-1">
                  {/* The shortfall stays in the roster: « Démarrera dès 600 W
                    de surplus » is the threshold, not the load's draw. */}
                  {/* #1262 — the countdown is in the roster; this line does not
                    repeat it. */}
                  {(nextUp.shortfallW ?? 0) > 0
                    ? t(
                        nextBelowBattery
                          ? "arbiter.aside.nextHintBattery"
                          : "arbiter.aside.nextHint",
                        {
                          need: fmtNeed(nextUp.needW),
                        },
                      )
                    : nextUp.engageAtIso
                      ? t("arbiter.aside.nextHolding")
                      : t("arbiter.aside.nextCovered")}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* Spec 148 (Phase B) — redesigned timeline: signed surplus/deficit curve
          + per-load quarter ribbons (6h window, 48h depth) + linked journal. */}
      <ArbiterTimeline />
    </div>
  );
});
