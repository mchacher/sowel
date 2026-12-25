import { maskPrivateValue } from "../shared/private-values.js";
import type { Logger } from "../core/logger.js";
import type { EventBus } from "../core/event-bus.js";
import type { NotificationPublisherManager } from "./notification-publisher-manager.js";
import type { EquipmentManager } from "../equipments/equipment-manager.js";
import type { ZoneAggregator } from "../zones/zone-aggregator.js";
import type { RecipeManager } from "../recipes/engine/recipe-manager.js";
import type { ZoneAggregatedData } from "../shared/types.js";
import type { NotificationChannel, NotificationContent } from "./channels/channel.js";
import { TelegramChannel } from "./channels/telegram.js";
import { WebPushChannel } from "./channels/web-push.js";
import type { PushSubscriptionManager } from "./push-subscription-manager.js";
import type { VapidKeys } from "./vapid.js";
import { wordDetection } from "./detection-words.js";
import { detectionKind } from "../shared/camera-detection.js";
import {
  ORDER_OUTCOME_ALARM_SOURCE,
  wordOrderOutcomeAlarm,
} from "../equipments/order-outcome-messages.js";

/**
 * Spec 188 O6 — an order-outcome alarm worded in each language, for a channel
 * that knows its recipient's. Only the core's own order-confirmation alarms
 * are keyed this way: a key on any other source is ignored, and so is one the
 * server's catalogue does not hold. The equipment name leads the text, so the
 * source is left out.
 */
function alarmLocalized(
  mark: string,
  event: { source: string; messageKey?: string; messageParams?: Record<string, string | number> },
): NotificationContent["localized"] {
  if (event.source !== ORDER_OUTCOME_ALARM_SOURCE || !event.messageKey) return undefined;
  const en = wordOrderOutcomeAlarm(event.messageKey, event.messageParams, "en");
  const fr = wordOrderOutcomeAlarm(event.messageKey, event.messageParams, "fr");
  if (en === null || fr === null) return undefined;
  return { en: { title: `${mark} ${en}` }, fr: { title: `${mark} ${fr}` } };
}

// ============================================================
// Internal types
// ============================================================

interface MappingRef {
  mappingId: string;
  publisherId: string;
  message: string;
  channelType: string;
  channelConfig: unknown;
  enabled: boolean;
  throttleMs: number;
  // Source triple — needed to re-read the live value on each repeat tick.
  sourceType: "equipment" | "zone" | "recipe";
  sourceId: string;
  sourceKey: string;
  // Spec 128 — re-notify config. repeatMs null = no repeat.
  repeatMs: number | null;
  repeatMax: number | null;
}

/**
 * A value that keeps a repeat "episode" alive (spec 128). Inactive values
 * (false / 0 / null / undefined / "" / "false" / "0") stop the reminders.
 */
export function isActiveValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const s = value.trim().toLowerCase();
    return s !== "" && s !== "false" && s !== "0";
  }
  return true;
}

// ============================================================
// NotificationPublishService
// ============================================================

export class NotificationPublishService {
  private readonly logger: Logger;
  private unsubscribe: (() => void) | null = null;

  /** In-memory lookup index: sourceKey → array of mapping refs */
  private index: Map<string, MappingRef[]> = new Map();

  /** Throttle state: mappingId → last sent timestamp */
  private lastSent: Map<string, number> = new Map();

  /** Spec 250 — last sent timestamp per mapping, source and kind of camera detection */
  private lastDetection: Map<string, number> = new Map();

  /** Last notified value per mapping — used to detect real changes when previous is unknown */
  private lastValue: Map<string, unknown> = new Map();

  /** Dedup: last processed timestamp per recipe/zone instance — prevents burst duplicates */
  private lastEventTs: Map<string, number> = new Map();

  /** Spec 128 — running re-notify timer per mapping */
  private repeatTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();

  /** Spec 128 — reminders already sent in the current episode (excludes initial) */
  private repeatCount: Map<string, number> = new Map();

  /** Spec 128 — mappings currently in an active re-notify episode */
  private activeMappings: Set<string> = new Set();

  /** Channel providers by type */
  private readonly channels: Record<string, NotificationChannel>;

