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

/** Whether something switches the device: a plug takes an order, a dryer's reading does not. */
const isSwitched = ({ orders = [] }: Described): boolean =>
  orders.some((o) => o.category === "toggle_power" || o.category === "light_toggle");

const isMachine = (d: Described) => isCycleMachineDevice(d.data);
const isPlayer = (d: Described) => isMediaPlayerDevice(d.data, d.orders ?? []);
const isThermostat = (d: Described) => isThermostatDevice(d.data, d.orders ?? []);

/** Whether a device is itself a machine, a player or a thermostat, so no plain relay. */
export function hasOwnOnOff(device: Described): boolean {
  return isMachine(device) || isPlayer(device) || isThermostat(device);
}

/**
 * Whether the on/off `device` reports is the equipment's. `devices` are all
 * those bound on it. A machine or a player that reports nothing but its on/off
 * is accepted when no other device is one, and when it does not look like the
 * plug: a machine takes no order, a player takes `toggle_power`.
 */
export function bindsOnOffOf(
  type: string,
  device: Described,
  devices: readonly Described[],
): boolean {
  if (isCycleMachine(type)) {
    return isMachine(device) || (!devices.some(isMachine) && !isSwitched(device));
  }
  if (type === "thermostat") return isThermostat(device);
  if (type === "media_player") {
    if (isPlayer(device)) return true;
    return (
      !devices.some(isPlayer) && (device.orders ?? []).some((o) => o.category === "toggle_power")
    );
  }
  return true;
}
