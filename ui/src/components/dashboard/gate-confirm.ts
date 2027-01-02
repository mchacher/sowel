import type { TFunction } from "i18next";
import type { EquipmentWithDetails } from "../../types";
import { findOrderByCategory } from "../equipments/bindingUtils";
import { gateStateReading } from "../../../../src/shared/gate-state";

/**
 * Spec 146, extended by spec 196 (slice P) — does actuating this gate ask first?
 *
 * True when ALL hold:
 *  - the equipment is a `gate` (covers portail battant/coulissant and porte de
 *    garage — same type, different icon);
 *  - the admin opted in (`requireConfirmation`);
 *  - it exposes a command to actuate.
 *
 * Spec 146 v1 left multi-action gates out, because on the mobile dashboard they
 * open a detail sheet first. Spec 196 guards every UI path where one tap or click
 * actuates the gate, and the buttons of that sheet are such a path, so the answer
 * no longer depends on the shape of the command. Which press asks is
 * `gatePressNeedsConfirm`'s answer: never a STOP.
 *
 * Pure and side-effect free so it can be unit-tested without React.
 */
export function gateNeedsConfirm(equipment: EquipmentWithDetails): boolean {
  if (equipment.type !== "gate" || !equipment.requireConfirmation) return false;
  return !!findOrderByCategory(equipment.orderBindings, ["gate_trigger"], ["command"]);
}

/** What a gate's state can read (equipment-manager): no sensor, or no report yet, is `unknown`. */
export type GateState = "open" | "closed" | "unknown";

/** The gate's state as the confirmation reads it, by category whatever the alias. */
export function gateStateOf(equipment: EquipmentWithDetails): GateState {
  const value = gateStateReading(equipment.dataBindings)?.value;
  return value === "open" || value === "closed" ? value : "unknown";
}

/** Whether the gate is drawn open: unless it is proven closed, it may be (#1768). */
export function gateLooksOpen(state: GateState): boolean {
  return state !== "closed";
}

/** What a press is about to do, in the words the confirmation and the buttons use. */
export type GateAction = "open" | "close" | "stop" | "operate";

/**
 * Spec 196 — the action a press asks for.
 *
 * A multi-action gate names it in the enum value it sends (OPEN, CLOSE, STOP).
 * An impulse sends nothing and names no direction: a gate stopped half way reads
 * open and may go either way, so the press "operates" it, whatever the state
 * (#1768). So does a value Sowel has no word for.
 */
export function gateActionOf(value: string | null | undefined): GateAction {
  if (value === null || value === undefined || value === "") return "operate";
  if (/^open$/i.test(value)) return "open";
  if (/^close$/i.test(value)) return "close";
  if (/^stop$/i.test(value)) return "stop";
  return "operate";
}

/**
 * Spec 196 (maintainer decision) — does THIS press ask first? Every press on a
 * guarded gate does, except STOP: a stop that waits for a confirmation defeats
 * its purpose, so open, close and operate are guarded and a stop leaves at once.
 */
export function gatePressNeedsConfirm(
  equipment: EquipmentWithDetails,
  value: string | null | undefined,
): boolean {
  return gateNeedsConfirm(equipment) && gateActionOf(value) !== "stop";
}

/** The label of a multi-action button: the translated verb, or the raw value when Sowel has no word for it. */
export function gateValueLabel(value: string, t: TFunction): string {
  const action = gateActionOf(value);
  return action === "operate" ? value : t(`controls.gate.action.${action}`);
}

/** The words of a confirmation for one action: title, slide (touch) and button (pointer). */
export function gateConfirmTexts(
  action: GateAction,
  name: string,
  t: TFunction,
): { title: string; slideLabel: string; confirmLabel: string } {
  return {
    title: t(`controls.gate.confirmTitle.${action}`, { name }),
    slideLabel: t(`controls.gate.slideTo.${action}`),
    confirmLabel: t(`controls.gate.action.${action}`),
  };
}

/** Everything a confirmation shows, whichever form it takes (slide on touch, dialog with a pointer). */
export interface ConfirmPrompt {
  title: string;
  subtitle?: string;
  slideLabel: string;
  confirmLabel: string;
  confirmedLabel: string;
}

/**
 * The confirmation for one press on a gate: the action it asks for, the gate's
 * name, then its zone and the state it reads now, when it is known. A value Sowel has no word for
 * is titled « Actionner » and named as is in the subtitle, so the confirmation
 * still says which of the buttons was pressed.
 */
export function gatePrompt(
  equipment: EquipmentWithDetails,
  value: string | null,
  t: TFunction,
  zoneName?: string,
): ConfirmPrompt {
  const gateState = gateStateOf(equipment);
  const action = gateActionOf(value);
  const rawValue = value && action === "operate" ? value : undefined;
  const stateWord = gateState === "unknown" ? undefined : t(`controls.gate.${gateState}`);
  const subtitle = [zoneName, rawValue, stateWord].filter(Boolean).join(", ");
  return {
    ...gateConfirmTexts(action, equipment.name, t),
    subtitle: subtitle || undefined,
    confirmedLabel: t("controls.gate.actuated"),
  };
}