  constructor(
    private readonly eventBus: EventBus,
    private readonly publisherManager: NotificationPublisherManager,
    private readonly equipmentManager: EquipmentManager,
    private readonly zoneAggregator: ZoneAggregator,
    private readonly recipeManager: RecipeManager,
    pushSubscriptionManager: PushSubscriptionManager,
    vapid: VapidKeys,
    logger: Logger,
    /** Spec 188 O6 — a user's language preference, to word a push for them. */
    languageOf?: (userId: string) => "en" | "fr" | undefined,
  ) {
    this.logger = logger.child({ module: "notification-publish-service" });
    this.channels = {
      telegram: new TelegramChannel(),
      "web-push": new WebPushChannel(pushSubscriptionManager, vapid, this.logger, languageOf),
    };
  }

  // ── Lifecycle ────────────────────────────────────────────────

  init(): void {
    this.rebuildIndex();
    this.subscribeToEvents();
    this.logger.info({ mappings: this.index.size }, "Notification publish service initialized");
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.cancelAllRepeats();
  }

  // ── Index management ─────────────────────────────────────────

  private rebuildIndex(): void {
    // Cancel running repeat episodes — resumed below from live values (spec 128).
    this.cancelAllRepeats();
    this.index.clear();

    const publishers = this.publisherManager.getAllWithMappings();
    for (const pub of publishers) {
      for (const mapping of pub.mappings) {
        const key = `${mapping.sourceType}:${mapping.sourceId}:${mapping.sourceKey}`;
        const refs = this.index.get(key) ?? [];
        refs.push({
          mappingId: mapping.id,
          publisherId: pub.id,
          message: mapping.message,
          channelType: pub.channelType,
          channelConfig: pub.channelConfig,
          enabled: pub.enabled,
          throttleMs: mapping.throttleMs,
          sourceType: mapping.sourceType,
          sourceId: mapping.sourceId,
          sourceKey: mapping.sourceKey,
          repeatMs: mapping.repeatMs ?? null,
          repeatMax: mapping.repeatMax ?? null,
        });
        this.index.set(key, refs);
      }
    }

    this.resumeRepeats();
    this.logger.debug({ indexKeys: this.index.size }, "Notification publisher index rebuilt");
  }

  // ── Event handling ───────────────────────────────────────────

  private subscribeToEvents(): void {
    this.unsubscribe = this.eventBus.on((event) => {
      try {
        switch (event.type) {
          case "equipment.data.changed":
            this.handleSourceChanged(
              "equipment",
              event.equipmentId,
              event.alias,
              event.value,
              event.previous,
              event.private,
            );
            break;

          case "zone.data.changed":
            this.handleZoneDataChanged(event.zoneId, event.aggregatedData);
            break;

          case "recipe.instance.state.changed":
            this.handleRecipeStateChanged(event.instanceId);
            break;

          case "notification-publisher.created":
          case "notification-publisher.updated":
          case "notification-publisher.removed":
          case "notification-publisher.mapping.created":
          case "notification-publisher.mapping.removed":
            this.rebuildIndex();
            break;

          case "system.alarm.raised":
            this.sendSystemAlarm(
              `⚠️ ${event.source} : ${event.message}`,
              alarmLocalized("⚠️", event),
            );
            break;

          case "system.alarm.resolved":
            this.sendSystemAlarm(
              `✅ ${event.source} : ${event.message}`,
              alarmLocalized("✅", event),
            );
            break;
        }
      } catch (err) {
        this.logger.error({ err }, "Error in notification publish service event handler");
      }
    });
  }

  private handleZoneDataChanged(zoneId: string, aggregatedData: ZoneAggregatedData): void {
    // Dedup: ignore repeated zone events within 1 second (can fire multiple times per pipeline cycle)
    const dedupKey = `zone:${zoneId}`;
    const now = Date.now();
    const last = this.lastEventTs.get(dedupKey);
    if (last && now - last < 1000) return;
    this.lastEventTs.set(dedupKey, now);

    const entries = Object.entries(aggregatedData) as [keyof ZoneAggregatedData, unknown][];
    for (const [field, value] of entries) {
      this.handleSourceChanged("zone", zoneId, field, value, undefined);
    }
  }

  private handleRecipeStateChanged(instanceId: string): void {
    // Dedup: ignore repeated recipe events within 1 second (can fire multiple times per state change)
    const dedupKey = `recipe:${instanceId}`;
    const now = Date.now();
    const last = this.lastEventTs.get(dedupKey);
    if (last && now - last < 1000) {
      this.logger.debug({ instanceId, gap: now - last }, "Recipe event deduped (burst < 1s)");
      return;
    }
    this.lastEventTs.set(dedupKey, now);

    const state = this.recipeManager.getInstanceState(instanceId);
    this.logger.debug(
      { instanceId, stateKeys: Object.keys(state) },
      "Processing recipe state change",
    );
    for (const [stateKey, value] of Object.entries(state)) {
      this.handleSourceChanged("recipe", instanceId, stateKey, value, undefined);
    }
  }

