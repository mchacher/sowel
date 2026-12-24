import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

/** Runs the service worker's file with a stand-in for its globals. */
function load(windows: unknown[] = []) {
  const on: Record<string, (e: unknown) => void> = {};
  const self = {
    addEventListener: (name: string, fn: (e: unknown) => void) => (on[name] = fn),
    registration: {
      showNotification: vi.fn<(title: string, options: unknown) => Promise<void>>(async () => {}),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: vi.fn<(url: string) => Promise<null>>(async () => null),
    },
  };
  new Function("self", readFileSync(resolve("public/push-handler.js"), "utf8"))(self);
  const fire = async (name: string, event: object) => {
    let done: unknown;
    on[name]({ ...event, waitUntil: (p: unknown) => (done = p) });
    await done;
  };
  return { self, fire };
}

const press = (url?: string) => ({ notification: { close: () => {}, data: { url } } });

describe("push-handler", () => {
  it("shows each notification apart: a shared tag replaced the one before", async () => {
    const { self, fire } = load();
    await fire("push", {
      data: { json: () => ({ title: "Cam", body: "x", url: "/equipments/c" }) },
    });
    const [title, options] = self.registration.showNotification.mock.calls[0];
    expect(title).toBe("Cam");
    expect(options).not.toHaveProperty("tag");
    expect(options).toMatchObject({ body: "x", data: { url: "/equipments/c" } });
  });

  it("lets a reminder replace the one before, ringing again", async () => {
    const { self, fire } = load();
    await fire("push", { data: { json: () => ({ title: "Alarm", tag: "m1" }) } });
    expect(self.registration.showNotification.mock.calls[0][1]).toMatchObject({
      tag: "m1",
      renotify: true,
    });
  });

  it("opens a window when the page already open refuses to move", async () => {
    const page = { navigate: vi.fn(async () => Promise.reject(new Error("no"))) };
    const { self, fire } = load([{ ...page, focus: async () => page }]);
    await fire("notificationclick", press("/equipments/c"));
    expect(self.clients.openWindow).toHaveBeenCalledWith("/equipments/c");
  });

  it("opens the page it points to, or the dashboard", async () => {
    const { self, fire } = load();
    await fire("notificationclick", press("/equipments/c"));
    await fire("notificationclick", press());
    expect(self.clients.openWindow.mock.calls).toEqual([["/equipments/c"], ["/dashboard"]]);
  });

  it("moves the page already open, only when it points somewhere", async () => {
    const page = { navigate: vi.fn(async () => {}), focus: vi.fn(async () => page) } as {
      navigate: ReturnType<typeof vi.fn>;
      focus: () => Promise<unknown>;
    };
    const { self, fire } = load([page]);
    await fire("notificationclick", press());
    expect(page.navigate).not.toHaveBeenCalled();
    await fire("notificationclick", press("/equipments/c"));
    expect(page.navigate).toHaveBeenCalledExactlyOnceWith("/equipments/c");
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });
});
