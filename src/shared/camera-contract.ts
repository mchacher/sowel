/**
 * Spec 261 — what a camera that moves, zooms and keeps saved positions takes.
 *
 * Every point is identified by its CATEGORY, never by a maker's key: a plugin
 * publishes these categories and translates its protocol to them.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import type { OrderCategory } from "./types.js";

/**
 * The values of a `move_camera` order, one small step each. The device declares
 * in `enumValues` those it takes. A closed list.
 */
export const CAMERA_MOVES = ["up", "down", "left", "right", "zoom_in", "zoom_out"] as const;
export type CameraMove = (typeof CAMERA_MOVES)[number];

/** The orders on saved positions: their value is an id or a name, never a state. */
export const CAMERA_PRESET_ORDER_CATEGORIES: ReadonlySet<OrderCategory> = new Set([
  "go_to_camera_preset",
  "save_camera_preset",
  "delete_camera_preset",
]);
