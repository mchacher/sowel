import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraNotifier } from "./camera-notifier.js";
import { EventBus } from "../core/event-bus.js";
import { createLogger } from "../core/logger.js";
import type { CameraNotify } from "../shared/camera-detection.js";

const logger = createLogger("silent").logger;
const MINUTE = 60_000;

describe("CameraNotifier (spec 251)", () => {
  const send = vi.fn(async (_config: unknown, _content: unknown) => {});
  let bus: EventBus;
  let cameras: { id: string; name: string; notify: CameraNotify }[];
  let notifier: CameraNotifier;

  beforeEach(() => {
    vi.useFakeTimers();
    send.mockReset().mockResolvedValue(undefined);
    bus = new EventBus(logger);
    cameras = [
      {
        id: "cam",
        name: "Cam Terrasse",
        notify: { kinds: ["person", "animal"], throttleMs: 5 * MINUTE },
      },
    ];
    notifier = new CameraNotifier(
      bus,
      { getCamerasNotifying: (dataId) => (dataId === "detect" ? cameras : []) },
      { send, testConnection: async () => {} },
      logger,
    );
    notifier.init();
  });
  afterEach(() => {
    notifier.destroy();
    vi.useRealTimers();
  });

  const sees = (value: unknown, dataId = "detect") =>
    bus.emit({
      type: "device.data.updated",
      deviceId: "d",
      deviceName: "d",
      dataId,
      key: "detection",
      value,
      previous: null,
      timestamp: new Date().toISOString(),
    });

  it("tells who was seen, in both languages, and opens the camera", () => {
    sees("human");
    expect(send).toHaveBeenCalledExactlyOnceWith(
      {},
      {
        title: "Cam Terrasse",
        body: "Person detected",
        localized: {
          en: { title: "Cam Terrasse", body: "Person detected" },
          fr: { title: "Cam Terrasse", body: "Personne détectée" },
        },
        url: "/equipments/cam",
      },
    );
  });

  it("keeps to the kinds chosen, and to what is a detection", () => {
    sees("vehicle");
    sees("doorbell");
    sees(true);
    sees("human", "another-data");
    expect(send).not.toHaveBeenCalled();
  });

  it("waits between two of a same kind, not between two kinds", () => {
    sees("human");
    sees("person");
    sees("animal");
    expect(send).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(5 * MINUTE);
    sees("human");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("goes on after a push that failed", async () => {
    send.mockRejectedValueOnce(new Error("push down"));
    sees("human");
    await vi.advanceTimersByTimeAsync(0);
    sees("animal");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("says nothing once stopped", () => {
    notifier.destroy();
    sees("human");
    expect(send).not.toHaveBeenCalled();
  });
});
