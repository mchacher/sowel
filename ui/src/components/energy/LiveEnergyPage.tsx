/**
 * Live energy diagram — instant power flow between grid, house and solar.
 *
 * Sources are AUTO-DETECTED from equipment type:
 *   - Grid    = equipments of type `main_energy_meter`     (signed `power`, +import / -export)
 *   - Solar   = equipments of type `energy_production_meter` (positive `power`)
 *   - Battery = the enabled `home_battery`, if any (signed, +charging / -discharging)
 * If multiple equipments of either type expose `power`, their values are summed.
 *
 * Flow model:
 *   P_house = P_grid + P_solar  (signs respected)
 *   importing  → P_grid > 0  → dots flow grid → house, slate-blue
 *   exporting  → P_grid < 0  → dots flow solar → grid, green
 *   solar > 0  → dots flow solar → house, green
 *
 * With a home battery (spec 258) the shares come from `splitHomeFlows`, the
 * same split as the stored figures, and the diagram gains a fourth node.
 */

import "../../i18n/energy";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Snowflake, TriangleAlert, WifiOff } from "lucide-react";
import { splitHomeFlows, type HomeFlows } from "../../../../src/shared/home-flows";
import {
  HOME_BATTERY_COLOR,
  findHomeBattery,
  homeBatteryStateWord,
  readHomeBattery,
  type HomeBattery,
} from "../../lib/home-battery";
import { SectionHeader } from "./SectionHeader";
import { HomeBatteryIcon } from "../icons/HomeBatteryIcon";
import { SolarPanelIcon } from "../icons/SolarPanelIcon";
import { GridPylonIcon } from "../icons/GridPylonIcon";
import { useEquipments } from "../../store/useEquipments";
import type { EquipmentWithDetails } from "../../types";
import { EnergyMobileNav } from "./EnergyMobileNav";
import { LiveSubmeterBreakdown } from "./LiveSubmeterBreakdown";
import { localProductionW } from "./submeter-helpers";
import { PhaseBreakdown } from "./PhaseBreakdown";
import { useWsSubscription } from "../../hooks/useWsSubscription";
import { ArbitrationSurface } from "./ArbitrationSurface";
import { FlowDiagram } from "../flow/FlowDiagram";
import { formatRelative } from "../../lib/format-relative";
import {
  EMPTY,
  formatPercent,
  formatPower,
  formatPowerParts,
  type QuantityParts,
} from "../../lib/format";
import { batteryAriaLabel, type SharePart } from "./live-battery-aria";
import { detectLiveStaleness, type LiveSource, type LiveStalenessEntry } from "./live-staleness";
import {
  gridDirection,
  litW,
  liveHeadline,
  BALANCE_THRESHOLD_W,
  BALANCE_THRESHOLD_BATTERY_W,
  type LiveHeadline,
  type LiveHeadlineStale,
} from "./live-headline";
import type { FlowHeadline, FlowLinkSpec, FlowNodeSpec, FlowShareBar } from "../flow/flow-geometry";
import { useStalenessClock } from "../../hooks/useStalenessClock";
import type { Translate } from "../../i18n/translate";

// Sowel energy palette (matches EnergyBarChart.tsx + extends with grid colours)
// Spec 148 — energy palette tokens (dark-mode correct), shared across energy UI.
const HP_COLOR = "var(--color-energy-hp)"; // House consumption (vivid blue, focal)
const GRID_COLOR = "var(--color-energy-grid)"; // Grid import (slate blue)
const GRID_OFF_COLOR = "var(--color-text-tertiary)"; // Grid passive (neutral, on export)
const AUTO_COLOR = "var(--color-solar-auto)"; // Solar / autoconso (green)
const INJECTION_COLOR = "var(--color-solar-injection)"; // Export (dark green)
// The Production icon takes the darker solar step: the auto-consumption green
// is about 2:1 on a light card, under the 3:1 an icon needs (#1146).
const PRODUCTION_ICON_COLOR = "var(--color-solar-ink)";

// ── Helpers ─────────────────────────────────────────────────────────────

