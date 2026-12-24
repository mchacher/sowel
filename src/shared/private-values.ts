import type { DataCategory, EngineEvent } from "./types.js";

// Issue #1528: values the server needs and no client does. A camera address can
// be enough on its own to get the picture, without a password, so it is read by
// the media proxy (spec 133) and never sent out, whatever the role.

/** What a client receives instead of a private value that is set. */
export const PRIVATE_VALUE = "[private]";

const PRIVATE_CATEGORIES: ReadonlySet<DataCategory> = new Set<DataCategory>([
  "camera_snapshot_url",
  "camera_stream_url",
]);

export function isPrivateCategory(category: DataCategory): boolean {
  return PRIVATE_CATEGORIES.has(category);
}

/** An empty value stays as it is: a client can tell « nothing yet » from « kept ». */
export function maskPrivateValue(value: unknown): unknown {
  return value === null || value === undefined || value === "" ? value : PRIVATE_VALUE;
}

/** The same readings, the private ones masked. The originals are left untouched. */
export function maskPrivateReadings<
  T extends { category: DataCategory; defaultCategory?: DataCategory; value: unknown },
>(readings: T[]): T[] {
  return readings.map((r) =>
    // `defaultCategory`: the owner may have given the reading another one (spec 245).
    isPrivateCategory(r.category) || (r.defaultCategory && isPrivateCategory(r.defaultCategory))
      ? { ...r, value: maskPrivateValue(r.value) }
      : r,
  );
}

/** The event as a client may receive it. Only the events marked `private` are copied. */
export function maskPrivateEvent(event: EngineEvent): EngineEvent {
  if (event.type !== "device.data.updated" && event.type !== "equipment.data.changed") return event;
  if (!event.private) return event;
  return {
    ...event,
    value: maskPrivateValue(event.value),
    previous: maskPrivateValue(event.previous),
  };
}
