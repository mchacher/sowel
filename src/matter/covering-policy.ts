import type { CoverControl, GateControl, GateState } from "./order-values.js";
import { matterToSowelPosition } from "./order-values.js";

// ============================================================
// Spec 236 (FR6) — what a Matter window-covering command becomes in Sowel.
// Plain classes with a `decide(command)` method: no matter.js, no I/O, so the
// rules (including the gate's) are tested without a node.
// ============================================================

export type CoveringCommand =
  | { kind: "open" }
  | { kind: "close" }
  | { kind: "stop" }
  /** Lift target in 100ths of a percent, Matter's scale (0 = open). */
  | { kind: "goto"; percent100ths: number };

export type CoveringDecision =
  /** Send this order. */
  | { kind: "order"; alias: string; value: unknown }
  /** Nothing to send, and the command succeeds (already where it was asked to go). */
  | { kind: "noop" }
  /** Nothing is sent and the command answers a failure status. */
  | { kind: "refuse"; reason: string };

export interface CoveringPolicy {
  decide(command: CoveringCommand): CoveringDecision;
}

const MATTER_OPEN = 0;
const MATTER_CLOSED = 10000;

/**
 * Shutters and awnings, and a gate whose trigger carries OPEN / CLOSE values.
 * `blockOpen` is set for a gate whose confirmation (spec 146) Matter cannot show.
 */
export class ShutterPolicy implements CoveringPolicy {
  constructor(
    private readonly control: CoverControl,
    private readonly options: { blockOpen?: boolean } = {},
  ) {}

  decide(command: CoveringCommand): CoveringDecision {
    const { move, positionAlias } = this.control;
    const send = (value: unknown): CoveringDecision => ({
      kind: "order",
      alias: move.alias,
      value,
    });
    const open = (): CoveringDecision =>
      this.options.blockOpen
        ? {
            kind: "refuse",
            reason: "Opening needs a confirmation, which a voice assistant cannot give",
          }
        : send(move.values.OPEN);

    switch (command.kind) {
      case "open":
        return open();
      case "close":
        return send(move.values.CLOSE);
      case "stop":
        return move.values.STOP === undefined
          ? { kind: "refuse", reason: "This equipment cannot be stopped" }
          : send(move.values.STOP);
      case "goto": {
        if (positionAlias !== undefined) {
          // A position order exists: the target is that position. (An opening
          // target is an opening all the same.)
          if (command.percent100ths === MATTER_OPEN && this.options.blockOpen) return open();
          return {
            kind: "order",
            alias: positionAlias,
            value: matterToSowelPosition(command.percent100ths),
          };
        }
        if (command.percent100ths === MATTER_OPEN) return open();
        if (command.percent100ths === MATTER_CLOSED) return send(move.values.CLOSE);
        return { kind: "refuse", reason: "This equipment only opens and closes fully" };
      }
    }
  }
}

/**
 * A gate moved by a single impulse. The impulse reverses whatever the gate is
 * doing, so the bridge never sends it blindly: it reads the gate's state and
 * sends one impulse only when it brings the gate where it was asked to go.
 */
export class ImpulseGatePolicy implements CoveringPolicy {
  constructor(
    private readonly control: Extract<GateControl, { mode: "impulse" }>,
    private readonly context: { state: GateState; requireConfirmation: boolean },
  ) {}

  decide(command: CoveringCommand): CoveringDecision {
    switch (command.kind) {
      case "open":
        return this.towards("open");
      case "close":
        return this.towards("closed");
      case "stop":
        return {
          kind: "refuse",
          reason: "An impulse could reverse the gate: it cannot be stopped",
        };
      case "goto":
        if (command.percent100ths === MATTER_OPEN) return this.towards("open");
        if (command.percent100ths === MATTER_CLOSED) return this.towards("closed");
        return { kind: "refuse", reason: "A gate only opens or closes fully" };
    }
  }

  private towards(target: "open" | "closed"): CoveringDecision {
    if (target === "open" && this.context.requireConfirmation) {
      return {
        kind: "refuse",
        reason: "Opening needs a confirmation, which a voice assistant cannot give",
      };
    }
    const { state } = this.context;
    if (state === "unknown") {
      return {
        kind: "refuse",
        reason: "The gate's position is unknown (moving, or no recent reading)",
      };
    }
    if (state === target) return { kind: "noop" };
    return { kind: "order", alias: this.control.alias, value: this.control.value };
  }
}

/** The policy for a gate: its impulse rule, or the shutter one when its trigger has OPEN / CLOSE. */
export function gatePolicy(
  control: GateControl,
  context: { state: GateState; requireConfirmation: boolean },
): CoveringPolicy {
  if (control.mode === "impulse") return new ImpulseGatePolicy(control, context);
  return new ShutterPolicy(
    { move: { alias: control.alias, values: control.values } },
    { blockOpen: context.requireConfirmation },
  );
}

/** How long after an impulse another one is refused while the gate's state has not changed. */
export const GATE_IMPULSE_LOCK_MS = 60_000;

/**
 * An in-flight guard for one gate equipment. The impulse reverses whatever the
 * gate is doing, and the core only marks the gate "unknown" after the order was
 * dispatched, for the `command` alias, and clears it on any binding update (an
 * RSSI report is enough). So the bridge keeps its own rule: decide-and-send is
 * serialized, and after an impulse a further impulse is refused until the gate
 * state differs from the one the impulse was decided on, or the lock times out.
 */
export class ImpulseGuard {
  private tail: Promise<unknown> = Promise.resolve();
  private last: { state: GateState; at: number } | undefined;

  constructor(
    private readonly lockMs = GATE_IMPULSE_LOCK_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Run `fn` after every earlier call has finished (a failure does not block the next). */
  serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Why an impulse decided on `state` must not be sent now, or undefined when it may. */
  refusal(state: GateState): string | undefined {
    const last = this.last;
    if (!last) return undefined;
    if (last.state !== state || this.now() - last.at >= this.lockMs) {
      this.last = undefined;
      return undefined;
    }
    return "An impulse was just sent and the gate has not moved yet";
  }

  /** An impulse decided on `state` has been sent. */
  record(state: GateState): void {
    this.last = { state, at: this.now() };
  }
}