/** Sum the `power` alias across a list of equipments. Returns null if none expose it. */
function sumPower(equipments: EquipmentWithDetails[]): number | null {
  let total = 0;
  let any = false;
  for (const eq of equipments) {
    const b = eq.dataBindings.find((db) => db.alias === "power");
    if (b && typeof b.value === "number") {
      total += b.value;
      any = true;
    }
  }
  return any ? total : null;
}

/** A node's figure: whole watts rounded to 5 below a kilowatt (a 1 Hz meter
 *  would otherwise flicker the last digit), kW with one decimal above. The
 *  direction is carried by the word under it (« import » / « export »), so the
 *  figure is unsigned. */
function nodePower(value: number | null): QuantityParts {
  return formatPowerParts(value === null ? null : Math.abs(value), { step: 5 });
}

/** The bare dash of a figure that has no reading: no unit after it. */
const NO_POWER: QuantityParts = { value: EMPTY, unit: "" };

// ── Page ────────────────────────────────────────────────────────────────

export function LiveEnergyPage() {
  const { t } = useTranslation();
  // Subscribe to equipments topic so equipment.data.changed events flow to
  // the Zustand store and re-render this page in real time (~1 Hz from Shelly).
  useWsSubscription(["equipments", "energy"]);
  const equipments = useEquipments((s) => s.equipments);
  const fetchEquipments = useEquipments((s) => s.fetchEquipments);

  useEffect(() => {
    fetchEquipments();
  }, [fetchEquipments]);

  // Auto-detect by equipment type. If multiple of either type, sum their powers.
  const gridEqs = useMemo(
    () => equipments.filter((e) => e.type === "main_energy_meter"),
    [equipments],
  );
  const solarEqs = useMemo(
    () => equipments.filter((e) => e.type === "energy_production_meter"),
    [equipments],
  );

  // A meter that goes silent sends no event, so nothing would re-render this
  // page at the moment its reading ages out — hence a clock of our own.
  const clock = useStalenessClock();
  const gridPower = sumPower(gridEqs);
  // Spec 195 — a panel wired behind a submeter is solar the production meter
  // never sees, while the grid meter already does: leaving it out would put
  // the house below what it really draws.
  const localSolar = localProductionW(equipments, clock);
  const meteredSolar = sumPower(solarEqs);
  const solarPower =
    meteredSolar === null && localSolar === null ? null : (meteredSolar ?? 0) + (localSolar ?? 0);
  const batteryEq = useMemo(() => findHomeBattery(equipments), [equipments]);
  const battery = useMemo(
    () => (batteryEq ? readHomeBattery(batteryEq, clock) : null),
    [batteryEq, clock],
  );
  const houseKnown = gridPower !== null || solarPower !== null;
  // A silent or offline battery takes no part in the figures, as in the stored
  // series: its last watts would be added to a house they no longer describe.
  const batteryW = houseKnown && battery?.fresh ? (battery.powerW ?? 0) : 0;
  const flows = splitHomeFlows({
    grid: gridPower ?? 0,
    solar: solarPower ?? 0,
    battery: batteryW,
  });
  // Not known either without the battery's power: grid plus sun would read 0 W
  // for a house that runs on it. Without a battery the sum stays as it was, an
  // inverter's standby draw (a production meter a few watts below zero at night)
  // included.
  const house =
    !houseKnown || (battery && !battery.fresh)
      ? null
      : battery
        ? flows.house
        : Math.max(0, (gridPower ?? 0) + (solarPower ?? 0));
  const hasSources = gridEqs.length > 0 || solarEqs.length > 0;
  const staleness = useMemo(
    () => detectLiveStaleness(gridEqs, solarEqs, clock, batteryEq),
    [gridEqs, solarEqs, clock, batteryEq],
  );

  return (
    <div className="p-4 sm:p-6">
      <EnergyMobileNav />
      <div className="hidden lg:flex items-center gap-1.5 mb-6">
        <h1>{t("energy.live")}</h1>
      </div>

      {staleness.map((entry) => (
        <StalenessBanner key={entry.source} entry={entry} />
      ))}

      {!hasSources ? (
        <EmptyState />
      ) : (
        <>
          {/* Spec 197 (FR-E3.1) — from `lg` the flow and the breakdown share a
              row, the phases under the breakdown. Below `lg` the right column
              dissolves (`contents`) and the order classes keep the stacking
              of before: flow, phases, breakdown. */}
          {/* A home with neither sub-meters nor phases has nothing for the right
              column: the flow card then takes the whole row. */}
          <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[7fr_5fr] lg:items-stretch lg:has-[>[data-live-aside]:empty]:grid-cols-1">
            <LiveDiagram
              gridPower={gridPower}
              solarPower={solarPower}
              battery={battery}
              batteryW={batteryW}
              flows={flows}
              house={house}
              staleness={staleness}
              className="order-1 lg:order-none"
            />
            <div className="contents lg:flex lg:flex-col lg:gap-4 lg:min-w-0" data-live-aside>
              <LiveSubmeterBreakdown
                house={house}
                hasMainMeter={gridEqs.length > 0}
                batterySilent={battery !== null && !battery.fresh}
                className="order-3 lg:order-none lg:flex-1"
              />
              <PhaseBreakdown gridEquipments={gridEqs} className="order-2 lg:order-none" />
            </div>
          </div>
          {/* Spec 140 / FR-10 — arbitration surface (renders only when the
              arbiter is enabled; a no-PV home never sees dead UI here) */}
          <ArbitrationSurface />
        </>
      )}
    </div>
  );
}

