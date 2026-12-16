import { OnOffServer } from "@matter/main/behaviors/on-off";
import type { Behavior } from "@matter/main";
import { Status, StatusResponseError } from "@matter/main/types";
import type { OnOffGateway } from "./order-gateway.js";

// ============================================================
// Spec 236 (FR5) — the On/Off cluster of an exposed light or plug.
//
// Orders leave only from these command handlers; the Sowel to Matter direction
// writes the attribute with `endpoint.set()`, which matter.js does not route
// here, so no loop is possible and nothing needs an "ignore next change" flag.
//
// Matter never makes Sowel send TOGGLE: On and Off send the explicit value, and
// Toggle reads the equipment's state in Sowel and sends the explicit opposite.
// ============================================================

/**
 * The On/Off behavior of one exposed equipment. A class per equipment, closing
 * over its id and gateway: matter.js instantiates behaviors itself, so there is
 * nowhere to pass a constructor argument, and a module-level singleton would
 * make two bridges (or a test) share the wrong gateway.
 */
export function createSowelOnOffServer(equipmentId: string, gateway: OnOffGateway): Behavior.Type {
  async function sendOrder(on: boolean): Promise<void> {
    const control = gateway.onOffControl(equipmentId);
    if (!control) {
      throw new StatusResponseError("This equipment has no on/off order", Status.Failure);
    }
    const result = await gateway.send(
      equipmentId,
      control.alias,
      on ? control.onValue : control.offValue,
    );
    if (!result.success) {
      throw new StatusResponseError(result.error ?? "The device did not respond", Status.Failure);
    }
  }

  return class SowelOnOffServer extends OnOffServer {
    /**
     * After awaiting the order, the library's own state write is synchronous
     * and fails if Sowel's mirror (`endpoint.set`, fed by the very report the
     * order provoked) holds the lock at that instant: take the lock first,
     * waiting for the writer instead.
     */
    async #lockForWrite() {
      await this.context.transaction.addResources(this);
      await this.context.transaction.begin();
    }

    override async on() {
      await sendOrder(true);
      await this.#lockForWrite();
      await super.on();
    }

    override async off() {
      await sendOrder(false);
      await this.#lockForWrite();
      await super.off();
    }

    /** The explicit opposite of Sowel's state (unknown counts as off, so On). Never TOGGLE. */
    override async toggle() {
      const target = !(gateway.readOnOff(equipmentId) ?? false);
      await sendOrder(target);
      await this.#lockForWrite();
      if (target) await super.on();
      else await super.off();
    }
  };
}
