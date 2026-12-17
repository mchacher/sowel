import type { ImpulseGuard } from "./covering-policy.js";
import type { CoverControl, GateControl, GateState, OnOffControl } from "./order-values.js";

// ============================================================
// Spec 236 — what the matter.js behaviors need from Sowel. The bridge manager
// implements it over the equipment manager; a test passes a fake. Nothing here
// knows matter.js, so the policies below stay plain, unit-testable code.
// ============================================================

export interface OrderResult {
  success: boolean;
  error?: string;
}

export interface OnOffGateway {
  /** Send an order through `executeOrder` with the source "Matter". Never throws. */
  send(equipmentId: string, alias: string, value: unknown): Promise<OrderResult>;
  /** The on/off order and its values, resolved now (bindings may have changed). */
  onOffControl(equipmentId: string): OnOffControl | undefined;
  /** The equipment's state in Sowel; null when unknown. */
  readOnOff(equipmentId: string): boolean | null;
}

export interface CoveringGateway {
  send(equipmentId: string, alias: string, value: unknown): Promise<OrderResult>;
  coverControl(equipmentId: string): CoverControl | undefined;
  gateControl(equipmentId: string): GateControl | undefined;
  /** The gate's state in Sowel and whether a press must be confirmed (spec 146). */
  gateContext(equipmentId: string): { state: GateState; requireConfirmation: boolean };
  /** The gate's impulse guard, shared by every command and armed by orders from any source. */
  impulseGuard(equipmentId: string): ImpulseGuard;
}
