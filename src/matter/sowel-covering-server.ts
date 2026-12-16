import {
  MovementDirection,
  MovementType,
  WindowCoveringServer,
} from "@matter/main/behaviors/window-covering";
import { WindowCovering } from "@matter/main/clusters/window-covering";
import { Status, StatusResponseError } from "@matter/main/types";
import type { Behavior } from "@matter/main";
import type { CoveringGateway } from "./order-gateway.js";
import type { GateState } from "./order-values.js";
import {
  gatePolicy,
  ImpulseGuard,
  ShutterPolicy,
  type CoveringCommand,
  type CoveringPolicy,
} from "./covering-policy.js";

// ============================================================
// Spec 236 (FR6) — the Window Covering cluster of an exposed shutter, awning
// or gate.
//
// Deviation from the architecture note, forced by matter.js 0.18.2: the
// library calls `handleMovement` as a background worker and never awaits its
// result (WindowCoveringServer.#prepareMovement), so an error thrown there
// cannot become the command's failure status. The order therefore leaves from
// the command handlers (`upOrOpen`, `downOrClose`, `stopMotion`,
// `goToLiftPercentage`), awaited, BEFORE the library touches its state; a
// refusal or a failed order throws a Failure status and nothing changes.
// `handleMovement` is overridden to do nothing: its default would jump the
// current position to the target, which the matter.js documentation says not
// to keep for a real device. The current position only moves when Sowel
// reports it (FR7), and the operational status is settled at once because the
// bridge cannot follow a travel it is not told about.
// ============================================================

/** Resolves the policy for one command at the moment it arrives (bindings and gate state change). */
function policyFor(
  equipmentId: string,
  kind: "cover" | "gate",
  gateway: CoveringGateway,
): { policy: CoveringPolicy; impulseFrom?: GateState } {
  if (kind === "gate") {
    const control = gateway.gateControl(equipmentId);
    if (!control) {
      throw new StatusResponseError("This gate has no usable trigger", Status.Failure);
    }
    const context = gateway.gateContext(equipmentId);
    return {
      policy: gatePolicy(control, context),
      ...(control.mode === "impulse" && { impulseFrom: context.state }),
    };
  }
  const control = gateway.coverControl(equipmentId);
  if (!control) {
    throw new StatusResponseError("This equipment has no move order", Status.Failure);
  }
  return { policy: new ShutterPolicy(control) };
}

/**
 * Run one command: decide, send, and tell whether the library should go on
 * with its own bookkeeping (target position, actuation count). Throws a Failure
 * status on a refusal or a failed order.
 */
async function execute(
  equipmentId: string,
  kind: "cover" | "gate",
  gateway: CoveringGateway,
  command: CoveringCommand,
  guard: ImpulseGuard,
): Promise<"proceed" | "noop"> {
  const { policy, impulseFrom } = policyFor(equipmentId, kind, gateway);
  const decision = policy.decide(command);
  if (decision.kind === "refuse") {
    throw new StatusResponseError(decision.reason, Status.Failure);
  }
  if (decision.kind === "noop") return "noop";
  if (impulseFrom !== undefined) {
    const refusal = guard.refusal(impulseFrom);
    if (refusal) throw new StatusResponseError(refusal, Status.Failure);
  }
  const result = await gateway.send(equipmentId, decision.alias, decision.value);
  if (!result.success) {
    throw new StatusResponseError(result.error ?? "The device did not respond", Status.Failure);
  }
  if (impulseFrom !== undefined) guard.record(impulseFrom);
  return "proceed";
}

const STOPPED = WindowCovering.MovementStatus.Stopped;

/**
 * After awaiting an order, the library's own state writes are synchronous and
 * fail if Sowel's mirror (`endpoint.set`, fed by the report the order provoked,
 * or the gate going "unknown") holds the lock at that instant: take the lock
 * first, waiting for the writer instead.
 */
async function lockForWrite(behavior: {
  context: { transaction: { addResources(r: never): Promise<void>; begin(): Promise<void> } };
}): Promise<void> {
  await behavior.context.transaction.addResources(behavior as never);
  await behavior.context.transaction.begin();
}

/**
 * The Window Covering behaviors of one equipment. Two variants because the
 * feature set differs: a cover that knows its position (or can be sent one)
 * is PositionAwareLift, one that only opens and closes is Lift only.
 */
export function createSowelCoveringServer(
  equipmentId: string,
  kind: "cover" | "gate",
  gateway: CoveringGateway,
  positionAware: boolean,
): Behavior.Type {
  // Decide-and-send is serialized per gate, so two commands never decide on the same state.
  const guard = new ImpulseGuard();
  const run = (command: CoveringCommand) =>
    kind === "gate"
      ? guard.serialize(() => execute(equipmentId, kind, gateway, command, guard))
      : execute(equipmentId, kind, gateway, command, guard);

  if (positionAware) {
    return class SowelCoveringServer extends WindowCoveringServer.with(
      "Lift",
      "PositionAwareLift",
    ) {
      override async upOrOpen() {
        if ((await run({ kind: "open" })) === "proceed") {
          await lockForWrite(this);
          await super.upOrOpen();
        }
      }
      override async downOrClose() {
        if ((await run({ kind: "close" })) === "proceed") {
          await lockForWrite(this);
          await super.downOrClose();
        }
      }
      override async stopMotion() {
        if ((await run({ kind: "stop" })) === "proceed") {
          await lockForWrite(this);
          await super.stopMotion();
        }
      }
      override async goToLiftPercentage(request: WindowCovering.GoToLiftPercentageRequest) {
        const decided = await run({ kind: "goto", percent100ths: request.liftPercent100thsValue });
        if (decided === "proceed") {
          await lockForWrite(this);
          await super.goToLiftPercentage(request);
        }
      }
      /** Never `super`: the default would set the current position to the target. */
      override handleMovement(
        _type: MovementType,
        _reversed: boolean,
        _direction: MovementDirection,
        _targetPercent100ths?: number,
      ) {
        this.state.operationalStatus = { global: STOPPED, lift: STOPPED, tilt: STOPPED };
      }
    };
  }

  return class SowelLiftOnlyCoveringServer extends WindowCoveringServer.with("Lift") {
    override async upOrOpen() {
      if ((await run({ kind: "open" })) === "proceed") {
        await lockForWrite(this);
        await super.upOrOpen();
      }
    }
    override async downOrClose() {
      if ((await run({ kind: "close" })) === "proceed") {
        await lockForWrite(this);
        await super.downOrClose();
      }
    }
    override async stopMotion() {
      if ((await run({ kind: "stop" })) === "proceed") {
        await lockForWrite(this);
        await super.stopMotion();
      }
    }
    override handleMovement(
      _type: MovementType,
      _reversed: boolean,
      _direction: MovementDirection,
      _targetPercent100ths?: number,
    ) {
      this.state.operationalStatus = { global: STOPPED, lift: STOPPED, tilt: STOPPED };
    }
  };
}
