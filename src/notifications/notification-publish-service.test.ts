import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Observe channel sends by mocking the channel modules.
const telegramSend = vi.fn().mockResolvedValue(undefined);
vi.mock("./channels/telegram.js", () => ({
  TelegramChannel: class {
    send = telegramSend;
    testConnection = vi.fn();
  },
}));
const webPushSend = vi.fn().mockResolvedValue(undefined);
vi.mock("./channels/web-push.js", () => ({
  WebPushChannel: class {
    send = webPushSend;
    testConnection = vi.fn();
  },
}));

import { NotificationPublishService, isActiveValue } from "./notification-publish-service.js";
import { createLogger } from "../core/logger.js";
import type { EngineEvent, ZoneAggregatedData } from "../shared/types.js";

const logger = createLogger("silent").logger;

describe("isActiveValue", () => {
  it("treats true / non-zero / meaningful strings / timestamps as active", () => {
    for (const v of [true, 1, -3, "open", "true", "2026-07-04T21:00:00.000Z"]) {
      expect(isActiveValue(v)).toBe(true);
    }
  });
  it("treats false / 0 / null / empty / 'false' / '0' as inactive", () => {
    for (const v of [false, 0, null, undefined, "", "  ", "false", "FALSE", "0"]) {
      expect(isActiveValue(v)).toBe(false);
    }
  });
});

// ── Repeat lifecycle harness ─────────────────────────────────

const INSTANCE = "inst-1";
const ZONE = "zone-1";