// ── Staleness banner ────────────────────────────────────────────────────

const SOURCE_LABEL: Record<LiveSource, string> = {
  grid: "energy.live.label.grid",
  battery: "category.battery",
  solar: "energy.live.label.production",
};

const MODE_ICON = {
  offline: WifiOff,
  frozen: Snowflake,
  contradicted: TriangleAlert,
  stale: Clock,
};

/**
 * One line per affected source, each carrying its own age (#854). A grid meter
 * off the network for 20 minutes and a production reading 3 minutes old are
 * two different facts, and one joined sentence would lend the older age to the
 * fresher figure.
 */
function StalenessBanner({ entry }: { entry: LiveStalenessEntry }) {
  const { t } = useTranslation();
  const Icon = MODE_ICON[entry.mode];
  const source = t(SOURCE_LABEL[entry.source]);
  const when = formatRelative(entry.since, t);
  const key =
    entry.mode === "offline"
      ? when === ""
        ? "energy.live.sourceOfflineUnknown"
        : "energy.live.sourceOffline"
      : entry.mode === "frozen"
        ? "energy.live.sourceFrozen"
        : entry.mode === "contradicted"
          ? "energy.live.sourceContradicted"
          : "energy.live.sourceStale";
  return (
    <div
      className={`mb-4 flex items-center gap-2 rounded-md border px-4 py-3 text-small ${
        entry.mode === "offline"
          ? "bg-error/10 border-error/20 text-error"
          : "bg-warning/10 border-warning/20 text-warning-ink"
      }`}
      role="status"
    >
      <Icon size={16} strokeWidth={1.75} className="shrink-0" />
      <span className="font-medium">{t(key, { source, when })}</span>
    </div>
  );
}

// ── Diagram ─────────────────────────────────────────────────────────────

