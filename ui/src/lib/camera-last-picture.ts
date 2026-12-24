/**
 * The last view of a camera, shown blurred while its monitoring is off (spec
 * 248, FR12). Only a copy 32 pixels wide is kept, on this device: enough to
 * tell the place, too small to give the picture back.
 */
const PREFIX = "sowel_camera_last_";
export const LAST_PICTURE_WIDTH = 32;

export function readLastPicture(cameraId: string): string | null {
  try {
    return localStorage.getItem(PREFIX + cameraId);
  } catch {
    return null;
  }
}

export async function keepLastPicture(cameraId: string, picture: Blob): Promise<void> {
  try {
    const small = await shrink(picture);
    // Signed out while it was shrinking, here or in another tab.
    if (!localStorage.getItem("sowel_access_token")) return;
    if (small) localStorage.setItem(PREFIX + cameraId, small);
  } catch {
    // No room, or a picture this browser cannot read: the notice stays grey.
  }
}

/** On sign-out: the next person on this device has no reason to see them. */
export function forgetLastPictures(): void {
  try {
    // Backwards: removing one moves the next ones down.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage refused: nothing was kept.
  }
}

async function shrink(picture: Blob): Promise<string | null> {
  const source = await createImageBitmap(picture);
  let from: ImageBitmap | HTMLCanvasElement = source;
  // By halves: a single step would pick a few pixels instead of averaging them.
  do {
    const width: number = Math.max(LAST_PICTURE_WIDTH, Math.round(from.width / 2));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(1, Math.round((width * source.height) / source.width));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(from, 0, 0, canvas.width, canvas.height);
    from = canvas;
  } while (from.width > LAST_PICTURE_WIDTH);
  source.close();
  return from.toDataURL("image/png");
}
