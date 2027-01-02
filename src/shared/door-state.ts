// ============================================================
// Spec 190 — what state is a door in? (Spec 257: a window too.)
// ============================================================
//
// One rule for every place that asks: the zone aggregator counting open doors,
// and the tile, card, zone row and sheet drawing the pill and the picto. Spec 257
// reuses it as is for motorised windows, counted on their own. Two
// implementations would come to disagree about a door that says FAULT.
//
// The door's own end-state word wins (a LoRa coop door reports OPEN, CLOSED,
// OPENING, CLOSING, FAULT from its limit switches). Without a word it knows, the
// position decides. Without either, the state is unknown.

export type DoorState = "open" | "closed" | "moving" | "fault" | "unknown";

/** The binding fields the rule reads, shared by the backend and the UI shapes. */
export interface DoorStateBinding {
  alias: string;
  category: string;
  value: unknown;
}

const WORDS: Record<string, DoorState> = {
  OPEN: "open",
  CLOSED: "closed",
  OPENING: "moving",
  CLOSING: "moving",
  FAULT: "fault",
};

export function doorState(bindings: readonly DoorStateBinding[]): DoorState {
  const word = bindings.find((b) => b.alias === "state" && typeof b.value === "string");
  if (word) {
    const known = WORDS[(word.value as string).trim().toUpperCase()];
    if (known) return known;
  }
  const position = bindings.find(
    (b) =>
      (b.category === "shutter_position" || b.alias === "position") && typeof b.value === "number",
  );
  if (position) return (position.value as number) > 0 ? "open" : "closed";
  return "unknown";
}

/**
 * Whether a door counts as open in a zone, and is drawn open: anything not proven
 * closed. A door moving or in fault is not shut, and an unknown one may be open
 * (#1768): it is never shown closed.
 */
export function isDoorOpenForCount(state: DoorState): boolean {
  return state !== "closed";
}

const CONTACT_CLOSED = new Set(["TRUE", "ON", "1", "CLOSED"]);

/**
 * Whether a contact sensor says it is closed (`true` is closed). A contact that
 * never reported, or says a word Sowel does not know, is not proven closed (#1768).
 */
export function isContactClosed(value: unknown): boolean {
  return CONTACT_CLOSED.has(String(value).trim().toUpperCase());
}