function LiveDiagram({
  gridPower,
  solarPower,
  battery,
  batteryW,
  flows,
  house,
  staleness,
  className,
}: {
  gridPower: number | null;
  solarPower: number | null;
  /** Null in a home without a battery: the diagram is then the three-node one. */
  battery: HomeBattery | null;
  /** The battery's part in `flows`, 0 when its reading cannot be trusted. */
  batteryW: number;
  flows: HomeFlows;
  /** House consumption, null without a meter or without its battery's power. */
  house: number | null;
  staleness: LiveStalenessEntry[];
  className?: string;
}) {
  const { t } = useTranslation();
  const grid = gridPower ?? 0;
  const solar = solarPower ?? 0;
  const direction = gridDirection(grid, flows, battery !== null);
  const exporting = grid < 0;

  // Each route is visible only when carrying energy. A flow under the noise
  // of its meter lights no route, so a house the headline calls « Autonome »
  // shows no grid route either.
  const importing = direction === "import";
  const flowSolarToHouse = litW(flows.solarToHouse);
  // Without a battery the whole import goes to the house, as the meter reads it.
  const flowGridToHouse = importing ? (battery ? flows.gridToHouse : grid) : 0;
  const flowGridToBattery = importing ? litW(flows.gridToBattery) : 0;
  const flowSolarToBattery = litW(flows.solarToBattery);
  const flowBatteryToHouse = litW(flows.batteryToHouse);
  // A battery can export too: a load that stops leaves it discharging for a
  // few seconds, and at night there is no sun to draw the export from. Hence
  // never more from the sun than it gives: a battery whose reading is late may
  // be the one exporting.
  const exportsPower = direction === "export";
  const flowSolarToGrid = exportsPower
    ? litW(battery ? Math.min(flows.solarToGrid, Math.max(0, solar)) : flows.solarToGrid)
    : 0;
  const flowBatteryToGrid = exportsPower ? litW(flows.batteryToGrid) : 0;

  const gridColor = exporting ? GRID_OFF_COLOR : GRID_COLOR;

  // Spec 197 (FR-E7) — the share bars under the values, where the route
  // percentages used to sit. The house shows where its power comes from
  // (grid, battery, solar, in route order); the panel, only while it splits
  // its production between the house, the battery and the grid. Whole
  // percentages that add up to 100, so two ends never read 29 % and 72 %.
  // None while the battery is silent: the shares would leave out a source.
  const silent = battery !== null && !battery.fresh;
  const houseBar = silent
    ? undefined
    : shareBar([
        { w: flowGridToHouse, color: gridColor, say: "energy.live.aria.battery.fromGrid" },
        {
          w: flowBatteryToHouse,
          color: HOME_BATTERY_COLOR,
          say: "energy.live.aria.battery.fromBattery",
        },
        { w: flowSolarToHouse, color: AUTO_COLOR, say: "energy.live.aria.battery.fromSolar" },
      ]);
  const solarBar =
    !silent &&
    [flowSolarToHouse, flowSolarToBattery, flowSolarToGrid].filter((w) => w > 0).length > 1
      ? shareBar([
          { w: flowSolarToHouse, color: AUTO_COLOR, say: "energy.live.aria.battery.toHouse" },
          {
            w: flowSolarToBattery,
            color: HOME_BATTERY_COLOR,
            say: "energy.live.aria.battery.toBattery",
          },
          { w: flowSolarToGrid, color: INJECTION_COLOR, say: "energy.live.aria.battery.toGrid" },
        ])
      : undefined;

  const houseValue = battery && !battery.fresh ? NO_POWER : nodePower(house);
  const gridValue = nodePower(gridPower !== null ? grid : null);
  const solarValue = nodePower(solarPower !== null ? solar : null);

  // Spec 197 (FR-E1) — the balance line, and the same facts for a screen
  // reader. The grid's age wins when several sources are late: it is the figure.
  // A late battery is not behind the figure: the banner says it, on its own.
  const staleEntry =
    staleness.find((e) => e.source === "grid") ?? staleness.find((e) => e.source === "solar");
  const balance = liveHeadline({
    gridW: gridPower,
    solarW: solarPower,
    batteryW: battery ? batteryW : null,
    batterySilent: silent,
    stale: staleEntry
      ? {
          source: staleEntry.source as "grid" | "solar",
          since: staleEntry.since,
          mode: staleEntry.mode as LiveHeadlineStale["mode"],
        }
      : null,
  });
  const gridWord = direction === "none" ? undefined : t(`energy.live.grid.${direction}`);

  return (
    <div className={`card p-4 sm:p-6 min-w-0 ${className ?? ""}`}>
      <SectionHeader title={t("energy.live.diagram.title")} />
      <FlowDiagram
        headline={buildHeadline(
          balance,
          solarPower !== null,
          t,
          !silent
            ? null
            : battery.contradicted
              ? "batteryContradicted"
              : battery.reportedAt === null
                ? "batteryNever"
                : "batterySilent",
          // A silent battery leaves the grid's own figure, which is measured.
          house === null && battery !== null && !silent,
        )}
        ariaLabel={
          battery
            ? batteryAriaLabel(
                {
                  consumptionW: house,
                  gridW: gridPower,
                  direction,
                  solarW: solarPower,
                  battery,
                  houseParts: houseBar?.parts ?? [],
                  solarParts: solarBar?.parts ?? [],
                },
                t,
              )
            : buildAriaLabel(balance, gridPower, solarPower, t, solarBar)
        }
        links={[
          {
            edge: "leftToFocal",
            color: gridColor,
            active: flowGridToHouse > 0,
            powerW: flowGridToHouse,
          },
          {
            edge: "rightToFocal",
            color: AUTO_COLOR,
            active: flowSolarToHouse > 0,
            powerW: flowSolarToHouse,
          },
          {
            // The export takes the injection green, as the headline's dot does.
            edge: "rightToLeft",
            color: INJECTION_COLOR,
            active: flowSolarToGrid > 0,
            powerW: flowSolarToGrid,
          },
          ...(battery
            ? ([
                {
                  edge: "rightToBottom",
                  color: AUTO_COLOR,
                  active: flowSolarToBattery > 0,
                  powerW: flowSolarToBattery,
                },
                // One line between the grid and the battery, drawn the way it flows.
                flowBatteryToGrid > 0
                  ? {
                      edge: "bottomToLeft",
                      color: HOME_BATTERY_COLOR,
                      active: true,
                      powerW: flowBatteryToGrid,
                    }
                  : {
                      edge: "leftToBottom",
                      color: GRID_COLOR,
                      active: flowGridToBattery > 0,
                      powerW: flowGridToBattery,
                    },
                {
                  edge: "bottomToFocal",
                  color: HOME_BATTERY_COLOR,
                  active: flowBatteryToHouse > 0,
                  powerW: flowBatteryToHouse,
                },
              ] satisfies FlowLinkSpec[])
            : []),
        ]}
        nodes={[
          {
            slot: "focal",
            label: t("energy.live.label.consumption"),
            color: HP_COLOR,
            value: houseValue.value,
            unit: houseValue.unit,
            ...(houseBar ? { bar: houseBar } : {}),
            icon: (
              <svg
                className="w-11 h-11 @lg:w-14 @lg:h-14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 3 L20 11 Q21 12 20 13 L20 19 Q20 20 19 20 L5 20 Q4 20 4 19 L4 13 Q3 12 4 11 Z" />
                {/* Lightning bolt inside the house body — flash-1-svgrepo-com.svg
                 * scaled and centered. vector-effect keeps the stroke crisp despite
                 * the 0.4 transform scale. */}
                <g transform="translate(12 13) scale(0.42) translate(-12 -12)">
                  <path
                    d="M6.09 13.28H9.18V20.48C9.18 22.16 10.09 22.5 11.2 21.24L18.77 12.64C19.7 11.59 19.31 10.72 17.9 10.72H14.81V3.52C14.81 1.84 13.9 1.5 12.79 2.76L5.22 11.36C4.3 12.42 4.69 13.28 6.09 13.28Z"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              </svg>
            ),
          },
          {
            slot: "left",
            label: t("energy.live.label.grid"),
            color: gridColor,
            dimmed: direction === "none",
            value: gridValue.value,
            unit: gridValue.unit,
            sub: gridWord,
            icon: <GridPylonIcon className="w-9 h-9 @lg:w-10 @lg:h-10" />,
          },
          {
            slot: "right",
            label: t("energy.live.label.production"),
            color: PRODUCTION_ICON_COLOR,
            dimmed: solar < BALANCE_THRESHOLD_W,
            value: solarValue.value,
            unit: solarValue.unit,
            ...(solarBar ? { bar: solarBar } : {}),
            icon: <SolarPanelIcon className="w-9 h-9 @lg:w-10 @lg:h-10" strokeWidth={1.4} />,
          },
          ...(battery ? [batteryNode(battery, t)] : []),
        ]}
      />
    </div>
  );
}

