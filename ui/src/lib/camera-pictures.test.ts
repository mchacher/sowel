import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PICTURE_KEEP_MS,
  forgetCameraPicture,
  forgetCameraPictures,
  keepCameraPicture,
  onCameraPictures,
  readCameraPicture,
} from "./camera-pictures";

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const blob = new Blob(["x"]);

describe("camera pictures (spec 253)", () => {
  const revoked: string[] = [];
  beforeEach(() => {
    let made = 0;
    revoked.length = 0;
    URL.createObjectURL = () => `blob:${++made}`;
    URL.revokeObjectURL = (url) => void revoked.push(url);
  });
  afterEach(forgetCameraPictures);

  it("gives the size asked, else the latest one", () => {
    keepCameraPicture("cam", blob, ago(2_000), 480);
    keepCameraPicture("cam", blob, ago(1_000), 960);
    expect(readCameraPicture("cam", 480)?.url).toBe("blob:1");
    expect(readCameraPicture("cam")?.url).toBe("blob:2");
    expect(readCameraPicture("other")).toBeNull();
  });

  it("prefers another size when it is clearly newer", () => {
    keepCameraPicture("cam", blob, ago(9 * 60_000));
    keepCameraPicture("cam", blob, ago(10_000), 480);
    expect(readCameraPicture("cam")?.url).toBe("blob:2");
  });

  it("frees the former picture once the views have the new one", () => {
    keepCameraPicture("cam", blob, ago(0));
    const seen = vi.fn(() => expect(revoked).toEqual([]));
    const stop = onCameraPictures(seen);
    keepCameraPicture("cam", blob, ago(0));
    stop();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(revoked).toEqual(["blob:1"]);
  });

  it("does not pass an old view for a new one", () => {
    keepCameraPicture("cam", blob, ago(PICTURE_KEEP_MS + 1));
    expect(readCameraPicture("cam")).toBeNull();
  });

  it("forgets a camera turned off, and all of them on sign-out", () => {
    keepCameraPicture("a", blob, ago(0));
    keepCameraPicture("b", blob, ago(0));
    forgetCameraPicture("a");
    expect(readCameraPicture("a")).toBeNull();
    expect(readCameraPicture("b")).not.toBeNull();
    forgetCameraPictures();
    expect(readCameraPicture("b")).toBeNull();
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });
});
