// ============================================================
// The state of a gate, as Sowel works it out from its contacts
//
// Some gates' relays publish a reading of the same category (LoRa): the one
// Sowel computes is `state`, and comes from no device.
// ============================================================

interface Reading {
  alias: string;
  category: string;
  deviceId?: string;
  value?: unknown;
}

export function gateStateReading<T extends Reading>(bindings: readonly T[]): T | undefined {
  const states = bindings.filter((b) => b.category === "opening_state");
  return states.find((b) => b.alias === "state" && !b.deviceId) ?? states[0];
}