/** The fourth node (spec 258): what the battery does now, and how full it is. */
function batteryNode(battery: HomeBattery, t: Translate): FlowNodeSpec {
  const power = battery.fresh ? nodePower(battery.powerW) : NO_POWER;
  // The age of a contradicted reading would say that it is a good one.
  const dated = !battery.fresh && !battery.contradicted && battery.powerW !== null;
  const age = dated ? formatRelative(battery.reportedAt, t) : "";
  const word = !battery.fresh
    ? age && t("reading.ago", { age })
    : battery.state && homeBatteryStateWord(battery.state, battery.level, t).toLocaleLowerCase();
  const level = battery.level === null ? null : formatPercent(battery.level);
  return {
    slot: "bottom",
    label: t("category.battery"),
    color: HOME_BATTERY_COLOR,
    value: power.value,
    unit: power.unit,
    sub: word || undefined,
    level: level ?? undefined,
    dimmed: battery.fresh && battery.state === "idle",
    ...(battery.level === null
      ? {}
      : { bar: { parts: [{ share: battery.level / 100, color: HOME_BATTERY_COLOR }] } }),
    icon: (
      <HomeBatteryIcon battery={battery} className="w-9 h-9 @lg:w-10 @lg:h-10" strokeWidth={1.5} />
    ),
  };
}