  private handleSourceChanged(
    sourceType: "equipment" | "zone" | "recipe",
    sourceId: string,
    sourceKey: string,
    value: unknown,
    previous: unknown,
    isPrivate?: true,
  ): void {
    if (value === null || value === undefined) return;

    const key = `${sourceType}:${sourceId}:${sourceKey}`;
    const refs = this.index.get(key);
    if (!refs) return;

    let sent = 0;
    for (const ref of refs) {
      if (!ref.enabled) continue;

      if (typeof value === "string" && this.isDetection(sourceType, sourceId, sourceKey)) {
        if (this.notifyDetection(ref, value)) sent++;
        continue;
      }

      // When previous is unknown (recipe events), fall back to last notified value
      const effectivePrevious =
        previous !== undefined ? previous : this.lastValue.get(ref.mappingId);

      if (ref.repeatMs === null) {
        // No re-notify — existing change-based behaviour.
        if (!this.shouldNotify(ref, value, effectivePrevious)) {
          // A boolean falling edge is silent but must still be tracked:
          // the next rising edge has to compare against `false`, not the
          // stale `true` from the last notification.
          if (typeof value === "boolean") this.lastValue.set(ref.mappingId, value);
          continue;
        }
        this.sendNotification(ref, formatNotificationContent(ref.message, value));
        this.lastSent.set(ref.mappingId, Date.now());
        this.lastValue.set(ref.mappingId, value);
        sent++;
        continue;
      }

      // Re-notify mapping (spec 128) — drive activation / deactivation.
      const active = isActiveValue(value);
      const wasActive = this.activeMappings.has(ref.mappingId);
      if (active && !wasActive) {
        this.activateRepeat(ref, value);
        this.lastSent.set(ref.mappingId, Date.now());
        this.lastValue.set(ref.mappingId, value);
        sent++;
      } else if (active && value !== effectivePrevious) {
        // Value changed but stays active — restart the episode.
        this.sendNotification(ref, formatNotificationContent(ref.message, value));
        this.repeatCount.set(ref.mappingId, 0);
        this.startRepeatTimer(ref);
        this.lastSent.set(ref.mappingId, Date.now());
        this.lastValue.set(ref.mappingId, value);
        sent++;
      } else if (!active && wasActive) {
        // Deactivation — stop reminders, send nothing (silent).
        this.stopRepeat(ref.mappingId);
        this.lastValue.set(ref.mappingId, value);
      }
    }

    if (sent > 0) {
      this.logger.info(
        {
          sourceType,
          sourceId,
          sourceKey,
          value: isPrivate ? maskPrivateValue(value) : value,
          refsCount: refs.length,
          sent,
        },
        "Notifications dispatched",
      );
    }
  }

  // ── Camera detections (spec 250) ─────────────────────────────

  /** A camera detection is an event: `human` after `human` is another visit. */
  private isDetection(sourceType: string, sourceId: string, sourceKey: string): boolean {
    if (sourceType !== "equipment") return false;
    const binding = this.equipmentManager
      .getDataBindingsWithValues(sourceId)
      .find((b) => b.alias === sourceKey);
    return binding?.category === "camera_detection";
  }

  /**
   * Every detection notifies, at most once per throttle for a same kind: a cat
   * must not hide the person who comes a minute later. Reminders (spec 128) do
   * not apply, as nothing ever ends a detection.
   */
  private notifyDetection(ref: MappingRef, value: string): boolean {
    const key = `${ref.mappingId}:${ref.sourceId}:${ref.sourceKey}:${detectionKind(value)}`;
    const last = this.lastDetection.get(key);
    if (last !== undefined && Date.now() - last < ref.throttleMs) return false;
    this.sendNotification(ref, formatDetection(ref.message, value));
    this.lastDetection.set(key, Date.now());
    return true;
  }

  // ── Re-notify / repeat (spec 128) ────────────────────────────

  private activateRepeat(ref: MappingRef, value: unknown): void {
    this.sendNotification(ref, {
      ...formatNotificationContent(ref.message, value),
      tag: ref.mappingId,
    });
    this.activeMappings.add(ref.mappingId);
    this.repeatCount.set(ref.mappingId, 0);
    this.startRepeatTimer(ref);
  }

