/**
 * The pictures of the cameras while the app is open (spec 253): a page opened
 * again shows them at once, whichever view read them. In memory only: nothing sharp is ever written on the device.
 */
export interface CameraPicture {
  url: string;
  takenAt: string;
}

/** Past this, an old view passes for a new one: the blurred copy is more honest. */
export const PICTURE_KEEP_MS = 10 * 60_000;

/** Longer than the refresh of any view, so two views open together keep their own size. */
const CLEARLY_NEWER_MS = 60_000;

/** Camera, then width asked (0: as the camera sends it). */
const kept = new Map<string, Map<number, CameraPicture>>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const isOld = (picture: CameraPicture) =>
  Date.now() - Date.parse(picture.takenAt) > PICTURE_KEEP_MS;

export function onCameraPictures(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The picture in this width, unless another one is clearly newer. */
export function readCameraPicture(cameraId: string, width = 0): CameraPicture | null {
  const sizes = kept.get(cameraId);
  const own = sizes?.get(width);
  const [latest] = [...(sizes?.values() ?? [])].sort((a, b) => b.takenAt.localeCompare(a.takenAt));
  if (!latest || isOld(latest)) return null;
  const late = own ? Date.parse(latest.takenAt) - Date.parse(own.takenAt) : Infinity;
  return own && late <= CLEARLY_NEWER_MS ? own : latest;
}

export function keepCameraPicture(
  cameraId: string,
  picture: Blob,
  takenAt: string,
  width = 0,
): void {
  const sizes = kept.get(cameraId) ?? new Map<number, CameraPicture>();
  const before = sizes.get(width);
  sizes.set(width, { url: URL.createObjectURL(picture), takenAt });
  kept.set(cameraId, sizes);
  tell();
  // Once every view has moved to the new one.
  if (before) URL.revokeObjectURL(before.url);
}

/** Its monitoring was turned off: the view from before must not come back, sharp. */
export function forgetCameraPicture(cameraId: string): void {
  const sizes = kept.get(cameraId);
  if (!sizes) return;
  kept.delete(cameraId);
  tell();
  for (const { url } of sizes.values()) URL.revokeObjectURL(url);
}

/** On sign-out. */
export function forgetCameraPictures(): void {
  for (const id of [...kept.keys()]) forgetCameraPicture(id);
}