/**
 * A share bar from the watts on each route, in order. Whole percentages that
 * add up to 100: the last part is rounded, the first takes the remainder, so
 * the house's solar end reads what the headline says (« Le soleil couvre
 * 71 % ») and its grid end the complement, as the screen-reader sentence does.
 * Undefined when nothing flows.
 */
function shareBar(
  flows: { w: number; color: string; say: string }[],
): { parts: (FlowShareBar["parts"][number] & SharePart)[] } | undefined {
  let parts = flows.filter((f) => f.w > 0);
  let total = parts.reduce((a, f) => a + f.w, 0);
  if (total <= 0) return undefined;
  // A part that rounds to 0 % is dropped: a green sliver labelled « 0 % »
  // beside « 100 % » says less than one full bar.
  if (parts.length > 1) {
    const kept = parts.filter((f) => Math.round((f.w / total) * 100) > 0);
    if (kept.length < parts.length) {
      parts = kept;
      total = parts.reduce((a, f) => a + f.w, 0);
    }
  }
  const pcts = parts.map((f) => Math.round((f.w / total) * 100));
  pcts[0] = 100 - pcts.slice(1).reduce((a, p) => a + p, 0);
  return {
    parts: parts.map((f, i) => ({
      share: f.w / total,
      color: f.color,
      say: f.say,
      label: formatPercent(pcts[i]),
    })),
  };
}

const HEADLINE_DOT: Record<LiveHeadline["kind"], string> = {
  import: GRID_COLOR,
  export: INJECTION_COLOR,
  self: AUTO_COLOR,
  "consumption-only": HP_COLOR,
  unknown: GRID_OFF_COLOR,
};

/** The sentence under the figure; null when the figure says it all. */
function headlineSentence(h: LiveHeadline, hasSolar: boolean, t: Translate): string | null {
  const say = (key: string, values: Record<string, string> = {}) =>
    t(`energy.live.headline.sentence.${key}`, values);
  const consumption = formatPower(h.consumptionW, { step: 5 });
  const charge = formatPower(h.chargeW, { step: 5 });
  if (h.kind === "consumption-only") return null;
  if (h.batteryPct !== null) {
    const batteryPct = formatPercent(h.batteryPct);
    return h.solarPct
      ? say("both", { pct: formatPercent(h.solarPct), batteryPct, consumption })
      : say("battery", { batteryPct, consumption });
  }
  if (h.chargeW >= BALANCE_THRESHOLD_BATTERY_W) {
    if (h.kind === "export") return say("exportCharging", { consumption, charge });
    return h.kind === "self"
      ? say("selfCharging", { charge })
      : say("gridCharging", { consumption, charge });
  }
  if (h.kind === "export" && h.solarPct !== null) return say("export", { consumption });
  if (h.solarPct !== null) return say("covered", { pct: formatPercent(h.solarPct), consumption });
  // Spec 258: a home with a battery and no panels has no production to miss.
  return hasSolar ? say("noSolar") : null;
}

