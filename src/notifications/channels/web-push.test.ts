import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock the web-push library before importing the channel.
const sendNotification = vi.fn();
// web-push 4 is ESM with named exports only: no default (a default import
// passes against a mock and throws at startup).
vi.mock("web-push", () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  generateVAPIDKeys: () => ({ publicKey: "pub", privateKey: "priv" }),
}));

import { WebPushChannel, MAX_CONSECUTIVE_FAILURES } from "./web-push.js";
import type { PushSubscriptionManager } from "../push-subscription-manager.js";
import type { VapidKeys } from "../vapid.js";
import type { PushSubscription } from "../../shared/types.js";
import { createLogger } from "../../core/logger.js";

const logger = createLogger("silent").logger;
const vapid: VapidKeys = { publicKey: "pub", privateKey: "priv", subject: "mailto:a@b.c" };

function sub(endpoint: string): PushSubscription {
  return {
    id: endpoint,
    userId: "u1",
    endpoint,
    p256dh: "p",
    auth: "a",
    createdAt: "2026-01-01T00:00:00.000Z",
    consecutiveFailures: 0,
  };
}

function createMockManager(subs: PushSubscription[], failuresSoFar = 0) {
  return {
    listAll: vi.fn(() => subs),
    deleteByEndpoint: vi.fn(),
    deleteById: vi.fn(() => true),
    recordSuccess: vi.fn(),
    recordFailure: vi.fn(() => failuresSoFar + 1),
  } as unknown as PushSubscriptionManager;
}

