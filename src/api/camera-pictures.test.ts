import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { Logger } from "../core/logger.js";
import { CameraPictures, PICTURE_KEEP_MS, PictureRefused } from "./camera-pictures.js";

const URL_A = "https://camera.example.invalid/a.jpg";
const warn = vi.fn();
const logger = { warn } as unknown as Logger;
let served = 0;
const upstream = vi.fn(async (..._: unknown[]) => {
  served++;
  return new Response(new Uint8Array([served]), { headers: { "content-type": "image/jpeg" } });
});

describe("CameraPictures (spec 253)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    served = 0;
    warn.mockReset();
    upstream.mockClear();
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const make = () =>
    new CameraPictures(logger, async (body, width) => Buffer.from([body[0], width / 10]));

  it("reads the camera once for a picture young enough, again for an older one", async () => {
    const pictures = make();
    await pictures.get("a", URL_A, 60_000);
    vi.advanceTimersByTime(20_000);
    expect((await pictures.get("a", URL_A, 60_000)).body[0]).toBe(1);
    expect((await pictures.get("a", URL_A, 5_000)).body[0]).toBe(2);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("reads it again when no age is accepted, even at the same instant", async () => {
    const pictures = make();
    await pictures.get("a", URL_A, 0);
    expect((await pictures.get("a", URL_A, 0)).body[0]).toBe(2);
  });

  it("asks once for two phones at the same time, whatever the size", async () => {
    const pictures = make();
    const [full, small] = await Promise.all([
      pictures.get("a", URL_A, 0),
      pictures.get("a", URL_A, 0, 480),
    ]);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect([...full.body]).toEqual([1]);
    expect([...small.body]).toEqual([1, 48]);
    expect(small.at).toBe(full.at);
  });

  it("keeps cameras and addresses apart", async () => {
    const pictures = make();
    await pictures.get("a", URL_A, 60_000);
    await pictures.get("b", URL_A, 60_000);
    await pictures.get("a", `${URL_A}?new`, 60_000);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it("holds nothing after a minute, nor once forgotten", async () => {
    const pictures = make();
    await pictures.get("a", URL_A, 0);
    vi.advanceTimersByTime(PICTURE_KEEP_MS);
    await pictures.get("a", URL_A, Infinity);
    pictures.forget("a");
    await pictures.get("a", URL_A, Infinity);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it("does not keep a picture read while the monitoring was being turned off", async () => {
    const pictures = make();
    const reading = pictures.get("a", URL_A, 0);
    pictures.forget("a");
    await reading;
    await pictures.get("a", URL_A, Infinity);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("tries again after a refusal", async () => {
    const pictures = make();
    upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(pictures.get("a", URL_A, 60_000)).rejects.toBeInstanceOf(PictureRefused);
    expect((await pictures.get("a", URL_A, 60_000)).body[0]).toBe(1);
  });

  it("sends the full picture when no thumbnail can be made, and says it once", async () => {
    const pictures = new CameraPictures(logger, async () => {
      throw new Error("unsupported CPU");
    });
    for (const maxAge of [0, 0]) {
      expect([...(await pictures.get("a", URL_A, maxAge, 480)).body]).toHaveLength(1);
      vi.advanceTimersByTime(1);
    }
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("makes a real thumbnail, much lighter, and never enlarges", async () => {
    vi.useRealTimers();
    const noise = { type: "gaussian", mean: 128, sigma: 20 } as const;
    const full = await sharp({
      create: { width: 1920, height: 1080, channels: 3, background: "#456", noise },
    })
      .jpeg()
      .toBuffer();
    const tiny = await sharp({
      create: { width: 320, height: 180, channels: 3, background: "#456" },
    })
      .jpeg()
      .toBuffer();
    const pictures = new CameraPictures(logger);
    upstream.mockResolvedValueOnce(new Response(new Uint8Array(full)));
    const small = await pictures.get("a", URL_A, 0, 480);
    expect(await sharp(small.body).metadata()).toMatchObject({ width: 480, height: 270 });
    expect(small.type).toBe("image/jpeg");
    expect(small.body.length).toBeLessThan(full.length / 5);
    upstream.mockResolvedValueOnce(new Response(new Uint8Array(tiny)));
    expect((await sharp((await pictures.get("b", URL_A, 0, 480)).body).metadata()).width).toBe(320);
  });
});
