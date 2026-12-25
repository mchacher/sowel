import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetLastPictures, keepLastPicture, readLastPicture } from "./camera-last-picture";

function fakeCanvas(drawn: number[][]) {
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1920, height: 1080, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: (_: unknown, _x: number, _y: number, w: number, h: number) => drawn.push([w, h]),
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return `data:${this.width}x${this.height}`;
  });
}

describe("camera last picture (spec 248, FR12)", () => {
  beforeEach(() => localStorage.setItem("sowel_access_token", "tok"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("keeps a copy 32 pixels wide, never the picture", async () => {
    const drawn: number[][] = [];
    fakeCanvas(drawn);
    await keepLastPicture("cam", new Blob(["x"]));
    expect(readLastPicture("cam")).toBe("data:32x18");
    expect(drawn[0]).toEqual([960, 540]);
  });

  it("keeps nothing once signed out", async () => {
    fakeCanvas([]);
    const kept = keepLastPicture("cam", new Blob(["x"]));
    localStorage.removeItem("sowel_access_token");
    await kept;
    expect(readLastPicture("cam")).toBeNull();
  });

  it("keeps the former copy when a picture cannot be read", async () => {
    localStorage.setItem("sowel_camera_last_cam", "data:old");
    vi.stubGlobal("createImageBitmap", async () => Promise.reject(new Error("bad")));
    await keepLastPicture("cam", new Blob(["x"]));
    expect(readLastPicture("cam")).toBe("data:old");
  });

  it("forgets the copies, and nothing else", () => {
    localStorage.setItem("sowel_camera_last_cam", "data:old");
    localStorage.setItem("sowel_theme", "dark");
    forgetLastPictures();
    expect(readLastPicture("cam")).toBeNull();
    expect(localStorage.getItem("sowel_theme")).toBe("dark");
  });
});
