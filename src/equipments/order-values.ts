import type { DataBindingWithValue, OrderBindingWithDetails } from "../shared/types.js";
import { findDataByCategory, findOrderByCategory } from "./binding-resolver.js";

// ============================================================
// Spec 239 — the values an intent sends, built the way the Sowel UI builds
// them for the same action (ported from the Matter bridge proposal, #1409).
// One pure module: an intent and a tap on the tile produce the same `alias`
// and `value`.
//
//   on/off      ui/src/components/dashboard/presentation/resolve-helpers.ts
//   cover move  ui/src/components/equipments/ShutterControl.tsx
//   gate        ui/src/components/dashboard/EquipmentWidget.tsx (gate tile)
// ============================================================

type OrderLike = Pick<OrderBindingWithDetails, "alias" | "type" | "category" | "enumValues">;
type DataLike = Pick<DataBindingWithValue, "alias" | "category" | "value"> &
  Partial<Pick<DataBindingWithValue, "key" | "deviceId">>;

// ------------------------------------------------------------
// On / off (light_onoff, switch)
// ------------------------------------------------------------

export interface OnOffControl {
  alias: string;
  onValue: unknown;
  offValue: unknown;
}

/**
 * The on/off order, resolved as `light-helpers.ts` resolves it (category
 * `light_toggle` / `toggle_power`, else alias `state`), and the values the UI's
 * toggle sends: the order's `enumValues` entry matching ON / OFF, else the
 * strings "ON" / "OFF"; a boolean order not aliased `state` takes true / false.
 */
export function resolveOnOff(orders: readonly OrderLike[]): OnOffControl | undefined {
  const binding = findOrderByCategory(orders, ["light_toggle", "toggle_power"], ["state"]);
  if (!binding || (binding.type !== "boolean" && binding.type !== "enum")) return undefined;
  if (binding.type === "boolean" && binding.alias !== "state") {
    return { alias: binding.alias, onValue: true, offValue: false };
  }
  return {
    alias: binding.alias,
    onValue: binding.enumValues?.find((v) => /^on$/i.test(v)) ?? "ON",
    offValue: binding.enumValues?.find((v) => /^off$/i.test(v)) ?? "OFF",
  };
}

/**
 * The on/off state as Sowel holds it: `true` / `false`, or `null` when no
 * reading exists or its value is not an on/off one (unknown). Same value shapes
 * as the UI (`isOnFromStateBinding`): boolean, "ON"/"OFF", numeric 1/0.
 */
export function readOnOff(data: readonly DataLike[]): boolean | null {
  const binding = findDataByCategory(data, ["light_state"], ["state"]);
  if (!binding) return null;
  const v = binding.value;
  if (v === true || v === 1) return true;
  if (v === false || v === 0) return false;
  if (typeof v === "string") {
    const up = v.toUpperCase();
    if (up === "ON") return true;
    if (up === "OFF") return false;
  }
  return null;
}

// ------------------------------------------------------------
// Covers (shutter, awning)
// ------------------------------------------------------------

export type CoverCommand = "OPEN" | "CLOSE" | "STOP";

export interface CoverControl {
  move: { alias: string; values: { OPEN: unknown; CLOSE: unknown; STOP: unknown | undefined } };
  /** Alias of the position order, when the equipment has one. */
  positionAlias?: string;
}

/**
 * The move order (category `shutter_move`, else alias `state`, as
 * `ShutterControl` resolves it) and the optional position order
 * (`set_shutter_position`, else alias `position`). Values are the `enumValues`
 * entry matching OPEN / CLOSE / STOP, else those strings. STOP is `undefined`
 * when the order declares its values and STOP is not among them.
 */
export function resolveCover(orders: readonly OrderLike[]): CoverControl | undefined {
  const move =
    orders.find((o) => o.category === "shutter_move") ?? orders.find((o) => o.alias === "state");
  if (!move) return undefined;
  const pick = (command: CoverCommand): unknown =>
    move.enumValues?.find((v) => v.toUpperCase() === command) ?? command;
  const hasStop = !move.enumValues || move.enumValues.some((v) => v.toUpperCase() === "STOP");
  const position =
    orders.find((o) => o.category === "set_shutter_position") ??
    orders.find((o) => o.alias === "position");
  return {
    move: {
      alias: move.alias,
      values: {
        OPEN: pick("OPEN"),
        CLOSE: pick("CLOSE"),
        STOP: hasStop ? pick("STOP") : undefined,
      },
    },
    ...(position && { positionAlias: position.alias }),
  };
}

/** The reported position in Sowel percent (100 = open), or null when unknown. */
export function readCoverPosition(data: readonly DataLike[]): number | null {
  const binding =
    data.find((d) => d.category === "shutter_position") ?? data.find((d) => d.alias === "position");
  return binding && typeof binding.value === "number" && Number.isFinite(binding.value)
    ? binding.value
    : null;
}

/** True when the equipment reports a position (a position reading exists, even if still unknown). */
export function hasCoverPositionReading(data: readonly DataLike[]): boolean {
  return data.some((d) => d.category === "shutter_position" || d.alias === "position");
}

// ------------------------------------------------------------
// Gate
// ------------------------------------------------------------

export type GateState = "open" | "closed" | "unknown";

export type GateControl =
  | {
      /** One impulse moves the gate: the bridge decides from the state, never blindly. */
      mode: "impulse";
      alias: string;
      /** What the UI's gate tile sends for its single action. */
      value: unknown;
    }
  | {
      /** The trigger has several values (open / close / stop): they drive the gate. */
      mode: "explicit";
      alias: string;
      values: { OPEN: unknown; CLOSE: unknown; STOP: unknown | undefined };
    };

/**
 * The gate's trigger (category `gate_trigger`). A single-action trigger is an
 * impulse: the UI sends `null`, which the core (or the box, for a Solite gate)
 * resolves to the order's only value. A trigger with several values is driven
 * by its OPEN / CLOSE entries; one that has neither is not usable (undefined).
 */
export function resolveGate(orders: readonly OrderLike[]): GateControl | undefined {
  const trigger = findOrderByCategory(orders, ["gate_trigger"], ["command"]);
  if (!trigger) return undefined;
  const enumValues = trigger.enumValues ?? [];
  if (enumValues.length <= 1) {
    return { mode: "impulse", alias: trigger.alias, value: null };
  }
  const find = (command: CoverCommand) => enumValues.find((v) => v.toUpperCase() === command);
  const open = find("OPEN");
  const close = find("CLOSE");
  if (open === undefined || close === undefined) return undefined;
  return {
    mode: "explicit",
    alias: trigger.alias,
    values: { OPEN: open, CLOSE: close, STOP: find("STOP") },
  };
}

/** The derived gate state (`gate_state`, a virtual reading the core injects). */
export function readGateState(data: readonly DataLike[]): GateState {
  const value = data.find((d) => d.category === "gate_state")?.value;
  return value === "open" || value === "closed" ? value : "unknown";
}

/**
 * Whether a physical sensor feeds the gate state (a LoRa reed switch or a
 * contact sensor). The derived `gate_state` reading exists for every gate but
 * is permanently `unknown` without one, and then an impulse could open or
 * close it: not eligible (FR3).
 */
export function gateHasStateSensor(data: readonly DataLike[]): boolean {
  return data.some(
    (d) =>
      d.deviceId !== "" &&
      d.category !== "gate_state" &&
      (d.category === "contact_door" || (d.key !== undefined && d.key.startsWith("RS"))),
  );
}
