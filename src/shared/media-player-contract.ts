/**
 * Spec 256 — what a media player is: a TV, an AV receiver, any brand.
 *
 * Every point is identified by its CATEGORY, never by a maker's key: a plugin
 * publishes these categories and translates its protocol to them. All are
 * optional: a device declares what it has.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import type { DataCategory, OrderCategory } from "./types.js";

/**
 * The keys of a `media_key` order. The device declares in `enumValues` those it
 * supports. A closed list: it grows when a plugin needs one more.
 */
export const MEDIA_KEYS = [
  "up",
  "down",
  "left",
  "right",
  "ok",
  "back",
  "home",
  "play",
  "pause",
  "rewind",
  "fast_forward",
  "channel_up",
  "channel_down",
  "volume_up",
  "volume_down",
  "digit_0",
  "digit_1",
  "digit_2",
  "digit_3",
  "digit_4",
  "digit_5",
  "digit_6",
  "digit_7",
  "digit_8",
  "digit_9",
] as const;
export type MediaKey = (typeof MEDIA_KEYS)[number];

/** Category → contract alias, for data and orders (their names never overlap). */
export const MEDIA_PLAYER_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  on_off_state: "state",
  power: "power",
  energy: "energy",
  media_input: "input_source",
  media_volume: "volume",
  media_mute: "mute",
  media_channel: "channel",
  toggle_power: "state",
  set_input: "input_source",
  set_volume: "volume",
  toggle_mute: "mute",
  media_key: "key",
};

/**
 * What gets bound on a media player, from the UI and from the API alike. Not
 * the relay reading of a plug beside it: `state` is the player's own.
 */
export const MEDIA_PLAYER_DATA_CATEGORIES: readonly DataCategory[] = [
  "on_off_state",
  "power",
  "energy",
  "media_input",
  "media_volume",
  "media_mute",
  "media_channel",
  "generic",
];

/** Orders that need more than an on/off button: they give the player a panel. */
const PANEL_ORDER_CATEGORIES: readonly OrderCategory[] = [
  "set_input",
  "set_volume",
  "toggle_mute",
  "media_key",
];

/** The orders bound on a media player, from the UI and from the API alike. */
export const MEDIA_PLAYER_ORDER_CATEGORIES: readonly OrderCategory[] = [
  "toggle_power",
  ...PANEL_ORDER_CATEGORIES,
];

/** Alias of on/off, reading and order, as on any equipment. */
export const MEDIA_PLAYER_STATE_ALIAS = "state";

/** The contract alias of a point, `undefined` for one the contract does not name. */
export function mediaPlayerAlias(category: string): string | undefined {
  return MEDIA_PLAYER_CATEGORY_ALIASES[category];
}

interface Point {
  category?: string | null;
  type?: string | null;
}

/** Whether a device reports or takes something only a media player has. */
export function isMediaPlayerDevice(data: readonly Point[], orders: readonly Point[]): boolean {
  return data.some((d) => d.category?.startsWith("media_")) || mediaPlayerHasPanel(orders);
}

/** Whether the player has more to show than its on/off button. */
export function mediaPlayerHasPanel(
  orderBindings: readonly { category?: string | null }[],
): boolean {
  return orderBindings.some((o) => PANEL_ORDER_CATEGORIES.some((c) => c === o.category));
}

/**
 * The binding that says whether the player is on, whatever its alias. Never a
 * `state` that means something else (« playing »), nor the relay of a plug
 * bound beside the player (before spec 256, the API bound it too).
 */
export function mediaPlayerOnBinding<T extends { category?: string | null; deviceId?: string }>(
  bindings: readonly T[],
): T | undefined {
  const onOff = bindings.filter((b) => b.category === "on_off_state");
  if (onOff.length < 2) return onOff[0];
  const players = new Set(
    bindings.filter((b) => b.category?.startsWith("media_")).map((b) => b.deviceId),
  );
  return onOff.find((b) => players.has(b.deviceId)) ?? onOff[0];
}