function makeService(mapping: {
  /** The instance above, or a zone. */
  sourceType?: "recipe" | "zone";
  sourceKey: string;
  repeatMs?: number | null;
  repeatMax?: number | null;
  throttleMs?: number;
}) {
  const state: Record<string, unknown> = { alarm: false, alarmSince: null };
  let handler: ((e: EngineEvent) => void) | null = null;

  const publisher = {
    id: "pub-1",
    name: "Test",
    channelType: "telegram",
    channelConfig: { botToken: "t", chatId: "c" },
    enabled: true,
    mappings: [
      {
        id: "map-1",
        publisherId: "pub-1",
        message: "Alarm",
        sourceType: mapping.sourceType ?? "recipe",
        sourceId: mapping.sourceType === "zone" ? ZONE : INSTANCE,
        sourceKey: mapping.sourceKey,
        throttleMs: mapping.throttleMs ?? 300_000,
        repeatMs: mapping.repeatMs ?? null,
        repeatMax: mapping.repeatMax ?? null,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };

  const deps = [
    { on: (h: (e: EngineEvent) => void) => ((handler = h), () => {}) }, // eventBus
    {
      getAllWithMappings: () => [publisher],
      getById: () => publisher,
      getByIdWithMappings: () => publisher,
    }, // publisherManager
    { getDataBindingsWithValues: () => [] }, // equipmentManager
    { getAll: () => ({}) }, // zoneAggregator
    { getInstanceState: () => ({ ...state }) }, // recipeManager
    {}, // pushSubscriptionManager
    { publicKey: "p", privateKey: "k", subject: "mailto:a@b.c" }, // vapid
    logger,
  ] as unknown as ConstructorParameters<typeof NotificationPublishService>;

  const svc = new NotificationPublishService(...deps);
  svc.init();

  return {
    svc,
    setState(key: string, value: unknown) {
      state[key] = value;
    },
    fire() {
      handler?.({ type: "recipe.instance.state.changed", instanceId: INSTANCE, recipeId: "r" });
    },
    zoneChanges(aggregatedData: Partial<ZoneAggregatedData>) {
      handler?.({
        type: "zone.data.changed",
        zoneId: ZONE,
        aggregatedData: aggregatedData as ZoneAggregatedData,
      });
    },
  };
}

describe("re-notify lifecycle (spec 128)", () => {
  beforeEach(() => {
    telegramSend.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-04T10:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("forever: initial send + a reminder every repeatMs, silent stop on deactivation", () => {
    const h = makeService({ sourceKey: "alarm", repeatMs: 1000 });

    h.setState("alarm", true);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1); // activation

    vi.advanceTimersByTime(1000);
    expect(telegramSend).toHaveBeenCalledTimes(2); // reminder 1
    vi.advanceTimersByTime(1000);
    expect(telegramSend).toHaveBeenCalledTimes(3); // reminder 2
    // On a phone each one takes the place of the one before.
    expect(new Set(telegramSend.mock.calls.map(([, c]) => (c as { tag?: string }).tag)).size).toBe(
      1,
    );
    expect(telegramSend.mock.calls[0][1]).toHaveProperty("tag");

    h.setState("alarm", false);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(3); // deactivation is silent

    vi.advanceTimersByTime(5000);
    expect(telegramSend).toHaveBeenCalledTimes(3); // timer stopped
    h.svc.destroy();
  });

  it("limited: initial + at most N reminders, then silent while still active", () => {
    const h = makeService({ sourceKey: "alarm", repeatMs: 1000, repeatMax: 2 });
    h.setState("alarm", true);
    h.fire();
    vi.advanceTimersByTime(1000); // reminder 1
    vi.advanceTimersByTime(1000); // reminder 2
    vi.advanceTimersByTime(1000); // cap reached → no send
    vi.advanceTimersByTime(3000);
    expect(telegramSend).toHaveBeenCalledTimes(3); // initial + 2 reminders
    h.svc.destroy();
  });

  it("timer re-check stops when the value clears to null without an event", () => {
    const h = makeService({ sourceKey: "alarmSince", repeatMs: 1000 });
    h.setState("alarmSince", "2026-07-04T10:00:00.000Z");
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1);

    // Cleared to null — the change dispatch ignores null, but the next tick re-reads it.
    h.setState("alarmSince", null);
    vi.advanceTimersByTime(1000);
    expect(telegramSend).toHaveBeenCalledTimes(1); // tick saw null → stopped, no send
    vi.advanceTimersByTime(3000);
    expect(telegramSend).toHaveBeenCalledTimes(1);
    h.svc.destroy();
  });

  it("mode none (no repeatMs): notifies on change, never repeats", () => {
    const h = makeService({ sourceKey: "alarm" });
    h.setState("alarm", true);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(600_000);
    expect(telegramSend).toHaveBeenCalledTimes(1); // no reminders
    h.svc.destroy();
  });
});

describe("boolean simple mappings notify on activation only", () => {
  beforeEach(() => {
    telegramSend.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T10:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("does not notify when a boolean clears (washing-machine start regression)", () => {
    const h = makeService({ sourceKey: "alarm" });

    // End of cycle: alarm raises → one notification.
    h.setState("alarm", true);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1);

    // Start of next cycle: alarm clears → must stay silent (this used to
    // re-send the same "done" message on the falling edge).
    vi.advanceTimersByTime(2000);
    h.setState("alarm", false);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1);

    // Next end of cycle: raises again → notifies again.
    vi.advanceTimersByTime(2000);
    h.setState("alarm", true);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(2);
    h.svc.destroy();
  });

  it("stays silent when the first observed boolean value is false", () => {
    const h = makeService({ sourceKey: "alarm" });
    h.setState("alarm", false);
    h.fire();
    expect(telegramSend).not.toHaveBeenCalled();
    h.svc.destroy();
  });

  it("string transitions still notify on every change", () => {
    const h = makeService({ sourceKey: "status" });
    h.setState("status", "running");
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    h.setState("status", "done");
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(2);
    h.svc.destroy();
  });
});

describe("events of the same source close together (#1709)", () => {
  beforeEach(() => {
    telegramSend.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T10:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("notifies the smoke that comes just after a temperature in the same zone", () => {
    const h = makeService({ sourceType: "zone", sourceKey: "smoke" });
    h.zoneChanges({ temperature: 20, smoke: false });
    vi.advanceTimersByTime(400);
    h.zoneChanges({ temperature: 20, smoke: true });
    expect(telegramSend).toHaveBeenCalledTimes(1);
    h.svc.destroy();
  });

  it("notifies a recipe alarm that comes back half a second after it cleared", () => {
    const h = makeService({ sourceKey: "alarm" });
    h.setState("alarm", true);
    h.fire();
    vi.advanceTimersByTime(60_000);
    h.setState("alarm", false);
    h.fire();
    vi.advanceTimersByTime(500);
    h.setState("alarm", true);
    h.fire();
    expect(telegramSend).toHaveBeenCalledTimes(2);
    h.svc.destroy();
  });

  it("stops the reminders of an alarm that clears at once", () => {
    const h = makeService({ sourceKey: "alarm", repeatMs: 60_000 });
    h.setState("alarm", true);
    h.fire();
    vi.advanceTimersByTime(300);
    h.setState("alarm", false);
    h.fire();
    vi.advanceTimersByTime(300);
    h.setState("alarm", true);
    h.fire();
    // Two alarms: the second is not taken for the first one going on.
    expect(telegramSend).toHaveBeenCalledTimes(2);
    h.svc.destroy();
  });

  it("keeps the throttle of a number with reminders, within a second or not", () => {
    const h = makeService({
      sourceType: "zone",
      sourceKey: "lightsOn",
      repeatMs: 3_600_000,
      throttleMs: 300_000,
    });
    for (const lightsOn of [5, 4, 3]) {
      h.zoneChanges({ lightsOn });
      vi.advanceTimersByTime(50);
    }
    vi.advanceTimersByTime(2000);
    h.zoneChanges({ lightsOn: 2 });
    expect(telegramSend).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300_000);
    h.zoneChanges({ lightsOn: 1 });
    expect(telegramSend).toHaveBeenCalledTimes(2);
    h.svc.destroy();
  });

  it("sends one notification for events that repeat the same value", () => {
    const zone = makeService({ sourceType: "zone", sourceKey: "smoke" });
    for (let i = 0; i < 5; i++) {
      zone.zoneChanges({ temperature: 20 + i, smoke: true });
      vi.advanceTimersByTime(100);
    }
    expect(telegramSend).toHaveBeenCalledTimes(1);
    zone.svc.destroy();

    telegramSend.mockClear();
    // The three writes the former one-second filter was added for.
    const recipe = makeService({ sourceKey: "alarm" });
    recipe.setState("alarm", true);
    recipe.fire();
    recipe.setState("alarmCount", 1);
    recipe.fire();
    recipe.setState("alarmSince", "2026-12-29T10:00:00.000Z");
    recipe.fire();
    expect(telegramSend).toHaveBeenCalledTimes(1);
    recipe.svc.destroy();
  });
});

// ── System alarm broadcast (spec 143) ────────────────────────

interface PublisherSpec {
  id: string;
  channelType: string;
  enabled: boolean;
}

/** A service wired to publishers with no mapping — system alarms need none. */
function makeAlarmService(publishers: PublisherSpec[]) {
  let handler: ((e: EngineEvent) => void) | null = null;
  const rows = publishers.map((p) => ({
    ...p,
    name: p.id,
    channelConfig: { botToken: "t", chatId: "c" },
    mappings: [],
  }));

  const deps = [
    { on: (h: (e: EngineEvent) => void) => ((handler = h), () => {}) }, // eventBus
    { getAllWithMappings: () => rows, getById: () => rows[0], getByIdWithMappings: () => rows[0] },
    { getDataBindingsWithValues: () => [] }, // equipmentManager
    { getAll: () => ({}) }, // zoneAggregator
    { getInstanceState: () => ({}) }, // recipeManager
    {}, // pushSubscriptionManager
    { publicKey: "p", privateKey: "k", subject: "mailto:a@b.c" }, // vapid
    logger,
  ] as unknown as ConstructorParameters<typeof NotificationPublishService>;

  const svc = new NotificationPublishService(...deps);
  svc.init();

  return {
    svc,
    raise() {
      handler?.({
        type: "system.alarm.raised",
        alarmId: "battery-low:dd-1",
        level: "warning",
        source: "Capteur porte",
        message: "Low battery: 12%",
      });
    },
    emit(event: EngineEvent) {
      handler?.(event);
    },
  };
}

describe("system alarm broadcast (spec 143)", () => {
  beforeEach(() => {
    telegramSend.mockClear();
    webPushSend.mockClear();
    telegramSend.mockResolvedValue(undefined);
  });

  it("sends to every enabled publisher, whatever the channel", () => {
    const h = makeAlarmService([
      { id: "pub-tg", channelType: "telegram", enabled: true },
      { id: "pub-wp", channelType: "web-push", enabled: true },
    ]);
    h.raise();

    expect(telegramSend).toHaveBeenCalledTimes(1);
    expect(webPushSend).toHaveBeenCalledTimes(1);
    expect(webPushSend.mock.calls[0][1]).toEqual({ title: "⚠️ Capteur porte : Low battery: 12%" });
    h.svc.destroy();
  });

  it("words an order-outcome alarm per language for the push (spec 188 O6)", () => {
    const h = makeAlarmService([
      { id: "pub-tg", channelType: "telegram", enabled: true },
      { id: "pub-wp", channelType: "web-push", enabled: true },
    ]);
    h.emit({
      type: "system.alarm.raised",
      alarmId: "order-unconfirmed:eq-1:command",
      level: "warning",
      source: "order-confirmation",
      message: "Portail: still open after the command, lost or stopped on the way",
      messageKey: "alarms.orderOutcome.unconfirmedStillOpen",
      messageParams: { equipment: "Portail" },
    });
    expect(webPushSend.mock.calls[0][1]).toEqual({
      title:
        "⚠️ order-confirmation : Portail: still open after the command, lost or stopped on the way",
      localized: {
        en: { title: "⚠️ Portail: still open after the command, lost or stopped on the way" },
        fr: {
          title: "⚠️ Portail\u202f: toujours ouvert après la commande, perdue ou arrêtée en route",
        },
      },
    });
    h.emit({
      type: "system.alarm.resolved",
      alarmId: "order-unconfirmed:eq-1:command",
      source: "order-confirmation",
      message: "Portail: the expected state arrived after all",
      messageKey: "alarms.orderOutcome.recovered",
      messageParams: { equipment: "Portail" },
    });
    expect(webPushSend.mock.calls[1][1]).toMatchObject({
      localized: { fr: { title: "✅ Portail\u202f: l'état attendu est finalement arrivé" } },
    });
    h.svc.destroy();
  });

  it("ignores a message key from any other source (a plugin's alarm)", () => {
    const h = makeAlarmService([{ id: "pub-wp", channelType: "web-push", enabled: true }]);
    h.emit({
      type: "system.alarm.raised",
      alarmId: "plugin:x",
      level: "warning",
      source: "some-plugin",
      message: "Something",
      messageKey: "alarms.orderOutcome.fault",
      messageParams: { equipment: "Portail" },
    });
    expect(webPushSend.mock.calls[0][1]).toEqual({ title: "⚠️ some-plugin : Something" });
    h.svc.destroy();
  });

  it("reaches a web-push-only install (no Telegram publisher)", () => {
    const h = makeAlarmService([{ id: "pub-wp", channelType: "web-push", enabled: true }]);
    h.raise();

    expect(webPushSend).toHaveBeenCalledTimes(1);
    expect(telegramSend).not.toHaveBeenCalled();
    h.svc.destroy();
  });

  it("skips disabled publishers", () => {
    const h = makeAlarmService([
      { id: "pub-tg", channelType: "telegram", enabled: false },
      { id: "pub-wp", channelType: "web-push", enabled: true },
    ]);
    h.raise();

    expect(telegramSend).not.toHaveBeenCalled();
    expect(webPushSend).toHaveBeenCalledTimes(1);
    h.svc.destroy();
  });

  it("a failing channel does not stop the others", () => {
    telegramSend.mockRejectedValueOnce(new Error("bot token revoked"));
    const h = makeAlarmService([
      { id: "pub-tg", channelType: "telegram", enabled: true },
      { id: "pub-wp", channelType: "web-push", enabled: true },
    ]);
    h.raise();

    expect(telegramSend).toHaveBeenCalledTimes(1);
    expect(webPushSend).toHaveBeenCalledTimes(1);
    h.svc.destroy();
  });
});

// Issue #1528: the logs are readable through the API.
it("does not write a private value in the logs", () => {
  const info = vi.fn();
  const quiet = { info, debug: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn() };
  let handler: ((e: EngineEvent) => void) | null = null;
  const publisher = {
    id: "pub-1",
    name: "Test",
    channelType: "telegram",
    channelConfig: { botToken: "t", chatId: "c" },
    enabled: true,
    mappings: [
      {
        id: "map-1",
        publisherId: "pub-1",
        message: "Camera",
        sourceType: "equipment",
        sourceId: "cam",
        sourceKey: "picture",
        throttleMs: 0,
        repeatMs: null,
        repeatMax: null,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
  const svc = new NotificationPublishService(
    ...([
      { on: (h: (e: EngineEvent) => void) => ((handler = h), () => {}) },
      { getAllWithMappings: () => [publisher], getById: () => publisher },
      { getDataBindingsWithValues: () => [] },
      { getAll: () => ({}) },
      { getInstanceState: () => ({}) },
      {},
      { publicKey: "p", privateKey: "k", subject: "mailto:a@b.c" },
      { ...quiet, child: () => quiet },
    ] as unknown as ConstructorParameters<typeof NotificationPublishService>),
  );
  svc.init();
  handler!({
    type: "equipment.data.changed",
    equipmentId: "cam",
    alias: "picture",
    value: "https://relay.example.invalid/abc",
    previous: null,
    private: true,
  });
  svc.destroy();
  const dispatched = info.mock.calls.find((c) => c[1] === "Notifications dispatched");
  expect(dispatched?.[0]).toMatchObject({ value: "[private]" });
  expect(JSON.stringify(info.mock.calls)).not.toContain("relay.example.invalid");
});

describe("camera detections (spec 250)", () => {
  const MINUTE = 60_000;

  beforeEach(() => {
    telegramSend.mockClear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T18:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  function camera(mapping: { throttleMs?: number; repeatMs?: number } = {}, category?: string) {
    let handler: ((e: EngineEvent) => void) | null = null;
    let current = "animal";
    const publisher = {
      id: "pub-1",
      name: "Test",
      channelType: "telegram",
      channelConfig: { botToken: "t", chatId: "c" },
      enabled: true,
      mappings: [
        {
          id: "map-1",
          publisherId: "pub-1",
          message: "Cam Terrasse",
          sourceType: "equipment",
          sourceId: "cam",
          sourceKey: "detection",
          throttleMs: mapping.throttleMs ?? 5 * MINUTE,
          repeatMs: mapping.repeatMs ?? null,
          repeatMax: null,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };
    const svc = new NotificationPublishService(
      ...([
        { on: (h: (e: EngineEvent) => void) => ((handler = h), () => {}) },
        {
          getAllWithMappings: () => [publisher],
          getById: () => publisher,
          getByIdWithMappings: () => publisher,
        },
        {
          getDataBindingsWithValues: () => [
            { alias: "detection", category: category ?? "camera_detection", value: current },
          ],
        },
        { getAll: () => ({}) },
        { getInstanceState: () => ({}) },
        {},
        { publicKey: "p", privateKey: "k", subject: "mailto:a@b.c" },
        logger,
      ] as unknown as ConstructorParameters<typeof NotificationPublishService>),
    );
    svc.init();
    const sees = (value: string) => {
      const previous = current;
      current = value;
      handler!({
        type: "equipment.data.changed",
        equipmentId: "cam",
        alias: "detection",
        value,
        previous,
      });
    };
    return { svc, sees };
  }
  const bodies = () => telegramSend.mock.calls.map((c) => (c[1] as { body?: string }).body);

  it("notifies the same kind again once the throttle is over", () => {
    const { sees } = camera();
    sees("human");
    vi.advanceTimersByTime(4 * MINUTE);
    sees("human");
    expect(bodies()).toEqual(["Person detected"]);
    vi.advanceTimersByTime(MINUTE);
    sees("human");
    expect(bodies()).toEqual(["Person detected", "Person detected"]);
  });

  it("does not let one kind hide another, nor repeat one of them", () => {
    const { sees } = camera();
    for (const kind of ["animal", "human", "animal", "person", "vehicle"]) sees(kind);
    expect(bodies()).toEqual(["Animal detected", "Person detected", "Vehicle detected"]);
  });

  it("notifies every one without a throttle", () => {
    const { sees } = camera({ throttleMs: 0 });
    sees("human");
    sees("human");
    expect(bodies()).toHaveLength(2);
  });

  it("words it in each language, and sends an unknown kind as it came", () => {
    const { sees } = camera();
    sees("human");
    expect(telegramSend.mock.calls[0][1]).toEqual({
      title: "Cam Terrasse",
      body: "Person detected",
      localized: {
        en: { title: "Cam Terrasse", body: "Person detected" },
        fr: { title: "Cam Terrasse", body: "Personne détectée" },
      },
    });
    sees("constructor");
    expect(telegramSend.mock.calls[1][1]).toEqual({ title: "Cam Terrasse", body: "constructor" });
  });

  it("sends no reminder: nothing ends a detection", () => {
    const { sees } = camera({ repeatMs: MINUTE });
    vi.advanceTimersByTime(10 * MINUTE);
    expect(bodies()).toEqual([]);
    sees("human");
    vi.advanceTimersByTime(10 * MINUTE);
    expect(bodies()).toEqual(["Person detected"]);
  });

  it("words the test notification too", async () => {
    const { svc } = camera();
    await svc.testPublisher("pub-1");
    expect(bodies()).toEqual(["Animal detected"]);
  });

  it("leaves any other text as it was: a repeated value stays silent", () => {
    const { sees } = camera({}, "appliance_state");
    sees("running");
    sees("running");
    expect(bodies()).toEqual(["running"]);
  });
});