describe("WebPushChannel", () => {
  beforeEach(() => {
    sendNotification.mockReset();
  });

  it("carries the page to open, when there is one (spec 251)", async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    const channel = new WebPushChannel(createMockManager([sub("https://push/1")]), vapid, logger);
    await channel.send({}, { title: "Cam", body: "Person detected", url: "/equipments/cam" });
    expect(JSON.parse(sendNotification.mock.calls[0][1] as string)).toEqual({
      title: "Cam",
      body: "Person detected",
      url: "/equipments/cam",
    });
  });

  it("sends a JSON payload to every stored subscription", async () => {
    const subs = [sub("https://push/1"), sub("https://push/2")];
    const mgr = createMockManager(subs);
    sendNotification.mockResolvedValue({ statusCode: 201 });

    const channel = new WebPushChannel(mgr, vapid, logger);
    await channel.send({}, { title: "Garage door open", body: "29/06/2026 18:30" });

    expect(sendNotification).toHaveBeenCalledTimes(2);
    const [pushSub, payload, options] = sendNotification.mock.calls[0];
    expect(pushSub).toEqual({
      endpoint: "https://push/1",
      keys: { p256dh: "p", auth: "a" },
    });
    expect(JSON.parse(payload as string)).toEqual({
      title: "Garage door open",
      body: "29/06/2026 18:30",
    });
    expect((options as { vapidDetails: VapidKeys }).vapidDetails).toEqual({
      subject: vapid.subject,
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
    });
  });

  it("words a localized notification in each subscription owner's language (spec 188 O6)", async () => {
    const fr = { ...sub("https://push/fr"), userId: "adrien" };
    const en = { ...sub("https://push/en"), userId: "guest" };
    const unknown = { ...sub("https://push/x"), userId: "gone" };
    const mgr = createMockManager([fr, en, unknown]);
    sendNotification.mockResolvedValue({ statusCode: 201 });
    const languages: Record<string, "en" | "fr"> = { adrien: "fr", guest: "en" };

    const channel = new WebPushChannel(mgr, vapid, logger, (id) => languages[id]);
    await channel.send(
      {},
      {
        title: "⚠️ order-confirmation : Portail: fault",
        localized: { en: { title: "⚠️ Portail: fault" }, fr: { title: "⚠️ Portail : défaut" } },
      },
    );

    const titles = sendNotification.mock.calls.map(
      (c) => (JSON.parse(c[1] as string) as { title: string }).title,
    );
    expect(titles).toEqual([
      "⚠️ Portail : défaut",
      "⚠️ Portail: fault",
      "⚠️ order-confirmation : Portail: fault",
    ]);
  });

  it("does nothing when there are no subscriptions", async () => {
    const mgr = createMockManager([]);
    const channel = new WebPushChannel(mgr, vapid, logger);
    await channel.send({}, { title: "Hi" });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("prunes a subscription on 410 Gone", async () => {
    const mgr = createMockManager([sub("https://push/dead")]);
    sendNotification.mockRejectedValue({ statusCode: 410 });

    const channel = new WebPushChannel(mgr, vapid, logger);
    await channel.send({}, { title: "Hi" });

    expect(mgr.deleteByEndpoint).toHaveBeenCalledWith("https://push/dead");
  });

  it("prunes a subscription on 404 Not Found", async () => {
    const mgr = createMockManager([sub("https://push/gone")]);
    sendNotification.mockRejectedValue({ statusCode: 404 });

    const channel = new WebPushChannel(mgr, vapid, logger);
    await channel.send({}, { title: "Hi" });

    expect(mgr.deleteByEndpoint).toHaveBeenCalledWith("https://push/gone");
  });

  it("does not prune on a transient error and keeps delivering to others", async () => {
    const mgr = createMockManager([sub("https://push/1"), sub("https://push/2")]);
    sendNotification
      .mockRejectedValueOnce({ statusCode: 500 })
      .mockResolvedValueOnce({ statusCode: 201 });

    const channel = new WebPushChannel(mgr, vapid, logger);
    await channel.send({}, { title: "Hi" });

    expect(mgr.deleteByEndpoint).not.toHaveBeenCalled();
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  it("testConnection delivers a real test push to every subscription", async () => {
    const mgr = createMockManager([sub("https://push/1"), sub("https://push/2")]);
    sendNotification.mockResolvedValue({ statusCode: 201 });

    const channel = new WebPushChannel(mgr, vapid, logger);
    await channel.testConnection({});

    expect(sendNotification).toHaveBeenCalledTimes(2);
    const [, payload] = sendNotification.mock.calls[0];
    expect(JSON.parse(payload as string).title).toMatch(/test/i);
  });

  it("testConnection rejects when no device is subscribed", async () => {
    const channel = new WebPushChannel(createMockManager([]), vapid, logger);
    await expect(channel.testConnection({})).rejects.toThrow(/subscription/i);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("testConnection rejects when VAPID keys are missing", async () => {
    const channel = new WebPushChannel(
      createMockManager([sub("https://push/1")]),
      { publicKey: "", privateKey: "", subject: "" },
      logger,
    );
    await expect(channel.testConnection({})).rejects.toThrow(/VAPID/);
  });

  describe("delivery result and prune (spec 199)", () => {
    it("records a success per subscription", async () => {
      const mgr = createMockManager([sub("https://push/1"), sub("https://push/2")]);
      sendNotification.mockResolvedValue({ statusCode: 201 });
      await new WebPushChannel(mgr, vapid, logger).send({}, { title: "Hi" });
      expect(mgr.recordSuccess).toHaveBeenCalledWith("https://push/1");
      expect(mgr.recordSuccess).toHaveBeenCalledWith("https://push/2");
      expect(mgr.recordFailure).not.toHaveBeenCalled();
    });

    it("records a failure with its status, and keeps the subscription below the limit", async () => {
      const mgr = createMockManager([sub("https://push/1")], MAX_CONSECUTIVE_FAILURES - 2);
      sendNotification.mockRejectedValue(
        Object.assign(new Error("Received unexpected response code"), { statusCode: 403 }),
      );
      await new WebPushChannel(mgr, vapid, logger).send({}, { title: "Hi" });
      expect(mgr.recordFailure).toHaveBeenCalledWith(
        "https://push/1",
        "403 Received unexpected response code",
        true,
      );
      expect(mgr.deleteById).not.toHaveBeenCalled();
      expect(mgr.recordSuccess).not.toHaveBeenCalled();
    });

    it("prunes a subscription at the limit of failures in a row", async () => {
      const mgr = createMockManager([sub("https://push/1")], MAX_CONSECUTIVE_FAILURES - 1);
      sendNotification.mockRejectedValue({ statusCode: 403 });
      await new WebPushChannel(mgr, vapid, logger).send({}, { title: "Hi" });
      expect(mgr.deleteById).toHaveBeenCalledWith("https://push/1");
    });

    it.each([
      ["a network error", new Error("getaddrinfo ENOTFOUND web.push.apple.com")],
      ["a 5xx", { statusCode: 503 }],
      ["a 429", { statusCode: 429 }],
    ])("never prunes on %s: it records the error without counting it", async (_, rejection) => {
      const mgr = createMockManager([sub("https://push/1")], MAX_CONSECUTIVE_FAILURES + 3);
      sendNotification.mockRejectedValue(rejection);
      await new WebPushChannel(mgr, vapid, logger).send({}, { title: "Hi" });
      expect(mgr.recordFailure).toHaveBeenCalledWith("https://push/1", expect.any(String), false);
      expect(mgr.deleteById).not.toHaveBeenCalled();
    });

    it("does not count a 404/410 as a failure: it prunes at once", async () => {
      const mgr = createMockManager([sub("https://push/dead")]);
      sendNotification.mockRejectedValue({ statusCode: 410 });
      await new WebPushChannel(mgr, vapid, logger).send({}, { title: "Hi" });
      expect(mgr.recordFailure).not.toHaveBeenCalled();
      expect(mgr.deleteByEndpoint).toHaveBeenCalledWith("https://push/dead");
    });
  });
});
