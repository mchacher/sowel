import type { EventBus } from "../core/event-bus.js";
import type { Logger } from "../core/logger.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import { detectionKind, isDetectionKind } from "../shared/camera-detection.js";
import type { NotificationChannel } from "./channels/channel.js";
import { wordDetection } from "./detection-words.js";

/**
 * Spec 251: tells the phones of the house what a camera saw, when its page says
 * so. It reads the device behind the camera, so the detection needs no binding,
 * and no line in the notification settings.
 */
export class CameraNotifier {
  private readonly logger: Logger;
  private unsubscribe: (() => void) | null = null;
  /** Last notification, by camera and kind. */
  private readonly lastSent = new Map<string, number>();

  constructor(
    private readonly eventBus: EventBus,
    private readonly equipmentManager: Pick<EquipmentManager, "getCamerasNotifying">,
    private readonly push: NotificationChannel,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "camera-notifier" });
  }

  init(): void {
    this.unsubscribe = this.eventBus.on((event) => {
      if (event.type !== "device.data.updated" || typeof event.value !== "string") return;
      try {
        this.handleDetection(event.dataId, event.value);
      } catch (err) {
        this.logger.error({ err }, "Camera detection not handled");
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private handleDetection(dataId: string, value: string): void {
    const kind = detectionKind(value);
    const words = wordDetection(value);
    if (!isDetectionKind(kind) || !words) return;

    for (const { id, name, notify } of this.equipmentManager.getCamerasNotifying(dataId)) {
      if (!notify.kinds.includes(kind)) continue;
      const key = `${id}:${kind}`;
      const last = this.lastSent.get(key);
      if (last !== undefined && Date.now() - last < notify.throttleMs) continue;
      this.lastSent.set(key, Date.now());

      this.push
        .send(
          {},
          {
            title: name,
            body: words.en,
            localized: {
              en: { title: name, body: words.en },
              fr: { title: name, body: words.fr },
            },
            url: `/equipments/${id}`,
          },
        )
        .then(() => this.logger.info({ equipmentId: id, kind }, "Camera detection notified"))
        .catch((err: unknown) =>
          this.logger.error({ err, equipmentId: id }, "Camera notification failed"),
        );
    }
  }
}