  private startRepeatTimer(ref: MappingRef): void {
    if (ref.repeatMs === null) return;
    this.clearRepeatTimer(ref.mappingId);
    const timer = setTimeout(() => {
      this.repeatTimers.delete(ref.mappingId);
      this.onRepeatTick(ref);
    }, ref.repeatMs);
    this.repeatTimers.set(ref.mappingId, timer);
  }

  private onRepeatTick(ref: MappingRef): void {
    // Re-read the live value — robust against deactivations that never reached
    // the change dispatch (e.g. a value cleared to null).
    const value = this.resolveCurrentValue(ref.sourceType, ref.sourceId, ref.sourceKey);
    if (!isActiveValue(value)) {
      this.stopRepeat(ref.mappingId);
      return;
    }
    const count = this.repeatCount.get(ref.mappingId) ?? 0;
    if (ref.repeatMax !== null && count >= ref.repeatMax) {
      // Cap reached — stop reminding but stay active until deactivation.
      this.clearRepeatTimer(ref.mappingId);
      return;
    }
    this.sendNotification(ref, {
      ...formatNotificationContent(ref.message, value),
      tag: ref.mappingId,
    });
    this.lastSent.set(ref.mappingId, Date.now());
    this.repeatCount.set(ref.mappingId, count + 1);
    this.startRepeatTimer(ref);
  }

  private clearRepeatTimer(mappingId: string): void {
    const t = this.repeatTimers.get(mappingId);
    if (t) {
      clearTimeout(t);
      this.repeatTimers.delete(mappingId);
    }
  }

  private stopRepeat(mappingId: string): void {
    this.clearRepeatTimer(mappingId);
    this.activeMappings.delete(mappingId);
    this.repeatCount.delete(mappingId);
  }

  private cancelAllRepeats(): void {
    for (const t of this.repeatTimers.values()) clearTimeout(t);
    this.repeatTimers.clear();
    this.activeMappings.clear();
    this.repeatCount.clear();
  }

  /** After a (re)build, resume reminders for repeat mappings whose live value is
   *  already active — without an immediate duplicate send. */
  private resumeRepeats(): void {
    for (const refs of this.index.values()) {
      for (const ref of refs) {
        if (ref.repeatMs === null || !ref.enabled) continue;
        if (this.isDetection(ref.sourceType, ref.sourceId, ref.sourceKey)) continue;
        const value = this.resolveCurrentValue(ref.sourceType, ref.sourceId, ref.sourceKey);
        if (isActiveValue(value)) {
          this.activeMappings.add(ref.mappingId);
          this.repeatCount.set(ref.mappingId, 0);
          this.startRepeatTimer(ref);
        }
      }
    }
  }

  // ── Throttle logic ──────────────────────────────────────────

  private shouldNotify(ref: MappingRef, value: unknown, previous: unknown): boolean {
    // Never notify if value hasn't changed
    if (value === previous) return false;

    // Booleans: notify on activation only. A mapping carries one fixed
    // message, so firing it again on the falling edge sends the same text
    // for the opposite condition (e.g. a recipe alarm bound to "washing
    // machine done" also fired when the alarm cleared at cycle start).
    // Matches the repeat path below, which is already silent on
    // deactivation.
    if (typeof value === "boolean") {
      return value;
    }

    // Discrete string transitions (state enums): notify immediately on
    // change — every transition is meaningful and the message can
    // interpolate the new value.
    if (typeof value === "string") {
      return true;
    }

    // Throttle check for numeric/other types (value has changed, but rate-limit)
    const last = this.lastSent.get(ref.mappingId);
    if (!last) return true;

    const elapsed = Date.now() - last;
    return elapsed >= ref.throttleMs;
  }

  // ── Send notification ───────────────────────────────────────

  private sendNotification(ref: MappingRef, content: NotificationContent): void {
    const channel = this.channels[ref.channelType];
    if (!channel) {
      this.logger.warn({ channelType: ref.channelType }, "Unknown notification channel type");
      return;
    }

    channel.send(ref.channelConfig, content).catch((err) => {
      this.logger.error(
        { err, publisherId: ref.publisherId, channelType: ref.channelType },
        "Notification send failed",
      );
    });
  }

  // ── System alarm notifications ──────────────────────────────

