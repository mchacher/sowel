/**
 * Spec 261 — what a camera that moves, zooms and keeps saved positions
 * offers, read from its bindings. Pure: no React, no request.
 */

import { CAMERA_MOVES, type CameraMove } from "./camera-contract";

type CameraZoomMove = Extract<CameraMove, `zoom_${string}`>;
export type CameraDirection = Exclude<CameraMove, CameraZoomMove>;

/** The moves that turn the camera, in the order of the contract. */
export const CAMERA_DIRECTIONS = CAMERA_MOVES.filter(
  (m): m is CameraDirection => !m.startsWith("zoom_"),
);

/** The arrows to draw: the four when the list is missing or empty, unknown words ignored. */
export function cameraMoveDirections(enumValues?: readonly string[] | null): CameraDirection[] {
  if (!enumValues || enumValues.length === 0) return [...CAMERA_DIRECTIONS];
  return CAMERA_DIRECTIONS.filter((d) => enumValues.includes(d));
}

/** The camera zooms by itself only when it accepts both ways. */
export function cameraHasOpticalZoom(enumValues?: readonly string[] | null): boolean {
  return !!enumValues && enumValues.includes("zoom_in") && enumValues.includes("zoom_out");
}

export interface CameraPreset {
  id: string;
  name: string;
}

/** The `camera_presets` value read safely: rows without a usable id are skipped. */
export function cameraPresets(value: unknown): CameraPreset[] {
  if (!Array.isArray(value)) return [];
  const presets: CameraPreset[] = [];
  for (const row of value) {
    if (typeof row !== "object" || row === null) continue;
    const { id, name } = row as { id?: unknown; name?: unknown };
    const key = typeof id === "number" && Number.isFinite(id) ? String(id) : id;
    if (typeof key !== "string" || key === "") continue;
    presets.push({ id: key, name: typeof name === "string" ? name.trim() : "" });
  }
  return presets;
}

/** Digital zoom, done in the browser when the camera does not zoom. */
export const DIGITAL_ZOOM_LEVELS = [1, 2, 4] as const;

/** The next level one step in or out; it stays at the ends. */
export function nextZoom(level: number, step: 1 | -1): number {
  const i = DIGITAL_ZOOM_LEVELS.findIndex((l) => l === level);
  const from = i === -1 ? 0 : i;
  const to = Math.min(DIGITAL_ZOOM_LEVELS.length - 1, Math.max(0, from + step));
  return DIGITAL_ZOOM_LEVELS[to];
}

export interface PanOffset {
  /** Fractions of the box's width and height, the picture's centre moved by. */
  x: number;
  y: number;
}

/** The drag offset kept so that a zoomed picture never leaves its box. */
export function clampPan(offset: PanOffset, scale: number): PanOffset {
  const max = scale > 1 ? (scale - 1) / 2 : 0;
  const clamp = (v: number) => Math.min(max, Math.max(-max, v));
  // `+ 0` turns a -0 into 0, so a picture at rest reads as no offset.
  return { x: clamp(offset.x) + 0, y: clamp(offset.y) + 0 };
}

export const PRESET_NAME_MAX = 32;

export function presetNameValid(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= PRESET_NAME_MAX;
}
