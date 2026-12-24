import type { Logger } from "../core/logger.js";

/** The widths a thumbnail is served in: a tile, and a card as wide as a phone. */
export const PICTURE_WIDTHS = [480, 960] as const;
export type PictureWidth = (typeof PICTURE_WIDTHS)[number];

/** A picture is kept this long at most: nobody watching, nothing in memory. */
export const PICTURE_KEEP_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

export interface Picture {
  type: string;
  body: Buffer;
  /** When Sowel read it from the camera. */
  at: number;
}

interface Kept extends Picture {
  url: string;
  small: Map<PictureWidth, Promise<Picture>>;
}

/** What the camera answered, when it is not a picture. */
export class PictureRefused extends Error {
  constructor(readonly status: number) {
    super(`Upstream returned ${status}`);
  }
}

type Shrink = (body: Buffer, width: number) => Promise<Buffer>;

/**
 * Spec 253: the last picture of each camera, in memory only. Two phones opening
 * the same page ask the camera once, and a thumbnail is not a full HD picture.
 */
export class CameraPictures {
  private kept = new Map<string, Kept>();
  private asked = new Map<string, { url: string; picture: Promise<Kept> }>();
  private expiry = new Map<string, ReturnType<typeof setTimeout>>();
  private warned = false;

  constructor(
    private readonly logger: Logger,
    private readonly shrink: Shrink = shrinkWithSharp,
  ) {}

  /** The picture of a camera, read again when the one kept is older than `maxAgeMs`. */
  async get(id: string, url: string, maxAgeMs: number, width?: PictureWidth): Promise<Picture> {
    const kept = this.kept.get(id);
    const usable = kept && kept.url === url && Date.now() - kept.at <= maxAgeMs;
    const picture = usable ? kept : await this.read(id, url);
    return width ? this.small(id, picture, width) : picture;
  }

  /** Monitoring was turned off: what was seen before must not be served again. */
  forget(id: string): void {
    this.kept.delete(id);
    // A read under way still answers who asked for it, and is not kept.
    this.asked.delete(id);
    clearTimeout(this.expiry.get(id));
    this.expiry.delete(id);
  }

  clear(): void {
    for (const id of [...this.kept.keys(), ...this.asked.keys()]) this.forget(id);
  }

  private read(id: string, url: string): Promise<Kept> {
    const under = this.asked.get(id);
    if (under?.url === url) return under.picture;

    const asked = { url, picture: this.fetch(url) };
    this.asked.set(id, asked);
    asked.picture.then(
      (picture) => {
        if (this.asked.get(id) !== asked) return;
        this.asked.delete(id);
        this.keep(id, picture);
      },
      () => {
        if (this.asked.get(id) === asked) this.asked.delete(id);
      },
    );
    return asked.picture;
  }

  private async fetch(url: string): Promise<Kept> {
    const answer = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!answer.ok || !answer.body) throw new PictureRefused(answer.status);
    return {
      url,
      type: answer.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream",
      body: Buffer.from(await answer.arrayBuffer()),
      at: Date.now(),
      small: new Map(),
    };
  }

  private keep(id: string, picture: Kept): void {
    this.kept.set(id, picture);
    clearTimeout(this.expiry.get(id));
    const timer = setTimeout(() => this.forget(id), PICTURE_KEEP_MS);
    timer.unref();
    this.expiry.set(id, timer);
  }

  private small(id: string, picture: Kept, width: PictureWidth): Promise<Picture> {
    const sizes = picture.small;
    let small = sizes.get(width);
    if (!small) {
      small = this.shrink(picture.body, width).then(
        (body) => ({ type: "image/jpeg", body, at: picture.at }),
        (err: unknown) => {
          // A processor or a format the library does not support: slower, not broken.
          // Said once: it would come back at every picture.
          if (!this.warned) {
            this.warned = true;
            this.logger.warn(
              { err, equipmentId: id },
              "Camera thumbnails not made, full pictures sent",
            );
          }
          return picture;
        },
      );
      sizes.set(width, small);
    }
    return small;
  }
}

/** Loaded at the first thumbnail: it refuses some old processors, which must not stop Sowel. */
async function shrinkWithSharp(body: Buffer, width: number): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return sharp(body)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .jpeg({ quality: 75 })
    .toBuffer();
}