/** The balance line's words, from the pure verdict (spec 197, FR-E1.1). */
function buildHeadline(
  h: LiveHeadline,
  hasSolar: boolean,
  t: Translate,
  /** Why the battery says nothing, null while it reports. */
  silent: "batterySilent" | "batteryNever" | "batteryContradicted" | null,
  houseUnknown: boolean,
): FlowHeadline {
  const neutral = h.kind === "unknown";
  const value = neutral ? NO_POWER : nodePower(houseUnknown ? null : h.valueW);
  // A silent battery: what the grid does, if anything, and what to make of it.
  const sentence = silent
    ? t(`energy.live.headline.sentence.${silent}`)
    : headlineSentence(h, hasSolar, t);
  const when = h.stale ? formatRelative(h.stale.since, t) : "";
  return {
    dotColor:
      h.kind === "self" && (h.batteryPct ?? 0) > 50 ? HOME_BATTERY_COLOR : HEADLINE_DOT[h.kind],
    label: t(`energy.live.headline.${h.kind}`),
    value: value.value,
    unit: value.unit,
    sentence:
      sentence !== null || h.stale ? (
        <>
          {sentence}
          {h.stale && (
            <span className="text-warning-ink">
              {sentence !== null ? ", " : ""}
              {when === ""
                ? t("energy.live.headline.staleUnknown")
                : h.stale.mode === "frozen"
                  ? t("energy.live.headline.frozen", { when })
                  : t("energy.live.headline.stale", { when })}
            </span>
          )}
        </>
      ) : undefined,
  };
}

/**
 * The whole flow as one sentence for a screen reader (FR-E1.5): the visible
 * figures are hidden from it, so this must carry all of them.
 */
function buildAriaLabel(
  h: LiveHeadline,
  gridPower: number | null,
  solarPower: number | null,
  t: Translate,
  solarBar?: FlowShareBar,
): string {
  const power = (w: number | null) => formatPower(w === null ? null : Math.abs(w), { step: 5 });
  const consumption = power(h.consumptionW);
  if (h.kind === "consumption-only") return t("energy.live.aria.consumption", { consumption });
  const grid = power(gridPower);
  const solar = power(solarPower);
  if (h.kind === "export") {
    // The panel's split, as its bar shows it (FR-E7.6); one part when the
    // house takes nothing measurable.
    const [toHouse, toGrid] =
      solarBar && solarBar.parts.length === 2
        ? solarBar.parts.map((p) => p.label ?? "")
        : [formatPercent(0), formatPercent(100)];
    return t("energy.live.aria.export", {
      consumption,
      solar,
      grid,
      housePct: toHouse,
      exportPct: toGrid,
    });
  }
  if (h.kind === "self") return t("energy.live.aria.self", { consumption, solar });
  if (h.solarPct === null) return t("energy.live.aria.importOnly", { consumption, grid });
  return t("energy.live.aria.import", {
    consumption,
    grid,
    solar,
    gridPct: formatPercent(100 - h.solarPct),
    solarPct: formatPercent(h.solarPct),
  });
}

// ── Empty state ─────────────────────────────────────────────────────────

function EmptyState() {
  const { t } = useTranslation();
  return (
    <div className="card p-10 text-center max-w-[480px] mx-auto">
      <h2 className="text-lead font-semibold text-text mb-2">{t("energy.live.empty.title")}</h2>
      <p className="text-small text-text-secondary">{t("energy.live.empty.help")}</p>
    </div>
  );
}
