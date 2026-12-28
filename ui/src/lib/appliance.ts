import type { DataBindingWithValue, DataCategory } from "../types";
import { CYCLE_MACHINE_ON_ALIAS } from "./cycle-machine-contract";
import { formatDuration } from "./format";

/**
 * Spec 246 — a point of the cycle machine contract: by its category, then by
 * the name it had before it got one (a SmartThings washer not updated yet).
 */
function point(
  bindings: readonly DataBindingWithValue[],
  category: DataCategory,
  formerAlias?: string,
): DataBindingWithValue | undefined {
  return (
    bindings.find((b) => b.category === category) ?? bindings.find((b) => b.alias === formerAlias)
  );
}

function numberOf(binding: DataBindingWithValue | undefined): number | null {
  return typeof binding?.value === "number" ? binding.value : null;
}

function textOf(binding: DataBindingWithValue | undefined): string | null {
  return typeof binding?.value === "string" ? binding.value : null;
}

/**
 * Spec 213 — an appliance's run state, whether a device reports it (SmartThings
 * `running`, `paused`…) or Sowel derives it from a metering plug
 * (`off` / `ready` / `running` / `finished`). When both are bound, the one
 * aliased `state` wins.
 */
export function applianceState(bindings: readonly DataBindingWithValue[]): string | null {
  return textOf(
    bindings.find((b) => b.category === "appliance_state" && b.alias === "state") ??
      point(bindings, "appliance_state", "state"),
  );
}

/**
 * Whether the machine is on. The power says it when there is one: a boolean
 * switch reading, or watts from a plug (1 W and up: a plug reads 0 W on a
 * machine switched off, ~6 W on its idle display, never 0 W inside a cycle).
 * Only without a power does the state decide. Power first, because a reported
 * state can sit on a resting value while the machine is off (SmartThings keeps
 * `ready` on a washer switched off).
 */
export function applianceIsOn(bindings: readonly DataBindingWithValue[]): boolean {
  const on = bindings.find((b) => b.alias === CYCLE_MACHINE_ON_ALIAS)?.value;
  if (typeof on === "boolean") return on;
  // A boolean `power`: a machine bound before spec 246.
  const power = bindings.find((b) => b.alias === "power")?.value;
  if (typeof power === "boolean") return power;
  if (typeof power === "number") return power >= 1;
  const state = applianceState(bindings);
  return state !== null && state !== "off";
}

/**
 * The state to show: `off` when the machine is off, whatever it last reported,
 * and `on` when it draws power and nothing says more (a plug without a recipe).
 */
export function applianceShownState(bindings: readonly DataBindingWithValue[]): string {
  return applianceIsOn(bindings) ? (applianceState(bindings) ?? "on") : "off";
}

/** The i18n key of a run state Sowel knows, or `null` to show the raw value. */
export function applianceStateLabelKey(state: string): string | null {
  switch (state) {
    case "running":
      return "common.running";
    case "paused":
      return "common.paused";
    case "ready":
    case "finished":
    case "interrupted":
    case "failure":
      return `appliance.state.${state}`;
    case "on":
      return "controls.on";
    case "off":
      return "controls.off";
    default:
      return null;
  }
}

/** The phase of the cycle, `null` when there is none to show. */
export function cyclePhase(bindings: readonly DataBindingWithValue[]): string | null {
  const phase = textOf(point(bindings, "cycle_phase", "job_phase"));
  return phase === "none" ? null : phase;
}

/** How far the cycle is, in %. */
export function cycleProgress(bindings: readonly DataBindingWithValue[]): number | null {
  return numberOf(point(bindings, "cycle_progress", "progress"));
}

/** The time left, in words; `null` when the machine gives none, or 0. */
export function cycleRemaining(bindings: readonly DataBindingWithValue[]): string | null {
  const minutes = numberOf(point(bindings, "cycle_remaining_time", "remaining_time"));
  if (minutes !== null) return minutes > 0 ? formatDuration(minutes * 60) : null;
  return textOf(bindings.find((b) => b.alias === "remaining_time_str"));
}

export function cycleEnergyKwh(bindings: readonly DataBindingWithValue[]): number | null {
  return numberOf(point(bindings, "session_energy", "cycle_energy"));
}

export function cycleWaterLitres(bindings: readonly DataBindingWithValue[]): number | null {
  return numberOf(point(bindings, "cycle_water"));
}

/** `open` or `closed`, `null` when the machine does not say. */
export function applianceDoor(bindings: readonly DataBindingWithValue[]): string | null {
  return textOf(point(bindings, "appliance_door"));
}

/** Names already read above, filed as `generic` by the plugin or by the binding. */
const FORMER_ALIASES: ReadonlySet<string> = new Set([
  CYCLE_MACHINE_ON_ALIAS,
  "state",
  "job_phase",
  "progress",
  "remaining_time",
  "remaining_time_str",
]);

/** What only this maker reports: shown as is, relied on by nothing. */
export function applianceExtras(bindings: readonly DataBindingWithValue[]): DataBindingWithValue[] {
  return bindings.filter(
    (b) => b.category === "generic" && !FORMER_ALIASES.has(b.alias) && b.value != null,
  );
}
