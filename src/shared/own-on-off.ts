/**
 * Spec 264 — whose on/off an equipment reads.
 *
 * Every relay and every appliance reports `on_off_state`. A washer, a TV or an
 * air conditioner is often bound with the plug or the clamp that meters it: the
 * relay of that plug says the socket is live, not that the machine is on.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import { isCycleMachine, isCycleMachineDevice } from "./cycle-machine-contract.js";
import { isMediaPlayerDevice } from "./media-player-contract.js";
import { isThermostatDevice } from "./thermostat-contract.js";

interface Point {
  category?: string | null;
}
interface Described {
  data: readonly Point[];
  orders?: readonly Point[];
}

/**
 * Whether the on/off `device` reports is the equipment's. `devices` are all
 * those bound on it.
 */
export function bindsOnOffOf(
  type: string,
  device: Described,
  devices: readonly Described[],
): boolean {
  if (isCycleMachine(type)) return isCycleMachineDevice(device.data);
  if (type === "thermostat") return isThermostatDevice(device.data, device.orders ?? []);
  if (type === "media_player") {
    const isPlayer = (d: Described) => isMediaPlayerDevice(d.data, d.orders ?? []);
    if (isPlayer(device)) return true;
    // A TV that has nothing but its on/off: it takes the order too.
    return (
      !devices.some(isPlayer) && (device.orders ?? []).some((o) => o.category === "toggle_power")
    );
  }
  return true;
}