  /**
   * Broadcast an engine alarm to every enabled publisher (spec 143).
   *
   * System alarms carry no user mapping — they are the engine reporting its own
   * failures — so they go out on every channel the user configured. Until spec
   * 143 this only fed the first enabled Telegram publisher, which silently
   * dropped every system alarm on a web-push-only install.
   */
  private sendSystemAlarm(text: string, localized?: NotificationContent["localized"]): void {
    let sent = 0;
    for (const publisher of this.publisherManager.getAllWithMappings()) {
      if (!publisher.enabled) continue;

      const channel = this.channels[publisher.channelType];
      if (!channel) {
        this.logger.warn(
          { channelType: publisher.channelType },
          "Unknown notification channel type for system alarm",
        );
        continue;
      }

      // Each send owns its failure: a dead Telegram bot must not swallow the
      // push that would have reached the user's phone.
      channel
        .send(publisher.channelConfig, { title: text, ...(localized ? { localized } : {}) })
        .catch((err) => {
          this.logger.error(
            { err, publisherId: publisher.id, channelType: publisher.channelType },
            "System alarm notification send failed",
          );
        });
      sent++;
    }

    this.logger.info({ publishers: sent }, "System alarm dispatched");
  }

  // ── Test publish ─────────────────────────────────────────────

  async testChannel(publisherId: string): Promise<void> {
    const publisher = this.publisherManager.getById(publisherId);
    if (!publisher) throw new Error("Publisher not found");

    const channel = this.channels[publisher.channelType];
    if (!channel) throw new Error(`Unknown channel type: ${publisher.channelType}`);

    await channel.testConnection(publisher.channelConfig);
    this.logger.info({ publisherId }, "Notification channel test sent");
  }

  async testPublisher(publisherId: string): Promise<number> {
    const publisher = this.publisherManager.getByIdWithMappings(publisherId);
    if (!publisher) throw new Error("Publisher not found");

    const channel = this.channels[publisher.channelType];
    if (!channel) throw new Error(`Unknown channel type: ${publisher.channelType}`);

    let sent = 0;
    for (const mapping of publisher.mappings) {
      const value = this.resolveCurrentValue(
        mapping.sourceType,
        mapping.sourceId,
        mapping.sourceKey,
      );
      if (value === undefined) continue;

      const content =
        typeof value === "string" &&
        this.isDetection(mapping.sourceType, mapping.sourceId, mapping.sourceKey)
          ? formatDetection(mapping.message, value)
          : formatNotificationContent(mapping.message, value);
      await channel.send(publisher.channelConfig, content);
      sent++;
    }

    this.logger.info({ publisherId, sent }, "Notification test publish completed");
    return sent;
  }

  // ── Resolve current value ──────────────────────────────────

  private resolveCurrentValue(
    sourceType: "equipment" | "zone" | "recipe",
    sourceId: string,
    sourceKey: string,
  ): unknown {
    if (sourceType === "equipment") {
      const bindings = this.equipmentManager.getDataBindingsWithValues(sourceId);
      const binding = bindings.find((b) => b.alias === sourceKey);
      return binding?.value;
    }

    if (sourceType === "zone") {
      const allAggregated = this.zoneAggregator.getAll();
      const zoneData = allAggregated[sourceId];
      if (!zoneData) return undefined;
      return zoneData[sourceKey as keyof ZoneAggregatedData];
    }

    if (sourceType === "recipe") {
      const state = this.recipeManager.getInstanceState(sourceId);
      return state[sourceKey];
    }

    return undefined;
  }
}

// ============================================================
// Helper: format values for human-readable display
// ============================================================

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function formatNotificationContent(message: string, value: unknown): NotificationContent {
  // Booleans / null carry no extra detail: the message stands alone.
  if (typeof value === "boolean" || value === null) return { title: message };
  // Otherwise the message is the heading and the value is the detail line.
  return { title: message, body: formatDisplayValue(value) };
}

function formatDetection(message: string, value: string): NotificationContent {
  const words = wordDetection(value);
  if (!words) return { title: message, body: value };
  return {
    title: message,
    body: words.en,
    localized: {
      en: { title: message, body: words.en },
      fr: { title: message, body: words.fr },
    },
  };
}

function formatDisplayValue(value: unknown): string {
  if (typeof value === "string" && ISO_DATE_RE.test(value)) {
    const d = new Date(value);
    if (!isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, "0");
      const min = String(d.getMinutes()).padStart(2, "0");
      return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
    }
  }
  return String(value);
}
